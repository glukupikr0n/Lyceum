"""python -m unittest discover tests"""
import json
import urllib.error
import io
import sys
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "pipeline"))
import compare  # noqa: E402
import sync  # noqa: E402
from ingest import APPARATUS, apply_bekker, fix_greek, parse_tei, raw_url, split_sentences, strip_apparatus, text_of, wanted  # noqa: E402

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

    def test_only_sentence_marks_and_greek_raised_dot_end_a_row(self):
        self.assertEqual(split_sentences("ὦ ἄνδρες, ἀκούετε· τίς; ἐγώ! ναί—οὔ: τέλος.", "grc"),
                         ["ὦ ἄνδρες, ἀκούετε·", "τίς;", "ἐγώ!", "ναί—οὔ: τέλος."])
        self.assertEqual(split_sentences("Veni, vidi; vici: finis. Quid? Io!", "lat"),
                         ["Veni, vidi; vici: finis.", "Quid?", "Io!"])

    def test_verse_keeps_one_row_per_line_whatever_the_punctuation(self):
        xml = ('<TEI xmlns="http://www.tei-c.org/ns/1.0"><text><body><div type="edition">'
               '<div type="textpart" subtype="book" n="1"><l n="1">Arma. virumque? cano,</l><l n="2">qui primus</l></div>'
               '</div></body></text></TEI>').encode()
        self.assertEqual([p["text"] for p in parse_tei(xml, "lat")], ["Arma. virumque? cano,", "qui primus"])

    def test_stephanus_sentences_cross_sections_and_pages(self):
        xml = ('<TEI xmlns="http://www.tei-c.org/ns/1.0"><text><body><div type="edition">'
               '<div type="textpart" n="17"><p><milestone unit="section" resp="Stephanus" n="17a"/>ἓν. δύο, '
               '<milestone unit="section" resp="Stephanus" n="17b"/>τρία. τέσσαρα</p></div>'
               '<div type="textpart" n="18"><p><milestone unit="section" resp="Stephanus" n="18a"/>πέντε. ἕξ.</p></div>'
               '</div></body></text></TEI>').encode()
        self.assertEqual([(p["ref"], p["text"]) for p in parse_tei(xml, "grc")],
                         [("17a#1", "ἓν."), ("17a#2", "δύο, τρία."), ("17b#1", "τέσσαρα πέντε."), ("18a#1", "ἕξ.")])

    def test_bekker_numbers_come_from_page_and_line_milestones(self):
        mark = lambda unit, n: f'<milestone unit="{unit}" resp="Bekker" n="{n}"/>'
        xml = ('<TEI xmlns="http://www.tei-c.org/ns/1.0"><text><body><div type="edition">'
               '<div type="textpart" subtype="book" n="1"><div type="textpart" subtype="section" n="1">'
               f'<p>{mark("page", "1094a")}{mark("line", "1")}ἓν. δύο, {mark("line", "5")}τρία. τέσσαρα. </p></div>'
               '<div type="textpart" subtype="section" n="2">'
               f'<p>πέντε. {mark("page", "1094b")}ἕξ. {mark("line", "5")}ἑπτά.</p></div></div>'
               '</div></body></text></TEI>').encode()
        self.assertEqual([(p["ref"], p["text"]) for p in parse_tei(xml, "grc")],
                         [("1094a1#1", "ἓν."), ("1094a1#2", "δύο, τρία."), ("1094a5#1", "τέσσαρα."),
                          ("1094a5#2", "πέντε."), ("1094b#1", "ἕξ."), ("1094b5#1", "ἑπτά.")])

    def test_verse_quoted_inside_prose_does_not_swallow_the_prose(self):
        xml = ('<TEI xmlns="http://www.tei-c.org/ns/1.0"><text><body><div type="edition"><div type="textpart" n="1">'
               '<p>ὁ ποιητής φησι περὶ τούτου τοῦ πράγματος οὕτως. <quote><l>ἄνδρα μοι</l></quote> καλῶς οὖν εἴρηται.</p>'
               '</div></div></body></text></TEI>').encode()
        text = " ".join(p["text"] for p in parse_tei(xml, "grc"))
        self.assertIn("ὁ ποιητής", text)
        self.assertIn("ἄνδρα μοι", text)
        self.assertIn("καλῶς οὖν", text)

    def test_drama_keeps_every_line_and_records_speakers(self):
        xml = ('<TEI xmlns="http://www.tei-c.org/ns/1.0"><text><body><div type="edition">'
               '<div type="textpart" subtype="episode"><sp><speaker>Αἴας</speaker><l n="1">ἰὼ</l><l n="1a">σκότος.</l></sp>'
               '<div type="textpart" subtype="anapests"><sp><speaker>Χορός</speaker><l n="2">φεῦ.</l></sp></div>'
               '<sp><l n="3">τέλος.</l></sp></div></div></body></text></TEI>').encode()
        self.assertEqual([(p["ref"], p.get("speaker"), p["text"]) for p in parse_tei(xml, "grc")],
                         [("1", "Αἴας", "ἰὼ"), ("1a", None, "σκότος."), ("2", "Χορός", "φεῦ."), ("3", None, "τέλος.")])

    def test_dialogue_speaker_is_not_a_row_and_breaks_the_line(self):
        xml = ('<TEI xmlns="http://www.tei-c.org/ns/1.0"><text><body><div type="edition"><div type="textpart" n="2">'
               '<p><said><milestone unit="section" resp="Stephanus" n="2a"/><label>ΕΥΘ.</label> τί νέον; ἐμοὶ δοκεῖ</said></p>'
               '<p><said><label>ΣΩ.</label> οὔ.</said></p></div></div></body></text></TEI>').encode()
        self.assertEqual([(p["ref"], p.get("speaker"), p["text"]) for p in parse_tei(xml, "grc")],
                         [("2a#1", "ΕΥΘ.", "τί νέον;"), ("2a#2", None, "ἐμοὶ δοκεῖ"), ("2a#3", "ΣΩ.", "οὔ.")])

    def test_text_beside_subdivisions_is_not_dropped(self):
        xml = ('<TEI xmlns="http://www.tei-c.org/ns/1.0"><text><body><div type="edition"><div type="textpart" n="10">'
               '<p>πρῶτον.</p><div type="textpart" n="1"><p>δεύτερον.</p></div><p>τρίτον.</p></div></div></body></text></TEI>').encode()
        self.assertEqual([(p["ref"], p["text"]) for p in parse_tei(xml, "grc")],
                         [("10", "πρῶτον."), ("10.1", "δεύτερον."), ("10~2", "τρίτον.")])

    def test_text_wrapped_in_a_stray_note_is_kept_but_footnotes_are_not(self):
        xml = ('<TEI xmlns="http://www.tei-c.org/ns/1.0"><text><body><div type="edition"><div type="textpart" n="1">'
               '<p>πρῶτον. <note><lb n="5"/>δεύτερον.</note><note type="footnote"><lb/>σχόλιον.</note></p>'
               '</div></div></body></text></TEI>').encode()
        self.assertEqual([p["text"] for p in parse_tei(xml, "grc")], ["πρῶτον.", "δεύτερον."])

    def test_bekker_columns_from_margin_notes_survive_ocr_slips(self):
        note = lambda text: f'<note type="marginal">{text}</note>'
        lines = "".join(f'<lb n="{n}"/>α. ' for n in (5, 10, 15, 20, 25, 30))
        xml = ('<TEI xmlns="http://www.tei-c.org/ns/1.0"><text><body><div type="edition"><div type="textpart" n="1"><p>'
               + "ἀρχὴ "  # 첫 주석 앞의 말도 첫 단에 속한다
               + "".join(note(mark) + lines for mark in ("184a", "184b", "185a", "158b"))  # 158b는 185b의 오독
               + note("186a") + lines + lines + note("187a") + lines                      # 186b 주석이 빠짐
               + '</p></div></div></body></text></TEI>').encode()
        columns = []
        for p in parse_tei(xml, "grc"):
            column = p["ref"].split("#")[0].rstrip("0123456789")
            if column not in columns:
                columns.append(column)
        self.assertEqual(columns, ["184a", "184b", "185a", "185b", "186a", "186b", "187a"])

    def test_bekker_positions_are_applied_to_rows_without_numbers(self):
        rows = [{"ref": "1#1", "text": "αβγ."}, {"ref": "1#2", "text": "δε."}, {"ref": "1#3", "text": "ζ."}]
        apply_bekker(rows, {"letters": 6, "marks": [[0, "1a1"], [5, "1a5"]]})
        self.assertEqual([r["ref"] for r in rows], ["1a1#1", "1a1#2", "1a5#1"])
        with self.assertRaises(ValueError):
            apply_bekker(rows, {"letters": 7, "marks": [[0, "1a1"]]})

    def test_paragraph_milestone_without_space_still_ends_the_sentence(self):
        xml = ('<TEI xmlns="http://www.tei-c.org/ns/1.0"><text><body><div type="edition"><div type="textpart" n="1">'
               '<p>ποιεῖ;<milestone unit="para"/>οἱ νόμοι.<milestone unit="para"/>πῶς;</p></div></div></body></text></TEI>').encode()
        self.assertEqual([p["text"] for p in parse_tei(xml, "grc")], ["ποιεῖ;", "οἱ νόμοι.", "πῶς;"])

    def test_both_raised_dot_characters_split_greek_only(self):
        self.assertEqual(split_sentences("οὐκ οἶδα\u00b7 ἐγὼ μέν\u0387 τέλος.", "grc"), ["οὐκ οἶδα\u00b7", "ἐγὼ μέν\u0387", "τέλος."])
        self.assertEqual(split_sentences("alpha\u00b7 beta.", "lat"), ["alpha\u00b7 beta."])

    def test_ref_filter_and_url(self):
        self.assertTrue(wanted("1.2", ["1"]))
        self.assertFalse(wanted("11.2", ["1"]))
        url = raw_url({"repo": "a/b", "urn": "urn:cts:greekLit:tlg1.tlg2.ed-grc1"})
        self.assertTrue(url.endswith("a/b/master/data/tlg1/tlg2/tlg1.tlg2.ed-grc1.xml"))

    def test_split_keeps_punctuation_with_its_sentence(self):
        self.assertEqual(split_sentences("ὧδε· —. καὶ νέκυσσιν.ἐγὼ μὲν οὖν.", "grc"),
                         ["ὧδε· —.", "καὶ νέκυσσιν.", "ἐγὼ μὲν οὖν."])

    def test_joins_broken_words_and_verse_lines(self):
        element = ET.fromstring("<p>δύ- ναμις, ὧν- ἀνάγκη <l>μελαίνῃ</l><l>Ἕκτορα</l></p>")
        self.assertEqual(text_of(element), "δύναμις, ὧν- ἀνάγκη μελαίνῃ Ἕκτορα")

    def test_fixes_typing_errors_in_greek(self):
        self.assertEqual(fix_greek("σκοποῦΜΕΝ. 3 Ἐπεὶ γὰρ 319 b τὸΑΔ Oὗτος τὰςδιαφορὰς κἈργήστης ἔ0στιν"),
                         "σκοποῦμεν. Ἐπεὶ γὰρ τὸ ΑΔ Οὗτος τὰς διαφορὰς κἈργήστης ἔστιν")

    def test_strip_apparatus_keeps_margin_notes(self):
        note = '<note type="marginal">b 31.</note>'
        xml = f"<p>ὅτι 33{note} ἑκάτερα cod. E et Philop., ἑκάτερον cum ceteris Bekker. 331a 10. ἀλλοίωσις] ἡ ἀλλοίωσις al.</p>"
        with patch.dict("ingest.APPARATUS", {"x": [APPARATUS["aristoteles-de-generatione-et-corruptione"][2]]}):
            out = strip_apparatus(xml.encode(), "x").decode()
        self.assertEqual(" ".join(out.split()), f"<p> {note} </p>")
        with self.assertRaises(ValueError), patch.dict("ingest.APPARATUS", {"x": ["없는 글"]}):
            strip_apparatus(xml.encode(), "x")


class CompareTest(unittest.TestCase):
    def test_one_failing_provider_keeps_the_others(self):
        work = {"author": "a", "title": "t", "title_ko": "제목", "lang": "grc"}
        passages = [{"ref": "1", "text": "α | β"}]
        good = json.dumps({"translations": [{"ref": "1", "text": "가", "notes": ""}]})

        def broken(model, content):
            raise RuntimeError("HTTP 401")

        with patch.dict(compare.ASK, {"openai": lambda m, c: (good, 3, 4), "gemini": broken}):
            results = {name: compare.run(name, "m", work, passages) for name in ("openai", "gemini")}
        out = compare.report(work, passages, results)
        self.assertIn("| 1 | α \\| β | 가 | — |", out)
        self.assertIn("HTTP 401", out)


class CompareRetryTest(unittest.TestCase):
    def test_retries_overload_but_not_billing_errors(self):
        def error(code):
            return urllib.error.HTTPError("u", code, "m", {}, None)

        with patch.object(compare.openai_api.time, "sleep"):
            with patch.object(compare.openai_api.urllib.request, "urlopen", side_effect=[error(503), io.BytesIO(b"{}")]):
                self.assertEqual(compare.post("https://example.invalid", {}, {}), {})
            with patch.object(compare.openai_api.urllib.request, "urlopen", side_effect=[error(402)]) as opened:
                with self.assertRaisesRegex(RuntimeError, "HTTP 402"):
                    compare.post("https://example.invalid", {}, {})
                self.assertEqual(opened.call_count, 1)


class SyncTest(unittest.TestCase):
    def run_replace(self, current, attached=()):
        calls = []

        def api(method, path, body=None, prefer=None, **params):
            calls.append((method, path))
            return current if path == "passages" and method == "GET" else [{}] if path in attached else []

        with patch("sync.api", api), patch("builtins.print"):
            sync.replace_changed("x", [{"ref": "1", "seq": 1, "text": "α"}, {"ref": "2", "seq": 2, "text": "β"}])
        return ("DELETE", "passages") in calls

    def test_replaces_only_changed_untouched_works(self):
        row = {"ref": "1", "seq": 1, "text": "α", "speaker": ""}
        self.assertFalse(self.run_replace([]))
        self.assertFalse(self.run_replace([row]))
        self.assertTrue(self.run_replace([{**row, "text": "γ"}]))
        for table in sync.ATTACHED:
            self.assertFalse(self.run_replace([{**row, "text": "γ"}], attached=[table]), table)


    def test_push_batches_drafts_and_skips_loaded_lines(self):
        lines = [{"ref": str(i), "seq": i, "text": "α"} for i in range(1, 451)]
        drafts = {p["ref"]: {"text": "번역"} for p in lines}
        files = {"index.json": [{"slug": "x"}], "x.json": {"slug": "x", "passages": lines}}
        calls = []

        def read(path, default=None):
            if path.parent.name == "drafts":
                return drafts
            if path.parent.name in ("sections", "reading"):
                return default
            return json.loads(json.dumps(files.get(path.name, default)))

        def api(method, path, body=None, prefer=None, **params):
            calls.append((method, path, body))
            if method == "GET" and path == "passages":
                return lines[params["offset"]:params["offset"] + params["limit"]]
            return len(body["p_drafts"]) if path == "rpc/add_ai_drafts" else []

        with patch("sync.api", api), patch("sync.read_json", read), patch("builtins.print"):
            sync.push()
        self.assertEqual([len(b["p_drafts"]) for _, p, b in calls if p == "rpc/add_ai_drafts"], [200, 200, 50])
        self.assertNotIn(("POST", "passages"), [(m, p) for m, p, _ in calls])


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

    def test_openai_model_and_foreign_letters(self):
        import translate

        answer = json.dumps({"translations": [{"ref": "1", "text": "아리스토ファ네스", "notes": ""}]})
        data = {"model": "gpt-x", "choices": [{"finish_reason": "stop", "message": {"content": answer}}]}
        work = {"author": "a", "title": "t", "lang": "grc"}
        with patch.object(translate, "MODEL", "gpt-x"), patch.dict("os.environ", {"OPENAI_API_KEY": "k"}), \
                patch.object(translate.openai_api, "post", return_value=data):
            draft = translate.translate_batch(None, work, [{"ref": "1", "text": "x"}], "")["1"]
        self.assertEqual(draft["model"], "gpt-x")
        self.assertIn("자동 검사", draft["notes"])

    def test_flags_dropped_reason(self):
        import translate

        source = "ἔστι γὰρ οἷον ἀρχὴ τῶν ζῴων."
        self.assertTrue(translate.drops_reason("grc", source, "혼은 원리와도 같다."))
        self.assertFalse(translate.drops_reason("grc", source, "원리이기 때문이다."))
        self.assertFalse(translate.drops_reason("grc", "ἀγαθόν.", "좋다."))

    def test_retries_only_lines_that_drop_the_reason(self):
        import translate

        def answer(*rows):
            content = json.dumps({"translations": [{"ref": r, "text": t, "notes": ""} for r, t in rows]})
            return {"model": "gpt-x", "choices": [{"finish_reason": "stop", "message": {"content": content}}]}

        work = {"author": "A", "title": "T", "lang": "grc"}
        batch = [{"ref": "1", "text": "ἀγαθόν."}, {"ref": "2", "text": "ἔστι γὰρ ἀρχή."}]
        first = answer(("1", "좋다."), ("2", "원리다."))
        for second, expected in ((answer(("2", "원리이기 때문이다.")), "원리이기 때문이다."),
                                 (answer(("2", "원리다.")), "원리다."), (OSError(), "원리다.")):
            with patch.object(translate, "MODEL", "gpt-x"), patch.dict("os.environ", {"OPENAI_API_KEY": "k"}), \
                    patch.object(translate.openai_api, "post", side_effect=[first, second]) as post:
                drafts = translate.translate_batch(None, work, batch, "")
            self.assertEqual(post.call_count, 2)
            self.assertEqual(drafts["2"]["text"], expected)
            self.assertIn("자동 검사", drafts["2"]["notes"])
            self.assertEqual(drafts["1"], {"text": "좋다.", "notes": "", "model": "gpt-x"})

    def test_sends_speaker_for_every_line_of_a_turn(self):
        import translate

        rows = [{"ref": "1", "text": "a", "speaker": "A"}, {"ref": "2", "text": "b"}, {"ref": "3", "text": "c", "speaker": "B"}]
        self.assertEqual([translate.request_line(p).get("speaker") for p in translate.with_speakers(rows)], ["A", "A", "B"])
        self.assertNotIn("speaker", translate.request_line(translate.with_speakers([{"ref": "1", "text": "a"}])[0]))

    def test_accepts_complete_answer(self):
        self.assertEqual(self.run_batch("end_turn", ["1"])["1"]["text"], "번역")

    def test_rejects_missing_passage_or_truncation(self):
        with self.assertRaises(RuntimeError):
            self.run_batch("end_turn", [])
        with self.assertRaises(RuntimeError):
            self.run_batch("max_tokens", ["1"])


class DictionaryIndex(unittest.TestCase):
    def test_forms_and_headwords_are_found_without_accents(self):
        import lexicon
        entry = ["lsj", "lsj:λόγος:0", 3]
        results = {"λόγου": [{"lemma": "λόγος", "ko": "남성 속격 단수", "entries": [entry]}], "’": []}
        index = lexicon.dictionary_index(results)["3bb"]
        self.assertEqual(index["λογου"]["λόγος"], {"forms": ["남성 속격 단수"], "entries": [entry]})
        self.assertEqual(index["λογοσ"]["λόγος"], {"forms": [], "entries": [entry]})

if __name__ == "__main__":
    unittest.main()
