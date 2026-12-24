"""원문의 모든 화자 표시에 우리말 이름이 있는지 확인한다."""
import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


class SpeakerNames(unittest.TestCase):
    def test_every_mark_has_a_name(self):
        table = json.loads((ROOT / "web/src/speakers.json").read_text())
        missing = set()
        for work in json.loads((ROOT / "web/public/data/index.json").read_text()):
            data = json.loads((ROOT / f"web/public/data/{work['slug']}.json").read_text())
            known = {**table["names"], **table["works"].get(work["slug"], {})}
            missing |= {(work["slug"], p["speaker"]) for p in data["passages"] if p.get("speaker") and p["speaker"] not in known}
        self.assertEqual(missing, set())
