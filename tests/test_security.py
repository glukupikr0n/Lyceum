"""보안 규칙이 깨지면 실패하는 테스트. 규칙 설명은 docs/MAINTENANCE.md."""
import re
import unittest
from pathlib import Path

import sys

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "pipeline"))
from common import check_slug  # noqa: E402


class SecurityRules(unittest.TestCase):
    def test_no_html_injection_apis(self):
        for path in (ROOT / "web" / "src").glob("*.js"):
            code = re.sub(r"//.*", "", path.read_text(encoding="utf-8"))
            self.assertIsNone(re.search(r"\b(innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval)\b", code), path.name)

    def test_service_key_never_reaches_the_site(self):
        for path in (ROOT / "web").rglob("*.js"):
            if "node_modules" not in path.parts and "dist" not in path.parts:
                self.assertNotIn("SERVICE_ROLE", path.read_text(encoding="utf-8"), str(path))

    def test_actions_are_pinned_to_commits(self):
        for path in (ROOT / ".github" / "workflows").glob("*.yml"):
            for used in re.findall(r"uses:\s*(\S+)", path.read_text(encoding="utf-8")):
                self.assertRegex(used, r"@[0-9a-f]{40}$", path.name)

    def test_slug_rejects_paths(self):
        self.assertEqual(check_slug("iliad-1"), "iliad-1")
        for bad in ("../x", "a/b", "index", "", "A", "a.json"):
            with self.assertRaises(ValueError):
                check_slug(bad)


if __name__ == "__main__":
    unittest.main()
