"""MOSS image-token LoRA deltas, adapted from Generation3dX (MIT).
See LICENSE-regional-lora for attribution and license.
"""
from copy import copy
import json
import math
import logging

import torch

import comfy.lora
import comfy.lora_convert
import comfy.model_base
import comfy.patcher_extension
import comfy.utils
import comfy.weight_adapter
import folder_paths
WRAPPER_KEY = "moss_bbox_regional_lora"
# adapters with a purely additive forward delta h(x); OFT/BOFT transform the output instead
# Core stores DoRA magnitude at a different tuple position for each adapter.
ADDITIVE_ADAPTER_DORA_SLOTS = (
    (comfy.weight_adapter.LoRAAdapter, 4),
    (comfy.weight_adapter.LoHaAdapter, 7),
    (comfy.weight_adapter.LoKrAdapter, 8),
)


def box_token_mask(bbox, rows, cols, h, w, feather, device):
    # bbox is Create Bounding Boxes' [y0, x0, y1, x1] on a 0-1000 scale of the h x w token extent; the grid of
    # rows x cols tokens can be larger when the model pads the latent up to whole patches
    y0, x0, y1, x1 = (v / 1000 for v in bbox)

    def ramp(n, extent, a, b):
        # smoothstep that only feathers inward: 0 at and outside the edge, so the LoRA never reaches past its box.
        # An edge on the canvas border has no neighbour to fade towards; it covers the padded tokens past it too.
        width = max(1e-3, min(feather * extent, 0.5 * (b - a) * extent))
        t = torch.arange(n, device=device, dtype=torch.float32) + 0.5
        lo = -n if a <= 0 else a * extent
        hi = 2 * n if b >= 1 else b * extent
        t = (torch.minimum(t - lo, hi - t) / width).clamp(0.0, 1.0)
        return t * t * (3.0 - 2.0 * t)

    return (ramp(rows, h, y0, y1)[:, None] * ramp(cols, w, x0, x1)[None, :]).flatten()


def make_hook(entries, masks, start):
    length = masks[0].shape[-2]

    def hook(module, args, out):
        # only the masked token span is computed; tokens outside it get no LoRA
        x = args[0].narrow(-2, start, length)
        span = out.narrow(-2, start, length)
        for region, adapter, part in entries:
            delta = adapter.h(x, span) * masks[region]
            if part is None:
                span.add_(delta)
            else:
                span.narrow(-1, part[0], part[1]).add_(delta)
    return hook


class RegionalLoRAWrapper:
    def __init__(self, boxes, strengths, targets, feather, device, dtype):
        self.boxes = boxes
        self.strengths = strengths
        self.targets = targets  # {module name: [(region, adapter, (offset, size) or None)]}
        self.feather = feather
        self.device = device
        self.dtype = dtype

    def outer_sample(self, executor, *args, **kwargs):
        # LoRA weights live on the GPU only for one sampling call. Moving them before the sampler loads the model lets
        # the model loader see the memory as used, and dropping them afterwards frees it for the VAE decode.
        adapters = [adapter for entries in self.targets.values() for _, adapter, _ in entries]
        stored = [adapter.weights for adapter in adapters]
        try:
            for adapter in adapters:
                adapter.weights = tuple(w.to(device=self.device, dtype=self.dtype) if torch.is_tensor(w) else w for w in adapter.weights)
            return executor(*args, **kwargs)
        finally:
            for adapter, weights in zip(adapters, stored):
                adapter.weights = weights

    def masks(self, height, width, text_len, device, dtype):
        """Returns the first masked sequence position and one mask per region over the masked span."""
        masks = torch.stack([box_token_mask(box, height, width, height, width, self.feather, device) for box in self.boxes])
        scores = torch.stack([m * abs(s) for m, s in zip(masks, self.strengths)])
        # Canvas draws the last box on top. Give that box priority on equal scores.
        winner = len(masks) - 1 - scores.flip([0]).argmax(dim=0)
        masks = masks * (winner == torch.arange(len(masks), device=device)[:, None])
        return 0, masks.to(dtype).unsqueeze(-1).unsqueeze(1).unbind(0)

    def __call__(self, executor, x, timestep, context, *args, **kwargs):
        start, masks = self.masks(x.shape[-2], x.shape[-1], context.shape[1], x.device, x.dtype)
        dm = executor.class_obj
        handles = []
        forced = []
        try:
            for name, entries in self.targets.items():
                module = dm.get_submodule(name)
                handles.append(module.register_forward_hook(make_hook(entries, masks, start)))
                # linear_input_act fuses the input activation into quantized GEMMs without calling the module (MOSS ffn_down on int8)
                forced.append((module, module.comfy_force_forward))
                module.comfy_force_forward = True
            return executor(x, timestep, context, *args, **kwargs)
        finally:
            for h in handles:
                h.remove()
            for module, value in forced:
                module.comfy_force_forward = value


def load_region_lora(model, key_map, lora_name, strength, region, targets, blocks):
    lora = comfy.utils.load_torch_file(folder_paths.get_full_path_or_raise("loras", lora_name), safe_load=True)
    patches = comfy.lora.load_lora(comfy.lora_convert.convert_lora(lora), key_map)
    collect_region_patches(model, patches, lora_name, strength, region, targets, blocks)


def collect_region_patches(model, patches, lora_name, strength, region, targets, blocks):
    matched = 0
    outside = 0
    skipped = []
    for target, patch in patches.items():
        dora_slot = next((slot for adapter, slot in ADDITIVE_ADAPTER_DORA_SLOTS if isinstance(patch, adapter)), None)
        if dora_slot is None:
            skipped.append(target)
            continue
        # Core's additive forward paths do not apply the DoRA magnitude.
        if patch.weights[dora_slot] is not None:
            raise ValueError(
                f"Regional LoRA: '{lora_name}' uses DoRA. Per-box LoRA does not support DoRA. "
                "Choose a regular LoRA for this box."
            )
        weight_key, part = (target[0], target[1]) if isinstance(target, tuple) else (target, None)
        if part is not None:
            dim, offset, size = part[:3]
            if dim != 0:
                skipped.append(target)
                continue
            part = (offset, size)
        name = weight_key[len("diffusion_model."):-len(".weight")]
        if not name.startswith(blocks):
            outside += 1
            continue
        model.model.diffusion_model.get_submodule(name)
        patch = copy(patch)  # The Core loader may feed other model branches.
        patch.multiplier = strength
        targets.setdefault(name, []).append((region, patch, part))
        matched += 1
    logging.info("Regional LoRA: region %d '%s' matched %d modules", region, lora_name, matched)
    if outside:
        logging.info("Regional LoRA: '%s' has %d layers outside the image blocks (text-only or global), not applied", lora_name, outside)
    if skipped:
        logging.warning("Regional LoRA: '%s' has %d patches that cannot be applied regionally and are ignored: %s", lora_name, len(skipped), skipped[:5])
    if matched == 0:
        raise ValueError("Regional LoRA: '{}' matched no layers of this {} model.".format(lora_name, type(model.model).__name__))



BOX_INPUT_PREFIX = "box_lora_"


class BoxModelInputs(dict):
    """Legacy Comfy node schema for MODEL sockets named after saved box IDs."""
    def __contains__(self, key):
        return isinstance(key, str) and key.startswith(BOX_INPUT_PREFIX) and len(key) > len(BOX_INPUT_PREFIX)

    def __getitem__(self, key):
        if key in self:
            return ("MODEL",)
        raise KeyError(key)


def external_lora(base, branch, label):
    if branch is base:  # Core returns the original model at strength zero.
        return {}, 0.0
    if getattr(branch, "parent", None) is not base or branch.model is not base.model:
        raise ValueError(f"{label}: connect Load LoRA (Model Only) to the same base MODEL.")
    if (branch.object_patches.keys() != base.object_patches.keys()
            or any(branch.object_patches[k] is not v for k, v in base.object_patches.items())):
        raise ValueError(f"{label}: object patches cannot be applied to a box.")
    delta = {}
    strength = None
    for key in base.patches.keys() | branch.patches.keys():
        before = base.patches.get(key, ())
        after = branch.patches.get(key, ())
        if len(after) < len(before) or any(a is not b for a, b in zip(before, after)):
            raise ValueError(f"{label}: inherited model patches changed.")
        for scale, adapter, model_scale, offset, function in after[len(before):]:
            target = (key, offset) if offset is not None else key
            if (not math.isfinite(scale) or model_scale != 1 or function is not None
                    or target in delta or (strength is not None and scale != strength)):
                raise ValueError(f"{label}: expected a single standard model-only LoRA.")
            delta[target] = adapter
            strength = scale
    if not delta:
        raise ValueError(f"{label}: the external MODEL contains no matching LoRA patches.")
    return delta, strength


class MOSSBBoxRegionalLoRA:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"model": ("MODEL",), "framing_data": ("KREA2_ELEMENT_FRAMING_DATA",)},
                "optional": BoxModelInputs()}

    RETURN_TYPES = ("MODEL",)
    FUNCTION = "apply"
    CATEGORY = "conditioning/MOSS"

    def apply(self, model, framing_data, **external_models):
        frame = json.loads(framing_data)
        boxes, strengths, targets = [], [], {}
        key_map = None
        layout_boxes = frame["layout"].get("boxes", [])
        valid_inputs = {BOX_INPUT_PREFIX + str(box["id"]) for box in layout_boxes if "id" in box}
        missing = external_models.keys() - valid_inputs
        if missing:
            raise ValueError(f"Regional LoRA: disconnect the input for the missing box: {sorted(missing)[0]}")
        for box in layout_boxes:
            socket = BOX_INPUT_PREFIX + str(box.get("id", ""))
            if socket in external_models:
                patches, strength = external_lora(model, external_models[socket], socket)
                if strength == 0:
                    continue
                if not isinstance(model.model, comfy.model_base.MOSSImage):
                    raise ValueError("MOSS BBOX Regional LoRA requires a MOSS-Image model.")
                collect_region_patches(model, patches, socket, strength, len(boxes), targets, "layers.")
            else:
                region = box.get("regionalLoRA") or {}
                name = region.get("name")
                strength = region.get("strength", 1.0)
                if not name or strength == 0:
                    continue
                if not isinstance(strength, (int, float)) or not math.isfinite(strength):
                    raise ValueError(f"Invalid LoRA strength for box {box['id']}")
                if key_map is None:
                    if not isinstance(model.model, comfy.model_base.MOSSImage):
                        raise ValueError("MOSS BBOX Regional LoRA requires a MOSS-Image model.")
                    key_map = comfy.lora.model_lora_keys_unet(model.model, {})
                if not folder_paths.get_full_path("loras", name):
                    raise ValueError(f"Box {box['slot']} ({box['id']}): LoRA file missing: {name}")
                load_region_lora(model, key_map, name, strength, len(boxes), targets, "layers.")
            y0, y1 = sorted((box["y1"], box["y2"]))
            x0, x1 = sorted((box["x1"], box["x2"]))
            h, w = frame["height"], frame["width"]
            boxes.append([1000*y0/h, 1000*x0/w, 1000*y1/h, 1000*x1/w])
            strengths.append(strength)
        if not boxes:
            return (model,)
        wrapped = model.clone()
        hook = RegionalLoRAWrapper(boxes, strengths, targets, 0.05,
                                   model.load_device, model.model.get_dtype_inference())
        wrappers = comfy.patcher_extension.WrappersMP
        wrapped.add_wrapper_with_key(wrappers.OUTER_SAMPLE, WRAPPER_KEY, hook.outer_sample)
        wrapped.add_wrapper_with_key(wrappers.DIFFUSION_MODEL, WRAPPER_KEY, hook)
        return (wrapped,)
