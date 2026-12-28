from __future__ import annotations

import json
import unittest
from functools import partial
from urllib.parse import quote

from dataforge.app.api._test_client import client, context
from dataforge.app.operation_settings import AUTOMATION_SETTINGS_KEY_PREFIX

JOB_SETTINGS_MODELS = {
    op.id: op.memory.response
    for op in context.catalog.queued_operations()
    if op.memory is not None and op.id != "comfy_run"
}
from dataforge.app.operation_settings import (
    remember_job_settings as _remember_job_settings,
)
from dataforge.app.ui_settings import UI_SETTINGS_KEY
from dataforge.library.display_settings import GALLERY_DISPLAY_SETTINGS_KEY

get_connection = context.db.get_connection
remember_job_settings = partial(_remember_job_settings, context.db)


class UiPreferencesEndpointTests(unittest.TestCase):
    def tearDown(self) -> None:
        # Reset to clean defaults for isolation.
        with get_connection() as conn:
            conn.execute("DELETE FROM preferences WHERE key = ?", (UI_SETTINGS_KEY,))
            conn.commit()

    def test_reads_documented_defaults(self) -> None:
        response = client.get("/api/preferences/ui")

        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertFalse(body["show_automation_specs"])
        self.assertTrue(body["keep_candidate_metadata"])
        self.assertFalse(body["hide_hidden_folders"])
        self.assertTrue(body["gallery_snowfall"])
        self.assertFalse(body["desktop_notifications"])
        self.assertEqual(body["desktop_notification_level"], "all")
        self.assertEqual(body["theme"], "system")
        self.assertEqual(
            body["jobs_drawer_filters"],
            {"job_types": [], "status": "all", "folder": "all"},
        )
        self.assertEqual(
            body["gallery_cards"],
            {
                "caption_lines": 3,
                "megapixels": True,
                "aspect_ratio": False,
                "list_caption_preview": True,
                "badges": "compact",
                "card_actions": ["star", "edit", "copy_caption", "move_file", "delete"],
            },
        )
        self.assertEqual(
            body["editor"],
            {
                "line_wrap": True,
                "line_numbers": False,
                "caption_spellcheck": True,
                "caption_spellcheck_language": "en-US",
                "caption_suggestions": True,
                "show_ideogram_boxes": True,
            },
        )

    def test_updates_and_remembers_all_sections(self) -> None:
        update = {
            "show_automation_specs": True,
            "keep_candidate_metadata": False,
            "hide_hidden_folders": True,
            "gallery_snowfall": False,
            "desktop_notifications": True,
            "desktop_notification_level": "errors",
            "theme": "light",
            "jobs_drawer_filters": {
                "job_types": ["auto_caption", "watermark"],
                "status": "failed",
                "folder": "current",
            },
            "gallery_cards": {
                "caption_lines": 0,
                "megapixels": False,
                "aspect_ratio": True,
                "list_caption_preview": False,
                "badges": "hidden",
                "card_actions": ["open", "rename_file"],
            },
            "editor": {
                "line_wrap": False,
                "line_numbers": True,
                "caption_spellcheck": False,
                "caption_spellcheck_language": "de",
                "caption_suggestions": False,
                "show_ideogram_boxes": False,
            },
        }

        response = client.put("/api/preferences/ui", json=update)

        self.assertEqual(response.status_code, 200)
        for body in (response.json(), client.get("/api/preferences/ui").json()):
            for key, value in update.items():
                self.assertEqual(body[key], value)

    def test_partial_update_preserves_other_fields_and_card_action_defaults(self) -> None:
        client.put("/api/preferences/ui", json={"editor": {"line_wrap": False}})
        body = client.get("/api/preferences/ui").json()
        self.assertFalse(body["editor"]["line_wrap"])
        self.assertEqual(body["gallery_cards"]["caption_lines"], 3)

        client.put("/api/preferences/ui", json={"gallery_cards": {"card_actions": []}})
        self.assertEqual(
            client.get("/api/preferences/ui").json()["gallery_cards"]["card_actions"], []
        )

        # Reset and save gallery_cards without card_actions to verify the default is filled in.
        with get_connection() as conn:
            conn.execute("DELETE FROM preferences WHERE key = ?", (UI_SETTINGS_KEY,))
            conn.commit()
        client.put("/api/preferences/ui", json={"gallery_cards": {"megapixels": False}})
        self.assertEqual(
            client.get("/api/preferences/ui").json()["gallery_cards"]["card_actions"],
            ["star", "edit", "copy_caption", "move_file", "delete"],
        )

    def test_rejects_invalid_values(self) -> None:
        client.put("/api/preferences/ui", json={"desktop_notification_level": "errors"})
        cases = (
            ("notification level", {"desktop_notification_level": "loud"}),
            ("theme", {"theme": "sepia"}),
            ("card action", {"gallery_cards": {"card_actions": ["launch"]}}),
            ("spellcheck language", {"editor": {"caption_spellcheck_language": "xx"}}),
            ("caption line count", {"gallery_cards": {"caption_lines": 9}}),
        )
        for label, payload in cases:
            with self.subTest(label):
                response = client.put("/api/preferences/ui", json=payload)

                self.assertEqual(response.status_code, 422)

        self.assertEqual(
            client.get("/api/preferences/ui").json()["desktop_notification_level"], "errors"
        )


class GalleryDisplayPreferencesEndpointTests(unittest.TestCase):
    def tearDown(self) -> None:
        with get_connection() as conn:
            conn.execute(
                "DELETE FROM preferences WHERE key = ?",
                (GALLERY_DISPLAY_SETTINGS_KEY,),
            )
            conn.commit()

    def test_reads_defaults(self) -> None:
        folder = r"C:\Photos"
        response = client.get(f"/api/preferences/gallery-display?path={quote(folder)}")

        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body["mode"], "large")
        self.assertEqual(body["sort"], "date-desc")
        self.assertTrue(body["folder_path"])

    def test_path_is_required_on_read(self) -> None:
        response = client.get("/api/preferences/gallery-display")
        self.assertEqual(response.status_code, 422)

    def test_folder_path_is_required_on_write(self) -> None:
        response = client.put("/api/preferences/gallery-display", json={"mode": "list"})
        self.assertEqual(response.status_code, 422)

    def test_unknown_mode_is_rejected(self) -> None:
        response = client.put(
            "/api/preferences/gallery-display",
            json={"mode": "mosaic", "folder_path": r"C:\Photos"},
        )
        self.assertEqual(response.status_code, 422)

    def test_mode_is_stored_per_folder(self) -> None:
        folder_a = r"C:\Photos\A"
        folder_b = r"C:\Photos\B"

        response_a = client.put(
            "/api/preferences/gallery-display",
            json={"mode": "list", "folder_path": folder_a},
        )
        self.assertEqual(response_a.status_code, 200)
        self.assertEqual(response_a.json()["mode"], "list")

        response_b = client.put(
            "/api/preferences/gallery-display",
            json={"mode": "small", "folder_path": folder_b},
        )
        self.assertEqual(response_b.json()["mode"], "small")

        read_a = client.get(f"/api/preferences/gallery-display?path={quote(folder_a)}")
        self.assertEqual(read_a.json()["mode"], "list")

        read_b = client.get(f"/api/preferences/gallery-display?path={quote(folder_b)}")
        self.assertEqual(read_b.json()["mode"], "small")

        # Unset folders keep the default.
        read_c = client.get(f"/api/preferences/gallery-display?path={quote(r'C:\Photos\C')}")
        self.assertEqual(read_c.json()["mode"], "large")

    def test_separator_style_hits_the_same_entry(self) -> None:
        client.put(
            "/api/preferences/gallery-display",
            json={"mode": "list", "folder_path": r"C:\Photos\A"},
        )

        read_back = client.get(f"/api/preferences/gallery-display?path={quote('C:/Photos/A')}")
        self.assertEqual(read_back.json()["mode"], "list")

    def test_returning_to_default_drops_the_stored_entry(self) -> None:
        folder = r"C:\Photos\A"
        cases = (
            ("mode", "list", "large", "mode_by_folder"),
            ("sort", "name-asc", "date-desc", "sort_by_folder"),
            ("file_filter", "candidates", "all", "file_filter_by_folder"),
        )
        for field, non_default, default, storage_key in cases:
            with self.subTest(field=field):
                for value in (non_default, default):
                    client.put(
                        "/api/preferences/gallery-display",
                        json={field: value, "folder_path": folder},
                    )

                read_back = client.get(f"/api/preferences/gallery-display?path={quote(folder)}")
                self.assertEqual(read_back.json()[field], default)

                with get_connection() as conn:
                    row = conn.execute(
                        "SELECT value FROM preferences WHERE key = ?",
                        (GALLERY_DISPLAY_SETTINGS_KEY,),
                    ).fetchone()

                # An absent key means the default.
                self.assertEqual(json.loads(row[0])[storage_key], {})

    def test_sort_is_stored_per_folder(self) -> None:
        output = r"C:\ComfyUI\output"
        dataset = r"C:\datasets\sample"

        client.put(
            "/api/preferences/gallery-display",
            json={"sort": "created-desc", "folder_path": output},
        )
        client.put(
            "/api/preferences/gallery-display",
            json={"sort": "name-asc", "folder_path": dataset},
        )

        def sort_of(folder: str) -> str:
            return client.get(f"/api/preferences/gallery-display?path={quote(folder)}").json()[
                "sort"
            ]

        self.assertEqual(sort_of(output), "created-desc")
        self.assertEqual(sort_of(dataset), "name-asc")
        self.assertEqual(sort_of(r"C:\datasets\other"), "date-desc")

    def test_sort_and_mode_are_saved_independently(self) -> None:
        folder = r"C:\Photos\A"
        client.put("/api/preferences/gallery-display", json={"mode": "list", "folder_path": folder})

        response = client.put(
            "/api/preferences/gallery-display", json={"sort": "size-desc", "folder_path": folder}
        )

        self.assertEqual(response.json()["mode"], "list")
        self.assertEqual(response.json()["sort"], "size-desc")

    def test_unknown_values_leave_stored_settings_alone(self) -> None:
        folder = r"C:\Photos\A"
        cases = (
            ("sort", {"sort": "name-desc"}, {"sort": "not-a-real-sort"}),
            ("file_filter", {"file_filter": "duplicates"}, {"file_filter": "not-a-real-filter"}),
            (
                "caption and media_type filters",
                {"caption_filter": "captioned", "media_type_filter": "audio"},
                {"caption_filter": "bogus", "media_type_filter": "bogus"},
            ),
        )
        for label, valid, bogus in cases:
            with self.subTest(label):
                client.put(
                    "/api/preferences/gallery-display", json={**valid, "folder_path": folder}
                )

                response = client.put(
                    "/api/preferences/gallery-display",
                    json={**bogus, "folder_path": folder},
                )

                self.assertEqual(response.status_code, 200)
                body = response.json()
                for key, expected in valid.items():
                    self.assertEqual(body[key], expected)

    def test_every_filter_axis_is_stored_per_folder(self) -> None:
        folder = r"C:\datasets\sample"
        client.put(
            "/api/preferences/gallery-display",
            json={
                "caption_filter": "uncaptioned",
                "media_type_filter": "video",
                "file_filter": "duplicates",
                "ranges": {"duration": {"min": 2, "max": 10}},
                "folder_path": folder,
            },
        )

        def view_of(folder: str) -> dict[str, object]:
            return client.get(f"/api/preferences/gallery-display?path={quote(folder)}").json()

        saved = view_of(folder)
        self.assertEqual(saved["caption_filter"], "uncaptioned")
        self.assertEqual(saved["media_type_filter"], "video")
        self.assertEqual(saved["file_filter"], "duplicates")
        self.assertEqual(
            saved["ranges"],
            {"megapixels": None, "duration": {"min": 2, "max": 10}, "caption_length": None},
        )

        other = view_of(r"C:\datasets\other")
        self.assertEqual(other["caption_filter"], "all")
        self.assertEqual(other["media_type_filter"], "all")
        self.assertEqual(
            other["ranges"], {"megapixels": None, "duration": None, "caption_length": None}
        )

    def test_saving_one_filter_keeps_the_others(self) -> None:
        folder = r"C:\Photos\A"
        client.put(
            "/api/preferences/gallery-display",
            json={"media_type_filter": "image", "folder_path": folder},
        )

        response = client.put(
            "/api/preferences/gallery-display",
            json={"caption_filter": "issue", "folder_path": folder},
        )

        self.assertEqual(response.json()["media_type_filter"], "image")
        self.assertEqual(response.json()["caption_filter"], "issue")

    def test_ranges_are_replaced_whole_and_unusable_ones_dropped(self) -> None:
        folder = r"C:\Photos\A"
        response = client.put(
            "/api/preferences/gallery-display",
            json={
                "ranges": {
                    "megapixels": {"min": None, "max": None},
                    "duration": {"min": 8, "max": 2},
                    "caption_length": {"min": 400},
                },
                "folder_path": folder,
            },
        )

        self.assertEqual(
            response.json()["ranges"],
            {"megapixels": None, "duration": None, "caption_length": {"min": 400, "max": None}},
        )

        client.put("/api/preferences/gallery-display", json={"ranges": {}, "folder_path": folder})

        with get_connection() as conn:
            row = conn.execute(
                "SELECT value FROM preferences WHERE key = ?",
                (GALLERY_DISPLAY_SETTINGS_KEY,),
            ).fetchone()

        self.assertEqual(json.loads(row[0])["ranges_by_folder"], {})


class AutomationPreferencesEndpointTests(unittest.TestCase):
    def tearDown(self) -> None:
        with get_connection() as conn:
            conn.execute(
                "DELETE FROM preferences WHERE key LIKE ?",
                (f"{AUTOMATION_SETTINGS_KEY_PREFIX}.%",),
            )
            conn.commit()

    def test_path_is_required_on_read(self) -> None:
        self.assertEqual(client.get("/api/preferences/automation").status_code, 422)

    def test_read_returns_a_block_for_every_job_with_a_dialog(self) -> None:
        response = client.get(f"/api/preferences/automation?path={quote(r'C:\Photos')}")

        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(
            set(body) - {"folder_path"},
            set(JOB_SETTINGS_MODELS) | {"comfy_run"},
        )
        self.assertTrue(body["folder_path"])


class RememberedDataEndpointTests(unittest.TestCase):
    def tearDown(self) -> None:
        with get_connection() as conn:
            conn.execute(
                "DELETE FROM preferences WHERE key LIKE ? OR key = ?",
                (f"{AUTOMATION_SETTINGS_KEY_PREFIX}.%", GALLERY_DISPLAY_SETTINGS_KEY),
            )
            conn.commit()

    def _remember_two_folders(self) -> None:
        watermark = JOB_SETTINGS_MODELS["watermark"].model_validate({"text": "sample"})
        for folder in (r"C:\datasets\sample", r"C:\datasets\sample_train_v1"):
            remember_job_settings("watermark", watermark, folder_path=folder)
            client.put(
                "/api/preferences/gallery-display", json={"mode": "list", "folder_path": folder}
            )

    def test_counts_the_folders_each_kind_remembers(self) -> None:
        self._remember_two_folders()

        body = client.get("/api/preferences/remembered").json()

        self.assertEqual(body, {"job_option_folders": 2, "display_mode_folders": 2})

    def test_a_folder_with_only_a_remembered_sort_counts_once(self) -> None:
        self._remember_two_folders()
        client.put(
            "/api/preferences/gallery-display",
            json={"sort": "name-asc", "folder_path": r"C:\datasets\sample"},
        )
        client.put(
            "/api/preferences/gallery-display",
            json={"sort": "name-asc", "folder_path": r"C:\datasets\third"},
        )

        body = client.get("/api/preferences/remembered").json()

        self.assertEqual(body["display_mode_folders"], 3)

        cleared = client.delete("/api/preferences/remembered/display-modes").json()
        self.assertEqual(cleared["display_mode_folders"], 0)
        read_back = client.get(
            f"/api/preferences/gallery-display?path={quote(r'C:\datasets\third')}"
        ).json()
        self.assertEqual(read_back["sort"], "date-desc")

    def test_a_folder_with_only_a_remembered_file_filter_counts_and_is_forgotten(self) -> None:
        folder = r"C:\datasets\third"
        client.put(
            "/api/preferences/gallery-display",
            json={"file_filter": "quality", "folder_path": folder},
        )

        self.assertEqual(
            client.get("/api/preferences/remembered").json()["display_mode_folders"], 1
        )

        client.delete("/api/preferences/remembered/display-modes")
        read_back = client.get(f"/api/preferences/gallery-display?path={quote(folder)}").json()
        self.assertEqual(read_back["file_filter"], "all")

    def test_a_folder_with_only_remembered_ranges_counts(self) -> None:
        client.put(
            "/api/preferences/gallery-display",
            json={"ranges": {"megapixels": {"min": 1}}, "folder_path": r"C:\datasets\third"},
        )

        self.assertEqual(
            client.get("/api/preferences/remembered").json()["display_mode_folders"], 1
        )

    def test_forgetting_job_options_keeps_the_latest_choices(self) -> None:
        self._remember_two_folders()

        body = client.delete("/api/preferences/remembered/job-options").json()

        self.assertEqual(body, {"job_option_folders": 0, "display_mode_folders": 2})
        fresh = client.get(f"/api/preferences/automation?path={quote(r'C:\Photos')}").json()
        self.assertEqual(fresh["watermark"]["text"], "sample")

    def test_forgetting_display_modes_returns_folders_to_the_default(self) -> None:
        self._remember_two_folders()

        body = client.delete("/api/preferences/remembered/display-modes").json()

        self.assertEqual(body, {"job_option_folders": 2, "display_mode_folders": 0})
        mode = client.get(
            f"/api/preferences/gallery-display?path={quote(r'C:\datasets\sample')}"
        ).json()["mode"]
        self.assertEqual(mode, "large")
