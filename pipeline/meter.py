"""닥튈로스 헥사메터(6보격) 운율 분석. 결과: web/public/data/meter/<작품>.json

sources.json에 "meter": "hexameter"인 작품만 처리하며, ingest.py가 부른다.

방법: 음절마다 "장 / 단 / 둘 다 가능"을 정한 뒤, 6보격의 32가지 배열 가운데 무리(벌점)가
가장 적은 것을 고른다. 그리스어 α ι υ와 라틴어 홑모음은 길이를 표기로 알 수 없어 "둘 다"로 둔다.
기계 분석이므로 틀릴 수 있다. 똑같이 가능한 배열이 여럿이면 갈리는 음절에는 표시를 하지 않고,
무리 없이는 맞지 않는 행은 결과를 내지 않는다.

출력: {ref: [[글자, 표시], ...]}  표시는 "—"(장) "⏑"(단) "×"(끝 음절) ""(없음).
      글자 "|"는 운각 경계, "‖"는 중간 휴지(카이수라).
"""
import itertools
import unicodedata

from common import DATA, write_json

LONG, SHORT, ANY = "L", "S", "?"
GREEK_VOWELS = "αεηιουω"
GREEK_DIPHTHONGS = {"αι", "ει", "οι", "υι", "αυ", "ευ", "ου", "ηυ", "ωυ"}
LATIN_VOWELS = "aeiouy"
LATIN_DIPHTHONGS = {"ae", "oe", "au"}
MUTES = set("πβφτδθκγχ") | set("pbtdcgf")
LIQUIDS = set("λρμν") | set("lr")
DOUBLE = set("ζξψxz")
# 자음만 센다. 생략 부호(ʼ)는 유니코드상 "글자"라서 isalpha()로 세면 안 된다.
CONSONANTS = {"grc": set("βγδζθκλμνξπρσςτφχψϝ"), "lat": set("bcdfgjklmnpqrstvxzi")}
MAX_COST = 6  # 이보다 무리가 크면 분석을 포기한다


def letters(text):
    """[(원래 글자 조각, 밑글자, 결합 기호 집합)]"""
    out = []
    for char in unicodedata.normalize("NFD", text):
        if unicodedata.combining(char) and out:
            out[-1][0] += char
            out[-1][2].add(char)
        else:
            out.append([char, char.lower(), set()])
    return out


class Syllable:
    def __init__(self, start, end, long_by_nature, diphthong):
        self.start, self.end = start, end  # 모음이 차지하는 글자 범위
        self.nature = long_by_nature       # LONG / SHORT / ANY
        self.diphthong = diphthong
        self.options = {}                  # {길이: 벌점}


def nuclei(units, lang):
    """모음(음절핵)을 찾는다."""
    found, i = [], 0
    while i < len(units):
        base = units[i][1]
        next_unit = units[i + 1] if i + 1 < len(units) else None
        if lang == "grc":
            if base not in GREEK_VOWELS:
                i += 1
                continue
            marks = units[i][2]
            # 첫 모음에 악센트나 숨표가 있으면 겹모음이 아니다. 둘째 모음의 분음 부호(¨)도 마찬가지.
            if next_unit and base + next_unit[1] in GREEK_DIPHTHONGS and "\u0308" not in next_unit[2] and not marks:
                found.append(Syllable(i, i + 2, LONG, True))
                i += 2
                continue
            if base in "ηω" or "\u0342" in marks or "\u0345" in marks:
                nature = LONG
            else:
                nature = SHORT if base in "εο" else ANY
            found.append(Syllable(i, i + 1, nature, False))
            i += 1
        else:
            if base not in LATIN_VOWELS:
                i += 1
                continue
            previous = units[i - 1][1] if i else " "
            after_ng = previous == "g" and i > 1 and units[i - 2][1] == "n" and next_unit and next_unit[1] in LATIN_VOWELS
            if base == "u" and (previous == "q" or after_ng):  # qu, ngu는 자음 하나
                i += 1
                continue
            if base == "i" and next_unit and next_unit[1] in LATIN_VOWELS:
                before = units[i - 1][1] if i else " "
                if not before.isalpha() or before in LATIN_VOWELS:  # 자음 i (iam, Troia)
                    i += 1
                    continue
            if next_unit and base + next_unit[1] in LATIN_DIPHTHONGS and "\u0308" not in next_unit[2]:
                found.append(Syllable(i, i + 2, LONG, True))
                i += 2
                continue
            found.append(Syllable(i, i + 1, ANY, False))
            i += 1
    return found


def between(units, syllables, i, lang):
    """i번째 모음과 다음 모음 사이: (자음 목록, 낱말 경계가 있는가, 경계 뒤의 자음 수)"""
    stop = syllables[i + 1].start if i + 1 < len(syllables) else len(units)
    consonants, boundary, after = [], False, 0
    for j in range(syllables[i].end, stop):
        base = units[j][1]
        if base.isspace():
            boundary = True
        elif base in CONSONANTS[lang]:
            consonants.append(base)
            after += boundary
            # 모음 사이의 자음 i는 두 배로 센다 (Troia)
            if lang == "lat" and base == "i" and j and units[j - 1][1] in LATIN_VOWELS:
                consonants.append(base)
    return consonants, boundary, after


def analyse(units, lang):
    """음절마다 가능한 길이와 벌점을 정한다. 라틴어의 탈락(elision) 음절은 뺀다."""
    syllables = nuclei(units, lang)
    kept = []
    for i, syllable in enumerate(syllables):
        consonants, boundary, after = between(units, syllables, i, lang)
        last = i == len(syllables) - 1
        if lang == "lat" and boundary and not last and not after and consonants in ([], ["m"]):
            continue  # 모음(또는 모음+m)으로 끝난 낱말 뒤에 모음이 오면 탈락한다
        nature = syllable.nature
        if len(consonants) >= 2 or any(c in DOUBLE for c in consonants):
            if len(consonants) == 2 and consonants[0] in MUTES and consonants[1] in LIQUIDS:
                options = {LONG: 0.2, SHORT: 0.2} if nature != LONG else {LONG: 0}  # 폐쇄음+유음
            else:
                options = {LONG: 0}
        elif nature == LONG:
            options = {LONG: 0}
            if boundary and not consonants:
                options[SHORT] = 1  # 낱말 끝 장모음이 모음 앞에서 짧아짐 (correptio epica)
        elif nature == SHORT:
            options = {SHORT: 0, LONG: 4}  # 운율상 늘임 (디감마 등)
        else:
            options = {LONG: 0, SHORT: 0}
            if not consonants and lang == "lat":
                options[LONG] = 0.3  # 모음 앞의 모음은 대개 짧다
        syllable.options = options
        kept.append(syllable)
    return kept


def synizesis_pairs(units, syllables, lang):
    """한 음절로 합칠 수 있는 이웃 모음: 그리스어는 ε + 모음(εω, εα ...), 라틴어는 e, i, u + 모음 (deinde, dehinc).
    둘째 모음에 분음 부호(¨)가 있으면 합치지 않는다."""
    first = "ε" if lang == "grc" else "eiu"
    pairs = []
    for i in range(len(syllables) - 1):
        gap = [units[j][1] for j in range(syllables[i].end, syllables[i + 1].start)]
        second = units[syllables[i + 1].start]
        if (syllables[i].end - syllables[i].start == 1 and units[syllables[i].start][1] in first
                and gap in ([], ["h"]) and "\u0308" not in second[2]):
            pairs.append(i)
    return pairs


def patterns():
    for feet in itertools.product(("LSS", "LL"), repeat=5):
        yield [*feet, "L?"]


def solve(units, syllables, lang):
    """[(벌점, 운각 배열, 음절 목록)] 중 가장 좋은 것들."""
    best, cost_best = [], MAX_COST
    pairs = synizesis_pairs(units, syllables, lang)
    for count in (0, 1, 2):
        for chosen in itertools.combinations(pairs, count):
            if any(b - a < 2 for a, b in zip(chosen, chosen[1:])):
                continue
            merged, skip = [], False
            for i, syllable in enumerate(syllables):
                if skip:
                    skip = False
                    continue
                if i in chosen:
                    joined = Syllable(syllable.start, syllables[i + 1].end, LONG, True)
                    joined.options = {LONG: 0}
                    merged.append(joined)
                    skip = True
                else:
                    merged.append(syllable)
            for feet in patterns():
                marks = "".join(feet)
                if len(marks) != len(merged):
                    continue
                cost = 3 * count + (0.1 if feet[4] == "LL" else 0)  # 다섯째 운각은 대개 닥튈로스
                for mark, syllable in zip(marks, merged):
                    if mark != "?":
                        cost += syllable.options.get(mark, 100)
                if cost < cost_best - 1e-9:
                    best, cost_best = [(cost, feet, merged)], cost
                elif abs(cost - cost_best) < 1e-9:
                    best.append((cost, feet, merged))
    return best


def scan(text, lang):
    """한 행을 [[글자, 표시], ...]로. 분석할 수 없으면 None."""
    units = letters(text)
    solutions = solve(units, analyse(units, lang), lang)
    if not solutions:
        return None
    _, feet, syllables = solutions[0]
    agreed = []  # 음절별 표시: 모든 최선의 해가 같을 때만 확정
    for i, syllable in enumerate(syllables):
        values = set()
        for _, other_feet, other in solutions:
            for j, candidate in enumerate(other):
                if candidate.start == syllable.start and candidate.end == syllable.end:
                    values.add("".join(other_feet)[j])
        agreed.append({"L": "—", "S": "⏑", "?": "×"}[values.pop()] if len(values) == 1 else "")

    # 음절의 경계: 모음 사이 자음이 둘 이상이면 첫 자음은 앞 음절에 붙인다.
    cuts = [0]
    for i in range(len(syllables) - 1):
        span = range(syllables[i].end, syllables[i + 1].start)
        consonants = [j for j in span if units[j][1] in CONSONANTS[lang] or units[j][1] == "h"]
        spaces = [j for j in span if units[j][1].isspace()]
        if spaces:
            cuts.append(spaces[-1] + 1)
        elif len(consonants) >= 2:
            cuts.append(consonants[1])
        else:
            cuts.append(consonants[0] if consonants else syllables[i + 1].start)
    cuts.append(len(units))
    chunks = [unicodedata.normalize("NFC", "".join(u[0] for u in units[a:b])) for a, b in zip(cuts, cuts[1:])]

    foot_ends, total = set(), 0
    for foot in feet:
        total += len(foot)
        foot_ends.add(total - 1)
    third = len(feet[0]) + len(feet[1])
    fourth = third + len(feet[2])
    word_end = lambda i: i < len(chunks) - 1 and chunks[i].endswith((" ", ",", ";", "·", "."))
    options = [third, third + 1 if len(feet[2]) == 3 else None, fourth]
    caesura = next((i for i in options if i is not None and word_end(i)), None)
    out = []
    for i, (chunk, mark) in enumerate(zip(chunks, agreed)):
        out.append([chunk, mark])
        if i == caesura:
            out.append(["‖", ""])
        if i in foot_ends and i < len(chunks) - 1:
            out.append(["|", ""])
    return out


def write_meter(slug, lang, passages):
    """작품의 운율 파일을 쓴다. (분석한 행 수, 전체 행 수)"""
    rows = {p["ref"]: result for p in passages if (result := scan(p["text"], lang))}
    write_json(DATA / "meter" / f"{slug}.json", rows)
    return len(rows), len(passages)
