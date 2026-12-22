import json
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "pipeline"))
from betacode import from_unicode, to_unicode  # noqa: E402
from context import align, estimate, frequencies, korean  # noqa: E402
from gloss import gloss_passage  # noqa: E402
from dictionary import find_entries, headword, render_entry  # noqa: E402
from lexicon import candidates  # noqa: E402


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


class ContextTest(unittest.TestCase):
    def token(self, form, lemma="x"):
        return {"form": form, "lemma": lemma, "words": ("noun",)}

    def test_align_skips_extras_and_joins_enclitics(self):
        gold = [self.token(f) for f in ("Arma", ",", "virum", "que", "cano")]
        got = align(["arma", "virumque", "Troiae", "cano"], [t for t in gold if t["form"] != ","])
        self.assertEqual({i: t["form"] for i, t in got.items()}, {0: "Arma", 1: "virum", 3: "cano"})

    def test_estimate_uses_most_frequent_and_strips_enclitic(self):
        table = frequencies([self.token("virum", "vir"), self.token("virum", "vir"), self.token("virum", "virus")])
        found, count, total = estimate("virumque", table)
        self.assertEqual((found["lemma"], count, total), ("vir", 2, 3))

    def test_korean_terms(self):
        self.assertEqual(korean(["noun", "singular", "feminine", "accusative"]), "명사 단수 여성 대격")


class GlossTest(unittest.TestCase):
    def test_model_can_only_choose_listed_candidates(self):
        answer = {"words": [{"i": 0, "gloss": "무기를", "choice": 0}, {"i": 1, "gloss": "사람을", "choice": 9},
                            {"i": 7, "gloss": "없는 단어", "choice": 0}]}
        message = SimpleNamespace(stop_reason="end_turn", model="m",
                                  content=[SimpleNamespace(type="text", text=json.dumps(answer))])
        client = MagicMock()
        client.beta.messages.stream.return_value.__enter__.return_value.get_final_message.return_value = message
        option = {"lemma": "arma", "pos": "nominal", "parse": "neuter accusative plural", "ko": "중성 대격 복수"}
        got = gloss_passage(client, {"author": "a", "title": "t", "lang": "lat"}, {"text": "arma virum"},
                            {"arma": [option], "virum": [option]}, [None, None])
        self.assertEqual(set(got), {"0", "1"})
        self.assertEqual(got["0"]["lemma"], "arma")
        self.assertNotIn("lemma", got["1"])


if __name__ == "__main__":
    unittest.main()
