"""수집한 원문의 모든 단어에 대해 형태 분석(Morpheus)과 사전 항목을 만든다.
그리스어: LSJ, Middle Liddell, Autenrieth, Abbott-Smith. 라틴어: Lewis & Short.

    pipeline/setup_lexicon.sh          # Morpheus 빌드와 사전 내려받기 (한 번, 약 400MB)
    python pipeline/lexicon.py
결과: web/public/data/lex/ (커밋하지 않고 배포할 때 만든다)
    forms/<작품>.json    단어 형태 -> 가능한 분석 전체
    context/<작품>.json  단락별, 단어 순서대로의 문맥 분석 (context.py)
    <grc|lat>/<번호>.json 사전 항목을 256조각으로 나눈 것 (dictionary.py)
    conc/<grc|lat>.json  표제어 -> 그 낱말이 나오는 줄 [[작품, ref]] (용례 검색)
"""
import gzip
import json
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
from dictionary import BETA_CODE, DICTIONARIES, clean_lemma, find_entries, index_dictionary, render_entry, shard
from context import CORPUS, GOLD, RELATIONS, align, estimate, frequencies, korean, read_treebank

CACHE = Path(os.environ.get("LYKEION_CACHE", ROOT / ".cache"))
LEX = DATA / "lex"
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


def write_lex(path, obj):
    """낱말 분석 파일은 압축해 둔다(<경로>.gz). 전집을 그대로 두면 GitHub Pages 용량(1GB)을 넘는다."""
    packed = Path(f"{path}.gz")
    packed.parent.mkdir(parents=True, exist_ok=True)
    data = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode()
    packed.write_bytes(gzip.compress(data, 9, mtime=0))


def read_lex(path):
    packed = Path(f"{path}.gz")
    return json.loads(gzip.decompress(packed.read_bytes())) if packed.exists() else None


def expand(features):
    return " ".join("/".join(WORDS.get(part, part) for part in word.split("/")) for word in features.split())


def fold(text):
    """사전 찾기용 열쇠: 악센트·숨표·대소문자를 버린다. web/src/search.js의 fold와 같은 규칙."""
    plain = "".join(c for c in unicodedata.normalize("NFD", text) if not unicodedata.combining(c))
    return re.sub(r"[\W_]|ʼ", "", plain.lower().replace("ς", "σ"))


def dictionary_index(results):
    """사전 화면용: {첫 글자: {열쇠: {표제어: {"forms": [그 형태의 분석], "entries": [...]}}}}.
    열쇠는 본문에 나온 형태와 표제어 둘 다다."""
    out = {}
    for word, items in results.items():
        for item in items:
            for key, is_form in ((fold(word), True), (fold(item["lemma"]), False)):
                if not key:
                    continue
                row = out.setdefault(f"{ord(key[0]):x}", {}).setdefault(key, {}).setdefault(
                    item["lemma"], {"forms": [], "entries": []})
                if is_form and item["ko"] and item["ko"] not in row["forms"]:
                    row["forms"].append(item["ko"])
                row["entries"] += [e for e in item["entries"] if e not in row["entries"]]
    return out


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


def split_terms(parse):
    """'1st person singular' -> ['1st person', 'singular']"""
    return re.findall(r"\d\w\w person|future perfect|\S+", parse)


def write_context(slug, lang, table, link, uses):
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
        if item and item.get("lemma"):
            uses.setdefault(item["lemma"], {})[(slug, ref)] = True  # 순서를 지키는 집합
    write_lex(LEX / "context" / f"{slug}.json", out)
    print(f"  {slug}: 단어 {len(words)}개 중 " + ", ".join(f"{k} {v}" for k, v in counts.items()))


def main():
    if not (CACHE / "morpheus" / "bin" / "cruncher").exists():
        sys.exit("먼저 pipeline/setup_lexicon.sh 를 실행하세요.")
    works = read_json(DATA / "index.json", [])
    only = os.environ.get("LYKEION_LEX_SLUGS", "").split()  # 시험할 때 작품을 골라 만든다
    if only:
        works = [w for w in works if w["slug"] in only]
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

        for letter, keys in dictionary_index(results).items():
            write_lex(LEX / "dict" / lang / f"{letter}.json", keys)

        for slug, forms in words.items():
            write_lex(LEX / "forms" / f"{slug}.json", {w: results[w] for w in forms})

        corpus = []
        for pattern, kind in CORPUS[lang]:
            for path in sorted((CACHE / "treebanks").glob(pattern)):
                corpus += read_treebank(path, kind)
        if not corpus:
            sys.exit("트리뱅크가 없습니다. pipeline/setup_lexicon.sh 를 실행하세요.")
        table = frequencies(corpus)
        uses = {}
        for slug in words:
            write_context(slug, lang, table, link, uses)
        # 흔한 낱말(관사 등)은 앞의 100곳만 싣고 전체 수를 적는다.
        write_lex(LEX / "conc" / f"{lang}.json",
                   {lemma: {"total": len(rows), "rows": list(rows)[:100]} for lemma, rows in uses.items()})
        for number, entries in shards.items():
            write_lex(LEX / lang / f"{number}.json", entries)
        parsed = sum(1 for w in unique if results[w])
        linked = sum(1 for w in unique if any(a["entries"] for a in results[w]))
        print(f"{lang}: 단어 형태 {len(unique)}개, 분석 {parsed}개, 사전 연결 {linked}개, "
              f"항목 {sum(map(len, shards.values()))}개")
        for name in indexes:
            covered = sum(1 for w in unique if any(e[0] == name for a in results[w] for e in a["entries"]))
            print(f"  {name}: {covered}개 형태 연결")


if __name__ == "__main__":
    main()
