from __future__ import annotations

import unittest
from pathlib import Path
from urllib.parse import quote

from dataforge.app.api._test_client import client
from dataforge.assets.project_files import now_iso
from dataforge.modules.studio.test_render import (
    prompt,
    render_now,
    save_story,
    story_id,
    studio_folder,
)
from testing_fixtures import (
    TempMediaFolder,
    get_test_context,
    private_trash,
    wait_for_job,
    write_media,
)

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


class StudioRenderEndpointTests(unittest.TestCase):
    def takes(self, path: Path) -> dict:
        return client.get(f"{BASE}/takes?path={quote(str(path))}").json()

    def test_a_project_without_a_render_has_neither_takes_nor_a_folder(self) -> None:
        with studio_folder() as (folder, _comfy):
            path = save_story(folder, [prompt("p1", "A quay.")])

            self.assertEqual(
                self.takes(path),
                {
                    "folder": str(folder / "Harbor nights"),
                    "takes": [],
                    "references": {},
                    "failures": [],
                    "renders": [],
                },
            )
            self.assertFalse((folder / "Harbor nights").exists())

    def test_renders_are_listed_while_they_wait_and_as_takes_once_done(self) -> None:
        with studio_folder() as (folder, comfy):
            path = save_story(folder, [prompt("p1", "A quay."), prompt("p2", "A storm.")])
            comfy.failing = "storm"
            comfy.hold.clear()
            body = {"path": str(path), "prompt_ids": ["p1", "p2"]}
            renders = client.post(f"{BASE}/renders", json=body).json()["renders"]
            self.assertEqual([render["prompt_id"] for render in renders], ["p1", "p2"])
            self.assertEqual(self.takes(path)["renders"][1], renders[1])
            comfy.hold.set()
            wait_for_job(renders[0]["run_id"])

            result = self.takes(path)

            self.assertEqual(result["renders"], [])
            (failure,) = result["failures"]
            self.assertEqual(failure["message"], "KSampler: out of memory")
            (take,) = result["takes"]
            self.assertEqual((take["prompt_id"], take["text"]), ("p1", "A quay."))
            self.assertEqual(take["project_id"], story_id(folder))
            self.assertEqual(take["item"]["file"]["name"], "01_take1.png")
            self.assertEqual(
                (take["item"]["file"]["width"], take["recipe"]["preset"]), (16, "refs")
            )

    def test_takes_used_as_references_are_listed_for_a_duplicate_too(self) -> None:
        with studio_folder() as (folder, _comfy):
            original = save_story(folder, [prompt("p1", "A quay.")])
            render_now(original, "p1")
            file = "Harbor nights/01_take1.png"
            quay = {"id": "quay", "name": "Quay", "kind": "image", "file": file}
            copy = save_story(folder, [prompt("p1", "@Quay.")], references=[quay])

            result = self.takes(copy)

            self.assertNotEqual(copy, original)
            self.assertEqual(result["takes"], [])
            self.assertEqual(result["references"][file]["file"]["name"], "01_take1.png")

    def test_a_deleted_take_comes_back_with_what_it_was_made_with(self) -> None:
        with private_trash(), studio_folder() as (folder, _comfy):
            path = save_story(folder, [prompt("p1", "A quay.")])
            render_now(path, "p1")
            render_now(path, "p1")
            before = self.takes(path)["takes"]
            deleted = client.delete(f"/api/media?path={quote(before[1]['item']['file']['path'])}")
            recycled = deleted.json()["recycled"]
            left = [take["number"] for take in self.takes(path)["takes"]]
            restored = client.post(
                "/api/media/restore", json={"path": recycled[0], "files": recycled[1:]}
            ).json()

            self.assertEqual(left, [1])
            self.assertEqual([Path(entry).suffix for entry in recycled], [".png", ".json"])
            self.assertEqual((restored["missing"], restored["failed"]), ([], []))
            after = self.takes(path)["takes"]
            self.assertEqual([take["id"] for take in after], [take["id"] for take in before])
            self.assertEqual(after[1]["prompt"], before[1]["prompt"])

    def test_the_takes_on_show_become_a_video_project_beside_them(self) -> None:
        with studio_folder() as (folder, _comfy):
            chosen = {"take_id": "", "newest": 2}
            items: list[dict] = [
                {"type": "part", "id": "a", "name": "Arrival"},
                prompt("p1", "A quay."),
                {"type": "part", "id": "b", "name": ""},
                prompt("p2", "Not rendered."),
                {"type": "part", "id": "c", "name": "The storm"},
                prompt("p3", "A storm."),
            ]
            path = save_story(folder, items)
            url = f"{BASE}/video-project"
            self.assertEqual(client.post(url, json={"path": str(path)}).status_code, 400)
            render_now(path, "p1")
            chosen["take_id"] = render_now(path, "p3")[-1].id
            render_now(path, "p3")
            items[5]["chosen_take"] = chosen
            save_story(folder, items, path=path)

            made = [client.post(url, json={"path": str(path)}).json() for _ in range(2)]

            self.assertEqual(
                [Path(entry["path"]).name for entry in made],
                [
                    "Harbor nights-edit.video-project.json",
                    "Harbor nights 2-edit.video-project.json",
                ],
            )
            self.assertEqual(made[0]["skipped"], [])
            opened = client.get(f"/api/video-projects/project?path={quote(made[0]['path'])}").json()
            names = [source["name"] for source in opened["project"]["sources"]]
            self.assertEqual(names, ["01_take1.png", "03_take1.png"])
            markers = [marker["name"] for marker in opened["project"]["markers"]]
            self.assertEqual(markers, ["Arrival", "The storm"])
            self.assertEqual({entry["state"] for entry in opened["sources"]}, {"ok"})
            listed = client.get("/api/video-projects/all").json()["projects"]
            self.assertIn(made[1]["path"], [entry["path"] for entry in listed])

    def test_the_text_a_prompt_sends_is_told_before_it_is_rendered(self) -> None:
        with studio_folder() as (folder, comfy):
            text = "@Mara and @Harbor."
            path = save_story(
                folder, [prompt("p1", text, references={"Image 2": "mara"})], shared_text="Gouache."
            )
            project = client.get(f"{BASE}/project?path={quote(str(path))}").json()["project"]

            def ask(prompt_id: str, preset: str = "refs"):
                project["workflows"][0]["preset"] = preset
                body = {"folder": str(folder), "project": project, "prompt_id": prompt_id}
                return client.post(f"{BASE}/text", json=body)

            self.assertEqual(ask("p1").json(), {"text": "<Picture 1> and Harbor.\n\nGouache."})
            self.assertEqual(comfy.prompts, [])
            self.assertEqual(ask("p9").status_code, 404)
            self.assertEqual(ask("p1", "gone").status_code, 400)

    def test_stop_leaves_nothing_in_line(self) -> None:
        with studio_folder() as (folder, comfy):
            path = save_story(folder, [prompt("p1", "A quay."), prompt("p2", "A storm.")])
            comfy.hold.clear()
            body = {"path": str(path), "prompt_ids": ["p1", "p2"]}
            run_id = client.post(f"{BASE}/renders", json=body).json()["renders"][0]["run_id"]
            self.assertTrue(comfy.asked.wait(10))

            client.delete(f"{BASE}/renders?path={quote(str(path))}")

            self.assertEqual(wait_for_job(run_id).status, "cancelled")
            self.assertEqual(self.takes(path)["renders"], [])

    def test_the_render_job_is_in_the_history_and_not_in_the_menus(self) -> None:
        with studio_folder() as (folder, _comfy):
            path = save_story(folder, [prompt("p1", "A quay."), prompt("p2", "A storm.")])
            body = {"path": str(path), "prompt_ids": ["p1", "p2"]}
            run_id = client.post(f"{BASE}/renders", json=body).json()["renders"][0]["run_id"]
            wait_for_job(run_id)

            job = client.get(f"/api/jobs/{run_id}").json()
            self.assertEqual(
                (job["job_type"], job["folder_name"]), ("studio_render", "Harbor nights")
            )
            self.assertTrue(job["finished_cleanly"])
            menus = client.get("/api/operations/catalog").json()["operations"]
            self.assertNotIn("studio_render", [entry["id"] for entry in menus])
            self.assertIsNotNone(get_test_context().catalog.maybe_get("studio_render"))


if __name__ == "__main__":
    unittest.main()
