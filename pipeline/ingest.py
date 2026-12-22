"""Perseus / First1KGreek TEI XML을 내려받아 인용 단위별 JSON으로 만든다.

    python pipeline/ingest.py               # sources.json 전체
    python pipeline/ingest.py apology       # 일부만

흐름: sources.json의 CTS URN -> GitHub의 TEI XML -> parse_tei() -> save_work().
단락(DB의 passage) 하나가 화면의 한 줄이고, 번역·수정·검토의 단위다.
  운문: 한 행.      ref = "1.33"          (권.행)
  산문: 짧은 구절.  ref = "1.1.2#2"       (권.장.절#절 안의 줄 번호. 한 줄뿐이면 #을 붙이지 않는다)
        문장에서 끊고, 긴 문장은 구두점에서 더 끊는다(split_lines).
ref는 DB의 열쇠이므로, 이미 DB에 올린 작품의 자르는 규칙은 바꾸지 않는다.
"""
import re
import sys
import urllib.request
import xml.etree.ElementTree as ET

from common import ROOT, read_json, save_work
from english import write_english
from meter import write_meter

TEI = "{http://www.tei-c.org/ns/1.0}"
# 문장 끝: 구두점(뒤에 닫는 따옴표·괄호가 올 수 있다) 다음의 공백.
# 그리스어의 ;는 물음표다. 가운뎃점(·)은 문장 끝이 아니다. 라틴어의 ;도 문장 끝이 아니다.
SENTENCE_END = {"grc": re.compile(r"(?:[.;\u037e])[\]\)>”’\"']*(?=\s)"),
                "lat": re.compile(r"(?:[.?!])[\]\)>”’\"']*(?=\s)")}
# 라틴어에서 마침표가 붙어도 문장이 끝나지 않는 줄임말 (한 글자 대문자 외).
ABBREVIATIONS = {"Cn", "Ti", "Ser", "Sex", "Sp", "App", "Mam", "Kal", "Id", "Non", "Ian", "Febr", "Mart", "Apr",
                 "Mai", "Iun", "Iul", "Aug", "Sept", "Oct", "Nov", "Dec"}
SKIP = {"note", "head", "bibl", "figDesc"}
# 산문의 문장이 길면 구절 경계(쉼표, 가운뎃점, 쌍점, 줄표 등)에서 더 끊어 한 줄을 짧게 만든다.
CLAUSE_END = re.compile(r"(?:[,;:\u00b7\u0387]+[\]\)>”’\"']*(?=\s)|—)")
LINE_WIDTH = 70  # 한 줄의 목표 글자 수
LINE_MAX = 100   # 구두점이 없어 이보다 길어지면 낱말 사이에서 끊는다


def raw_url(source):
    urn_id = source["urn"].rsplit(":", 1)[1]  # tlg0012.tlg001.perseus-grc2
    group, work, _ = urn_id.split(".", 2)
    return f"https://raw.githubusercontent.com/{source['repo']}/master/data/{group}/{work}/{urn_id}.xml"


def text_of(element):
    """요소의 본문만 모은다. 편집 기호는 [ ] < > … 로 남긴다."""
    out = []

    def walk(el):
        tag = el.tag.replace(TEI, "")
        if tag not in SKIP:
            if tag == "gap":
                out.append(" … ")
            elif tag in ("lb", "pb"):
                if el.get("break") == "no":
                    joined = "".join(out).rstrip().rstrip("-‐")
                    out[:] = [joined, "\0"]  # \0: 뒤따르는 공백 제거 표시
                else:
                    out.append(" ")
            opening, closing = {"del": ("[", "]"), "add": ("<", ">")}.get(tag, ("", ""))
            out.append(opening + (el.text or ""))
            for child in el:
                walk(child)
                out.append(child.tail or "")
            out.append(closing)

    walk(element)
    text = re.sub("\0\\s*", "", "".join(out))
    return re.sub(r"\s+", " ", text).strip()


def split_sentences(text, lang):
    """산문을 문장으로 나눈다. 글자는 빠뜨리지 않는다."""
    sentences, start = [], 0
    for match in SENTENCE_END[lang].finditer(text):
        if lang == "lat" and text[match.start()] == ".":
            word = re.search(r"([^\W\d_]*)$", text[: match.start()]).group(1)
            if word in ABBREVIATIONS or (len(word) == 1 and word.isupper()) or word in ("a", "d"):
                continue
        sentences.append(text[start : match.end()].strip())
        start = match.end()
    sentences.append(text[start:].strip())
    return [t for t in sentences if t]


def split_lines(sentence):
    """문장을 LINE_WIDTH 안팎의 줄로 나눈다. 되도록 구두점에서 끊고, 글자는 빠뜨리지 않는다."""
    clauses, start = [], 0
    for match in CLAUSE_END.finditer(sentence):
        clauses.append(sentence[start : match.end()])
        start = match.end()
    clauses.append(sentence[start:])

    pieces = []
    for clause in filter(str.strip, clauses):
        while len(clause.strip()) > LINE_MAX:
            cut = clause.rfind(" ", 1, LINE_WIDTH + 1)
            if cut <= 0:
                break
            pieces.append(clause[:cut])
            clause = clause[cut:]
        pieces.append(clause)

    lines = []
    for piece in pieces:
        if lines and len((lines[-1] + piece).strip()) <= LINE_WIDTH:
            lines[-1] += piece
        else:
            lines.append(piece)
    return [line.strip() for line in lines]


def parse_tei(xml_bytes, lang):
    body = ET.fromstring(xml_bytes).find(f".//{TEI}body")
    if body is None:
        raise ValueError("TEI <body>가 없습니다")
    passages = []

    def textparts(el):
        return [c for c in el if c.tag == f"{TEI}div" and c.get("type") == "textpart"]

    def leaf(div, path):
        lines = list(div.iter(f"{TEI}l"))
        if lines:
            number = 0
            for line in lines:
                # 행 번호(n)는 생략되기도 한다(5행마다만 적는 판본). 없으면 앞 번호에 1을 더한다.
                label = line.get("n") or str(number + 1)
                digits = re.match(r"\d+", label)
                number = int(digits.group()) if digits else number + 1
                passages.append((".".join(path + [label]), text_of(line)))
            return
        ref = ".".join(path) or "1"
        rows = [line for sentence in split_sentences(text_of(div), lang) for line in split_lines(sentence)]
        for i, row in enumerate(rows, 1):
            passages.append((ref if len(rows) == 1 else f"{ref}#{i}", row))

    def walk(div, path):
        children = textparts(div)
        if not children:
            leaf(div, path)
        for child in children:
            walk(child, path + [child.get("n", "?")])

    edition = body.find(f"{TEI}div[@type='edition']")
    walk(edition if edition is not None else body, [])

    seen, result = {}, []
    for ref, text in passages:
        if not text:
            continue
        seen[ref] = seen.get(ref, 0) + 1
        if seen[ref] > 1:
            ref = f"{ref}~{seen[ref]}"
        result.append({"ref": ref, "seq": len(result) + 1, "text": text})
    return result


def wanted(ref, prefixes):
    return not prefixes or any(ref == p or ref.startswith((p + ".", p + "#")) for p in prefixes)


def ingest(source):
    url = raw_url(source)
    with urllib.request.urlopen(url, timeout=60) as response:
        passages = [p for p in parse_tei(response.read(), source["lang"]) if wanted(p["ref"], source.get("refs"))]
    if not passages:
        raise ValueError(f"{source['slug']}: 추출된 본문이 없습니다")
    for seq, passage in enumerate(passages, 1):
        passage["seq"] = seq
    meta = {k: source[k] for k in ("slug", "urn", "lang", "author", "author_ko", "title", "title_ko")}
    meta.update(source_url=url, license="CC BY-SA 4.0")
    save_work(meta, passages)
    print(f"{source['slug']}: {len(passages)}개 단락")
    if source.get("meter") == "hexameter":
        done, total = write_meter(source["slug"], source["lang"], passages)
        print(f"  운율: {total}행 중 {done}행 분석")
    if source.get("english"):
        print(f"  영역본: {write_english(source, passages)}덩어리")


if __name__ == "__main__":
    sources = read_json(ROOT / "sources.json")
    selected = [s for s in sources if not sys.argv[1:] or s["slug"] in sys.argv[1:]]
    unknown = set(sys.argv[1:]) - {s["slug"] for s in sources}
    if unknown:
        sys.exit(f"sources.json에 없는 작품: {', '.join(sorted(unknown))}")
    for source in selected:
        ingest(source)
