"""Perseus / First1KGreek TEI XML을 내려받아 인용 단위별 JSON으로 만든다.

    python pipeline/ingest.py               # sources.json 전체
    python pipeline/ingest.py plato-apologia-socratis       # 일부만

흐름: sources.json의 CTS URN -> GitHub의 TEI XML -> parse_tei() -> save_work().
단락(DB의 passage) 하나가 화면의 한 줄이고, 번역·수정·검토의 단위다.
  운문: 한 행.      ref = "1.33"          (권.행). 비극은 "394a"처럼 행 번호만.
  희곡과 대화편의 화자는 본문에 섞지 않고 "speaker"에 따로 적는다.
  산문: 짧은 구절.  ref = "1.1.2#2"       (권.장.절#절 안의 줄 번호. 한 줄뿐이면 #을 붙이지 않는다)
  플라톤:           ref = "17a#2"         (Stephanus 쪽·절)
  아리스토텔레스:   ref = "1094a5#2"      (Bekker 쪽·단·행. 원문에 적힌 행 표시(5행 간격)를 따른다)
        문장에서 끊고, 긴 문장은 구두점에서 더 끊는다(split_lines).
ref는 DB의 열쇠다. 번역·댓글이 달린 작품은 규칙을 고쳐도 DB에 반영되지 않는다(sync.py의 replace_changed).
"""
import bisect
import re
import sys
import unicodedata
import urllib.request
import xml.etree.ElementTree as ET

from align_bekker import letters
from bekker import mark_bekker
from common import ROOT, read_json, save_work
from meter import write_meter

TEI = "{http://www.tei-c.org/ns/1.0}"
# 문장 끝: 구두점(뒤에 닫는 따옴표·괄호가 올 수 있다) 다음의 공백. 그리스어는 원본에 공백이 빠진 곳에서도 끊는다.
# 그리스어의 ;는 물음표다. 윗점(· U+0387, 흔히 U+00B7로 입력)에서도 끊는다. 라틴어의 ;은 문장 끝이 아니다.
SENTENCE_END = {"grc": re.compile(r"(?<=\S)(?:[.!;\u037e\u0387\u00b7])[\]\)>”’\"']*(?=\s|[\u0370-\u03ff\u1f00-\u1fff])"),
                "lat": re.compile(r"(?:[.?!])[\]\)>”’\"']*(?=\s)")}
# 라틴어에서 마침표가 붙어도 문장이 끝나지 않는 줄임말 (한 글자 대문자 외).
ABBREVIATIONS = {"Cn", "Ti", "Ser", "Sex", "Sp", "App", "Mam", "Kal", "Id", "Non", "Ian", "Febr", "Mart", "Apr",
                 "Mai", "Iun", "Iul", "Aug", "Sept", "Oct", "Nov", "Dec"}
SKIP = {"note", "head", "bibl", "figDesc"}
# 줄 끝에서 끊긴 낱말("δύ- ναμις"). 뒤의 것들은 온전한 낱말이라 붙이지 않는다.
BROKEN = re.compile(r"([\u0370-\u03ff\u1f00-\u1fff]+)[-‐] (?=[α-ωἀ-ῷ])")
WHOLE_WORDS = {"ὧν", "ἂν", "ληπτέον", "μιάλιστα"}
# 그리스어 원본의 입력 오류 가운데 규칙으로 바로잡을 수 있는 것.
GREEK = r"\u0370-\u0373\u0386\u0388-\u03ff\u1f00-\u1fff"  # 윗점(U+0387)·물음표(U+037E)는 뺀다
# 모양이 같은 라틴 글자로 잘못 입력한 것
LOOKALIKE = str.maketrans("ABEHIKMNOPTXYZoiv", "ΑΒΕΗΙΚΜΝΟΡΤΧΥΖοιν")
FIXES = [
    (re.compile(r"[\x80-\x9f]"), ""),                                   # 깨진 제어 문자
    (re.compile(r'"3(?!\d)'), '"'),                                      # 따옴표에 붙은 3
    (re.compile(rf"(?<=[{GREEK}])ΜΕΝ\b"), "μεν"),                        # 어미가 대문자가 됨 ("σκοποῦΜΕΝ")
    (re.compile(rf"(?<![^\s\[<(])\d+ ?[ab] (?=[{GREEK}])"), ""),          # 본문에 섞인 쪽 표시 ("319 b")
    (re.compile(rf"(?<![^\s\[<(])\d+\.? (?=[{GREEK}'])"), ""),             # 장 번호·각주 번호
    (re.compile(rf"(?<=[{GREEK}])\d+|(?<![^\s\[<(])\d+(?=[{GREEK}])"), ""),
    (re.compile(rf"ς(?=[{GREEK}]{{2}})"), "ς "),                          # 빠진 띄어쓰기
]


def fix_greek(text):
    if not re.search(rf"[{GREEK}]", text):
        return text

    def lookalike(match):
        word = match.group()
        latin = re.findall("[A-Za-z]", word)
        greek = re.search(rf"[{GREEK}]", word)
        return word.translate(LOOKALIKE) if greek and latin and all(ord(c) in LOOKALIKE for c in latin) else word

    text = re.sub(r"\S+", lookalike, text)
    for pattern, replacement in FIXES:
        text = pattern.sub(replacement, text)
    # 낱말 뒤에 대문자가 바로 붙은 것 ("τὸΑΔ"). 한 글자 뒤는 모음 축약("κἈ")이라 둔다.
    return re.sub(rf"(?<=[{GREEK}]{{2}})(?=[{GREEK}])",
                  lambda m: " " if m.string[m.start()].isupper() and m.string[m.start() - 1].islower() else "", text)


# 원본 파일에 태그 없이 본문 사이에 섞인 비평 장치(라틴어 편집 주). 적힌 글자 그대로 지운다.
APPARATUS = {
    "aristoteles-de-caelo": [
        "δὴ] δὲ ex uno codice Βekker. 273b 5. ὁμοειδὲς cum Simpl. Torstrik, ὁμοιοειδὲς Bekker.",
        "εἰ δʼ ἡ ταχυτής om. Bekker errore typogr. 276 b 6. βιαζομένου] βιασαμένου al. 9. τῶν λεγομένων] ὧν λέγομεν al.",
        "b 16. δὲ] δὴ Alex. apud Simpl. 22. τούτων] τῶν ἄλλων Alex. apud Simpl. 26. καὶ] καὶ τὸ al.",
    ],
    "aristoteles-de-generatione-et-corruptione": [
        "οὐκ om. Bekker errore typogr.",
        "τῆς τε ἁπλῆς καὶ τῆς τινὸς, πῶς ἐστὶ Bonitz. τῇς ἁπλῆς καὶ τίνος ἐστὶ καὶ πῶς ἐστὶ duo codd. "
        "τῆς ἁπλῆς τῆς τινὸς καὶ ἀπλῶς ἐστι unus cod. τῆς ἁπλῆς, τίνος καὶ πῶς ἐστὶ Βekker.",
        "ὅτι 33 ἑκάτερα cod. E et Philop., ἑκάτερον cum ceteris Bekker. 331a 10. ἀλλοίωσις] ἡ ἀλλοίωσις al.",
    ],
}
# 쪽 번호 경계 표시. text_of가 본문 속에 \x01…\x02 로 남긴다: Stephanus는 17a, Bekker는 쪽 P1094a와 행 L5.
PAGINATIONS = ("Stephanus", "Bekker")
DRAMA_PARTS = {"episode", "choral", "strophe", "antistrophe", "epode", "anapests", "kommos", "dialogue", "lyric", "lyrics", "prologue", "parodos", "stasimon", "exodos"}
MARK = re.compile("\x01([^\x02]*)\x02")
def raw_url(source):
    urn_id = source["urn"].rsplit(":", 1)[1]  # tlg0012.tlg001.perseus-grc2
    group, work, _ = urn_id.split(".", 2)
    return f"https://raw.githubusercontent.com/{source['repo']}/master/data/{group}/{work}/{urn_id}.xml"


def strip_apparatus(xml_bytes, slug):
    """APPARATUS의 글을 원본에서 지운다. 못 찾으면 원본이 바뀐 것이므로 멈춘다.
    사이에 끼어 있는 여백 주석(Bekker 번호)은 남긴다. 악센트 부호의 두 가지 부호값(oxia·tonos)은 같게 본다.
    """
    text = xml_bytes.decode()
    between = r'(?:\s|<note[^>]*type="marginal"[^>]*>[^<]*</note>)+'
    for note in APPARATUS.get(slug, []):
        same = "".join(unicodedata.normalize("NFC", c) for c in text)  # 글자 수는 그대로다
        pattern = between.join(re.escape(unicodedata.normalize("NFC", word)) for word in note.split())
        spans = [m.span() for m in re.finditer(pattern, same)]
        if len(spans) != 1:
            raise ValueError(f"{slug}: 지울 편집 주를 찾지 못했습니다: {note[:30]}")
        begin, end = spans[0]
        kept = "".join(re.findall(r"<note[^>]*>[^<]*</note>", text[begin:end]))
        text = f"{text[:begin]} {kept} {text[end:]}"
    return text.encode()


def is_skipped(el):
    """본문이 아닌 요소. 단, 스캔 오류로 본문을 감싼 <note>(종류 표시가 없고 쪽·행 경계가 든 것)는 본문이다."""
    tag = el.tag.replace(TEI, "")
    if el.get("n") == "reference":  # 단편의 출전 표기 ("Cf. Bekk. An. ...")
        return True
    if tag == "note" and not el.get("type") and not el.get("place"):
        return not any(child.tag in (f"{TEI}lb", f"{TEI}pb") for child in el)
    return tag in SKIP


def text_of(element):
    """요소의 본문만 모은다. 편집 기호는 [ ] < > … 로 남긴다."""
    out = []

    def walk(el, parent=""):
        tag = el.tag.replace(TEI, "")
        # 여백 주석에서 읽은 Bekker 번호 (bekker.py)
        if el.get("bekker-page"):
            out.append(f"\x01P{el.get('bekker-page')}\x02")
        if el.get("bekker-line"):
            out.append(f"\x01L{el.get('bekker-line')}\x02")
        if tag == "speaker" or (tag == "label" and parent in ("said", "sp")):
            name = " ".join("".join(el.itertext()).split())
            out.append(f" \x01S{name}\x02 " if name else " ")
        elif not is_skipped(el):
            if tag == "milestone" and el.get("resp") == "Stephanus" and el.get("n"):
                out.append(f"\x01{el.get('n')}\x02")
            if tag == "milestone" and (el.get("resp") or "").lower() == "bekker" and el.get("n"):
                kind = {"page": "P", "line": "L"}.get(el.get("unit"))
                if el.get("unit") == "section" and re.fullmatch(r"\d+[ab]", el.get("n")):
                    kind = "P"
                if kind:
                    out.append(f"\x01{kind}{el.get('n')}\x02")
            # 문단(화자 교체) 표시 자리에는 원본에 공백이 없을 수 있다. 넣지 않으면 "ἔγωγε.ἴθι"처럼 붙어 문장이 안 끊긴다.
            if tag == "milestone" and el.get("unit") == "para":
                out.append(" ")
            if tag == "gap":
                out.append(" … ")
            elif tag in ("lb", "pb"):
                if el.get("break") == "no":
                    joined = "".join(out).rstrip().rstrip("-‐")
                    out[:] = [joined, "\0"]  # \0: 뒤따르는 공백 제거 표시
                else:
                    out.append(" ")
            if tag == "l":  # 산문에 인용한 시구의 행이 붙어 버리지 않게 한다
                out.append(" ")
            opening, closing = {"del": ("[", "]"), "add": ("<", ">")}.get(tag, ("", ""))
            out.append(opening + (el.text or ""))
            for child in el:
                walk(child, tag)
                out.append(child.tail or "")
            out.append(closing)

    walk(element)
    text = re.sub("\0\\s*", "", "".join(out))
    text = re.sub(r"\s+", " ", text).strip()
    text = BROKEN.sub(lambda m: m.group(0) if m.group(1) in WHOLE_WORDS else m.group(1), text)
    return fix_greek(text)


def split_sentences(text, lang):
    """산문을 문장으로 나눈다. 글자는 빠뜨리지 않는다."""
    ends, start = [], 0
    for match in SENTENCE_END[lang].finditer(text):
        if lang == "lat" and text[match.start()] == ".":
            word = re.search(r"([^\W\d_]*)$", text[: match.start()]).group(1)
            if word in ABBREVIATIONS or (len(word) == 1 and word.isupper()) or word in ("a", "d"):
                continue
        ends.append(match.end())
    spans = []
    for end in [*ends, len(text)]:
        piece = text[start:end].strip()
        # 글자 없이 구두점만 남은 조각(".", "—")은 앞 문장에 붙인다.
        if spans and piece and not re.search(r"[^\W\d_]", piece):
            spans[-1][1] = end
        elif piece:
            spans.append([start, end])
        start = end
    return [text[a:b].strip() for a, b in spans]


def parse_tei(xml_bytes, lang):
    """줄 나누기 규칙 (한 줄 = 번역 한 칸):
      운문: 원문의 한 행(<l>)이 한 줄. 문장부호가 있어도 끊지 않고, 문장이 이어져도 합치지 않는다.
      산문: 한 문장이 한 줄. 마침표·느낌표·물음표(그리스어는 ;)와 그리스어 윗점(·)에서만 끊는다.
    """
    body = ET.fromstring(xml_bytes).find(f".//{TEI}body")
    if body is None:
        raise ValueError("TEI <body>가 없습니다")
    passages = []
    # Stephanus·Bekker 번호가 있으면 문장이 장(div) 경계를 넘으므로, 글을 모아 두었다가 한꺼번에 나눈다.
    paged = next((m.get("resp").title() for m in body.iter(f"{TEI}milestone")
                  if (m.get("resp") or "").title() in PAGINATIONS), None)
    opening = None      # 여백 주석은 첫 문장 중간에 놓일 수 있어, 글 첫머리의 단을 따로 기억한다
    if paged is None and mark_bekker(body):
        paged = "Bekker"
        opening = next(el.get("bekker-page") for el in body.iter() if el.get("bekker-page"))
    pending = []        # 아직 나누지 않은 산문
    section = [None]    # 지금까지 지나온 마지막 번호 (17a, 1094a5)
    page = [None]       # Bekker의 지금 쪽·단 (1094a)
    section[0] = page[0] = opening

    def name_of(mark):
        if paged != "Bekker":
            return mark
        if mark[0] == "P":
            page[0] = mark[1:]
            return page[0]
        return page[0] + mark[1:] if page[0] else section[0]

    def textparts(el):
        return [c for c in el if c.tag == f"{TEI}div" and c.get("type") == "textpart"]

    counts = {}         # 번호마다 지금까지 시작한 문장 수. 권이 바뀌어도 같은 쪽이 이어질 수 있다.

    def flush():
        """모아 둔 글을 문장으로 나눈다. ref는 "문장이 시작하는 절#그 절의 몇째 문장"(17a#3)."""
        # [앞부분, 절 이름, 그 절의 글, 절 이름, ...] -> 표시를 뺀 글과, 절이 시작하는 위치
        parts = MARK.split(" ".join(pending))
        pending.clear()
        clean, starts, speakers = "", [(0, section[0])], {}
        for index, part in enumerate(parts):
            if index % 2 and part.startswith("S"):
                speakers[len(clean)] = part[1:]  # 여기서 화자가 바뀐다
            elif index % 2:
                name = name_of(part)
                section[0] = name
                starts.append((len(clean), name))
            else:
                clean += part.lstrip() if not clean or clean.endswith(" ") else part
        # 화자가 바뀌는 곳에서는 문장이 끝나지 않았어도 끊는다.
        cuts = sorted({0, len(clean), *speakers})
        for begin, end in zip(cuts, cuts[1:]):
            speaker, at = speakers.get(begin, ""), begin
            for sentence in split_sentences(clean[begin:end], lang):
                at = clean.index(sentence, at)
                label = [name for offset, name in starts if offset <= at][-1] or "1"
                counts[label] = counts.get(label, 0) + 1
                passages.append((f"{label}#{counts[label]}", sentence, speaker))
                speaker = ""  # 같은 사람의 말은 첫 줄에만 적는다
                at += len(sentence)

    def leaf(div, path):
        lines = list(div.iter(f"{TEI}l"))
        # 산문에 인용한 시구(<l>)가 있다고 운문으로 보면 둘레의 산문이 사라진다.
        # 쪽 번호가 있는 작품은 산문이고, 그 밖에는 글의 절반 넘게가 <l> 안에 있어야 운문이다.
        verse = bool(lines) and not paged and 2 * sum(len(text_of(x)) for x in lines) > len(text_of(div))
        if verse:
            flush()
            number = 0
            for line in lines:
                # 행 번호(n)는 생략되기도 한다(5행마다만 적는 판본). 없으면 앞 번호에 1을 더한다.
                label = line.get("n") or str(number + 1)
                digits = re.match(r"\d+", label)
                number = int(digits.group()) if digits else number + 1
                passages.append((".".join(path + [label]), MARK.sub("", text_of(line)).strip()))
        elif paged:
            if text_of(div).strip():
                pending.append(text_of(div))
        else:  # 그 밖의 산문은 장·절이 인용 단위라 그 안에서만 나눈다
            ref = ".".join(path) or "1"
            rows = split_sentences(text_of(div), lang)
            for i, row in enumerate(rows, 1):
                passages.append((ref if len(rows) == 1 else f"{ref}#{i}", row))

    def walk(div, path):
        children = textparts(div)
        if not children:
            leaf(div, path)
            return
        # 하위 구획 바깥에 바로 적힌 문단과 번호 표시도 차례대로 담는다. 버리면 본문이 빠진다.
        own = ET.Element(div.tag)
        own.text = div.text
        for element in div:
            if element in children:
                leaf(own, path)
                own = ET.Element(div.tag)
                if element.get("subtype") == "book":  # 문장이 권을 넘어 합쳐지지 않게 한다
                    flush()
                walk(element, path + [element.get("n", "?")])
                own.text = element.tail
            else:
                own.append(element)
        leaf(own, path)

    def verse_work():
        """서사시·희곡: 합창·대화 같은 구획에 상관없이 모든 <l>을 적힌 차례대로 담는다."""
        speaker, number = "", 0

        def scan(el, path):
            nonlocal speaker, number
            tag = el.tag.replace(TEI, "")
            if tag == "speaker":
                speaker = " ".join("".join(el.itertext()).split())
            elif tag == "l":
                label = el.get("n") or str(number + 1)
                digits = re.match(r"\d+", label)
                number = int(digits.group()) if digits else number + 1
                text = MARK.sub("", text_of(el)).strip()
                if text:
                    passages.append((".".join(path + [label]), text, speaker))
                    speaker = ""
            elif not is_skipped(el):
                # 권·단편 번호는 줄 번호 앞에 붙인다. 합창·대화 같은 극의 구획은 번호가 아니다.
                if tag == "div" and el.get("type") == "textpart" and el.get("n") \
                        and (el.get("subtype") or "").lower() not in DRAMA_PARTS:
                    path, number = path + [el.get("n")], 0
                for child in el:
                    scan(child, path)

        scan(edition, [])

    edition = body.find(f"{TEI}div[@type='edition']")
    edition = edition if edition is not None else body
    in_lines = sum(len(text_of(x)) for x in edition.iter(f"{TEI}l"))
    if not paged and 2 * in_lines > len(MARK.sub("", text_of(edition))):
        verse_work()
    else:
        walk(edition, [])
    if pending:
        flush()

    seen, result = {}, []
    for ref, text, *speaker in passages:
        if not text:
            continue
        seen[ref] = seen.get(ref, 0) + 1
        if seen[ref] > 1:
            ref = f"{ref}~{seen[ref]}"
        row = {"ref": ref, "seq": len(result) + 1, "text": text}
        if speaker and speaker[0]:
            row["speaker"] = speaker[0]
        result.append(row)
    return result


def wanted(ref, prefixes):
    return not prefixes or any(ref == p or ref.startswith((p + ".", p + "#")) for p in prefixes)


def apply_bekker(passages, table):
    """원문 파일에 Bekker 번호가 없는 작품: bekker/<작품>.json의 위치대로 ref를 다시 단다 (align_bekker.py)."""
    at, counts = 0, {}
    positions = [mark[0] for mark in table["marks"]]
    for passage in passages:
        label = table["marks"][max(bisect.bisect_right(positions, at) - 1, 0)][1]
        counts[label] = counts.get(label, 0) + 1
        passage["ref"] = f"{label}#{counts[label]}"
        at += len(letters(passage["text"]))
    if at != table["letters"]:  # 원문이 바뀌면 위치가 어긋난다
        raise ValueError("원문이 바뀌었습니다. pipeline/align_bekker.py를 다시 실행하세요.")


def clean_ocr(text):
    """csel-dev는 옛 판본을 글자 인식한 것이라 각주 번호와 여백의 행 번호가 본문에 섞여 있다. 확실한 것만 지운다."""
    text = re.sub(r"(?<=[A-Za-z])- (?:\d+ |j )?(?=[a-z])", "", text)  # 줄 끝에서 끊긴 낱말
    text = re.sub(r"(?<=[a-z])\d+(?![\w.])", "", text)  # 낱말에 붙은 각주 번호
    text = re.sub(r"(?<![\w,.])0(?= [a-z])", "O", text)  # 감탄사 O를 숫자 0으로 읽은 것
    text = re.sub(r"(?<![\w.,:])(?:\d*[05]) (?=[a-z])", "", text)  # 5행마다 적힌 행 번호
    return " ".join(text.split())


def read_tei(url, source):
    with urllib.request.urlopen(url, timeout=60) as response:
        xml = strip_apparatus(response.read(), source["slug"])
    return [p for p in parse_tei(xml, source["lang"]) if wanted(p["ref"], source.get("refs"))]


def read_parts(source):
    """짧은 글이 파일마다 나뉜 묶음(호메로스 찬가)을 한 작품으로 잇는다. 줄 번호 앞에 글 번호를 붙인다.
    urn은 작품 번호가 빠진 묶음 urn(tlg0013), parts는 글의 수.
    """
    group, passages = source["urn"].rsplit(":", 1)[1], []
    for n in range(1, source["parts"] + 1):
        part = {**source, "urn": f"{source['urn']}.tlg{n:03d}.{source['edition']}"}
        passages += [{**p, "ref": f"{n}.{p['ref']}"} for p in read_tei(raw_url(part), source)]
    return f"https://github.com/{source['repo']}/tree/master/data/{group}", passages


def scrub(passages):
    """그리스어 판본에 본문처럼 섞인 편집자 글을 걷어낸다(sources.json의 scrub).

    사본의 장 번호(26v)와 깨진 문자 표기(x003E;)를 지우고, 그리스 문자보다
    라틴 문자가 많거나 그리스 문자가 없는 줄은 버린다.
    """
    kept = []
    for passage in passages:
        text = re.sub(r"x00[0-9A-F]{2};|(?<![\w.])\d+ ?[rv](?![\w.])", "", passage["text"])
        text = " ".join(text.split())
        greek = len(re.findall(r"[\u0370-\u03ff\u1f00-\u1fff]", text))
        if greek and greek >= len(re.findall(r"[A-Za-z]", text)):
            kept.append({**passage, "text": text})
    return kept


def ingest(source):
    if source.get("parts"):
        url, passages = read_parts(source)
    else:
        url = raw_url(source)
        passages = read_tei(url, source)
    if not passages:
        raise ValueError(f"{source['slug']}: 추출된 본문이 없습니다")
    if source["repo"].endswith("csel-dev"):
        for passage in passages:
            passage["text"] = clean_ocr(passage["text"])
            passage["ref"] = passage["ref"].replace("?", "praef")  # 번호 없는 구획은 머리말이다
        passages = [p for p in passages if p["text"]]
    # 옛 판본의 장 머리(CAP. / I.)가 본문 줄로 들어온 것은 뺀다.
    passages = [p for p in passages if not re.fullmatch(r"CAP\.|[IVXLΙΧ]+\.", p["text"])]
    # 근대 편집자가 붙인 색인·정오표·사본 기호(와 sources.json의 drop에 적은 구역)는 본문이 아니다.
    skip = ["indices", "index_\\w+", "addenda", "sigla", *source.get("drop", [])]
    passages = [p for p in passages if not re.match(rf"(?:{'|'.join(skip)})(?:[.#]|$)", p["ref"])]
    if source.get("scrub"):
        passages = scrub(passages)
    table = read_json(ROOT / "bekker" / f"{source['slug']}.json")
    if table:
        apply_bekker(passages, table)
    for seq, passage in enumerate(passages, 1):
        passage["seq"] = seq
    meta = {k: source[k] for k in ("slug", "urn", "lang", "author", "author_ko", "title", "title_ko")}
    meta.update(source_url=url, license="CC BY-SA 4.0")
    save_work(meta, passages)
    print(f"{source['slug']}: {len(passages)}개 단락")
    if source.get("meter") == "hexameter":
        done, total = write_meter(source["slug"], source["lang"], passages)
        print(f"  운율: {total}행 중 {done}행 분석")


if __name__ == "__main__":
    sources = read_json(ROOT / "sources.json")
    selected = [s for s in sources if not sys.argv[1:] or s["slug"] in sys.argv[1:]]
    unknown = set(sys.argv[1:]) - {s["slug"] for s in sources}
    if unknown:
        sys.exit(f"sources.json에 없는 작품: {', '.join(sorted(unknown))}")
    for source in selected:
        ingest(source)
