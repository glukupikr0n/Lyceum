"""python -m unittest discover tests"""
import json
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "pipeline"))
from ingest import parse_tei, raw_url, split_lines, split_sentences, wanted  # noqa: E402

TEI = """<TEI xmlns="http://www.tei-c.org/ns/1.0"><text><body><div type="edition">
<div type="textpart" n="1"><head>H</head>%s</div></div></body></text></TEI>"""


class IngestTest(unittest.TestCase):
    def parse(self, inner, lang="lat"):
        return parse_tei((TEI % inner).encode(), lang)

    def test_skips_notes_and_heads_and_joins_broken_words(self):
        got = self.parse('<p>Gal<lb break="no"/>\n  lia <note>주</note>est <del>omnis</del></p>')
        self.assertEqual(got, [{"ref": "1", "seq": 1, "text": "Gallia est [omnis]"}])

    def test_each_verse_line_is_one_row_and_missing_numbers_are_counted(self):
        got = self.parse('<l n="5">a</l><l>b</l><l n="7a">c</l><l>d</l>')
        self.assertEqual([(p["ref"], p["text"]) for p in got], [("1.5", "a"), ("1.6", "b"), ("1.7a", "c"), ("1.8", "d")])

    def test_prose_is_one_sentence_per_row_without_loss(self):
        text = "Hi differunt. Gallos flumen dividit? M. Messala a. d. V. Kal. Apr. venit; et manet."
        got = self.parse(f"<p>{text}</p>")
        self.assertEqual([p["ref"] for p in got], ["1#1", "1#2", "1#3"])
        self.assertEqual(" ".join(p["text"] for p in got), text)

    def test_long_sentence_is_split_into_short_lines_without_loss(self):
        sentence = ("μάλιστα δὲ αὐτῶν ἓν ἐθαύμασα τῶν πολλῶν ὧν ἐψεύσαντο, τοῦτο ἐν ᾧ ἔλεγον ὡς χρῆν ὑμᾶς "
                    "εὐλαβεῖσθαι μὴ ὑπʼ ἐμοῦ ἐξαπατηθῆτε—ὡς δεινοῦ ὄντος λέγειν.")
        lines = split_lines(sentence)
        self.assertGreater(len(lines), 1)
        self.assertTrue(all(len(line) <= 100 for line in lines))
        self.assertEqual("".join(lines).replace(" ", ""), sentence.replace(" ", ""))

    def test_greek_question_mark_splits_but_raised_dot_does_not(self):
        self.assertEqual(split_sentences("τίς εἶ; οὐκ οἶδα· ἐγὼ μέν.", "grc"), ["τίς εἶ;", "οὐκ οἶδα· ἐγὼ μέν."])

    def test_ref_filter_and_url(self):
        self.assertTrue(wanted("1.2", ["1"]))
        self.assertFalse(wanted("11.2", ["1"]))
        url = raw_url({"repo": "a/b", "urn": "urn:cts:greekLit:tlg1.tlg2.ed-grc1"})
        self.assertTrue(url.endswith("a/b/master/data/tlg1/tlg2/tlg1.tlg2.ed-grc1.xml"))


class TranslateTest(unittest.TestCase):
    def run_batch(self, stop_reason, refs):
        import translate

        body = {"translations": [{"ref": r, "text": "번역", "notes": ""} for r in refs]}
        message = SimpleNamespace(stop_reason=stop_reason, model="m",
                                  content=[SimpleNamespace(type="text", text=json.dumps(body))])
        client = MagicMock()
        client.beta.messages.stream.return_value.__enter__.return_value.get_final_message.return_value = message
        work = {"author": "a", "title": "t", "lang": "lat"}
        return translate.translate_batch(client, work, [{"ref": "1", "text": "x"}], "")

    def test_accepts_complete_answer(self):
        self.assertEqual(self.run_batch("end_turn", ["1"])["1"]["text"], "번역")

    def test_rejects_missing_passage_or_truncation(self):
        with self.assertRaises(RuntimeError):
            self.run_batch("end_turn", [])
        with self.assertRaises(RuntimeError):
            self.run_batch("max_tokens", ["1"])


if __name__ == "__main__":
    unittest.main()
