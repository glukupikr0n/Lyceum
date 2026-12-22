"""python -m unittest discover tests"""
import json
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "pipeline"))
from ingest import parse_tei, raw_url, wanted  # noqa: E402

TEI = """<TEI xmlns="http://www.tei-c.org/ns/1.0"><text><body><div type="edition">
<div type="textpart" n="1"><head>H</head>%s</div></div></body></text></TEI>"""


class IngestTest(unittest.TestCase):
    def parse(self, inner):
        return parse_tei((TEI % inner).encode())

    def test_skips_notes_and_heads_and_joins_broken_words(self):
        got = self.parse('<p>Gal<lb break="no"/>\n  lia <note>주</note>est <del>omnis</del></p>')
        self.assertEqual(got, [{"ref": "1", "seq": 1, "text": "Gallia est [omnis]"}])

    def test_verse_is_grouped_by_ten_lines(self):
        got = self.parse("".join(f'<l n="{n}">v{n}</l>' for n in range(1, 13)))
        self.assertEqual([p["ref"] for p in got], ["1.1-10", "1.11-12"])

    def test_long_prose_is_split_without_loss(self):
        text = " ".join(f"Sententia {n}." for n in range(300))
        got = self.parse(f"<p>{text}</p>")
        self.assertGreater(len(got), 1)
        self.assertEqual(" ".join(p["text"] for p in got), text)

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
