# SPDX-License-Identifier: MIT
import json
import re
import unittest
from pathlib import Path

from scripts import render_release_notes

REPO_ROOT = Path(__file__).resolve().parents[1]
NOTES_PATH = REPO_ROOT / "gemini-desktop-bin" / "release-notes.json"
PKGBUILD_PATH = REPO_ROOT / "gemini-desktop-bin" / "PKGBUILD"
VALID_TABS = {"general", "privacy", "tasks", "userscripts", "about"}
REQUIRED_LOCALES = ("zh_CN", "zh_TW", "en")


class ReleaseNotesTest(unittest.TestCase):
    def setUp(self):
        self.data = json.loads(NOTES_PATH.read_text(encoding="utf-8"))

    def test_schema_and_current_pkgbuild_present(self):
        self.assertEqual(self.data.get("schemaVersion"), 1)
        releases = self.data.get("releases")
        self.assertIsInstance(releases, list)
        self.assertGreater(len(releases), 0)

        pkgbuild = PKGBUILD_PATH.read_text(encoding="utf-8")
        pkgver = re.search(r"^pkgver=(.+)$", pkgbuild, re.MULTILINE)[1].strip()
        pkgrel = re.search(r"^pkgrel=(.+)$", pkgbuild, re.MULTILINE)[1].strip()
        current_tag = f"v{pkgver}-{pkgrel}"
        tags = [r["tag"] for r in releases]
        self.assertIn(current_tag, tags, f"release-notes.json is missing current PKGBUILD tag {current_tag}")

        for rel in releases:
            for loc in REQUIRED_LOCALES:
                self.assertTrue(rel["title"].get(loc), f"{rel['tag']} missing title.{loc}")
                self.assertTrue(rel["summary"].get(loc), f"{rel['tag']} missing summary.{loc}")
            for item in rel.get("highlights", []):
                for loc in REQUIRED_LOCALES:
                    self.assertTrue(item["title"].get(loc))
                    self.assertTrue(item["desc"].get(loc))
                    self.assertTrue(item["location"].get(loc))
                target = item.get("target")
                if target:
                    self.assertIn(target.get("tab"), VALID_TABS)
                    if "elementId" in target:
                        self.assertRegex(target["elementId"], r"^[a-zA-Z0-9_-]{1,80}$")

        guide = self.data.get("guide")
        self.assertIsInstance(guide, list)
        self.assertGreater(len(guide), 0)
        for group in guide:
            self.assertGreater(len(group.get("items", [])), 0)
            for loc in REQUIRED_LOCALES:
                self.assertTrue(group["title"].get(loc))
            for item in group["items"]:
                for loc in REQUIRED_LOCALES:
                    self.assertTrue(item["title"].get(loc))
                    self.assertTrue(item["desc"].get(loc))
                    self.assertTrue(item["location"].get(loc))
                    self.assertTrue(item["defaultState"].get(loc))
                target = item.get("target")
                if target:
                    self.assertIn(target.get("tab"), VALID_TABS)
                    if "elementId" in target:
                        self.assertRegex(target["elementId"], r"^[a-zA-Z0-9_-]{1,80}$")

    def test_render_v1_31_1_1(self):
        md = render_release_notes.render_release_notes(self.data, "v1.31.1-1")
        self.assertIsNotNone(md)
        self.assertIn("1.31.1", md)
        self.assertIn("wrap-code-blocks.js", md)
        self.assertIn("LIVE_CUA_CONFIRM", md)
        self.assertIn("https://github.com/xxnuo/gemini-desktop-linux/compare/v1.30.5-3...v1.31.1-1", md)

    def test_render_v1_30_5_3(self):
        md = render_release_notes.render_release_notes(self.data, "v1.30.5-3")
        self.assertIsNotNone(md)
        self.assertIn("RegisterDevice", md)
        self.assertIn("too_many_pings", md)
        self.assertIn("IdleConnTimeout", md)
        self.assertIn("https://github.com/xxnuo/gemini-desktop-linux/compare/v1.30.5-2...v1.30.5-3", md)

    def test_render_v1_30_5_2(self):
        md = render_release_notes.render_release_notes(self.data, "v1.30.5-2")
        self.assertIsNotNone(md)
        self.assertIn("focusWebContentsIfWindowFocused()", md)
        self.assertIn("xdg_activation_v1", md)
        self.assertIn("syncProxyEnvSync()", md)
        self.assertIn("kioslaverc", md)
        self.assertIn("https://github.com/xxnuo/gemini-desktop-linux/compare/v1.30.5-1...v1.30.5-2", md)

    def test_render_v1_30_5_1(self):
        md = render_release_notes.render_release_notes(self.data, "v1.30.5-1")
        self.assertIsNotNone(md)
        self.assertIn("1.30.5", md)
        self.assertIn("AT-SPI2", md)
        self.assertIn("read_screen", md)
        self.assertIn("read_som", md)
        self.assertIn("click_element", md)
        self.assertIn("mouse_down", md)
        self.assertIn("getForegroundWindowBounds", md)
        self.assertIn("https://github.com/xxnuo/gemini-desktop-linux/compare/v1.28.7-4...v1.30.5-1", md)

    def test_render_v1_28_7_4(self):
        md = render_release_notes.render_release_notes(self.data, "v1.28.7-4")
        self.assertIsNotNone(md)
        self.assertIn("readState()", md)
        self.assertIn("resolveProxy()", md)
        self.assertIn("ScreenCast.SelectSources", md)
        self.assertIn("ARM64", md)
        self.assertIn("https://github.com/xxnuo/gemini-desktop-linux/compare/v1.28.7-3...v1.28.7-4", md)

    def test_render_v1_28_7_3(self):
        md = render_release_notes.render_release_notes(self.data, "v1.28.7-3")
        self.assertIsNotNone(md)
        self.assertIn("focus-input-after-voice.js", md)
        self.assertIn("ScreenCast", md)
        self.assertIn("electron.net.fetch", md)
        self.assertIn("最小化到托盘", md)
        self.assertIn("https://github.com/xxnuo/gemini-desktop-linux/compare/v1.28.7-2...v1.28.7-3", md)

    def test_render_v1_28_7_2(self):
        md = render_release_notes.render_release_notes(self.data, "v1.28.7-2")
        self.assertIsNotNone(md)
        self.assertIn("task-thinking-level.js", md)
        self.assertIn("continue-in-new-task.js", md)
        self.assertIn("export-chat.js", md)
        self.assertIn("auto-allow-actions.js", md)
        self.assertIn("https://github.com/xxnuo/gemini-desktop-linux/compare/v1.28.7-1...v1.28.7-2", md)

    def test_render_v1_28_7_1(self):
        md = render_release_notes.render_release_notes(self.data, "v1.28.7-1")
        self.assertIsNotNone(md)
        self.assertIn("Linux 电脑控制（Computer Use）", md)
        self.assertIn("Linux Computer Control (Computer Use)", md)
        self.assertIn("功能位置：`设置 → Tasks → 控制电脑`", md)
        self.assertIn("Where to find: `Settings → Tasks → Control computer`", md)
        self.assertIn("https://github.com/xxnuo/gemini-desktop-linux/compare/v1.27.8-1...v1.28.7-1", md)

    def test_missing_tag_returns_exit_code_2(self):
        rc = render_release_notes.main(["--tag", "v0.0.0-99", "--input", str(NOTES_PATH)])
        self.assertEqual(rc, 2)


if __name__ == "__main__":
    unittest.main()
