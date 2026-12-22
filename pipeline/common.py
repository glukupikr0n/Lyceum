"""파이프라인 공통: 코퍼스 JSON 읽고 쓰기."""
import json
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


def save_work(meta, passages):
    """작품 JSON을 저장하고 목록(index.json)을 갱신한다."""
    write_json(DATA / f"{meta['slug']}.json", {**meta, "passages": passages})
    index = [w for w in read_json(DATA / "index.json", []) if w["slug"] != meta["slug"]]
    index.append({**meta, "count": len(passages)})
    index.sort(key=lambda w: (w["lang"], w["author"], w["title"]))
    write_json(DATA / "index.json", index)
