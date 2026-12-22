"""운율 분석과 영역본 맞추기."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "pipeline"))
from english import chunks, place  # noqa: E402
from meter import scan  # noqa: E402


class MeterTest(unittest.TestCase):
    def check(self, line, lang, expected):
        result = scan(line, lang)
        feet, current = [], ""
        for text, mark in result:
            if text == "|":
                feet.append(current)
                current = ""
            elif text != "‖":
                current += {"—": "L", "⏑": "S", "×": "?", "": "."}[mark]
        feet.append(current)
        self.assertEqual("|".join(feet), expected, line)
        self.assertEqual("".join(t for t, _ in result if t not in ("|", "‖")), line)  # 글자를 빠뜨리지 않는다

    def test_homer(self):
        self.check("μῆνιν ἄειδε θεὰ Πηληϊάδεω Ἀχιλῆος", "grc", "LSS|LSS|LL|LSS|LSS|L?")
        # 생략 부호는 자음이 아니다
        self.check("στέμματʼ ἔχων ἐν χερσὶν ἑκηβόλου Ἀπόλλωνος", "grc", "LSS|LL|LSS|LSS|LL|L?")

    def test_virgil(self):
        self.check("Arma virumque cano, Troiae qui primus ab oris", "lat", "LSS|LSS|LL|LL|LSS|L?")
        self.check("litora, multum ille et terris iactatus et alto", "lat", "LSS|LL|LL|LL|LSS|L?")  # 모음 탈락

    def test_prose_is_not_scanned(self):
        self.assertIsNone(scan("Gallia est omnis divisa in partes tres,", "lat"))


TEI = b"""<TEI xmlns="http://www.tei-c.org/ns/1.0"><text><body><div type="translation">
<div type="textpart" subtype="book" n="1"><div type="textpart" subtype="card" n="1"><p>
<milestone n="1" unit="line"/>The wrath<note>nn</note> sing <milestone n="5" unit="line"/>from the time</p></div></div>
</div></body></text></TEI>"""


class EnglishTest(unittest.TestCase):
    def test_chunks_are_keyed_by_line_and_notes_are_dropped(self):
        self.assertEqual(chunks(TEI, "line"), [("1.1", "The wrath sing"), ("1.5", "from the time")])

    def test_place(self):
        rows = [{"ref": r} for r in ("1.1", "1.6", "2.1#1")]
        self.assertEqual(place("1.5", rows), "1.6")  # 그 행이 없으면 다음 행
        self.assertEqual(place("2.1", rows), "2.1#1")
        self.assertEqual(place("", rows), "1.1")
        self.assertIsNone(place("9", rows))


if __name__ == "__main__":
    unittest.main()
