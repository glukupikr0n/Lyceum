"""관리자가 사이트에서 요청한 새 작품을 처리한다 (Actions "Add requested works").

    python pipeline/works.py ingest    # 요청을 읽어 원문을 내려받고 sources.json과 data/에 쓴다
    python pipeline/works.py publish   # 커밋한 뒤: DB에 올리고 요청을 "완료"로 표시한다
필요: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY

요청의 값은 믿지 않는다. DB의 check에 더해 여기서도 모양을 검사하고, 주소는 정해진 저장소의
GitHub raw 주소로만 만든다. 값을 셸 명령에 넣지 않는다.
"""
import json
import re
import sys

from common import ROOT, check_slug, read_json, write_json
from ingest import ingest
from sync import api, push

REPOS = ("PerseusDL/canonical-greekLit", "PerseusDL/canonical-latinLit", "OpenGreekAndLatin/First1KGreek")
URN = re.compile(r"urn:cts:(greekLit|latinLit):[A-Za-z0-9]+\.[A-Za-z0-9]+\.[A-Za-z0-9_-]+")
TEXTS = ("author", "author_ko", "title", "title_ko")


def source_of(request):
    """요청 한 건을 sources.json 항목으로 바꾼다. 이상하면 ValueError."""
    check_slug(request["slug"])
    if request["repo"] not in REPOS or not URN.fullmatch(request["urn"]) or request["lang"] not in ("grc", "lat"):
        raise ValueError("저장소, URN, 언어 중 하나가 올바르지 않습니다")
    if not all(isinstance(request[k], str) and 0 < len(request[k]) <= 100 for k in TEXTS):
        raise ValueError("이름이나 제목이 비었거나 너무 깁니다")
    source = {k: request[k] for k in ("slug", "repo", "urn", "lang", *TEXTS)}
    if request.get("meter"):
        source["meter"] = "hexameter"
    return source


def pending():
    return api("GET", "work_requests", status="eq.pending", order="id") or []


def finish(request, status, message=""):
    api("PATCH", "work_requests", {"status": status, "message": message[:300]}, "return=minimal", id=f"eq.{request['id']}")


def add_all():
    path = ROOT / "sources.json"
    for request in pending():
        sources = read_json(path)
        try:
            source = source_of(request)
            old = next((s for s in sources if s["slug"] == source["slug"]), None)
            if old and old["urn"] != source["urn"]:
                raise ValueError("같은 slug의 다른 작품이 있습니다")
            if not old:
                ingest(source)
                write_json(path, sources + [source])
        except Exception as error:  # 한 건이 실패해도 나머지는 처리하고, 이유를 관리자에게 보여 준다
            print(f"{request['slug']}: {error}", file=sys.stderr)
            finish(request, "failed", f"{type(error).__name__}: {error}")


def publish():
    added = {s["slug"]: s["urn"] for s in read_json(ROOT / "sources.json")}
    ready = [r for r in pending() if added.get(r["slug"]) == r["urn"]]
    if ready:
        push()
    for request in ready:
        finish(request, "done")
    print(json.dumps([r["slug"] for r in ready]))


if __name__ == "__main__":
    commands = {"ingest": add_all, "publish": publish}
    if len(sys.argv) != 2 or sys.argv[1] not in commands:
        sys.exit(__doc__)
    commands[sys.argv[1]]()
