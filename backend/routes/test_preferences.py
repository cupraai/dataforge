from __future__ import annotations

import json
import unittest
from urllib.parse import quote

from automation_settings import (
    AUTOMATION_SETTINGS_KEY_PREFIX,
    JOB_SETTINGS_MODELS,
    remember_job_settings,
)
from db import get_connection
from gallery_display_settings import GALLERY_DISPLAY_SETTINGS_KEY
from routes._test_client import client
from ui_settings import UI_SETTINGS_KEY


class UiPreferencesEndpointTests(unittest.TestCase):
    def tearDown(self) -> None:
        # Reset to clean defaults for isolation.
        with get_connection() as conn:
            conn.execute("DELETE FROM preferences WHERE key = ?", (UI_SETTINGS_KEY,))
            conn.commit()

    def test_read_default_automation_specs_visibility(self) -> None:
        response = client.get("/api/preferences/ui")

        self.assertEqual(response.status_code, 200)
        self.assertFalse(response.json()["show_automation_specs"])

    def test_update_automation_specs_visibility(self) -> None:
        response = client.put("/api/preferences/ui", json={"show_automation_specs": True})

        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json()["show_automation_specs"])

        read_back = client.get("/api/preferences/ui")
        self.assertTrue(read_back.json()["show_automation_specs"])

    def test_candidate_metadata_is_kept_by_default_and_remembered(self) -> None:
        self.assertTrue(client.get("/api/preferences/ui").json()["keep_candidate_metadata"])

        client.put("/api/preferences/ui", json={"keep_candidate_metadata": False})

        read_back = client.get("/api/preferences/ui").json()
        self.assertFalse(read_back["keep_candidate_metadata"])

    def test_hidden_folders_are_listed_by_default_and_the_choice_is_remembered(self) -> None:
        self.assertFalse(client.get("/api/preferences/ui").json()["hide_hidden_folders"])

        client.put("/api/preferences/ui", json={"hide_hidden_folders": True})

        self.assertTrue(client.get("/api/preferences/ui").json()["hide_hidden_folders"])

    def test_desktop_notifications_are_off_by_default_and_the_choice_is_remembered(self) -> None:
        self.assertFalse(client.get("/api/preferences/ui").json()["desktop_notifications"])

        client.put("/api/preferences/ui", json={"desktop_notifications": True})

        self.assertTrue(client.get("/api/preferences/ui").json()["desktop_notifications"])

    def test_desktop_notifications_cover_everything_until_narrowed(self) -> None:
        def level() -> str:
            return client.get("/api/preferences/ui").json()["desktop_notification_level"]

        self.assertEqual(level(), "all")

        client.put("/api/preferences/ui", json={"desktop_notification_level": "errors"})
        self.assertEqual(level(), "errors")

        refused = client.put("/api/preferences/ui", json={"desktop_notification_level": "loud"})
        self.assertEqual(refused.status_code, 422)
        self.assertEqual(level(), "errors")

    def test_the_theme_follows_the_system_by_default(self) -> None:
        self.assertEqual(client.get("/api/preferences/ui").json()["theme"], "system")

    def test_update_theme(self) -> None:
        response = client.put("/api/preferences/ui", json={"theme": "light"})

        self.assertEqual(response.json()["theme"], "light")
        self.assertEqual(client.get("/api/preferences/ui").json()["theme"], "light")

    def test_an_unknown_theme_is_refused(self) -> None:
        response = client.put("/api/preferences/ui", json={"theme": "sepia"})

        self.assertEqual(response.status_code, 422)

    def test_the_jobs_drawer_shows_everything_by_default(self) -> None:
        self.assertEqual(
            client.get("/api/preferences/ui").json()["jobs_drawer_filters"],
            {"job_types": [], "status": "all", "folder": "all"},
        )

    def test_update_jobs_drawer_filters(self) -> None:
        filters = {
            "job_types": ["auto_caption", "watermark"],
            "status": "failed",
            "folder": "current",
        }

        client.put("/api/preferences/ui", json={"jobs_drawer_filters": filters})

        read_back = client.get("/api/preferences/ui").json()
        self.assertEqual(read_back["jobs_drawer_filters"], filters)

    def test_gallery_cards_default_to_captions_and_file_facts_without_list_preview(self) -> None:
        self.assertEqual(
            client.get("/api/preferences/ui").json()["gallery_cards"],
            {
                "small_caption_lines": 2,
                "large_caption_lines": 4,
                "megapixels": True,
                "large_aspect_ratio": True,
                "list_caption_preview": False,
                "badges": "full",
                "card_actions": ["star", "open", "copy_caption", "delete"],
            },
        )

    def test_update_gallery_cards(self) -> None:
        cards = {
            "small_caption_lines": 0,
            "large_caption_lines": 6,
            "megapixels": False,
            "large_aspect_ratio": False,
            "list_caption_preview": True,
            "badges": "hidden",
            "card_actions": ["open", "rename_file"],
        }

        client.put("/api/preferences/ui", json={"gallery_cards": cards})

        self.assertEqual(client.get("/api/preferences/ui").json()["gallery_cards"], cards)

    def test_an_empty_card_action_list_stays_empty(self) -> None:
        client.put("/api/preferences/ui", json={"gallery_cards": {"card_actions": []}})

        read_back = client.get("/api/preferences/ui").json()["gallery_cards"]
        self.assertEqual(read_back["card_actions"], [])

    def test_gallery_cards_saved_without_card_actions_get_the_default(self) -> None:
        client.put("/api/preferences/ui", json={"gallery_cards": {"megapixels": False}})

        read_back = client.get("/api/preferences/ui").json()["gallery_cards"]
        self.assertEqual(read_back["card_actions"], ["star", "open", "copy_caption", "delete"])

    def test_an_unknown_card_action_is_refused(self) -> None:
        response = client.put(
            "/api/preferences/ui", json={"gallery_cards": {"card_actions": ["launch"]}}
        )

        self.assertEqual(response.status_code, 422)

    def test_editor_defaults_to_wrapped_numbered_lines_with_spelling_and_suggestions(
        self,
    ) -> None:
        self.assertEqual(
            client.get("/api/preferences/ui").json()["editor"],
            {
                "line_wrap": True,
                "line_numbers": True,
                "caption_spellcheck": True,
                "caption_spellcheck_language": "en-US",
                "caption_suggestions": True,
                "show_ideogram_boxes": True,
            },
        )

    def test_update_editor(self) -> None:
        editor = {
            "line_wrap": False,
            "line_numbers": False,
            "caption_spellcheck": False,
            "caption_spellcheck_language": "de",
            "caption_suggestions": False,
            "show_ideogram_boxes": False,
        }

        client.put("/api/preferences/ui", json={"editor": editor})

        read_back = client.get("/api/preferences/ui").json()
        self.assertEqual(read_back["editor"], editor)
        self.assertEqual(read_back["gallery_cards"]["small_caption_lines"], 2)

    def test_an_unknown_spellcheck_language_is_refused(self) -> None:
        response = client.put(
            "/api/preferences/ui", json={"editor": {"caption_spellcheck_language": "xx"}}
        )

        self.assertEqual(response.status_code, 422)

    def test_a_caption_line_count_outside_the_options_is_refused(self) -> None:
        response = client.put(
            "/api/preferences/ui", json={"gallery_cards": {"large_caption_lines": 3}}
        )

        self.assertEqual(response.status_code, 422)


class GalleryDisplayPreferencesEndpointTests(unittest.TestCase):
    def tearDown(self) -> None:
        with get_connection() as conn:
            conn.execute(
                "DELETE FROM preferences WHERE key = ?",
                (GALLERY_DISPLAY_SETTINGS_KEY,),
            )
            conn.commit()

    def test_read_default_mode(self) -> None:
        folder = r"C:\Photos"
        response = client.get(f"/api/preferences/gallery-display?path={quote(folder)}")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["mode"], "large")
        self.assertTrue(response.json()["folder_path"])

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
        client.put(
            "/api/preferences/gallery-display",
            json={"mode": "list", "folder_path": folder},
        )
        client.put(
            "/api/preferences/gallery-display",
            json={"mode": "large", "folder_path": folder},
        )

        read_back = client.get(f"/api/preferences/gallery-display?path={quote(folder)}")
        self.assertEqual(read_back.json()["mode"], "large")

        with get_connection() as conn:
            row = conn.execute(
                "SELECT value FROM preferences WHERE key = ?",
                (GALLERY_DISPLAY_SETTINGS_KEY,),
            ).fetchone()

        # An absent key means the default.
        stored = json.loads(row[0])
        self.assertEqual(stored["mode_by_folder"], {})

    def test_sort_defaults_to_newest_first(self) -> None:
        response = client.get(f"/api/preferences/gallery-display?path={quote(r'C:\Photos')}")

        self.assertEqual(response.json()["sort"], "date-desc")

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

    def test_an_unknown_sort_leaves_the_folders_sort_alone(self) -> None:
        folder = r"C:\Photos\A"
        client.put(
            "/api/preferences/gallery-display", json={"sort": "name-desc", "folder_path": folder}
        )

        response = client.put(
            "/api/preferences/gallery-display",
            json={"sort": "not-a-real-sort", "folder_path": folder},
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["sort"], "name-desc")

    def test_the_default_sort_is_not_stored(self) -> None:
        folder = r"C:\Photos\A"
        client.put(
            "/api/preferences/gallery-display", json={"sort": "name-asc", "folder_path": folder}
        )
        client.put(
            "/api/preferences/gallery-display", json={"sort": "date-desc", "folder_path": folder}
        )

        with get_connection() as conn:
            row = conn.execute(
                "SELECT value FROM preferences WHERE key = ?",
                (GALLERY_DISPLAY_SETTINGS_KEY,),
            ).fetchone()

        self.assertEqual(json.loads(row[0])["sort_by_folder"], {})

    def test_file_filter_is_stored_per_folder(self) -> None:
        folder = r"C:\datasets\sample"
        client.put(
            "/api/preferences/gallery-display", json={"sort": "name-asc", "folder_path": folder}
        )

        response = client.put(
            "/api/preferences/gallery-display",
            json={"file_filter": "not-edited", "folder_path": folder},
        )

        self.assertEqual(response.json()["file_filter"], "not-edited")
        self.assertEqual(response.json()["sort"], "name-asc")

        def file_filter_of(folder: str) -> str:
            return client.get(f"/api/preferences/gallery-display?path={quote(folder)}").json()[
                "file_filter"
            ]

        self.assertEqual(file_filter_of(folder), "not-edited")
        self.assertEqual(file_filter_of(r"C:\datasets\other"), "all")

    def test_an_unknown_file_filter_leaves_the_folders_filter_alone(self) -> None:
        folder = r"C:\Photos\A"
        client.put(
            "/api/preferences/gallery-display",
            json={"file_filter": "duplicates", "folder_path": folder},
        )

        response = client.put(
            "/api/preferences/gallery-display",
            json={"file_filter": "not-a-real-filter", "folder_path": folder},
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["file_filter"], "duplicates")

    def test_the_default_file_filter_is_not_stored(self) -> None:
        folder = r"C:\Photos\A"
        for file_filter in ("candidates", "all"):
            client.put(
                "/api/preferences/gallery-display",
                json={"file_filter": file_filter, "folder_path": folder},
            )

        with get_connection() as conn:
            row = conn.execute(
                "SELECT value FROM preferences WHERE key = ?",
                (GALLERY_DISPLAY_SETTINGS_KEY,),
            ).fetchone()

        self.assertEqual(json.loads(row[0])["file_filter_by_folder"], {})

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

    def test_an_unknown_caption_or_media_type_filter_is_ignored(self) -> None:
        folder = r"C:\Photos\A"
        client.put(
            "/api/preferences/gallery-display",
            json={
                "caption_filter": "captioned",
                "media_type_filter": "audio",
                "folder_path": folder,
            },
        )

        response = client.put(
            "/api/preferences/gallery-display",
            json={"caption_filter": "bogus", "media_type_filter": "bogus", "folder_path": folder},
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["caption_filter"], "captioned")
        self.assertEqual(response.json()["media_type_filter"], "audio")

    def test_ui_settings_no_longer_carry_a_sort(self) -> None:
        self.assertNotIn("sort", client.get("/api/preferences/ui").json())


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

    def test_read_returns_the_documented_defaults(self) -> None:
        body = client.get(f"/api/preferences/automation?path={quote(r'C:\Photos')}").json()

        for job_type in ("auto_caption", "verify_captions", "edit_captions"):
            self.assertEqual(body[job_type]["thinking"], "max")
        self.assertEqual(body["find_duplicates"]["threshold"], "near")
        self.assertEqual(
            body["watermark"],
            {
                "text_enabled": True,
                "text": "",
                "size": "medium",
                "opacity": 50,
                "position": "bottom_right",
                "image_enabled": False,
                "image_size": "medium",
                "image_opacity": 100,
                "image_position": "top_right",
                "strip_metadata": False,
            },
        )

    def test_there_is_no_write_endpoint(self) -> None:
        # Stored by the job-start routes.
        response = client.put("/api/preferences/automation", json={})

        self.assertEqual(response.status_code, 405)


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
