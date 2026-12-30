from __future__ import annotations

import json
import os
import unittest
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from unittest.mock import patch
from urllib.parse import quote

from dataforge.app.api._test_client import client
from dataforge.assets.constants import CAPTION_BACKUP_DIR_NAME
from dataforge.modules.captions.operations.backup_captions import run_backup_captions_job
from testing_fixtures import (
    TempMediaFolder,
    write_gif,
    write_issue_sidecar,
    write_media,
    write_mp4_video,
    write_txt_caption,
    write_wav,
)


class ComfyWorkflowEndpointTests(unittest.TestCase):
    def test_prompt_response_exposes_full_filename_and_output_identity(self) -> None:
        graph = {
            "7": {
                "class_type": "SwiftVRRestoreVideo",
                "_meta": {"title": "Restored video"},
                "inputs": {"filename": "renders/scene.mp4"},
            }
        }
        with TempMediaFolder() as root:
            media = write_mp4_video(root, "scene.mp4", metadata={"prompt": json.dumps(graph)})
            response = client.get(f"/api/comfy-workflow/prompts?path={quote(str(media))}")
        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["matched_node_id"], "7")
        self.assertEqual(payload["branches"][0]["filename"], "renders/scene.mp4")
        self.assertIsNone(payload["branches"][0]["filename_prefix"])
        self.assertEqual(payload["branches"][0]["class_type"], "SwiftVRRestoreVideo")
        self.assertEqual(payload["branches"][0]["label"], "Restored video")

    def test_every_output_offers_generation_and_says_what_it_loads(self) -> None:
        graph = {
            "1": {"class_type": "EmptyImage", "inputs": {"width": 8, "height": 8, "color": 0}},
            "2": {
                "class_type": "SaveImage",
                "inputs": {"images": ["1", 0], "filename_prefix": "a"},
            },
            "3": {"class_type": "LoadImage", "inputs": {"image": "reference.png"}},
            "4": {
                "class_type": "SaveImage",
                "inputs": {"images": ["3", 0], "filename_prefix": "b"},
            },
            "5": {
                "class_type": "LoadImage",
                "inputs": {"image": "style.png"},
                "_meta": {"title": "DataForge Style"},
            },
            "6": {
                "class_type": "SaveImage",
                "inputs": {"images": ["5", 0], "filename_prefix": "c"},
            },
        }
        with TempMediaFolder() as root:
            media = write_media(root, "comfy.png", text_chunks={"prompt": json.dumps(graph)})
            response = client.get(f"/api/comfy-workflow/prompts?path={quote(str(media))}")

        self.assertEqual(response.status_code, 200)
        branches = {branch["node_id"]: branch for branch in response.json()["branches"]}
        self.assertEqual(
            branches["2"]["generation"],
            {
                "accepts_prompt": False,
                "accepts_seed": False,
                "inputs": [],
                "prompt_text": None,
                "source_kind": None,
                "references": [],
            },
        )
        self.assertEqual(branches["4"]["generation"]["source_kind"], "image")
        self.assertIsNone(branches["6"]["generation"]["source_kind"])
        self.assertEqual(
            branches["6"]["generation"]["references"],
            [{"name": "Style", "kind": "image", "tag": None}],
        )

    def test_editor_workflow_is_trimmed_to_the_requested_output(self) -> None:
        prompt = json.dumps(
            {
                "3": {"class_type": "SaveImage", "inputs": {}},
                "4": {"class_type": "PreviewImage", "inputs": {}},
            }
        )
        workflow = json.dumps(
            {
                "version": 0.4,
                "nodes": [{"id": 3, "type": "SaveImage"}, {"id": 4, "type": "PreviewImage"}],
                "links": [],
                "extra": {"ds": {}},
            }
        )
        with TempMediaFolder() as root:
            media = write_media(
                root, "comfy.png", text_chunks={"prompt": prompt, "workflow": workflow}
            )
            path = quote(str(media))
            prompts = client.get(f"/api/comfy-workflow/prompts?path={path}")
            editor = client.get(f"/api/comfy-workflow/editor?path={path}&node_id=4")
            missing = client.get(f"/api/comfy-workflow/editor?path={path}&node_id=9")

        self.assertTrue(prompts.json()["has_editor_workflow"])
        self.assertEqual(editor.status_code, 200)
        trimmed = json.loads(editor.json()["workflow"])
        self.assertEqual([node["type"] for node in trimmed["nodes"]], ["PreviewImage"])
        self.assertEqual(trimmed["extra"], {"ds": {}})
        self.assertEqual(missing.status_code, 404)

    def test_editor_workflow_is_unwrapped_from_a_video_comment(self) -> None:
        workflow = {"version": 0.4, "nodes": [{"id": 3}], "links": [], "extra": {"ds": {}}}
        comment = json.dumps({"prompt": "{}", "workflow": workflow})
        with TempMediaFolder() as root:
            media = write_mp4_video(root, "comfy.mp4", metadata={"comment": comment})
            path = quote(str(media))
            response = client.get(f"/api/comfy-workflow/editor?path={path}&node_id=3")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(json.loads(response.json()["workflow"]), {**workflow, "groups": []})

    def test_a_workflow_comfyui_would_not_paste_is_not_offered(self) -> None:
        prompt = json.dumps({"3": {"class_type": "PreviewImage", "inputs": {}}})
        # Without ``extra`` the paste handler loads nothing.
        unpasteable = json.dumps({"version": 0.4, "nodes": [{"id": 3}]})
        with TempMediaFolder() as root:
            cases = {
                "api.png": {"prompt": prompt},
                "partial.png": {"prompt": prompt, "workflow": unpasteable},
            }
            for name, chunks in cases.items():
                media = write_media(root, name, text_chunks=chunks)
                with self.subTest(name):
                    path = quote(str(media))
                    prompts = client.get(f"/api/comfy-workflow/prompts?path={path}")
                    editor = client.get(f"/api/comfy-workflow/editor?path={path}&node_id=3")
                    self.assertFalse(prompts.json()["has_editor_workflow"])
                    self.assertEqual(editor.status_code, 404)

    def test_detects_comfy_metadata_in_supported_formats(self) -> None:
        workflow = json.dumps({"nodes": [], "links": [], "last_node_id": 0})
        prompt = json.dumps({"3": {"class_type": "KSampler", "inputs": {}}})
        cases = (
            (
                "png workflow",
                lambda root: write_media(root, "comfy.png", text_chunks={"workflow": workflow}),
            ),
            (
                "png prompt",
                lambda root: write_media(root, "comfy.png", text_chunks={"prompt": prompt}),
            ),
            (
                "mp4 workflow",
                lambda root: write_mp4_video(root, "comfy.mp4", metadata={"workflow": workflow}),
            ),
            (
                "mov workflow",
                lambda root: write_mp4_video(root, "comfy.mov", metadata={"workflow": workflow}),
            ),
            (
                "m4v workflow",
                lambda root: write_mp4_video(root, "comfy.m4v", metadata={"workflow": workflow}),
            ),
        )
        for label, create in cases:
            with self.subTest(label), TempMediaFolder() as root:
                media = create(root)

                response = client.get(f"/api/comfy-workflow?path={quote(str(media))}")

                self.assertEqual(response.status_code, 200)
                self.assertTrue(response.json()["has_workflow"])

    def test_returns_false_for_plain_media(self) -> None:
        cases = (
            ("plain png", lambda root: write_media(root, "plain.png")),
            ("plain mp4", lambda root: write_mp4_video(root, "plain.mp4")),
        )
        for label, create in cases:
            with self.subTest(label), TempMediaFolder() as root:
                media = create(root)

                response = client.get(f"/api/comfy-workflow?path={quote(str(media))}")

                self.assertEqual(response.status_code, 200)
                self.assertFalse(response.json()["has_workflow"])

    def test_returns_400_for_unsupported_formats(self) -> None:
        # Containers without ISOBMFF boxes, GIFs, and non-PNG images cannot be inspected.
        workflow = '{"nodes": [{"type": "KSampler"}]}'
        cases: list[tuple[str, Callable[[Path], Path]]] = [
            (
                name,
                lambda root, n=name: write_mp4_video(root, n, metadata={"workflow": workflow}),
            )
            for name in ("comfy.mkv", "comfy.avi", "comfy.wmv", "comfy.flv")
        ]
        cases.append(("loop.gif", lambda root: write_gif(root, "loop.gif")))

        def write_jpeg_stub(root: Path) -> Path:
            media = root / "photo.jpg"
            media.write_bytes(b"\xff\xd8\xff")
            return media

        cases.append(("photo.jpg", write_jpeg_stub))

        for name, create in cases:
            with self.subTest(name=name), TempMediaFolder() as root:
                media = create(root)

                response = client.get(f"/api/comfy-workflow?path={quote(str(media))}")

                self.assertEqual(response.status_code, 400)


def _revision(media: Path) -> str | None:
    return client.get(f"/api/caption?path={quote(str(media))}").json()["caption_revision"]


def _save(media: Path, text: str, base: str | None, **extra: object):
    body = {"text": text, "base_revision": base, **extra}
    return client.put(f"/api/caption?path={quote(str(media))}", json=body)


class CaptionEndpointTests(unittest.TestCase):
    def test_the_caption_response_carries_the_rule_hits(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")
            write_issue_sidecar(media, rules=('Flagged "floating".',))

            response = client.get(f"/api/caption?path={quote(str(media))}")

            self.assertEqual(response.json()["rule_findings"], ['Flagged "floating".'])
            self.assertTrue(response.json()["has_issue_file"])

    def test_read_caption_reflects_sidecar_changes(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "sunset.png")
            write_txt_caption(media, "Cached caption.")

            first = client.get(f"/api/caption?path={quote(str(media))}")
            self.assertEqual(first.status_code, 200)
            self.assertEqual(first.json()["description"], "Cached caption.")

            write_txt_caption(media, "Updated outside the app.")

            second = client.get(f"/api/caption?path={quote(str(media))}")
            self.assertEqual(second.status_code, 200)
            self.assertEqual(second.json()["description"], "Updated outside the app.")

    def test_update_txt_caption(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "sunset.png")
            caption = write_txt_caption(media, "Original.")

            response = _save(media, "Updated via API.", _revision(media))

            self.assertEqual(response.status_code, 200)
            payload = response.json()
            self.assertEqual(payload["description"], "Updated via API.")
            self.assertEqual(caption.read_text(encoding="utf-8"), "Updated via API.\n")

    def test_resolve_issue_deletes_issue_sidecar(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "sunset.png")
            write_txt_caption(media, "Original.")
            issue_path = write_issue_sidecar(media, 'Replace "blue" with "red".')

            response = _save(media, "Corrected caption.", _revision(media), resolve_issue=True)

            self.assertEqual(response.status_code, 200)
            payload = response.json()
            self.assertEqual(payload["description"], "Corrected caption.")
            self.assertFalse(payload["has_issue_file"])
            self.assertEqual(payload["issue_fixes"], [])
            self.assertFalse(issue_path.is_file())

    def test_create_caption_for_uncaptioned_media(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "new.png")

            response = _save(media, "First caption.", None)

            self.assertEqual(response.status_code, 200)
            self.assertTrue((root / "new.txt").is_file())
            self.assertEqual(response.json()["caption_status"], "text")

    def test_audio_takes_a_caption_by_hand(self) -> None:
        with TempMediaFolder() as root:
            media = write_wav(root, "voice.wav")

            response = _save(media, "A short greeting.", None)

            self.assertEqual(response.status_code, 200)
            self.assertEqual(
                (root / "voice.txt").read_text(encoding="utf-8").strip(), "A short greeting."
            )

    def test_empty_caption_clears_txt_file(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root)
            write_txt_caption(media, "Previous text.")

            response = _save(media, "   ", _revision(media))

            self.assertEqual(response.status_code, 200)
            self.assertEqual(media.with_suffix(".txt").read_text(encoding="utf-8"), "")
            self.assertEqual(response.json()["caption_status"], "empty")

    def test_returns_400_for_unsupported_extension(self) -> None:
        with TempMediaFolder() as root:
            file_path = root / "notes.md"
            file_path.write_text("not media", encoding="utf-8")

            response = _save(file_path, "Nope.", None)

            self.assertEqual(response.status_code, 400)
            self.assertEqual(response.json()["detail"], "Not a supported media file")

    def test_a_json_sidecar_is_read_and_saved_in_place(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root)
            caption = media.with_suffix(".json")
            caption.write_text("{bad", encoding="utf-8")

            loaded = client.get(f"/api/caption?path={quote(str(media))}").json()
            self.assertEqual(loaded["description"], "{bad")
            self.assertEqual(loaded["caption_extension"], ".json")

            # The JSON is the caption now, so expecting no file is a conflict.
            self.assertEqual(_save(media, '{"a": 1}', None).status_code, 409)

            response = _save(media, '{"a": 1}', loaded["caption_revision"])

            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json()["caption_extension"], ".json")
            self.assertEqual(caption.read_text(encoding="utf-8"), '{"a": 1}\n')
            self.assertFalse(media.with_suffix(".txt").exists())


class CaptionConflictTests(unittest.TestCase):
    def test_a_save_against_an_older_read_is_refused(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "sunset.png")
            caption = write_txt_caption(media, "Original.")
            base = _revision(media)

            first = _save(media, "From the first tab.", base)
            second = _save(media, "From the second tab.", base)

            self.assertEqual(first.status_code, 200)
            self.assertEqual(second.status_code, 409)
            self.assertEqual(second.json()["code"], "caption_conflict")
            self.assertEqual(caption.read_text(encoding="utf-8"), "From the first tab.\n")

    def test_an_edit_from_another_program_is_not_overwritten(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "sunset.png")
            base = _revision(media)
            caption = write_txt_caption(media, "Written by another program.")

            response = _save(media, "From the app.", base)

            self.assertEqual(response.status_code, 409)
            self.assertEqual(caption.read_text(encoding="utf-8"), "Written by another program.")

    def test_a_save_carries_the_revision_the_next_save_names(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "sunset.png")

            first = _save(media, "One.", None).json()
            second = _save(media, "Two.", first["caption_revision"])

            self.assertEqual(second.status_code, 200)
            self.assertNotEqual(second.json()["caption_revision"], first["caption_revision"])

    def test_same_stem_files_share_one_revision(self) -> None:
        with TempMediaFolder() as root:
            jpg = write_media(root, "scene.jpg")
            png = write_media(root, "scene.png")
            write_txt_caption(jpg, "Shared.")
            base = _revision(png)
            self.assertEqual(_revision(jpg), base)

            self.assertEqual(_save(jpg, "Saved through the JPG.", base).status_code, 200)

            self.assertEqual(_save(png, "Saved through the PNG.", base).status_code, 409)

    def test_the_revision_is_required(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "sunset.png")

            response = client.put(
                f"/api/caption?path={quote(str(media))}", json={"text": "No base."}
            )

            self.assertEqual(response.status_code, 422)
            self.assertFalse(media.with_suffix(".txt").exists())


class UnreadableCaptionTests(unittest.TestCase):
    def test_text_that_is_not_utf8_is_unreadable_not_empty(self) -> None:
        for name, data in (
            ("utf-16", "A caption.".encode("utf-16")),
            ("invalid utf-8", b"\xff\xfe\xfd caption"),
        ):
            with self.subTest(name), TempMediaFolder() as root:
                media = write_media(root, "sunset.png")
                media.with_suffix(".txt").write_bytes(data)

                payload = client.get(f"/api/caption?path={quote(str(media))}").json()

                self.assertEqual(payload["caption_status"], "unreadable")
                self.assertEqual(payload["caption_read_error"], "encoding")
                self.assertIsNone(payload["description"])
                self.assertIsNotNone(payload["caption_revision"])

    def test_an_autosave_that_believed_it_empty_is_refused(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "sunset.png")
            caption = media.with_suffix(".txt")
            caption.write_bytes("A caption.".encode("utf-16"))
            original = caption.read_bytes()

            response = _save(media, "Typed over it.", None)

            self.assertEqual(response.status_code, 409)
            self.assertEqual(caption.read_bytes(), original)

    def test_replacing_it_deliberately_names_its_revision(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "sunset.png")
            media.with_suffix(".txt").write_bytes("A caption.".encode("utf-16"))

            response = _save(media, "Replaced on purpose.", _revision(media))

            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json()["caption_status"], "text")

    def test_a_caption_that_cannot_be_opened_is_unreadable_and_kept(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "sunset.png")
            caption = write_txt_caption(media, "Held by another program.")
            real_read_bytes = Path.read_bytes

            def locked(path: Path) -> bytes:
                if path.suffix == ".txt":
                    raise PermissionError("locked")
                return real_read_bytes(path)

            with patch.object(Path, "read_bytes", locked):
                payload = client.get(f"/api/caption?path={quote(str(media))}").json()
                response = _save(media, "Typed over it.", None)

            self.assertEqual(payload["caption_status"], "unreadable")
            self.assertEqual(payload["caption_read_error"], "access")
            self.assertIsNone(payload["caption_revision"])
            self.assertEqual(response.status_code, 423)
            self.assertEqual(caption.read_text(encoding="utf-8"), "Held by another program.")


class CaptionBackupEndpointTests(unittest.TestCase):
    def test_reports_no_backup_when_the_folder_has_none(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "sunset.png")
            write_txt_caption(media, "Current caption.")

            response = client.get(f"/api/caption/backup?path={quote(str(media))}")

            self.assertEqual(response.status_code, 200)
            payload = response.json()
            self.assertFalse(payload["exists"])
            self.assertIsNone(payload["description"])

    def test_returns_the_backed_up_caption(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "sunset.png")
            write_txt_caption(media, "Current caption.")
            from dataforge.app.api._test_client import context

            run_backup_captions_job(root, changes=context.changes)
            write_txt_caption(media, "Edited since the backup.")

            response = client.get(f"/api/caption/backup?path={quote(str(media))}")

            self.assertEqual(response.status_code, 200)
            payload = response.json()
            self.assertTrue(payload["exists"])
            self.assertEqual(payload["description"], "Current caption.")

    def test_dates_a_backup_by_when_it_was_made_not_by_the_caption(self) -> None:
        with TempMediaFolder() as root:
            from dataforge.app.api._test_client import context

            media = write_media(root, "sunset.png")
            caption = write_txt_caption(media, "Written long ago.")
            os.utime(caption, (1_000_000_000, 1_000_000_000))
            run_backup_captions_job(root, changes=context.changes)

            payload = client.get(f"/api/caption/backup?path={quote(str(media))}").json()

            made = datetime.fromisoformat(payload["created_at"])
            self.assertLess(abs((datetime.now(UTC) - made).total_seconds()), 60)

    def test_ignores_a_backup_belonging_to_another_file(self) -> None:
        with TempMediaFolder() as root:
            from dataforge.app.api._test_client import context

            backed_up = write_media(root, "sunset.png")
            write_txt_caption(backed_up, "Sunset caption.")
            run_backup_captions_job(root, changes=context.changes)

            other = write_media(root, "harbour.png")

            response = client.get(f"/api/caption/backup?path={quote(str(other))}")

            self.assertEqual(response.status_code, 200)
            self.assertFalse(response.json()["exists"])

    def test_an_empty_backup_counts_as_a_backup(self) -> None:
        with TempMediaFolder() as root:
            from dataforge.app.api._test_client import context

            media = write_media(root, "sunset.png")
            write_txt_caption(media, "Current caption.")
            run_backup_captions_job(root, changes=context.changes)
            (root / CAPTION_BACKUP_DIR_NAME / "sunset.txt").write_text("   ", encoding="utf-8")

            response = client.get(f"/api/caption/backup?path={quote(str(media))}")

            self.assertEqual(response.status_code, 200)
            payload = response.json()
            self.assertTrue(payload["exists"])
            self.assertEqual(payload["description"], "")

    def test_summary_compare_diff_and_single_restore_routes(self) -> None:
        with TempMediaFolder() as root:
            from dataforge.app.api._test_client import context

            same = write_media(root, "same.png")
            changed = write_media(root, "changed.png")
            write_txt_caption(same, "Keep me.")
            write_txt_caption(changed, "Original caption.")

            # Before any backup: summary reports exists=False and compare returns 400.
            empty_sum = client.get(f"/api/caption/backup/summary?path={quote(str(root))}")
            self.assertEqual(empty_sum.status_code, 200)
            self.assertEqual(empty_sum.json(), {"exists": False, "total": 0, "updated_at": None})
            no_backup = client.post(f"/api/caption/backup/compare?path={quote(str(root))}", json={})
            self.assertEqual(no_backup.status_code, 400)

            run_backup_captions_job(root, changes=context.changes)
            write_txt_caption(changed, "Edited caption.")

            summary = client.get(f"/api/caption/backup/summary?path={quote(str(root))}")
            self.assertEqual(summary.status_code, 200)
            self.assertTrue(summary.json()["exists"])
            self.assertEqual(summary.json()["total"], 2)
            self.assertIsNotNone(summary.json()["updated_at"])

            compared = client.post(
                f"/api/caption/backup/compare?path={quote(str(root))}",
                json={"query": "Original"},
            )
            self.assertEqual(compared.status_code, 200)
            payload = compared.json()
            self.assertEqual(payload["changed"], 1)
            self.assertEqual(payload["unchanged"], 1)
            self.assertEqual(len(payload["items"]), 1)
            self.assertEqual(payload["items"][0]["name"], "changed.png")
            self.assertEqual(payload["items"][0]["kind"], "changed")

            diff = client.get(f"/api/caption/backup/diff?path={quote(str(changed))}")
            self.assertEqual(diff.status_code, 200)
            diff_body = diff.json()
            self.assertEqual(diff_body["current"], "Edited caption.")
            self.assertEqual(diff_body["backup"], "Original caption.")
            self.assertEqual(diff_body["current_extension"], ".txt")
            self.assertEqual(diff_body["backup_extension"], ".txt")
            self.assertTrue(diff_body["can_restore"])

            # Stale revision returns 409 caption_conflict.
            conflict = client.post(
                f"/api/caption/backup/restore?path={quote(str(changed))}",
                json={"base_revision": "stale-rev"},
            )
            self.assertEqual(conflict.status_code, 409)
            self.assertEqual(conflict.json()["code"], "caption_conflict")

            # Matching revision restores the caption and returns CaptionSaveResponse.
            restored = client.post(
                f"/api/caption/backup/restore?path={quote(str(changed))}",
                json={"base_revision": diff_body["revision"]},
            )
            self.assertEqual(restored.status_code, 200)
            self.assertEqual(restored.json()["description"], "Original caption.")

            # Missing backup on diff/restore returns 404.
            other = write_media(root, "unbacked.png")
            self.assertEqual(
                client.get(f"/api/caption/backup/diff?path={quote(str(other))}").status_code,
                404,
            )
            self.assertEqual(
                client.post(
                    f"/api/caption/backup/restore?path={quote(str(other))}",
                    json={"base_revision": None},
                ).status_code,
                404,
            )


if __name__ == "__main__":
    unittest.main()
