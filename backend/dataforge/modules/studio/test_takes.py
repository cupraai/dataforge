from __future__ import annotations

import shutil
import unittest
from pathlib import Path

from dataforge.assets.project_files import now_iso
from dataforge.modules.studio.takes import file_stem, read_takes, shown_take, takes_folder
from dataforge.modules.studio.wire import (
    StudioProject,
    StudioPrompt,
    StudioRecipe,
    StudioTakeRecord,
)
from testing_fixtures import TempMediaFolder, write_image


def take(number: int, prompt_id: str = "p1", project_id: str = "story") -> StudioTakeRecord:
    return StudioTakeRecord(
        id=f"{prompt_id}-{number}",
        project_id=project_id,
        prompt_id=prompt_id,
        number=number,
        created_at=now_iso(),
        text="A quay.",
        recipe=StudioRecipe(preset="refs", text="A quay."),
    )


def prompt(prompt_id: str = "p1", **fields: object) -> StudioPrompt:
    return StudioPrompt.model_validate({"id": prompt_id, "workflow_id": "w1", **fields})


class TakeFileTests(unittest.TestCase):
    def write(self, folder: Path, name: str, record: StudioTakeRecord) -> Path:
        media = write_image(folder, name)
        media.with_name(f"{name}.take.json").write_text(record.model_dump_json(), encoding="utf-8")
        return media

    def test_takes_are_read_by_number_from_their_own_records(self) -> None:
        with TempMediaFolder() as root:
            project = root / "Harbor.studio-project.json"
            folder = takes_folder(project)
            self.assertEqual(folder, root / "Harbor")
            self.assertEqual(read_takes(project, "story"), [])

            folder.mkdir()
            self.write(folder, "b.png", take(2))
            first = self.write(folder, "a.png", take(1))
            self.write(folder, "other.png", take(1, project_id="another"))
            write_image(folder, "plain.png")
            (folder / "gone.png.take.json").write_text(take(3).model_dump_json(), encoding="utf-8")
            broken = self.write(folder, "broken.png", take(4))
            broken.with_name("broken.png.take.json").write_text("{", encoding="utf-8")

            found = read_takes(project, "story")

            self.assertEqual([entry.path.name for entry in found], ["a.png", "b.png"])
            self.assertEqual(found[0].path, first)

    def test_a_folder_with_a_purpose_of_its_own_takes_none(self) -> None:
        self.assertEqual(takes_folder(Path("Staging.studio-project.json")), Path("Staging-takes"))

    def test_a_copy_of_a_take_is_not_a_take_of_its_own(self) -> None:
        with TempMediaFolder() as root:
            project = root / "Harbor.studio-project.json"
            folder = takes_folder(project)
            folder.mkdir()
            self.write(folder, "a.png", take(1))
            for name in ("a.png", "a.png.take.json"):
                shutil.copy(folder / name, folder / name.replace("a.png", "a-copy.png"))

            self.assertEqual(len(read_takes(project, "story")), 1)


class ShownTakeTests(unittest.TestCase):
    def test_the_newest_stands_for_its_prompt_unless_another_was_picked(self) -> None:
        takes = [take(1), take(2), take(3)]
        picked = prompt(chosen_take={"take_id": "p1-2", "newest": 3})

        self.assertIsNone(shown_take(prompt(), []))
        self.assertEqual(shown_take(prompt(), takes), takes[2])
        self.assertEqual(shown_take(picked, takes), takes[1])
        # A later render is what one wants to see, and a deleted take cannot be shown.
        newer = take(4)
        self.assertEqual(shown_take(picked, [*takes, newer]), newer)
        self.assertEqual(shown_take(picked, [takes[0], takes[2]]), takes[2])


class FileNameTests(unittest.TestCase):
    def name(self, pattern: str, **fields: object) -> str:
        shown = prompt(**fields)
        project = StudioProject.model_validate(
            {
                "id": "story",
                "name": "Harbor nights",
                "created_at": now_iso(),
                "updated_at": now_iso(),
                "workflows": [{"id": "w1", "preset": "refs"}],
                "items": [prompt("p0"), {"type": "part", "id": "a", "name": "The end"}, shown],
                "output": {"file_name": pattern},
            }
        )
        return file_stem(project, shown)

    def test_a_name_is_made_of_its_fields(self) -> None:
        self.assertEqual(
            self.name("{number}_{title}", title="Mara's Key, again"), "02_maras_key_again"
        )
        self.assertEqual(self.name("{Project} {part}-{number}"), "harbor_nights the_end-02")
        self.assertEqual(self.name("Shot {number}"), "Shot 02")

    def test_an_empty_field_leaves_no_separator(self) -> None:
        self.assertEqual(self.name("{number}_{title}"), "02")
        self.assertEqual(self.name("{title}_{part}_{number}"), "the_end_02")

    def test_a_name_is_always_one_a_file_can_have(self) -> None:
        self.assertEqual(self.name(""), "02")
        self.assertEqual(self.name("{nothing}"), "02")
        self.assertEqual(self.name("a/b:{number}"), "a-b-02")
        self.assertLessEqual(len(self.name("{title}", title="x" * 120)), 100)


if __name__ == "__main__":
    unittest.main()
