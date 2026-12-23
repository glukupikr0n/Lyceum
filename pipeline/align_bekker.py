"""다른 본문의 행 번호를 대조해 Bekker 번호의 '위치'만 옮긴다. 그 본문 자체는 가져오지 않는다.

    python pipeline/align_bekker.py <aristotle-reader>/corpus/greek
대상 파일: github.com/johnhboyer-sys/aristotle-reader (탭으로 나눈 '쪽·단, 행, 본문').
결과: bekker/<작품>.json {"letters": 우리 본문의 글자 수, "marks": [[글자 위치, "1a5"], ...]}. ingest.py가 읽는다.
"""
import bisect
import re
import sys
import unicodedata

from common import DATA, ROOT, read_json, write_json

K = 20   # 이만큼 이어진 글자가 두 본문에서 한 번씩만 나오면 같은 곳으로 본다
# 작품 -> 파일, Bekker 범위(결과 검산용)
WORKS = {
    "categories": ("Cat", "1a", "15b"), "on-interpretation": ("Int", "16a", "24b"),
    "topics": ("Top", "100a", "164b"), "sophistical-refutations": ("SE", "164a", "184b"),
    "history-of-animals": ("HA", "486a", "638b"), "generation-of-animals": ("GA", "715a", "789b"),
    "sense-and-sensibilia": ("Sens", "436a", "449a"), "on-memory": ("Mem", "449b", "453b"),
    "on-sleep": ("Somn", "453b", "458a"), "on-dreams": ("Insomn", "458a", "462b"),
    "on-divination-in-sleep": ("DivSomn", "462b", "464b"), "length-of-life": ("Long", "464b", "467b"),
    "youth-and-old-age": ("Juv", "467b", "470b"), "on-respiration": ("Juv", "470b", "480b"),
}


def letters(text):
    plain = unicodedata.normalize("NFD", text.lower()).replace("ς", "σ")
    return "".join(c for c in plain if "α" <= c <= "ω")


def read_lines(path):
    """(글자열, 각 행이 시작하는 위치, 각 행의 (단, 행 번호))"""
    text, starts, places = [], [], []
    at = 0
    for line in path.read_text(encoding="utf-8").splitlines():
        parts = line.split("\t")
        number = re.match(r"\d+", parts[1]) if len(parts) == 3 else None
        if line.startswith("#") or not number or "t" in parts[1]:
            continue
        body = letters(parts[2])
        starts.append(at)
        places.append((parts[0], int(number[0])))
        text.append(body)
        at += len(body)
    return "".join(text), starts, places


def anchors(ours, theirs):
    """두 글에 한 번씩만 나오는 조각의 (우리 위치, 저쪽 위치). 차례가 어긋나는 것은 뺀다."""
    def once(text):
        seen = {}
        for i in range(len(text) - K + 1):
            piece = text[i:i + K]
            seen[piece] = None if piece in seen else i
        return seen
    there = once(theirs)
    pairs = sorted((i, there[piece]) for piece, i in once(ours).items() if i is not None and there.get(piece) is not None)
    tails, chosen, links = [], [], []   # 저쪽 위치가 늘어나는 가장 긴 열
    for index, (_, j) in enumerate(pairs):
        k = bisect.bisect_left(tails, j)
        tails[k:k + 1] = [j]
        chosen[k:k + 1] = [index]
        links.append(chosen[k - 1] if k else None)
    path, index = [], chosen[-1] if chosen else None
    while index is not None:
        path.append(pairs[index])
        index = links[index]
    return path[::-1]


def place(position, found, starts, places):
    """우리 본문의 글자 위치 -> (Bekker 번호, 가장 가까운 닻까지의 거리)."""
    k = bisect.bisect_right(found, (position, float("inf"))) - 1
    near = [found[i] for i in (k, k + 1) if 0 <= i < len(found)]
    ours, theirs = min(near, key=lambda pair: abs(pair[0] - position))
    line = bisect.bisect_right(starts, theirs + position - ours) - 1
    column, number = places[max(line, 0)]
    # 다른 작품과 같이 1, 5, 10, … 행 표시로 적는다.
    return f"{column}{number - number % 5 or 1}", abs(position - ours)


def row_starts(passages):
    at, out = 0, []
    for p in passages:
        out.append(at)
        at += len(letters(p["text"]))
    return out, at


def align(passages, path):
    theirs, starts, places = read_lines(path)
    positions, total = row_starts(passages)
    found = anchors("".join(letters(p["text"]) for p in passages), theirs)
    return [place(x, found, starts, places) for x in positions], positions, total


def main(folder):
    from pathlib import Path
    for slug, (name, first, last) in WORKS.items():
        passages = read_json(DATA / f"{slug}.json")["passages"]
        labels, positions, total = align(passages, Path(folder) / f"{name}.tsv")
        marks = []
        for position, (label, _) in zip(positions, labels):
            if not marks or marks[-1][1] != label:
                marks.append([position, label])
        write_json(ROOT / "bekker" / f"{slug}.json", {"letters": total, "marks": marks})
        far = sum(distance > 200 for _, distance in labels)
        print(f"{slug}: {marks[0][1]} ~ {marks[-1][1]} (예상 {first}~{last}), 줄 {len(labels)}, 불확실 {far}")


if __name__ == "__main__":
    main(sys.argv[1])
