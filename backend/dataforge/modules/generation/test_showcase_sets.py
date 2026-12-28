from __future__ import annotations

import unittest
from unittest.mock import patch

from pydantic import ValidationError

from dataforge.app.api._test_client import client
from dataforge.modules.generation import showcase_sets
from dataforge.modules.generation.showcase_sets import (
    SHOWCASE_SETS_KEY,
    TooManyShowcaseSetsError,
    delete_showcase_set,
    list_showcase_sets,
    save_showcase_set,
)
from dataforge.modules.generation.wire import (
    ComfyPresetSettings,
    ComfyShowcaseItem,
    ComfyShowcaseLora,
    ComfyShowcaseSet,
)
from testing_fixtures import get_test_context


def _set(name: str, prompt: str = "a beach") -> ComfyShowcaseSet:
    return ComfyShowcaseSet.model_validate(
        {"name": name, "preset": "t2i", "items": [{"prompt_text": prompt}]}
    )


def _db():
    return get_test_context().db


def _names() -> list[str]:
    return [saved.name for saved in list_showcase_sets(_db()).sets]


def _clear() -> None:
    with _db().get_connection() as conn:
        conn.execute("DELETE FROM preferences WHERE key = ?", (SHOWCASE_SETS_KEY,))
        conn.commit()


class ShowcaseSetStoreTests(unittest.TestCase):
    def tearDown(self) -> None:
        _clear()

    def test_sets_are_sorted_ignoring_case_and_keep_their_items(self) -> None:
        save_showcase_set(_db(), _set("portraits"))
        save_showcase_set(_db(), _set("Beaches", "sand"))

        self.assertEqual(_names(), ["Beaches", "portraits"])
        self.assertEqual(list_showcase_sets(_db()).sets[0].items[0].prompt_text, "sand")

    def test_same_name_ignoring_case_replaces(self) -> None:
        save_showcase_set(_db(), _set("Portraits", "one"))
        save_showcase_set(_db(), _set("portraits", "two"))

        [saved] = list_showcase_sets(_db()).sets
        self.assertEqual((saved.name, saved.items[0].prompt_text), ("portraits", "two"))

    def test_the_limit_refuses_a_new_name_but_allows_replacing(self) -> None:
        with patch.object(showcase_sets, "MAX_SHOWCASE_SETS", 1):
            save_showcase_set(_db(), _set("one"))
            save_showcase_set(_db(), _set("ONE"))
            with self.assertRaises(TooManyShowcaseSetsError):
                save_showcase_set(_db(), _set("two"))

        self.assertEqual(_names(), ["ONE"])

    def test_delete_matches_ignoring_case_and_tolerates_missing(self) -> None:
        save_showcase_set(_db(), _set("Portraits"))

        delete_showcase_set(_db(), " portraits ")
        delete_showcase_set(_db(), "missing")

        self.assertEqual(_names(), [])


class ShowcaseSetEndpointTests(unittest.TestCase):
    def tearDown(self) -> None:
        _clear()

    def _put(self, name: str):
        body = {**_set("any").model_dump(), "name": name}
        return client.put("/api/automation/comfy-showcase/sets", json=body)

    def test_saving_lists_and_deleting_round_trip(self) -> None:
        self.assertEqual(self._put("Portraits").status_code, 200)
        listed = client.get("/api/automation/comfy-showcase/sets").json()
        self.assertEqual([saved["name"] for saved in listed["sets"]], ["Portraits"])

        deleted = client.delete("/api/automation/comfy-showcase/sets?name=portraits")
        self.assertEqual(deleted.json(), {"sets": []})

    def test_too_many_sets_is_a_422(self) -> None:
        with patch.object(showcase_sets, "MAX_SHOWCASE_SETS", 0):
            response = self._put("Portraits")

        self.assertEqual(response.status_code, 422)
        self.assertIn("Delete one first", response.text)

    def test_a_blank_name_is_refused(self) -> None:
        self.assertEqual(self._put("  ").status_code, 422)

    def test_non_finite_floats_are_refused_with_422_and_preserve_saved_sets(self) -> None:
        for bad in (float("nan"), float("inf"), float("-inf")):
            with self.subTest(bad=bad):
                with self.assertRaises(ValidationError):
                    ComfyPresetSettings(inputs={"cfg": bad})
                with self.assertRaises(ValidationError):
                    ComfyShowcaseLora(name="lora.safetensors", strength=bad)
                with self.assertRaises(ValidationError):
                    ComfyShowcaseSet(
                        name="Bad",
                        preset="demo",
                        items=[ComfyShowcaseItem(inputs={"cfg": bad})],
                    )

        save_showcase_set(_db(), _set("ValidSet"))
        response = client.put(
            "/api/automation/comfy-showcase/sets",
            content='{"name":"Bad","preset":"demo","items":[{"inputs":{"cfg":NaN}}]}',
            headers={"Content-Type": "application/json"},
        )
        self.assertEqual(response.status_code, 422)
        self.assertIn("ValidSet", [s.name for s in list_showcase_sets(_db()).sets])


if __name__ == "__main__":
    unittest.main()
