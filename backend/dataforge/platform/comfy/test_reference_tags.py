from __future__ import annotations

import json
import unittest

from dataforge.platform.comfy.reference_tags import numbered_tags, reference_tags
from dataforge.platform.comfy.workflows import parse_comfy_workflow

#: The shape of a MiniMax H3 reference export: loaders 11 to 13, clips 21 and 22, a sound 31.
GRAPH = {
    "5": {
        "class_type": "MiniMaxH3ReferenceToVideo",
        "inputs": {
            "prompt": "a quay",
            "ref_images.ref_image_0": ["11", 0],
            "ref_images.ref_image_10": ["13", 0],
            "ref_images.ref_image_2": ["19", 0],
            "ref_videos.ref_video_0": ["26", 0],
            "ref_video_audios.ref_video_audio_0": ["26", 1],
            "ref_videos.ref_video_1": ["27", 0],
            "ref_video_audios.ref_video_audio_1": ["27", 1],
            "ref_audios.ref_audio_0": ["31", 0],
        },
    },
    "11": {"class_type": "LoadImage", "inputs": {"image": "a.png"}},
    "12": {"class_type": "LoadImage", "inputs": {"image": "b.png"}},
    "13": {"class_type": "LoadImage", "inputs": {"image": "c.png"}},
    "19": {"class_type": "ImageScaleBy", "inputs": {"image": ["12", 0], "scale_by": 2}},
    "21": {"class_type": "LoadVideo", "inputs": {"file": "a.mp4"}},
    "22": {"class_type": "LoadVideo", "inputs": {"file": "b.mp4"}},
    "26": {"class_type": "GetVideoComponents", "inputs": {"video": ["21", 0]}},
    "27": {"class_type": "GetVideoComponents", "inputs": {"video": ["22", 0]}},
    "31": {"class_type": "LoadAudio", "inputs": {"audio": "a.wav"}},
}
LOADERS = {
    "11": "image",
    "12": "image",
    "13": "image",
    "21": "video",
    "22": "video",
    "31": "audio",
}


def without(*inputs: str) -> dict:
    node = GRAPH["5"]
    kept = {key: value for key, value in node["inputs"].items() if key not in inputs}
    return {**GRAPH, "5": {**node, "inputs": kept}}


class ReferenceTagTests(unittest.TestCase):
    def test_each_loader_has_the_tag_of_its_kind(self) -> None:
        self.assertEqual(
            reference_tags(GRAPH, LOADERS),
            {
                "11": "Picture",
                "12": "Picture",
                "13": "Picture",
                "21": "Video",
                "22": "Video",
                "31": "Audio",
            },
        )

    def test_a_graph_without_such_a_node_has_none(self) -> None:
        plain = {"5": {"class_type": "KSampler", "inputs": {"image": ["11", 0]}}, "11": GRAPH["11"]}
        self.assertEqual(reference_tags(plain, LOADERS), {})
        self.assertEqual(numbered_tags(plain, LOADERS), {})

    def test_the_sound_of_a_video_counts_before_the_sounds_of_their_own(self) -> None:
        tags = numbered_tags(GRAPH, LOADERS)

        self.assertEqual(
            (tags["11"], tags["12"], tags["13"]), tuple(f"<Picture {n}>" for n in (1, 2, 3))
        )
        self.assertEqual((tags["21"], tags["22"]), ("<Video 1>", "<Video 2>"))
        self.assertEqual(tags["31"], "<Audio 3>")

    def test_a_silent_video_has_no_sound_to_count(self) -> None:
        self.assertEqual(numbered_tags(GRAPH, LOADERS, silent={"21"})["31"], "<Audio 2>")
        self.assertEqual(numbered_tags(GRAPH, LOADERS, silent={"21", "22"})["31"], "<Audio 1>")

    def test_what_stands_behind_an_empty_slot_moves_up(self) -> None:
        tags = numbered_tags(without("ref_images.ref_image_2"), LOADERS)

        self.assertEqual((tags["11"], tags["13"]), ("<Picture 1>", "<Picture 2>"))
        self.assertNotIn("12", tags)
        self.assertEqual(numbered_tags(GRAPH, LOADERS, empty={"12"}), tags)

    def test_a_preset_knows_the_tags_of_its_named_loaders(self) -> None:
        titled = {"_meta": {"title": "DataForge Image 1"}}
        save = {"class_type": "SaveImage", "inputs": {"filename_prefix": "x", "images": ["5", 0]}}
        workflow = parse_comfy_workflow(
            _as_text({**GRAPH, "11": {**GRAPH["11"], **titled}, "9": save, **_named("12", "13")}),
            source="refs",
        )

        tags = {entry.name: entry.tag for entry in workflow.references}
        self.assertEqual(tags, {"Image 1": "Picture", "Extra 12": "Picture", "Extra 13": "Picture"})


def _named(*nodes: str) -> dict:
    return {node: {**GRAPH[node], "_meta": {"title": f"DataForge Extra {node}"}} for node in nodes}


def _as_text(graph: dict) -> str:
    # An untitled video loader would be taken for the start file.
    for node in ("21", "22"):
        graph = {key: value for key, value in graph.items() if key != node}
    return json.dumps(graph)


if __name__ == "__main__":
    unittest.main()
