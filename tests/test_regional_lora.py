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

    def test_per_box_adapter_rejects_dora_but_accepts_ordinary_lora(self):
        from types import SimpleNamespace

        import torch
        from comfy.weight_adapter import LoRAAdapter

        from regional_lora import collect_region_patches

        diffusion = torch.nn.Module()
        diffusion.layers = torch.nn.ModuleList([torch.nn.Linear(2, 2, bias=False)])
        model = SimpleNamespace(model=SimpleNamespace(diffusion_model=diffusion))
        key = "diffusion_model.layers.0.weight"
        weights = (torch.ones(2, 1), torch.ones(1, 2), None, None)
        ordinary = LoRAAdapter(set(), (*weights, None, None))
        dora = LoRAAdapter(set(), (*weights, torch.ones(2, 1), None))
        targets = {}
        collect_region_patches(model, {key: ordinary}, "ordinary", 1.0, 0, targets, "layers.")
        self.assertIn("layers.0", targets)
        with self.assertRaisesRegex(ValueError, "Per-box LoRA does not support DoRA"):
            collect_region_patches(model, {key: dora}, "dora", 1.0, 0, {}, "layers.")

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
