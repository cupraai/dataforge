from __future__ import annotations

import unittest

from dataforge.platform.comfy.sampling_plan import SamplingPass, sampling_plan


def _two_pass_ksampler(*, enable_second: bool) -> dict[str, dict[str, object]]:
    return {
        "1": {"class_type": "CheckpointLoaderSimple", "inputs": {"ckpt_name": "model.safetensors"}},
        "2": {"class_type": "EmptyLatentImage", "inputs": {"width": 512, "height": 512}},
        "3": {
            "class_type": "KSampler",
            "inputs": {
                "model": ["1", 0],
                "latent_image": ["2", 0],
                "steps": 30,
                "denoise": 1.0,
                "sampler_name": "euler",
            },
        },
        "4": {"class_type": "LatentUpscaleBy", "inputs": {"samples": ["3", 0], "scale_by": 2}},
        "5": {
            "class_type": "KSampler",
            "inputs": {
                "model": ["1", 0],
                "latent_image": ["4", 0],
                "steps": 10,
                "denoise": 0.4,
                "sampler_name": "euler",
            },
        },
        "6": {"class_type": "PrimitiveBoolean", "inputs": {"value": enable_second}},
        "7": {
            "class_type": "ComfySwitchNode",
            "inputs": {"switch": ["6", 0], "on_true": ["5", 0], "on_false": ["3", 0]},
        },
        "8": {"class_type": "VAEDecodeTiled", "inputs": {"samples": ["7", 0], "vae": ["1", 2]}},
        "9": {"class_type": "ImageUpscaleWithModel", "inputs": {"image": ["8", 0]}},
        "10": {"class_type": "SaveImage", "inputs": {"images": ["9", 0]}},
    }


class SamplingPlanTests(unittest.TestCase):
    def test_orders_two_live_ksamplers_and_ignores_switched_off_pass(self) -> None:
        enabled = sampling_plan(_two_pass_ksampler(enable_second=True), output_node="10")
        self.assertEqual(
            enabled.passes,
            (SamplingPass("3", 30), SamplingPass("5", 10)),
        )
        self.assertTrue(enabled.accepts_node("3"))
        self.assertTrue(enabled.accepts_node("5"))
        self.assertFalse(enabled.accepts_node("8"))
        self.assertFalse(enabled.accepts_node("9"))
        # Dynamically expanded children under a sampler stay accepted; under non-samplers ignored.
        self.assertTrue(enabled.accepts_node("5:0:1"))
        self.assertFalse(enabled.accepts_node("9:0"))

        disabled = sampling_plan(_two_pass_ksampler(enable_second=False), output_node="10")
        self.assertEqual(disabled.passes, (SamplingPass("3", 30),))
        self.assertFalse(disabled.accepts_node("5"))

    def test_ksampler_advanced_splits_steps_including_math_expression(self) -> None:
        prompt = {
            "1": {"class_type": "PrimitiveInt", "inputs": {"value": 20}},
            "2": {
                "class_type": "ComfyMathExpression",
                "inputs": {"expression": "a // 2", "values.a": ["1", 0]},
            },
            "3": {
                "class_type": "KSamplerAdvanced",
                "inputs": {
                    "latent_image": ["0", 0],
                    "steps": ["1", 0],
                    "start_at_step": 0,
                    "end_at_step": ["2", 1],
                    "sampler_name": "euler",
                },
            },
            "4": {
                "class_type": "KSamplerAdvanced",
                "inputs": {
                    "latent_image": ["3", 0],
                    "steps": ["1", 0],
                    "start_at_step": ["2", 1],
                    "end_at_step": 10000,
                    "sampler_name": "euler",
                },
            },
            "5": {"class_type": "SaveImage", "inputs": {"images": ["4", 0]}},
        }
        plan = sampling_plan(prompt, output_node="5")
        self.assertEqual(plan.passes, (SamplingPass("3", 10), SamplingPass("4", 10)))

    def test_custom_samplers_with_split_sigmas_and_split_sigmas_denoise(self) -> None:
        split_prompt = {
            "1": {"class_type": "BasicScheduler", "inputs": {"steps": 16, "denoise": 1.0}},
            "2": {"class_type": "SplitSigmas", "inputs": {"sigmas": ["1", 0], "step": 6}},
            "3": {"class_type": "KSamplerSelect", "inputs": {"sampler_name": "euler"}},
            "4": {
                "class_type": "SamplerCustomAdvanced",
                "inputs": {"sampler": ["3", 0], "sigmas": ["2", 0]},
            },
            "5": {
                "class_type": "SamplerCustomAdvanced",
                "inputs": {"sampler": ["3", 0], "sigmas": ["2", 1], "latent_image": ["4", 0]},
            },
            "6": {"class_type": "SaveImage", "inputs": {"images": ["5", 0]}},
        }
        plan = sampling_plan(split_prompt, output_node="6")
        self.assertEqual(plan.passes, (SamplingPass("4", 6), SamplingPass("5", 10)))
        self.assertFalse(plan.accepts_node("1"))
        self.assertFalse(plan.accepts_node("3"))

        denoise_split_prompt = {
            "1": {"class_type": "Flux2Scheduler", "inputs": {"steps": 20}},
            "2": {
                "class_type": "SplitSigmasDenoise",
                "inputs": {"sigmas": ["1", 0], "denoise": 0.4},
            },
            "3": {"class_type": "SamplerLCM", "inputs": {}},
            "4": {
                "class_type": "SamplerCustomAdvanced",
                "inputs": {"sampler": ["3", 0], "sigmas": ["2", 0]},
            },
            "5": {
                "class_type": "SamplerCustomAdvanced",
                "inputs": {"sampler": ["3", 0], "sigmas": ["2", 1], "latent_image": ["4", 0]},
            },
            "6": {"class_type": "SaveImage", "inputs": {"images": ["5", 0]}},
        }
        denoise_plan = sampling_plan(denoise_split_prompt, output_node="6")
        self.assertEqual(
            denoise_plan.passes,
            (
                SamplingPass("4", 12, split_group=("2", 20)),
                SamplingPass("5", 8, split_group=("2", 20)),
            ),
        )

    def test_detailer_cycles_zero_denoise_exclusion_and_passless_fallback(self) -> None:
        prompt = {
            "1": {
                "class_type": "KSampler",
                "inputs": {"latent_image": ["0", 0], "steps": 20, "denoise": 1.0},
            },
            "2": {
                "class_type": "KSampler",
                "inputs": {"latent_image": ["1", 0], "steps": 12, "denoise": 0.0},
            },
            "3": {
                "class_type": "FaceDetailer",
                "inputs": {"image": ["2", 0], "steps": 8, "denoise": 0.4, "cycle": 2},
            },
            "4": {"class_type": "DetailerHookProvider", "inputs": {"schedule": "linear"}},
            "5": {"class_type": "SaveImage", "inputs": {"images": ["3", 0]}},
        }
        plan = sampling_plan(prompt, output_node="5")
        self.assertEqual(plan.passes, (SamplingPass("1", 20), SamplingPass("3", 8, runs=2)))
        self.assertFalse(plan.accepts_node("4"))

        passless = sampling_plan(
            {
                "1": {"class_type": "ImageUpscaleWithModel", "inputs": {"image": ["0", 0]}},
                "2": {"class_type": "SaveImage", "inputs": {"images": ["1", 0]}},
            },
            output_node="2",
        )
        self.assertEqual(passless.passes, ())
        self.assertTrue(passless.accepts_node("1"))


if __name__ == "__main__":
    unittest.main()
