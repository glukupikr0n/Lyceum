"""사전 XML 읽기: 표제어 색인을 만들고, 항목 하나를 화면용 블록으로 바꾼다.

사전을 추가하려면 DICTIONARIES에 한 줄 넣고, setup_lexicon.sh에 내려받기를,
web/src/lexicon.js의 NAMES에 화면 이름을 추가한다.
"""
import hashlib
import html
import re
import unicodedata
import xml.etree.ElementTree as ET

from betacode import to_unicode

SHARDS = 256
# 언어별 사전: (id, 파일 패턴, 항목 요소, 표제어를 담은 속성). 화면에 보이는 순서대로.
DICTIONARIES = {
    "grc": [("lsj", "lsj*.xml", "entryFree", "key"), ("ml", "ml.xml", "entry", "key"),
            ("aut", "autenrieth.xml", "entryFree", "key"), ("as", "abbott-smith.xml", "entry", "n")],
    "lat": [("ls", "ls.xml", "entryFree", "key")],
}

def clean_lemma(lemma):
    """'a_more#1' -> ('amore', '1')"""
    base, _, number = lemma.partition("#")
    number = number or (re.search(r"\d*$", base).group())
    return re.sub(r"[_^\-]|\d+$", "", base), number


def headword(key, lang):
    """사전마다 다른 표제어 표기를 (비교용 철자, 동음이의 번호)로 맞춘다."""
    key = key.split("|")[0].strip()  # Abbott-Smith: "λόγος|G3056"
    number = re.search(r"\d*$", key).group()
    base = key[: len(key) - len(number)]
    if lang == "lat":
        return re.sub(r"[_^\-]", "", base), number
    if re.search(r"[A-Za-z]", base):  # LSJ, Middle Liddell은 Beta Code
        base = to_unicode(base)
    marks = {"\u0304": "", "\u0306": "", "\u0300": "\u0301", "-": ""}  # 장단 부호 제거, 저악센트 통일
    plain = "".join(marks.get(c, c) for c in unicodedata.normalize("NFD", base))
    return unicodedata.normalize("NFC", plain), number


def index_dictionary(paths, tag, attribute, lang):
    """{비교용 표제어: [(번호, 항목 XML)]}"""
    index = {}
    pattern = rf"<{tag}\b[^>]*?\b{attribute}\s*=\s*\"([^\"]*)\"[^>]*?(?<!/)>.*?</{tag}>"
    for path in paths:
        for match in re.finditer(pattern, path.read_text(encoding="utf-8"), re.S):
            base, number = headword(html.unescape(match.group(1)), lang)
            index.setdefault(base, []).append((number, match.group(0)))
    return index


def find_entries(lemma, index, lang):
    """Morpheus 표제어에 해당하는 항목들. 동음이의 번호가 맞는 것이 있으면 그것만."""
    base, number = clean_lemma(lemma)
    base = headword(base, lang)[0]
    found = index.get(base, [])
    exact = [e for e in found if number and e[0] == number]
    return base, exact or found


BETA_CODE = {"lsj", "ls"}  # 그리스어가 Beta Code인 사전. 나머지는 이미 유니코드다.


def render_entry(xml, beta):
    """사전 항목 전체를 [{n, level, parts: [[종류, 글]]}]로. 종류: '' 본문, g 뜻, q 원어 용례, b 출전."""
    xml = re.sub(r"&(?!(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)(\w+);",
                 lambda m: html.unescape(f"&{m.group(2)};"), xml)
    entry = ET.fromstring(xml)
    blocks = [{"n": "", "level": 0, "parts": []}]

    def add(kind, text):
        parts = blocks[-1]["parts"]
        if not text:
            return
        if parts and parts[-1][0] == kind:
            parts[-1][1] += text
        else:
            parts.append([kind, text])

    def walk(el, kind, greek, depth):
        tag = el.tag
        if tag == "sense":
            depth += 1
            blocks.append({"n": el.get("n", ""), "level": int(el.get("level") or depth), "parts": []})
        if el.get("lang"):
            greek = el.get("lang") == "greek"
        elif tag in ("bibl", "author", "usg", "tr", "trans"):
            greek = False
        if tag in ("bibl", "ref"):
            kind = "b"
        elif tag in ("quote", "orth", "foreign"):
            kind = "q"
        elif tag in ("tr", "trans", "gloss") or (tag == "hi" and el.get("rend") == "ital" and kind != "b"):
            kind = "g"
        convert = to_unicode if greek and beta else (lambda s: s)
        add(kind, convert(el.text or ""))
        for child in el:
            walk(child, kind, greek, depth)
            add(kind, convert(child.tail or ""))
        if tag in ("author", "gramGrp", "gen", "pos", "itype", "form"):
            add(kind, " ")

    walk(entry, "", False, 0)
    for block in blocks:
        block["parts"] = [[k, re.sub(r"\s+", " ", t)] for k, t in block["parts"]]
    return [b for b in blocks if "".join(t for _, t in b["parts"]).strip()]


def shard(key):
    return int.from_bytes(hashlib.sha1(key.encode()).digest()[:2], "big") % SHARDS
