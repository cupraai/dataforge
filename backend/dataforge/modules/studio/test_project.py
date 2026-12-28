from __future__ import annotations

import json
import unittest
from pathlib import Path

from pydantic import ValidationError

from dataforge.assets.project_files import ProjectConflictError, now_iso
from dataforge.modules.studio.project import (
    delete_project,
    list_projects,
    open_project,
    save_project,
)
from dataforge.modules.studio.wire import (
    StudioPart,
    StudioProject,
    StudioPrompt,
    StudioReference,
    StudioWorkflow,
)
from testing_fixtures import TempMediaFolder, get_test_context, write_image


def story(**changes: object) -> StudioProject:
    fields: dict[str, object] = {
        "id": "story",
        "name": "Harbor nights",
        "created_at": now_iso(),
        "updated_at": now_iso(),
        "workflows": [StudioWorkflow(id="w1", preset="story_refs", per_prompt=["Seed"])],
        "references": [
            StudioReference(id="r1", name="Mara", kind="image", file="mara.png"),
            StudioReference(id="r2", name="Harbor bell", kind="audio", file="bell.wav"),
        ],
        "items": [
            StudioPart(id="part1", name="Arrival"),
            StudioPrompt(
                id="p1",
                workflow_id="w1",
                text="@Mara at the quay.",
                references={"Image 1": "r1", "Image 3": "r1"},
                inputs={"Seed": 7, "Length": 4.5},
            ),
        ],
    }
    return StudioProject.model_validate({**fields, **changes})


class StudioProjectFileTests(unittest.TestCase):
    def setUp(self) -> None:
        self.changes = get_test_context().changes

    def save(
        self,
        folder: Path,
        project: StudioProject,
        path: Path | None = None,
        base: int | None = None,
    ) -> tuple[Path, StudioProject]:
        return save_project(folder, path, base, project, changes=self.changes)

    def test_a_story_saves_and_reopens_as_it_was(self) -> None:
        with TempMediaFolder() as root:
            path, saved = self.save(root, story())

            self.assertEqual(path.name, "Harbor nights.studio-project.json")
            document = open_project(path)
            self.assertEqual(document.project, saved)
            self.assertEqual(document.project.revision, 1)
            self.assertEqual(document.folder, str(root))
            prompt = document.project.items[1]
            assert prompt.type == "prompt"
            self.assertEqual(prompt.references, {"Image 1": "r1", "Image 3": "r1"})
            self.assertEqual(prompt.inputs, {"Seed": 7, "Length": 4.5})

    def test_a_second_story_of_the_same_name_gets_a_file_of_its_own(self) -> None:
        with TempMediaFolder() as root:
            self.save(root, story())
            path, _ = self.save(root, story(id="other"))

            self.assertEqual(path.name, "Harbor nights-2.studio-project.json")

    def test_a_save_over_a_newer_revision_is_refused(self) -> None:
        with TempMediaFolder() as root:
            path, saved = self.save(root, story())
            self.save(root, saved, path, 1)

            with self.assertRaises(ProjectConflictError):
                self.save(root, saved, path, 1)

    def test_the_list_counts_prompts_and_shows_the_first_picture_left(self) -> None:
        with TempMediaFolder() as root:
            lighthouse = write_image(root, "lighthouse.png")
            references = [
                {"id": "a", "name": "Bell", "kind": "audio", "file": "bell.wav"},
                {"id": "b", "name": "Gone", "kind": "image", "file": "gone.png"},
                {"id": "c", "name": "Lighthouse", "kind": "image", "file": "lighthouse.png"},
            ]
            items = [
                {"type": "part", "id": "part"},
                {"type": "prompt", "id": "p1", "workflow_id": "w1"},
                {"type": "prompt", "id": "p2", "workflow_id": "w1"},
            ]
            self.save(root, story(references=references, items=items))
            (root / "broken.studio-project.json").write_text("{", encoding="utf-8")

            (summary,) = list_projects(root, get_test_context().db)

            self.assertEqual(summary.name, "Harbor nights")
            self.assertEqual(summary.prompt_count, 2)
            self.assertEqual(summary.thumbnail_path, str(lighthouse))

    def test_deleting_takes_only_the_project_file(self) -> None:
        with TempMediaFolder() as root:
            picture = write_image(root, "mara.png")
            path, _ = self.save(root, story())

            delete_project(root, path, changes=self.changes)

            self.assertEqual(list(root.iterdir()), [picture])

    def test_only_a_studio_file_of_the_folder_is_written(self) -> None:
        with TempMediaFolder() as root, TempMediaFolder() as elsewhere:
            for path in (elsewhere / "x.studio-project.json", root / "mara.json"):
                with self.subTest(path.name), self.assertRaises(ValueError):
                    self.save(root, story(), path, 0)


class StudioProjectCheckTests(unittest.TestCase):
    def refuse(self, message: str, **changes: object) -> None:
        with self.assertRaisesRegex(ValidationError, message):
            story(**changes)

    def test_names_of_references_are_told_apart_without_case(self) -> None:
        self.refuse(
            "both called mara",
            items=[],
            references=[
                {"id": "a", "name": "Mara", "kind": "image", "file": "a.png"},
                {"id": "b", "name": "mara", "kind": "image", "file": "b.png"},
            ],
        )

    def test_a_reference_is_a_file_of_its_kind_in_the_folder(self) -> None:
        for file, message in (
            ("../mara.png", "plain file name"),
            ("Harbor nights/../mara.png", "plain file name"),
            ("mara.wav", "cannot be used as image"),
        ):
            reference = {"id": "r1", "name": "Mara", "kind": "image", "file": file}
            self.refuse(message, items=[], references=[reference])

    def test_a_prompt_uses_only_what_the_project_has(self) -> None:
        prompt = {"type": "prompt", "id": "p1", "workflow_id": "w1"}
        self.refuse("workflow the project does not have", items=[{**prompt, "workflow_id": "w9"}])
        self.refuse(
            "reference the project does not have",
            items=[{**prompt, "references": {"Image 1": "r9"}}],
        )

    def test_a_project_has_a_workflow(self) -> None:
        self.refuse("at least 1 item", items=[], workflows=[])

    def test_a_file_of_the_wrong_shape_is_unreadable(self) -> None:
        with TempMediaFolder() as root:
            path = root / "x.studio-project.json"
            path.write_text(json.dumps({"id": "x", "items": [{"type": "scene"}]}), encoding="utf-8")

            with self.assertRaisesRegex(ValueError, "cannot be read"):
                open_project(path)
            self.assertEqual(list_projects(root, get_test_context().db), [])


if __name__ == "__main__":
    unittest.main()
