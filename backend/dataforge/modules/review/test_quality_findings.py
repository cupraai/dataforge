from __future__ import annotations

from testing_fixtures import isolate_test_database

isolate_test_database()

import json
import os
import unittest

from dataforge.modules.review.quality_findings import (
    current_quality_findings,
    quality_file_path,
    save_quality_findings,
)
from dataforge.modules.review.wire import QualityFinding
from testing_fixtures import TempMediaFolder, get_test_context, write_media

SOFT = QualityFinding(check="soft", severity="warning", message="Soft at training size.")


def findings_for(media_path):
    sidecar = quality_file_path(media_path)
    sidecar_stat, media_stat = sidecar.stat(), media_path.stat()
    return current_quality_findings(
        sidecar,
        sidecar_stat.st_mtime_ns,
        sidecar_stat.st_size,
        media_stat.st_mtime_ns,
        media_stat.st_size,
    )


def save_for(media_path, findings):
    stat = media_path.stat()
    save_quality_findings(
        media_path,
        findings,
        size=stat.st_size,
        mtime_ns=stat.st_mtime_ns,
        changes=get_test_context().changes,
    )


class QualityFindingsTests(unittest.TestCase):
    def test_findings_round_trip_beside_the_whole_filename(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")

            save_for(media, [SOFT])

            self.assertEqual(quality_file_path(media).name, "photo.png.quality.json")
            self.assertEqual(findings_for(media), [SOFT])

    def test_a_changed_file_has_no_findings(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")
            save_for(media, [SOFT])

            stat = media.stat()
            os.utime(media, ns=(stat.st_atime_ns, stat.st_mtime_ns + 1_000_000_000))

            self.assertEqual(findings_for(media), [])

    def test_a_record_without_a_stat_applies_to_any_version(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")
            quality_file_path(media).write_text(
                json.dumps({"findings": [SOFT.model_dump(mode="json")]}), encoding="utf-8"
            )
            stat = media.stat()
            os.utime(media, ns=(stat.st_atime_ns, stat.st_mtime_ns + 1_000_000_000))

            self.assertEqual(findings_for(media), [SOFT])

    def test_no_findings_removes_the_sidecar(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")
            save_for(media, [SOFT])

            save_for(media, [])

            self.assertFalse(quality_file_path(media).exists())

    def test_an_unknown_kind_is_dropped_alone(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")
            stat = media.stat()
            payload = {
                "checked": {"size": stat.st_size, "mtime_ns": stat.st_mtime_ns},
                "findings": [
                    {"check": "retired", "severity": "warning", "message": "Gone."},
                    SOFT.model_dump(),
                ],
            }
            # A BOM, as Notepad saves it.
            quality_file_path(media).write_bytes(b"\xef\xbb\xbf" + json.dumps(payload).encode())

            self.assertEqual(findings_for(media), [SOFT])

    def test_a_malformed_sidecar_reads_as_none(self) -> None:
        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")
            quality_file_path(media).write_text("{not json", encoding="utf-8")

            self.assertEqual(findings_for(media), [])

    def test_refuses_busy_sidecar_and_closes_changes_row(self) -> None:
        from dataforge.assets.claims import MediaBusyError
        from testing_fixtures import claimed_elsewhere

        with TempMediaFolder() as root:
            media = write_media(root, "photo.png")
            sidecar = quality_file_path(media)
            with claimed_elsewhere(sidecar, activity="move"), self.assertRaises(MediaBusyError):
                save_for(media, [SOFT])

            save_for(media, [SOFT])
            self.assertEqual(get_test_context().changes.list_rows(folder=media.parent), [])


if __name__ == "__main__":
    unittest.main()
