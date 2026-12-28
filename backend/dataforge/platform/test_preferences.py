from __future__ import annotations

import json
import unittest

from testing_fixtures import create_test_db, isolate_test_database

isolate_test_database()

from pydantic import BaseModel, Field

from dataforge.platform.preferences import FolderScopedPreference, JsonPreference

TEST_KEY = "test_preferences_settings"
_DB = create_test_db()


class Sample(BaseModel):
    name: str = ""
    size: int = Field(1, ge=1)
    flag: bool = False


def _clear() -> None:
    with _DB.get_connection() as conn:
        conn.execute("DELETE FROM preferences WHERE key = ?", (TEST_KEY,))
        conn.commit()


class JsonPreferenceTests(unittest.TestCase):
    def setUp(self) -> None:
        _clear()

    def tearDown(self) -> None:
        _clear()

    def test_a_missing_row_reads_as_the_defaults(self) -> None:
        self.assertEqual(JsonPreference(TEST_KEY, Sample).get(_DB), Sample())

    def test_an_unparseable_row_reads_as_the_defaults(self) -> None:
        for raw in ("not json at all", "[1, 2, 3]", '"a string"'):
            with self.subTest(raw=raw):
                _DB.set_preference(TEST_KEY, raw)

                self.assertEqual(JsonPreference(TEST_KEY, Sample).get(_DB), Sample())

    def test_a_row_the_model_rejects_reads_as_the_defaults(self) -> None:
        for raw in (
            '{"name": "dropped", "size": "not a number"}',
            '{"name": "dropped", "size": -1}',
        ):
            with self.subTest(raw=raw):
                _DB.set_preference(TEST_KEY, raw)

                self.assertEqual(JsonPreference(TEST_KEY, Sample).get(_DB), Sample())

    def test_a_saved_value_survives_a_read_back(self) -> None:
        store: JsonPreference[Sample] = JsonPreference(TEST_KEY, Sample)
        store.save(_DB, Sample(name="kept", size=9, flag=True))

        self.assertEqual(store.get(_DB), Sample(name="kept", size=9, flag=True))


class FolderScopedPreferenceTests(unittest.TestCase):
    def setUp(self) -> None:
        _clear()
        self.store: FolderScopedPreference[Sample] = FolderScopedPreference(TEST_KEY, Sample)

    def tearDown(self) -> None:
        _clear()

    def test_an_unsaved_folder_reads_as_the_defaults(self) -> None:
        self.assertEqual(self.store.get(_DB, r"C:\Photos"), Sample())

    def test_a_saved_folder_survives_a_read_back(self) -> None:
        self.store.save(_DB, r"C:\Photos", Sample(name="lake", size=4, flag=True))

        self.assertEqual(self.store.get(_DB, r"C:\Photos"), Sample(name="lake", size=4, flag=True))

    def test_a_folder_with_no_save_reads_the_most_recent_one(self) -> None:
        self.store.save(_DB, r"C:\Photos", Sample(name="lake", size=4))

        # A folder never run in starts from the last choices, not stock defaults.
        self.assertEqual(self.store.get(_DB, r"C:\Renders"), Sample(name="lake", size=4))

    def test_saving_one_folder_leaves_the_others_alone(self) -> None:
        self.store.save(_DB, r"C:\Photos", Sample(name="lake"))
        self.store.save(_DB, r"C:\Renders", Sample(name="city"))

        self.assertEqual(self.store.get(_DB, r"C:\Photos").name, "lake")
        self.assertEqual(self.store.get(_DB, r"C:\Renders").name, "city")

    def test_the_newest_save_becomes_the_fallback(self) -> None:
        self.store.save(_DB, r"C:\Photos", Sample(name="lake"))
        self.store.save(_DB, r"C:\Renders", Sample(name="city"))

        self.assertEqual(self.store.latest(_DB).name, "city")
        self.assertEqual(self.store.get(_DB, r"C:\Untouched").name, "city")

    def test_a_corrupt_folder_entry_costs_only_that_folder(self) -> None:
        _DB.set_preference(
            TEST_KEY,
            '{"latest": {"name": "fallback"},'
            ' "by_folder": {"A": {"name": "good"}, "B": {"name": 17, "size": 3}}}',
        )

        self.assertEqual(self.store.get(_DB, "A").name, "good")
        self.assertEqual(self.store.latest(_DB).name, "fallback")
        self.assertEqual(self.store.get(_DB, "B"), Sample())

    def test_an_unusable_envelope_reads_as_the_defaults(self) -> None:
        _DB.set_preference(TEST_KEY, '{"by_folder": "not a map"}')

        self.assertEqual(self.store.get(_DB, r"C:\Photos"), Sample())

    def test_unknown_stored_keys_are_ignored(self) -> None:
        _DB.set_preference(TEST_KEY, '{"by_folder": {"A": {"name": "kept", "gone": 1}}}')

        self.assertEqual(self.store.get(_DB, "A"), Sample(name="kept"))

    def test_json_preference_isolates_corrupt_list_item(self) -> None:
        from dataforge.modules.captions.wire import SavedSnippet, SavedSnippetsResponse

        pref = JsonPreference(
            "test_snippets_isolation",
            SavedSnippetsResponse,
            list_field=("snippets", SavedSnippet),
        )
        _DB.set_preference(
            pref.key,
            json.dumps(
                {
                    "snippets": [
                        {"name": "Good", "text": "keep me"},
                        {"name": "", "text": "invalid empty name"},
                    ]
                }
            ),
        )
        loaded = pref.get(_DB)
        self.assertEqual([s.name for s in loaded.snippets], ["Good"])


if __name__ == "__main__":
    unittest.main()
