"""대조용 영어 번역(Perseus). 결과: web/public/data/english/<작품>.json

sources.json의 "english"(판본 id)와 "english_credit"을 쓴다. ingest.py가 부른다.
영역본은 행 단위가 아니라 몇 행·절·장 단위이므로, 그 덩어리가 시작하는 줄에 붙인다.
    {"credit": "...", "rows": {"원문 줄의 ref": "영어 덩어리"}}
"""
import re
import urllib.request
import xml.etree.ElementTree as ET

from common import DATA, write_json

TEI = "{http://www.tei-c.org/ns/1.0}"
SKIP = {f"{TEI}note", f"{TEI}head", f"{TEI}bibl"}


def url(repo, edition):
    group, work = edition.split(".")[:2]
    return f"https://raw.githubusercontent.com/{repo}/master/data/{group}/{work}/{edition}.xml"


def chunks(xml_bytes, unit):
    """[(열쇠, 글)]. unit: "line"(milestone과 card마다) / "card" / "section" / "chapter" / "all" """
    body = ET.fromstring(xml_bytes).find(f".//{TEI}body")
    out = []

    def start(key):
        if out and not "".join(out[-1][1]).strip():
            out.pop()
        out.append((key, []))

    def walk(element, path):
        if element.tag in SKIP:
            return
        kind = element.get("subtype")
        if element.tag == f"{TEI}div" and element.get("type") == "textpart" and element.get("n"):
            if kind == "book":
                path = [element.get("n")]
            elif kind == "card" and unit in ("card", "line"):
                start(".".join(path + [element.get("n")]))
            elif kind == "chapter" and unit == "chapter":
                start(".".join(path + [element.get("n")]))
            elif kind == "section" and unit == "section":
                start(element.get("n"))
        if unit == "line" and element.tag == f"{TEI}milestone" and element.get("unit") == "line":
            start(".".join(path + [element.get("n")]))
        # 문단 표시 자리에는 원본에 공백이 없을 수 있다 ("truth.First").
        if element.tag == f"{TEI}milestone" and element.get("unit") == "para" and out:
            out[-1][1].append(" ")
        if element.text and out:
            out[-1][1].append(element.text)
        for child in element:
            walk(child, path)
            if child.tail and out:
                out[-1][1].append(child.tail)
        if element.tag in (f"{TEI}l", f"{TEI}p") and out:
            out[-1][1].append(" ")

    if unit == "all":
        start("")
    walk(body, [])
    return [(key, re.sub(r"\s+", " ", "".join(parts)).strip()) for key, parts in out if "".join(parts).strip()]


def place(key, passages):
    """덩어리의 열쇠에 해당하는 첫 줄의 ref."""
    if not key:
        return passages[0]["ref"]
    for p in passages:
        if re.match(re.escape(key) + r"($|[#.a-e])", p["ref"]):  # "17"은 "17a#1"도 찾는다
            return p["ref"]
    # 그 행 번호가 원문에 없으면 같은 권의 다음 행
    book, _, line = key.rpartition(".")
    if book and line.isdigit():
        for p in passages:
            b, _, n = p["ref"].rpartition(".")
            digits = re.match(r"\d+", n)
            if b == book and digits and int(digits.group()) >= int(line):
                return p["ref"]
    return None


def write_english(source, passages):
    """영역본 파일을 쓴다. 붙인 덩어리 수를 돌려준다."""
    edition = source["english"]
    with urllib.request.urlopen(url(source.get("english_repo", source["repo"]), edition), timeout=60) as response:
        found = chunks(response.read(), source["english_unit"])
    rows = {}
    for key, text in found:
        ref = place(key, passages)
        if ref:
            rows[ref] = f"{rows[ref]} {text}" if ref in rows else text
    write_json(DATA / "english" / f"{source['slug']}.json", {"credit": source["english_credit"], "rows": rows})
    return len(rows)
