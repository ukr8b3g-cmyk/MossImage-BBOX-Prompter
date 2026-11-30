import json
import unittest
from importlib.util import find_spec


@unittest.skipUnless(find_spec("comfy") and find_spec("torch"), "requires ComfyUI")
class RegionalLoRATests(unittest.TestCase):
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
