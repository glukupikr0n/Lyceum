"""Perseus / First1KGreek TEI XML을 내려받아 인용 단위별 JSON으로 만든다.

    python pipeline/ingest.py               # sources.json 전체
    python pipeline/ingest.py apology       # 일부만

흐름: sources.json의 CTS URN -> GitHub의 TEI XML -> parse_tei() -> save_work().
운문은 LINES_PER_PASSAGE행씩, 산문은 절 단위(너무 길면 MAX_CHARS에서)로 자른다.
ref는 DB의 열쇠이므로, 이미 올린 작품의 자르는 규칙은 바꾸지 않는다.
"""
import re
import sys
import urllib.request
import xml.etree.ElementTree as ET

from common import ROOT, read_json, save_work

TEI = "{http://www.tei-c.org/ns/1.0}"
LINES_PER_PASSAGE = 10
MAX_CHARS = 1500
SKIP = {"note", "head", "bibl", "figDesc"}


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


def split_long(text, limit=MAX_CHARS):
    """긴 문단은 문장 경계(. ; · ?)에서 나눈다."""
    chunks, current = [], ""
    for sentence in re.split(r"(?<=[.;·;·?!])\s+", text):
        if current and len(current) + len(sentence) + 1 > limit:
            chunks.append(current)
            current = sentence
        else:
            current = f"{current} {sentence}".strip()
    return chunks + [current] if current else chunks


def parse_tei(xml_bytes):
    body = ET.fromstring(xml_bytes).find(f".//{TEI}body")
    if body is None:
        raise ValueError("TEI <body>가 없습니다")
    passages = []

    def textparts(el):
        return [c for c in el if c.tag == f"{TEI}div" and c.get("type") == "textpart"]

    def leaf(div, path):
        lines = list(div.iter(f"{TEI}l"))
        if lines:
            for i in range(0, len(lines), LINES_PER_PASSAGE):
                group = lines[i : i + LINES_PER_PASSAGE]
                first, last = group[0].get("n", str(i + 1)), group[-1].get("n", str(i + len(group)))
                span = first if first == last else f"{first}-{last}"
                passages.append((".".join(path + [span]), "\n".join(text_of(l) for l in group)))
            return
        ref = ".".join(path) or "1"
        chunks = split_long(text_of(div))
        for i, chunk in enumerate(chunks, 1):
            passages.append((ref if len(chunks) == 1 else f"{ref}#{i}", chunk))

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
        passages = [p for p in parse_tei(response.read()) if wanted(p["ref"], source.get("refs"))]
    if not passages:
        raise ValueError(f"{source['slug']}: 추출된 본문이 없습니다")
    for seq, passage in enumerate(passages, 1):
        passage["seq"] = seq
    meta = {k: source[k] for k in ("slug", "urn", "lang", "author", "author_ko", "title", "title_ko")}
    meta.update(source_url=url, license="CC BY-SA 4.0")
    save_work(meta, passages)
    print(f"{source['slug']}: {len(passages)}개 단락")


if __name__ == "__main__":
    sources = read_json(ROOT / "sources.json")
    selected = [s for s in sources if not sys.argv[1:] or s["slug"] in sys.argv[1:]]
    unknown = set(sys.argv[1:]) - {s["slug"] for s in sources}
    if unknown:
        sys.exit(f"sources.json에 없는 작품: {', '.join(sorted(unknown))}")
    for source in selected:
        ingest(source)
