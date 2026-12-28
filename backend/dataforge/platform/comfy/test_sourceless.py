import sys
import unittest
from pathlib import Path
from typing import ClassVar

sys.path.insert(0, str(Path(__file__).resolve().parents[3]))

from dataforge.platform.comfy.sourceless import LoaderNeededError, without_loaders
from dataforge.platform.comfy.test_workflows import model_graph, node, parse_t2i
from dataforge.platform.comfy.workflows import (
    ComfyWorkflow,
    ComfyWorkflowError,
    build_comfy_prompt,
)


class WithoutSourceTests(unittest.TestCase):
    """What an image-to-video graph runs on when it is given no image."""

    INFOS: ClassVar[dict[str, dict]] = {
        "I2V": {
            "input": {"optional": {"first_frame": ["IMAGE"], "images": ["GROWING"]}},
            "output": ["CONDITIONING"],
        },
        "SaveImage": {"input": {"optional": {"audio": ["AUDIO"]}}},
        "AnyOf": {"input": {"optional": {"any_1": ["*"], "any_2": ["*"]}}, "output": ["*"]},
        "ComfySwitchNode": {
            "input": {
                "optional": {
                    "on_false": ["COMFY_MATCHTYPE_V3"],
                    "on_true": ["COMFY_MATCHTYPE_V3"],
                }
            }
        },
    }

    def bare(self, payload: dict) -> ComfyWorkflow:
        workflow = parse_t2i(payload)
        assert workflow.input_node is not None
        return without_loaders(workflow, [workflow.input_node], self.INFOS.get)

    def i2v(self, **overrides: dict) -> dict:
        payload = model_graph(
            **{
                "2": node("LoadImage", {"image": "example.png"}),
                "3": node("I2V", {"seed": 1, "model": ["1", 0], "first_frame": ["2", 0]}),
                "4": node("CLIPTextEncode", {"text": "a cat"}, "DataForge Prompt"),
            }
        )
        payload.update(overrides)
        return payload

    def switched(self, **switch: object) -> dict:
        """The sampler takes its latent from the image, or an empty one."""
        return self.i2v(
            **{
                "3": node("KSampler", {"seed": 1, "model": ["1", 0], "latent": ["7", 0]}),
                "5": node("VAEEncode", {"pixels": ["2", 0]}),
                "6": node("EmptyLatentImage", {"width": 8, "height": 8}),
                "7": node("ComfySwitchNode", {"on_true": ["5", 0], **switch}),
            }
        )

    def test_an_optional_input_lets_go_of_the_loader(self) -> None:
        workflow = self.bare(self.i2v())
        prompt = build_comfy_prompt(workflow, media_ref=None, filename_prefix="x")

        self.assertTrue(workflow.generates)
        self.assertNotIn("2", prompt)
        self.assertEqual(prompt["3"]["inputs"], {"seed": 1, "model": ["1", 0]})

    def test_a_growing_input_is_optional_as_a_whole(self) -> None:
        payload = self.i2v()
        payload["3"]["inputs"] = {"seed": 1, "model": ["1", 0], "images.image_1": ["2", 0]}

        self.assertNotIn("images.image_1", self.bare(payload).prompt["3"]["inputs"])

    def test_the_saved_workflow_is_left_alone(self) -> None:
        workflow = parse_t2i(self.i2v())
        without_loaders(workflow, ["2"], self.INFOS.get)

        self.assertEqual(workflow.prompt["3"]["inputs"]["first_frame"], ["2", 0])

    def test_nodes_that_only_prepare_the_image_leave_with_it(self) -> None:
        payload = self.i2v(
            **{
                "5": node("ImageScale", {"image": ["2", 0], "width": 8}),
                "6": node("ImageBlur", {"image": ["5", 0]}, "DataForge Blur"),
                "3": node("I2V", {"seed": 1, "model": ["1", 0], "first_frame": ["6", 0]}),
            }
        )
        payload["6"]["inputs"]["value"] = 3
        workflow = self.bare(payload)

        self.assertEqual(set(workflow.prompt), {"1", "3", "4", "9"})
        # Nothing may be written into a node that left.
        self.assertEqual(workflow.custom_inputs, ())

    def test_an_output_that_needs_the_image_is_refused_by_the_node_that_takes_it(self) -> None:
        payload = self.i2v(
            **{
                "5": node("VAEEncode", {"pixels": ["2", 0]}, "Encode the start"),
                "3": node("KSampler", {"seed": 1, "model": ["1", 0], "latent": ["5", 0]}),
            }
        )
        with self.assertRaisesRegex(ComfyWorkflowError, r'"Encode the start" \(VAEEncode\)'):
            self.bare(payload)

    def test_a_side_output_of_the_loader_is_dropped_from_the_saver(self) -> None:
        payload = self.i2v()
        payload["9"]["inputs"]["audio"] = ["2", 1]

        self.assertNotIn("audio", self.bare(payload).prompt["9"]["inputs"])

    def test_a_switch_passes_on_the_side_that_is_left_whatever_it_selects(self) -> None:
        for selected in (True, False):
            with self.subTest(selected=selected):
                workflow = self.bare(self.switched(switch=selected, on_false=["6", 0]))

                self.assertEqual(workflow.prompt["3"]["inputs"]["latent"], ["6", 0])

    def test_chained_switches_resolve_to_what_is_left(self) -> None:
        payload = self.switched(switch=True, on_false=["6", 0])
        payload["8"] = node("ComfySwitchNode", {"on_true": ["5", 0], "on_false": ["7", 0]})
        payload["3"]["inputs"]["latent"] = ["8", 0]

        self.assertEqual(self.bare(payload).prompt["3"]["inputs"]["latent"], ["6", 0])

    def test_a_switch_with_both_sides_on_the_image_is_refused(self) -> None:
        with self.assertRaisesRegex(ComfyWorkflowError, "VAEEncode"):
            self.bare(self.switched(switch=True, on_false=["5", 0]))

    def test_a_wildcard_node_with_nothing_left_leaves_too(self) -> None:
        payload = self.i2v(
            **{
                "5": node("AnyOf", {"any_1": ["2", 0]}),
                "3": node("KSampler", {"seed": 1, "model": ["1", 0], "latent": ["5", 0]}),
            }
        )
        with self.assertRaisesRegex(ComfyWorkflowError, "AnyOf"):
            self.bare(payload)

        payload["6"] = node("EmptyLatentImage", {"width": 8})
        payload["5"]["inputs"]["any_2"] = ["6", 0]
        self.assertEqual(self.bare(payload).prompt["5"]["inputs"], {"any_2": ["6", 0]})

    def test_a_workflow_that_keeps_every_loader_is_returned_as_it_is(self) -> None:
        workflow = parse_t2i(model_graph())
        self.assertIs(without_loaders(workflow, [], self.INFOS.get), workflow)


class WithoutReferencesTests(unittest.TestCase):
    """A reference-to-video graph, whose references may each be left empty."""

    INFOS: ClassVar[dict[str, dict]] = {
        "R2V": {"input": {"optional": {"ref_images": ["GROW"], "ref_videos": ["GROW"]}}},
        "GetVideoComponents": {"input": {"required": {"video": ["VIDEO"]}}},
        "ImageBatch": {"input": {"required": {"image1": ["IMAGE"], "image2": ["IMAGE"]}}},
    }

    def r2v(self, **overrides: dict) -> ComfyWorkflow:
        payload = model_graph(
            **{
                "3": node(
                    "R2V",
                    {
                        "model": ["1", 0],
                        "ref_images.ref_image_1": ["11", 0],
                        "ref_images.ref_image_2": ["12", 0],
                        "ref_images.ref_image_3": ["13", 0],
                        "ref_videos.ref_video_1": ["22", 0],
                    },
                ),
                "11": node("LoadImage", {"image": "a.png"}, "DataForge Image 1"),
                "12": node("LoadImage", {"image": "b.png"}, "DataForge Image 2"),
                "13": node("LoadImage", {"image": "c.png"}, "DataForge Image 3"),
                "21": node("LoadVideo", {"file": "a.mp4"}, "DataForge Video 1"),
                "22": node("GetVideoComponents", {"video": ["21", 0]}),
            }
        )
        payload.update(overrides)
        return parse_t2i(payload)

    def test_an_empty_slot_leaves_the_others_where_they_are(self) -> None:
        workflow = without_loaders(self.r2v(), ["12", "21"], self.INFOS.get)

        self.assertEqual([entry.name for entry in workflow.references], ["Image 1", "Image 3"])
        self.assertEqual(
            workflow.prompt["3"]["inputs"],
            {
                "model": ["1", 0],
                "ref_images.ref_image_1": ["11", 0],
                "ref_images.ref_image_3": ["13", 0],
            },
        )
        self.assertNotIn("22", workflow.prompt)

    def test_a_refusal_says_which_loader_is_needed(self) -> None:
        workflow = self.r2v(
            **{"3": node("KSampler", {"model": ["1", 0], "image": ["13", 0]}, "Sampler")}
        )

        with self.assertRaisesRegex(LoaderNeededError, r'"Sampler" \(KSampler\)') as caught:
            without_loaders(workflow, ["11", "13"], self.INFOS.get)
        self.assertEqual(caught.exception.loader, "13")

    def test_a_file_that_would_go_unused_is_refused(self) -> None:
        """A batch of both leaves with either one, and would take the chosen picture along."""
        workflow = self.r2v(
            **{
                "3": node("R2V", {"model": ["1", 0], "ref_images.ref_image_1": ["14", 0]}),
                "14": node("ImageBatch", {"image1": ["11", 0], "image2": ["12", 0]}),
            }
        )

        with self.assertRaisesRegex(LoaderNeededError, "would not use Image 1") as caught:
            without_loaders(workflow, ["12", "13", "21"], self.INFOS.get)
        self.assertEqual(caught.exception.loader, "12")


if __name__ == "__main__":
    unittest.main()
