"""First1KGreek 판본의 여백 주석에서 Bekker 쪽·단을 읽는다.

Perseus 판본은 Bekker 번호를 milestone으로 적지만, First1KGreek의 스캔본은 쪽·단(184a)을
<note type="marginal">에, 행 번호를 <lb n="15">에 적는다. 스캔 오류(404b를 440b로)와 빠진 주석이 있으므로
"행 번호가 처음으로 돌아가면 다음 단"이라는 사실과 맞춰 보고, 앞뒤와 맞지 않는 값은 버린다.
"""
import re

TEI = "{http://www.tei-c.org/ns/1.0}"
MAX_LINE = 45       # 한 단은 40행 안팎이다. 그보다 큰 값은 오독이다.


def column_number(column):
    """'184a' -> 368. 이어지는 단은 1씩 커진다."""
    return int(column[:-1]) * 2 + (column[-1] == "b")


def column_name(number):
    return f"{number // 2}{'ab'[number % 2]}"


def read_note(text, previous):
    """여백 주석 -> 단 번호. 단 표시이지만 읽을 수 없으면 -1, 단 표시가 아니면 None."""
    plain = re.sub(r"[\s,.]", "", text).replace("Ο", "0").replace("O", "0").replace("α", "a")
    paged = plain.startswith("p")
    plain = plain.removeprefix("p")
    if plain in ("a", "b") and previous is not None:  # "b"만 적힌 곳: 앞 쪽의 둘째 단
        return previous // 2 * 2 + (plain == "b")
    found = re.fullmatch(r"(\d{2,4})([ab])", plain)
    if found and int(found[1]) >= 20:
        return column_number(found[1] + found[2]) if int(found[1]) <= 1462 else -1
    return -1 if paged and plain.isdigit() else None


def events(body):
    """본문 차례대로 ('note', 요소, 값)과 ('line', 요소, 행)."""
    previous = None
    for element in body.iter():
        tag = element.tag.replace(TEI, "")
        if tag == "note" and "margin" in f"{element.get('type')} {element.get('place')}":
            text = "".join(element.itertext())
            value = read_note(text, previous)
            if text.strip().isdigit() and 0 < int(text) <= MAX_LINE:   # 여백에 적은 행 번호
                yield "line", element, int(text)
            elif value is not None:
                previous = value if value >= 0 else previous
                yield "note", element, value
        elif tag == "lb" and (element.get("n") or "").isdigit():
            yield "line", element, int(element.get("n"))


def number_boundaries(notes):
    """경계마다 단 번호를 정한다. notes: 경계별로 읽은 주석 값들.

    보통은 1씩 커진다. 0(잘못 생긴 경계), 2(놓친 경계), 그 이상(원문의 빈 곳)에는 벌점을 주고,
    주석과 같으면 점수, 다르면 감점해서 합이 가장 큰 배열을 찾는다.
    """
    values = [v for group in notes for v in group]
    low, high = min(values) - 2, max(values) + 2
    score = {n: 0.0 for n in range(low, high + 1)}
    history = []
    for position, group in enumerate(notes):
        best, at, far = {}, None, {}
        for n in score:  # far[n]: n보다 3 이상 작은 번호 가운데 가장 좋은 것
            old = n - 3
            if old in score and (at is None or score[old] > score[at]):
                at = old
            far[n] = at
        back = {}
        for n in score:
            choices = [(score[n - step] - cost, n - step) for step, cost in ((1, 0), (0, .9), (2, 1.2)) if n - step in score]
            if far[n] is not None:
                choices.append((score[far[n]] - 4, far[n]))
            if position == 0 or not choices:
                choices = [(score[n], n)]
            total, back[n] = max(choices)
            best[n] = total + sum(1 if v == n else -.4 for v in group)
        score = best
        history.append(back)
    path = [max(score, key=score.get)]
    for back in reversed(history[1:]):
        path.append(back[path[-1]])
    return path[::-1]


def mark_bekker(body):
    """단이 시작하는 요소에 bekker-page, 행 요소에 bekker-line 속성을 단다. 여백 주석이 거의 없으면 False."""
    found = list(events(body))
    if sum(kind == "note" and value >= 0 for kind, _, value in found) < 5:
        return False

    # 1. 단의 경계: 여백 주석, 또는 행 번호가 처음으로 돌아가는 곳.
    boundaries, lines, highest = [], [], None   # highest: 지금 단에서 본 가장 큰 행
    numbers = [value for kind, _, value in found if kind == "line"]
    at = 0
    for kind, element, value in found:
        if kind == "note":
            follows = boundaries and boundaries[-1][1] and value == boundaries[-1][1][-1] + 1
            if highest is None or highest >= 15 or follows:
                boundaries.append([element, []])
                highest = 0
            if value >= 0:
                boundaries[-1][1].append(value)
            continue
        following = numbers[at + 1] if at + 1 < len(numbers) else value
        at += 1
        if value > MAX_LINE:
            continue
        if highest is None or (highest >= 20 and value <= 15 and value <= following < highest):
            boundaries.append([element, []])
            highest = 0
        if value > highest:
            highest = value
            lines.append((element, value))

    # 2. 번호 붙이기: 전체에서 주석과 가장 잘 맞는 배열을 고른다 (number_boundaries).
    previous = None
    for (element, _), number in zip(boundaries, number_boundaries([values for _, values in boundaries])):
        if number != previous:  # 같은 번호면 잘못 생긴 경계이므로 앞 단에 붙인다
            element.set("bekker-page", column_name(number))
        previous = number
    for element, value in lines:
        element.set("bekker-line", str(value))
    return True
