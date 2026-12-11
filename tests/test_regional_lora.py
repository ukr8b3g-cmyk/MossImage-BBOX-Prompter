import json
import unittest
from importlib.util import find_spec


@unittest.skipUnless(find_spec("comfy") and find_spec("torch"), "requires ComfyUI")
class RegionalLoRATests(unittest.TestCase):
    def test_external_reads_only_added_patches(self):
        from types import SimpleNamespace
        from regional_lora import external_lora

        inherited = (1.0, object(), 1.0, None, None)
        extra = (-0.75, object(), 1.0, (0, 2, 4), None)
        base = SimpleNamespace(model=object(), object_patches={}, patches={"layer": [inherited]})
        branch = SimpleNamespace(parent=base, model=base.model, object_patches={},
                                 patches={"layer": [inherited, extra]})
        patches, scale = external_lora(base, branch, "RED")
        self.assertEqual(patches, {("layer", extra[3]): extra[1]})
        self.assertEqual(scale, -0.75)
        branch.patches["layer"] = [extra]
        with self.assertRaisesRegex(ValueError, "inherited"):
            external_lora(base, branch, "RED")
        branch.parent = None
        with self.assertRaisesRegex(ValueError, "same base MODEL"):
            external_lora(base, branch, "RED")

    def test_per_box_adapters_validate_dora_for_file_and_external_model(self):
        from types import SimpleNamespace
        from unittest.mock import patch

        import torch
        from comfy.weight_adapter import LoHaAdapter, LoKrAdapter, LoRAAdapter

        from regional_lora import external_lora, collect_region_patches, load_region_lora

        diffusion = torch.nn.Module()
        diffusion.layers = torch.nn.ModuleList([torch.nn.Linear(2, 2, bias=False)])
        model = SimpleNamespace(
            model=SimpleNamespace(diffusion_model=diffusion), object_patches={}, patches={},
        )
        key = "diffusion_model.layers.0.weight"
        inherited_key = "diffusion_model.layers.1.weight"
        up, down = torch.ones(2, 1), torch.ones(1, 2)
        magnitude = torch.ones(2, 1)
        model.patches[inherited_key] = [(1.0, LoRAAdapter(set(), (up, down, None, None, magnitude, None)),
                                         1.0, None, None)]
        formats = (
            (LoRAAdapter, lambda dora: (up, down, None, None, dora, None)),
            (LoHaAdapter, lambda dora: (up, down, None, up, down, None, None, dora)),
            (LoKrAdapter, lambda dora: (up, down, None, None, None, None, None, None, dora)),
        )
        for adapter_type, weights in formats:
            for dora, source in ((None, "file"), (magnitude, "file"),
                                 (None, "external"), (magnitude, "external")):
                with self.subTest(adapter=adapter_type.__name__, dora=dora is not None, source=source):
                    adapter = adapter_type(set(), weights(dora))
                    targets = {}
                    if source == "file":
                        with (
                            patch("regional_lora.folder_paths.get_full_path_or_raise", return_value="fixture.safetensors"),
                            patch("regional_lora.comfy.utils.load_torch_file", return_value={}),
                            patch("regional_lora.comfy.lora_convert.convert_lora", return_value={}),
                            patch("regional_lora.comfy.lora.load_lora", return_value={key: adapter}),
                        ):
                            if dora is None:
                                load_region_lora(model, {}, "fixture", 0.75, 0, targets, "layers.")
                            else:
                                with self.assertRaisesRegex(ValueError, "Per-box LoRA does not support DoRA"):
                                    load_region_lora(model, {}, "fixture", 0.75, 0, targets, "layers.")
                    else:
                        branch = SimpleNamespace(
                            parent=model, model=model.model, object_patches={},
                            patches={**model.patches, key: [(0.75, adapter, 1.0, None, None)]},
                        )
                        patches, strength = external_lora(model, branch, "RED")
                        self.assertEqual(list(patches), [key])
                        if dora is None:
                            collect_region_patches(model, patches, "RED", strength, 0, targets, "layers.")
                        else:
                            with self.assertRaisesRegex(ValueError, "Per-box LoRA does not support DoRA"):
                                collect_region_patches(model, patches, "RED", strength, 0, targets, "layers.")
                    if dora is None:
                        self.assertEqual(list(targets), ["layers.0"])
                        self.assertEqual(targets["layers.0"][0][1].multiplier, 0.75)
                    else:
                        self.assertEqual(targets, {})

    def test_external_zero_suppresses_saved_file_for_one_run(self):
        from regional_lora import MOSSBBoxRegionalLoRA

        model = object()
        frame = json.dumps({"layout": {"boxes": [
            {"id": "red1", "regionalLoRA": {"name": "saved", "strength": 1}}
        ]}})
        node = MOSSBBoxRegionalLoRA()
        self.assertIs(node.apply(model, frame, box_lora_red1=model)[0], model)
        with self.assertRaisesRegex(ValueError, "missing box"):
            node.apply(model, frame, box_lora_removed=model)

    def test_empty_or_zero_strength_returns_original_model(self):
        from regional_lora import MOSSBBoxRegionalLoRA

        model = object()
        for boxes in ([], [{"regionalLoRA": {"name": "unused", "strength": 0}}]):
            frame = json.dumps({"layout": {"boxes": boxes}})
            self.assertIs(MOSSBBoxRegionalLoRA().apply(model, frame)[0], model)

    def test_overlap_strength_and_canvas_order(self):
        import torch
        from regional_lora import RegionalLoRAWrapper

        boxes = [[0, 0, 1000, 750], [0, 250, 1000, 1000]]
        for strengths, expected_left in (([1, 1], [1, 0, 0, 0]), ([2, 1], [1, 1, 1, 0])):
            wrapper = RegionalLoRAWrapper(boxes, strengths, {}, 0.05, "cpu", torch.float32)
            start, masks = wrapper.masks(1, 4, 3, "cpu", torch.float32)
            self.assertEqual(start, 0)
            self.assertEqual(masks[0].flatten().tolist(), expected_left)
            self.assertEqual((masks[0] + masks[1]).flatten().tolist(), [1, 1, 1, 1])
