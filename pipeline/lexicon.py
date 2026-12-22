"""수집한 원문의 모든 단어에 대해 형태 분석(Morpheus)과 사전 항목을 만든다.
그리스어: LSJ, Middle Liddell, Autenrieth, Abbott-Smith. 라틴어: Lewis & Short.

    pipeline/setup_lexicon.sh          # Morpheus 빌드와 사전 내려받기 (한 번, 약 400MB)
    python pipeline/lexicon.py
결과: web/public/data/lex/ (커밋하지 않고 배포할 때 만든다)
"""
import hashlib
import html
import os
import re
import shutil
import subprocess
import sys
import unicodedata
import xml.etree.ElementTree as ET
from pathlib import Path

from betacode import from_unicode, to_unicode
from common import DATA, ROOT, read_json, write_json
from context import CORPUS, GOLD, RELATIONS, align, estimate, frequencies, korean, read_treebank

CACHE = Path(os.environ.get("LYCEUM_CACHE", ROOT / ".cache"))
LEX = DATA / "lex"
SHARDS = 256
# 언어별 사전: (id, 파일 패턴, 항목 요소, 표제어를 담은 속성). 화면에 보이는 순서대로.
DICTIONARIES = {
    "grc": [("lsj", "lsj*.xml", "entryFree", "key"), ("ml", "ml.xml", "entry", "key"),
            ("aut", "autenrieth.xml", "entryFree", "key"), ("as", "abbott-smith.xml", "entry", "n")],
    "lat": [("ls", "ls.xml", "entryFree", "key")],
}

GREEK_WORD = re.compile(r"[\u0370-\u03ff\u1f00-\u1fff\u0300-\u036f]+[ʼ’'᾽]?")
LATIN_WORD = re.compile(r"[^\W\d_]+")
POS = {"N": "nominal", "V": "verb", "P": "participle"}
WORDS = {
    "masc": "masculine", "fem": "feminine", "neut": "neuter", "nom": "nominative", "gen": "genitive",
    "dat": "dative", "acc": "accusative", "voc": "vocative", "abl": "ablative", "loc": "locative",
    "sg": "singular", "pl": "plural", "dual": "dual", "pres": "present", "imperf": "imperfect",
    "fut": "future", "aor": "aorist", "perf": "perfect", "plup": "pluperfect", "futperf": "future perfect",
    "ind": "indicative", "subj": "subjunctive", "opt": "optative", "imperat": "imperative",
    "inf": "infinitive", "part": "participle", "act": "active", "mid": "middle", "pass": "passive",
    "mp": "middle/passive", "1st": "1st person", "2nd": "2nd person", "3rd": "3rd person",
    "indeclform": "indeclinable", "conj": "conjunction",
}


def expand(features):
    return " ".join("/".join(WORDS.get(part, part) for part in word.split("/")) for word in features.split())


def tokens(text, lang):
    return (GREEK_WORD if lang == "grc" else LATIN_WORD).findall(text)


def candidates(word, lang):
    """Morpheus에 차례로 물어볼 철자들."""
    if lang == "lat":
        plain = "".join(c for c in unicodedata.normalize("NFD", word) if not unicodedata.combining(c))
        forms = [plain, plain.lower()]
    else:
        beta = from_unicode(word).replace("\\", "/")
        accents = [i for i, c in enumerate(beta) if c in "/="]
        if len(accents) > 1:  # 전접어 때문에 생긴 둘째 악센트 제거
            beta = beta[: accents[1]] + beta[accents[1] + 1 :]
        forms = [beta]
        if beta.startswith("*"):  # 문장 첫머리 대문자
            forms.append(re.sub(r"^\*([()/=+]*)([a-z])", r"\2\1", beta))
    return list(dict.fromkeys(f for f in forms if f))


def crunch(forms, lang):
    """{입력 철자: [(품사, 표제어, 분석, 방언)]}"""
    morph = CACHE / "morpheus"
    command = [str(morph / "bin" / "cruncher"), "-S"] + (["-L"] if lang == "lat" else [])
    result = subprocess.run(command, input="".join(f + "\n" for f in forms), capture_output=True, text=True,
                            errors="replace", env={**os.environ, "MORPHLIB": str(morph / "stemlib")}, check=True)
    analyses, current = {}, None
    for line in result.stdout.splitlines():
        if not line.startswith("<NL>"):
            current = line
            continue
        for body in re.findall(r"<NL>(.*?)</NL>", line):
            fields = body.split("\t")
            pos, _, rest = fields[0].partition(" ")
            headword, _, features = rest.partition("  ")
            lemma = headword.split(",")[-1].strip()
            dialect = fields[1].strip() if len(fields) > 1 else ""
            features = features.strip()
            if features == "indeclform":
                features = f"indeclform {fields[-1].strip()}"
            analyses.setdefault(current, []).append((pos, lemma, features, dialect))
    return analyses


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


def split_terms(parse):
    """'1st person singular' -> ['1st person', 'singular']"""
    return re.findall(r"\d\w\w person|future perfect|\S+", parse)


def write_context(slug, lang, table, link):
    """단락마다 본문 단어 순서대로 문맥 분석(없으면 null)을 쓴다."""
    passages = read_json(DATA / f"{slug}.json")["passages"]
    words = [(p["ref"], w) for p in passages for w in tokens(p["text"], lang)]
    gold, source = {}, ""
    if slug in GOLD:
        path, kind, prefix, source = GOLD[slug]
        gold = align([w for _, w in words], read_treebank(CACHE / "treebanks" / path, kind, prefix))
    glosses = read_json(DATA / "gloss" / f"{slug}.json", {})
    out, counts = {}, {"사람": 0, "빈도": 0, "AI": 0}
    for position, (ref, word) in enumerate(words):
        row = out.setdefault(ref, [])
        index = len(row)
        item = None
        if position in gold:
            t = gold[position]
            item = {"kind": "gold", "source": source, "role": RELATIONS.get(t["relation"], ""), "head": t["head"]}
            counts["사람"] += 1
        elif found := estimate(word, table):
            t, count, total = found
            item = {"kind": "frequency", "count": count, "total": total}
            counts["빈도"] += 1
        if item:
            item.update(lemma=t["lemma"], parse=" ".join(t["words"]), ko=korean(t["words"]), entries=link(t["lemma"]))
        gloss = glosses.get(ref, {}).get(str(index))
        if gloss and gloss["form"] == word:  # 원문이 바뀌면 옛 뜻풀이는 버린다
            item = item or {"kind": "ai"}
            item["gloss"] = gloss["gloss"]
            if item["kind"] != "gold" and gloss.get("lemma"):
                item.update(kind="ai", lemma=gloss["lemma"], parse=gloss["parse"], ko=gloss["ko"],
                            entries=link(gloss["lemma"]))
            counts["AI"] += 1
        row.append(item)
    write_json(LEX / "context" / f"{slug}.json", out)
    print(f"  {slug}: 단어 {len(words)}개 중 " + ", ".join(f"{k} {v}" for k, v in counts.items()))


def main():
    if not (CACHE / "morpheus" / "bin" / "cruncher").exists():
        sys.exit("먼저 pipeline/setup_lexicon.sh 를 실행하세요.")
    works = read_json(DATA / "index.json", [])
    shutil.rmtree(LEX, ignore_errors=True)
    for lang in ("grc", "lat"):
        selected = [w for w in works if w["lang"] == lang]
        if not selected:
            continue
        words = {w["slug"]: sorted({t for p in read_json(DATA / f"{w['slug']}.json")["passages"]
                                    for t in tokens(p["text"], lang)}) for w in selected}
        unique = sorted(set().union(*words.values()))
        asked = {word: candidates(word, lang) for word in unique}
        analyses = crunch(sorted({f for forms in asked.values() for f in forms}), lang)
        indexes = {}
        for name, files, tag, attribute in DICTIONARIES[lang]:
            paths = sorted((CACHE / "lexica").glob(files))
            indexes[name] = index_dictionary(paths, tag, attribute, lang)
            if not indexes[name]:
                sys.exit(f"사전 파일이 없습니다: {files}")

        used, shards, results = {}, {}, {}

        def link(lemma):
            """표제어의 사전 항목 [[사전, 키, 조각]]. 처음 쓰는 항목은 그려서 모아 둔다."""
            found = []
            for name, index in indexes.items():
                match, entries = find_entries(lemma, index, lang)
                for position, (number, xml) in enumerate(entries):
                    key = f"{name}:{match}{number}:{position}"
                    if key not in used:
                        try:
                            used[key] = render_entry(xml, name in BETA_CODE)
                        except ET.ParseError as error:
                            print(f"사전 항목을 읽지 못함 {key}: {error}", file=sys.stderr)
                            used[key] = None
                        if used[key]:
                            shards.setdefault(shard(key), {})[key] = used[key]
                    if used[key]:
                        found.append([name, key, shard(key)])
            return found

        for word in unique:
            seen, items = set(), []
            for form in asked[word]:
                for pos, lemma, features, dialect in analyses.get(form, []):
                    base = clean_lemma(lemma)[0]
                    parse = expand(features)
                    item = {"lemma": to_unicode(base) if lang == "grc" else base,
                            "pos": POS.get(pos, ""), "parse": parse, "dialect": dialect,
                            "ko": korean(split_terms(parse))}
                    signature = tuple(item.values())
                    if signature in seen:
                        continue
                    seen.add(signature)
                    item["entries"] = link(lemma)
                    items.append(item)
            results[word] = items

        for slug, forms in words.items():
            write_json(LEX / "forms" / f"{slug}.json", {w: results[w] for w in forms})

        corpus = []
        for pattern, kind in CORPUS[lang]:
            for path in sorted((CACHE / "treebanks").glob(pattern)):
                corpus += read_treebank(path, kind)
        if not corpus:
            sys.exit("트리뱅크가 없습니다. pipeline/setup_lexicon.sh 를 실행하세요.")
        table = frequencies(corpus)
        for slug in words:
            write_context(slug, lang, table, link)
        for number, entries in shards.items():
            write_json(LEX / lang / f"{number}.json", entries)
        parsed = sum(1 for w in unique if results[w])
        linked = sum(1 for w in unique if any(a["entries"] for a in results[w]))
        print(f"{lang}: 단어 형태 {len(unique)}개, 분석 {parsed}개, 사전 연결 {linked}개, "
              f"항목 {sum(map(len, shards.values()))}개")
        for name in indexes:
            covered = sum(1 for w in unique if any(e[0] == name for a in results[w] for e in a["entries"]))
            print(f"  {name}: {covered}개 형태 연결")


if __name__ == "__main__":
    main()
