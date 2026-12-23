"""문맥에 맞는 분석: 사람이 단 트리뱅크를 본문 단어에 맞춰 붙이고, 없으면 빈도로 추정한다."""
import collections
import difflib
import re
import unicodedata
import xml.etree.ElementTree as ET

# 트리뱅크를 더하려면: setup_lexicon.sh에서 내려받고 GOLD에 한 줄 추가한다.
# 작품별 사람 분석: (파일, 형식, 인용 접두사(None이면 전체), 출처 표시)
GOLD = {
    "homeros-ilias-1": ("agldt/v2.1/Greek/texts/tlg0012.tlg001.perseus-grc1.tb.xml", "agdt", "1.", "Perseus AGLDT (CC BY-SA)"),
    "platon-apologia-sokratous": ("gorman-apology.xml", "agdt", None, "Gorman Treebanks (CC BY-NC-SA)"),
    "gallic-war-1": ("proiel/caes-gal.xml", "proiel", "1.", "PROIEL (CC BY-NC-SA)"),
}
# 빈도 추정에만 쓰는 말뭉치
CORPUS = {
    "grc": [("agldt/v2.1/Greek/texts/*.xml", "agdt"), ("gorman-apology.xml", "agdt")],
    "lat": [("agldt/v2.1/Latin/texts/*.xml", "agdt"), ("proiel/*.xml", "proiel")],
}

FEATURES = ("person", "number", "tense", "mood", "voice", "gender", "case", "degree")
AGDT_POS = dict(n="noun", v="verb", t="participle", a="adjective", d="adverb", l="article", g="particle",
                c="conjunction", r="preposition", p="pronoun", m="numeral", i="interjection", e="exclamation")
PROIEL_POS = {
    "A-": "adjective", "Df": "adverb", "Dq": "relative adverb", "Du": "interrogative adverb", "S-": "article",
    "Ma": "numeral", "Mo": "ordinal", "Nb": "noun", "Ne": "proper noun", "Pc": "reciprocal pronoun",
    "Pd": "demonstrative pronoun", "Pi": "interrogative pronoun", "Pk": "reflexive pronoun",
    "Pp": "personal pronoun", "Pr": "relative pronoun", "Ps": "possessive pronoun", "Pt": "possessive pronoun",
    "Px": "indefinite pronoun", "Py": "quantifier", "R-": "preposition", "C-": "conjunction",
    "G-": "subordinating conjunction", "V-": "verb", "I-": "interjection",
}
NUMBER = dict(s="singular", p="plural", d="dual")
TENSE = dict(p="present", i="imperfect", r="perfect", l="pluperfect", t="future perfect", f="future", a="aorist")
MOOD = dict(i="indicative", s="subjunctive", o="optative", n="infinitive", m="imperative", p="participle",
            d="gerund", g="gerundive", u="supine")
VOICE = dict(a="active", p="passive", m="middle", e="middle/passive")
GENDER = dict(m="masculine", f="feminine", n="neuter", c="common")
CASE = dict(n="nominative", g="genitive", d="dative", a="accusative", v="vocative", b="ablative", l="locative",
            c="genitive/dative", i="instrumental")
DEGREE = dict(c="comparative", s="superlative")
CODES = ({"1": "1st person", "2": "2nd person", "3": "3rd person"}, NUMBER, TENSE, MOOD, VOICE, GENDER, CASE, DEGREE)

KO = {
    "noun": "명사", "proper noun": "고유명사", "verb": "동사", "participle": "분사", "adjective": "형용사",
    "adverb": "부사", "relative adverb": "관계부사", "interrogative adverb": "의문부사", "article": "관사",
    "particle": "불변화사", "conjunction": "접속사", "subordinating conjunction": "종속접속사",
    "preposition": "전치사", "pronoun": "대명사", "reciprocal pronoun": "상호대명사",
    "demonstrative pronoun": "지시대명사", "interrogative pronoun": "의문대명사", "reflexive pronoun": "재귀대명사",
    "personal pronoun": "인칭대명사", "relative pronoun": "관계대명사", "possessive pronoun": "소유대명사",
    "indefinite pronoun": "부정대명사", "quantifier": "수량사", "numeral": "수사", "ordinal": "서수사",
    "interjection": "감탄사", "exclamation": "감탄사", "nominal": "체언",
    "1st person": "1인칭", "2nd person": "2인칭", "3rd person": "3인칭", "singular": "단수", "plural": "복수",
    "dual": "쌍수", "present": "현재", "imperfect": "미완료", "perfect": "완료", "pluperfect": "과거완료",
    "future perfect": "미래완료", "future": "미래", "aorist": "아오리스트", "indicative": "직설법",
    "subjunctive": "접속법", "optative": "희구법", "infinitive": "부정사", "imperative": "명령법",
    "gerund": "동명사", "gerundive": "동형용사", "supine": "목적분사", "active": "능동태", "passive": "수동태",
    "middle": "중간태", "middle/passive": "중간·수동태", "masculine": "남성", "feminine": "여성",
    "neuter": "중성", "common": "통성", "nominative": "주격", "genitive": "속격", "dative": "여격",
    "accusative": "대격", "vocative": "호격", "ablative": "탈격", "locative": "처격",
    "genitive/dative": "속격·여격", "instrumental": "구격", "comparative": "비교급", "superlative": "최상급",
    "indeclinable": "불변화",
}
RELATIONS = {  # AGDT와 PROIEL의 구문 관계
    "PRED": "술어", "SBJ": "주어", "OBJ": "목적어", "ATR": "수식어", "ADV": "부사어", "ATV": "서술적 수식어",
    "PNOM": "술어 보어", "OCOMP": "목적 보어", "APOS": "동격", "COORD": "등위 연결", "AuxP": "전치사",
    "AuxC": "접속사", "AuxV": "조동사", "AuxZ": "강조 소사", "AuxY": "문장 부사·소사", "ExD": "독립 요소",
    "pred": "술어", "sub": "주어", "obj": "목적어", "obl": "사격 보어", "atr": "수식어", "adv": "부사어",
    "aux": "기능어", "apos": "동격", "comp": "보문", "xobj": "열린 보어", "xadv": "서술적 부사어",
    "ag": "행위자", "narg": "명사의 논항", "part": "부분 속격", "voc": "호칭", "per": "주변 성분",
    "expl": "허사", "parpred": "삽입 술어",
}


def korean(words):
    return " ".join(KO.get(w, w) for w in words)


def plain(form):
    """비교용: 부호·대소문자·생략 부호를 뺀 글자."""
    text = unicodedata.normalize("NFD", form.lower())
    return "".join(c for c in text if c.isalpha() and c not in "ʼ᾽")


def decode(code, positions):
    return [table[c] for table, c in zip(CODES, positions) if c in table]


def read_treebank(path, kind, prefix=None):
    """문장 순서대로 {form, lemma, words(영어 문법 용어), relation, head(지배어)}."""
    tokens = []
    for sentence in ET.parse(path).getroot().iter("sentence"):
        if kind == "proiel":
            rows = [(t.get("id"), t.get("form"), t.get("lemma"), t.get("part-of-speech"), t.get("morphology") or "",
                     t.get("relation"), t.get("head-id"), t.get("citation-part") or "")
                    for t in sentence.findall("token")]
        else:
            rows = [(w.get("id"), w.get("form"), w.get("lemma"), w.get("postag") or "", "", w.get("relation"),
                     w.get("head"), (w.get("cite") or "").rsplit(":", 1)[-1])
                    for w in sentence.findall("word")]
        forms = {r[0]: r[1] for r in rows}
        for ident, form, lemma, pos, morph, relation, head, cite in rows:
            if not form or not lemma or not plain(form) or (prefix and not cite.startswith(prefix)):
                continue
            if kind == "proiel":
                words = [PROIEL_POS.get(pos, "")] + decode(morph, morph[:8])
            else:
                words = [AGDT_POS.get(pos[:1], "")] + decode(pos, pos[1:9])
            relation = (relation or "").split("_")[0]
            tokens.append({"form": form, "lemma": re.sub(r"#?\d+$", "", lemma),
                           "words": tuple(w for w in words if w), "relation": relation, "head": forms.get(head) or ""})
    return tokens


def align(ours, gold):
    """본문 단어 목록과 트리뱅크를 순서대로 맞춘다. {본문 위치: 트리뱅크 항목}"""
    a, b = [plain(w) for w in ours], [plain(t["form"]) for t in gold]
    result = {}
    for tag, i1, i2, j1, j2 in difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
        if tag == "equal":
            result.update({i1 + k: gold[j1 + k] for k in range(i2 - i1)})
        elif tag == "replace":
            # 트리뱅크가 -que 따위를 떼어 놓은 경우: 두 항목이 본문 한 단어다.
            j = j1
            for i in range(i1, i2):
                for k in range(j, j2):
                    pair = b[k : k + 2]
                    if a[i] in (b[k], "".join(pair), "".join(reversed(pair))):
                        main = max(gold[k : k + 2], key=lambda t: len(t["form"])) if a[i] != b[k] else gold[k]
                        result[i] = main
                        j = k + 1
                        break
    return result


def frequencies(tokens):
    """{비교용 형태: Counter((lemma, words))}"""
    table = collections.defaultdict(collections.Counter)
    for t in tokens:
        table[plain(t["form"])][(t["lemma"], t["words"])] += 1
    return table


def estimate(word, table):
    """다른 본문에서 가장 자주 나온 분석과 그 비율."""
    form = plain(word)
    found = table.get(form)
    for enclitic in ("que", "ve", "ne"):  # virumque -> virum
        if not found and form.endswith(enclitic):
            found = table.get(form[: -len(enclitic)])
    if not found:
        return None
    (lemma, words), count = found.most_common(1)[0]
    return {"lemma": lemma, "words": words}, count, sum(found.values())
