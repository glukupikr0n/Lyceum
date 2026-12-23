"""파이프라인 공통: 코퍼스 JSON 읽고 쓰기.

데이터 위치는 web/public/data/ 하나다. 사이트가 그대로 읽고, sync.py가 DB에 올린다.
    index.json          작품 목록
    <작품>.json         원문 단락 [{ref, seq, text}]
    drafts/<작품>.json  AI 초벌 {ref: {text, notes, model}}
    gloss/<작품>.json   AI 낱말 뜻 {ref: {단어순번: {...}}}
    english/<작품>.json 대조용 영어 번역 (english.py)
    meter/<작품>.json   헥사메터 운율 (meter.py)
    glossary.json       용어·고유명사 표기집 [{lang, term, korean, note}]
    reading/<작품>.json 국역본과 참고 문헌 (손으로 고치는 파일)
    sections/<작품>.json 목차 [{ref, title}]
    layout.json         화면 배치 (백업)
"""
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "web" / "public" / "data"
DRAFTS = DATA / "drafts"


def read_json(path, default=None):
    path = Path(path)
    if not path.exists():
        return default
    return json.loads(path.read_text(encoding="utf-8"))


def write_json(path, obj):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


def check_slug(slug):
    """slug는 파일 이름과 URL에 쓰인다. 경로 조작을 막기 위해 영문 소문자·숫자·하이픈만 허용한다."""
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,63}", slug) or slug in ("index", "drafts", "gloss", "lex", "english", "meter", "glossary", "reading", "layout", "sections"):
        raise ValueError(f"쓸 수 없는 slug입니다: {slug!r}")
    return slug


def save_work(meta, passages):
    """작품 JSON을 저장하고 목록(index.json)을 갱신한다."""
    check_slug(meta["slug"])
    write_json(DATA / f"{meta['slug']}.json", {**meta, "passages": passages})
    index = [w for w in read_json(DATA / "index.json", []) if w["slug"] != meta["slug"]]
    index.append({**meta, "count": len(passages)})
    index.sort(key=lambda w: (w["lang"], w["author"], w["title"]))
    write_json(DATA / "index.json", index)
