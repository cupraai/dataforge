import os
import unittest
from pathlib import Path, PureWindowsPath
from unittest import mock

from dataforge.platform.files.paths import (
    is_plain_filename,
    is_unc_path,
    is_windows_reserved_name,
    remap_to_drive,
    resolve_path,
)

SHARE = PureWindowsPath("\\\\server\\share")


class RemapToDriveTests(unittest.TestCase):
    def test_spells_a_network_target_under_its_drive_letter(self) -> None:
        self.assertEqual(
            remap_to_drive(SHARE / "Photos" / "Album", "z:", SHARE),
            PureWindowsPath("Z:\\Photos\\Album"),
        )

    def test_maps_the_target_itself_to_the_drive_root(self) -> None:
        self.assertEqual(remap_to_drive(SHARE, "Z:", SHARE), PureWindowsPath("Z:\\"))

    def test_spells_a_subst_target_under_its_drive_letter(self) -> None:
        target = PureWindowsPath("C:\\Data\\Mounted")
        self.assertEqual(
            remap_to_drive(PureWindowsPath("c:\\data\\mounted\\Photos"), "Q:", target),
            PureWindowsPath("Q:\\Photos"),
        )

    def test_leaves_a_path_outside_the_target_alone(self) -> None:
        # A link inside the drive that leads elsewhere must not be dressed up as on the drive.
        self.assertIsNone(remap_to_drive(PureWindowsPath("C:\\Elsewhere\\Photos"), "Z:", SHARE))


@unittest.skipUnless(os.name == "nt", "Windows drive letters only")
class ResolvePathTests(unittest.TestCase):
    def fake_resolve(self, mapping: dict[str, str]):
        real_resolve = Path.resolve

        def resolve(path: Path, strict: bool = False) -> Path:
            text = str(path)
            for drive, target in mapping.items():
                if text.upper().startswith(drive):
                    return Path(os.path.normpath(target + text[len(drive) :]))
            return real_resolve(path, strict)

        return mock.patch.object(Path, "resolve", autospec=True, side_effect=resolve)

    def test_keeps_a_mapped_drive_letter(self) -> None:
        with self.fake_resolve({"Z:\\": "\\\\server\\share\\"}):
            self.assertEqual(resolve_path(Path("Z:\\Photos\\..\\Album")), Path("Z:\\Album"))

    def test_keeps_a_subst_drive_root(self) -> None:
        with self.fake_resolve({"Q:\\": "C:\\Data\\Mounted\\"}):
            self.assertEqual(resolve_path(Path("q:\\")), Path("Q:\\"))

    def test_resolves_a_local_drive_as_before(self) -> None:
        here = Path.cwd()
        self.assertEqual(resolve_path(here / "sub" / ".."), here.resolve())


class PathSafetyHelperTests(unittest.TestCase):
    def test_is_unc_path_detects_backslash_and_slash_shares(self) -> None:
        self.assertTrue(is_unc_path(r"\\server\share\file.png"))
        self.assertTrue(is_unc_path("//server/share/file.png"))
        self.assertFalse(is_unc_path(r"C:\folder\file.png"))
        self.assertFalse(is_unc_path("/mnt/nas/file.png"))

    def test_is_windows_reserved_name_checks_stem_and_trailing_spaces(self) -> None:
        for reserved in ("CON", "con.txt", "NUL .png", "COM1.json", "lpt9"):
            with self.subTest(name=reserved):
                self.assertTrue(is_windows_reserved_name(reserved))
        for safe in ("concept.png", "null.txt", "com10.json"):
            with self.subTest(name=safe):
                self.assertFalse(is_windows_reserved_name(safe))

    def test_is_plain_filename_allows_simple_names_and_rejects_escapes(self) -> None:
        self.assertTrue(is_plain_filename("clip_01.mp4"))
        for bad in (
            "",
            ".",
            "..",
            "../clip.mp4",
            r"sub\clip.mp4",
            "C:clip.mp4",
            "clip\x00.mp4",
            "CON.mp4",
        ):
            with self.subTest(name=bad):
                self.assertFalse(is_plain_filename(bad))


if __name__ == "__main__":
    unittest.main()
