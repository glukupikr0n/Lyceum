"""작품 요청: 이상한 값은 파일 경로나 주소가 되기 전에 거절한다."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "pipeline"))
from ingest import raw_url  # noqa: E402
from restore import current_of  # noqa: E402
from works import source_of  # noqa: E402

GOOD = {"slug": "oath", "repo": "OpenGreekAndLatin/First1KGreek", "urn": "urn:cts:greekLit:tlg0627.tlg013.1st1K-grc1",
        "lang": "grc", "author": "Ἱπποκράτης", "author_ko": "히포크라테스", "title": "Ὅρκος", "title_ko": "선서", "meter": False}


class Works(unittest.TestCase):
    def test_first1k_request_becomes_a_source(self):
        self.assertEqual(raw_url(source_of(GOOD)), "https://raw.githubusercontent.com/OpenGreekAndLatin/First1KGreek/"
                         "master/data/tlg0627/tlg013/tlg0627.tlg013.1st1K-grc1.xml")

    def test_bad_values_are_rejected(self):
        for change in ({"slug": "../x"}, {"repo": "evil/repo"}, {"urn": "urn:cts:greekLit:../../x.y.z"},
                       {"lang": "en"}, {"title": ""}, {"author": "a" * 101}):
            with self.assertRaises(ValueError, msg=change):
                source_of({**GOOD, **change})

    def test_old_backups_use_the_last_revision(self):
        self.assertEqual(current_of({"revisions": [{"id": 2}, {"id": 5}]}), 5)
        self.assertIsNone(current_of({"current": None, "revisions": [{"id": 2}]}))


if __name__ == "__main__":
    unittest.main()
