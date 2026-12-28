from __future__ import annotations

import unittest
from pathlib import Path
from urllib.parse import quote

from dataforge.app.api._test_client import client
from dataforge.assets.project_files import now_iso
from testing_fixtures import TempMediaFolder, write_media

BASE = "/api/studio-projects"


def story(name: str = "Harbor nights") -> dict:
    return {
        "id": "story",
        "name": name,
        "created_at": now_iso(),
        "updated_at": now_iso(),
        "workflows": [{"id": "w1", "preset": "story_refs"}],
        "references": [{"id": "r1", "name": "Mara", "kind": "image", "file": "mara.png"}],
        "items": [
            {"type": "part", "id": "part1", "name": "Arrival"},
            {
                "type": "prompt",
                "id": "p1",
                "workflow_id": "w1",
                "text": "@Mara at the quay.",
                "references": {"Image 2": "r1"},
            },
        ],
    }


class StudioProjectEndpointTests(unittest.TestCase):
    def save(self, folder: Path, project: dict, path: str | None = None, base: int | None = None):
        body = {"folder": str(folder), "path": path, "base_revision": base, "project": project}
        return client.put(f"{BASE}/project", json=body)

    def test_a_project_saves_lists_reopens_and_deletes(self) -> None:
        with TempMediaFolder() as root:
            write_media(root, "mara.png")
            saved = self.save(root, story()).json()
            self.assertEqual(saved["revision"], 1)

            listing = client.get(f"{BASE}?folder={quote(str(root))}").json()["projects"]
            self.assertEqual([entry["path"] for entry in listing], [saved["path"]])
            self.assertEqual(listing[0]["prompt_count"], 1)

            opened = client.get(f"{BASE}/project?path={quote(saved['path'])}").json()
            self.assertEqual(opened["folder"], str(root))
            self.assertEqual(opened["project"]["items"][1]["references"], {"Image 2": "r1"})

            deleted = client.delete(f"{BASE}/project?path={quote(saved['path'])}")
            self.assertEqual(deleted.status_code, 204)
            self.assertEqual([entry.name for entry in root.iterdir()], ["mara.png"])

    def test_every_folder_s_projects_are_known_once_saved_or_listed(self) -> None:
        def known() -> list[str]:
            return [entry["path"] for entry in client.get(f"{BASE}/all").json()["projects"]]

        with TempMediaFolder() as root:
            path = self.save(root, story()).json()["path"]
            self.assertIn(path, known())

            Path(path).unlink()
            self.assertNotIn(path, known())

    def test_a_save_over_a_newer_revision_is_a_conflict(self) -> None:
        with TempMediaFolder() as root:
            path = self.save(root, story()).json()["path"]
            self.assertEqual(self.save(root, story(), path, 1).status_code, 200)

            response = self.save(root, story(), path, 1)

            self.assertEqual(response.status_code, 409)
            self.assertIn("another window", response.json()["detail"])

    def test_other_files_are_neither_read_nor_deleted(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "mara.png")
            broken = root / "broken.studio-project.json"
            broken.write_text("{", encoding="utf-8")

            for path, status in (
                (media, 400),
                (broken, 400),
                (root / "x.studio-project.json", 404),
            ):
                response = client.get(f"{BASE}/project?path={quote(str(path))}")
                self.assertEqual(response.status_code, status, path.name)
            response = client.delete(f"{BASE}/project?path={quote(str(media))}")
            self.assertEqual(response.status_code, 400)
            self.assertTrue(media.exists())


if __name__ == "__main__":
    unittest.main()
