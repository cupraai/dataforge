from __future__ import annotations

import unittest
from pathlib import Path

from testing_fixtures import isolate_test_database

isolate_test_database()

from dataforge.assets.project_files import (
    ProjectConflictError,
    allocate_project_path,
    delete_project_file,
    new_id,
    now_iso,
    project_file_stem,
    read_project,
    save_project_file,
)
from dataforge.assets.project_index import ProjectIndex
from dataforge.assets.wire import ProjectRecord
from testing_fixtures import TempMediaFolder, create_test_changes, create_test_db

SUFFIX = ".note-project.json"


class NoteProject(ProjectRecord):
    """A kind of project of its own: the shared parts know nothing about what it holds."""

    lines: list[str]


def note(*lines: str) -> NoteProject:
    stamp = now_iso()
    return NoteProject(
        id=new_id(), name="Notes", created_at=stamp, updated_at=stamp, lines=list(lines)
    )


class ProjectFileTests(unittest.TestCase):
    def setUp(self) -> None:
        self.changes = create_test_changes()

    def save(
        self, folder: Path, project: NoteProject, path: Path | None = None, base: int | None = None
    ) -> tuple[Path, NoteProject]:
        return save_project_file(
            folder,
            path,
            base,
            project,
            allocate=lambda: allocate_project_path(folder, "Notes", SUFFIX),
            changes=self.changes,
        )

    def test_any_kind_of_project_is_saved_by_revision_and_read_as_itself(self) -> None:
        with TempMediaFolder() as root:
            path, saved = self.save(root, note("one"))
            self.assertEqual((path.name, saved.revision), (f"Notes{SUFFIX}", 1))

            edited = saved.model_copy(update={"lines": ["one", "two"]})
            self.save(root, edited, path, 1)

            stored = read_project(path, NoteProject)
            self.assertEqual((stored.revision, stored.lines), (2, ["one", "two"]))
            with self.assertRaises(ProjectConflictError):
                self.save(root, edited, path, 1)
            self.assertEqual(read_project(path, NoteProject).revision, 2)

    def test_another_project_at_the_path_is_never_overwritten(self) -> None:
        with TempMediaFolder() as root:
            path, _ = self.save(root, note("mine"))

            with self.assertRaises(ProjectConflictError):
                self.save(root, note("theirs"), path, 1)

            self.assertEqual(read_project(path, NoteProject).lines, ["mine"])

    def test_a_new_project_gets_a_free_name(self) -> None:
        with TempMediaFolder() as root:
            self.save(root, note())
            second, _ = self.save(root, note())

            self.assertEqual(second.name, f"Notes-2{SUFFIX}")

            delete_project_file(second, changes=self.changes)
            self.assertEqual([entry.name for entry in root.iterdir()], [f"Notes{SUFFIX}"])

    def test_a_name_becomes_one_every_platform_takes(self) -> None:
        for name, stem in (
            ("Harbor: day/night", "Harbor- day-night"),
            ("  Harbor ", "Harbor"),
            ("   ", "project"),
            ("CON", "project"),
        ):
            with self.subTest(name=name):
                self.assertEqual(project_file_stem(name), stem)


class ProjectIndexTests(unittest.TestCase):
    def test_kinds_are_kept_apart_and_missing_files_are_forgotten(self) -> None:
        db = create_test_db()
        notes, sketches = ProjectIndex("test_note_projects"), ProjectIndex("test_sketch_projects")
        with TempMediaFolder() as root:
            for index in (notes, sketches):
                index.register_tables(db)
            db.init_db()
            kept, gone, sketch = (root / name for name in ("kept", "gone", "sketch"))
            for path in (kept, gone, sketch):
                path.write_text("{}", encoding="utf-8")
            notes.remember(db, [kept, gone, kept])
            sketches.remember(db, [sketch])
            gone.unlink()

            self.assertEqual(notes.known(db), [kept])
            self.assertEqual(sketches.known(db), [sketch])

            gone.write_text("{}", encoding="utf-8")
            self.assertEqual(notes.known(db), [kept])
            notes.forget(db, kept)
            self.assertEqual(notes.known(db), [])


if __name__ == "__main__":
    unittest.main()
