import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "pipeline"))
from betacode import from_unicode, to_unicode  # noqa: E402
from lexicon import candidates, find_entries, headword, render_entry  # noqa: E402


class BetaCodeTest(unittest.TestCase):
    def test_round_trip(self):
        for beta, greek in [("mh=nin", "μῆνιν"), ("*)axilleu/s", "Ἀχιλλεύς"), ("lo/gos", "λόγος"), ("a)/|dw", "ᾄδω")]:
            self.assertEqual(to_unicode(beta), greek)
            self.assertEqual(to_unicode(from_unicode(greek)), greek)

    def test_candidates_drop_second_accent_and_capital(self):
        self.assertEqual(candidates("ἄνθρωπός", "grc"), ["a)/nqrwpos"])
        self.assertIn("kai/", candidates("Καὶ", "grc"))


class DictionaryTest(unittest.TestCase):
    def test_headwords_match_across_notations(self):
        self.assertEqual(headword("lo/gos1", "grc"), ("λόγος", "1"))
        self.assertEqual(headword("λόγος|G3056", "grc"), ("λόγος", ""))

    def test_homograph_number_is_preferred(self):
        index = {"volo": [("1", "a"), ("2", "b")]}
        self.assertEqual(find_entries("volo#1", index, "lat")[1], [("1", "a")])
        self.assertEqual(len(find_entries("volo", index, "lat")[1]), 2)

    def test_render_converts_only_beta_code_greek(self):
        xml = '<entry><form lang="greek"><orth>mh=nis</orth> <usg>Dor.</usg></form><sense n="A"><tr>wrath</tr></sense></entry>'
        text = lambda blocks: "".join(t for b in blocks for _, t in b["parts"])
        self.assertIn("μῆνις", text(render_entry(xml, True)))
        self.assertIn("Dor.", text(render_entry(xml, True)))
        self.assertIn("mh=nis", text(render_entry(xml, False)))


if __name__ == "__main__":
    unittest.main()
