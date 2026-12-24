"""저장소 <-> Supabase.

    python pipeline/sync.py push     # 원문과 AI 초벌을 DB에 올린다 (사람이 고치거나 검토한 번역은 건드리지 않음)
    python pipeline/sync.py export   # 번역과 전체 수정 이력을 translations/ 에 저장한다
필요: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
주의: service_role 키는 DB의 모든 권한을 가진다. 코드·로그·채팅에 남기지 않는다.
"""
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

from common import DATA, DRAFTS, ROOT, read_json, write_json

PAGE = 500
# 초벌을 한 번에 보내는 줄 수. DB의 요청 시간 제한 안에 끝나야 한다.
DRAFT_BATCH = 200


def api(method, path, body=None, prefer=None, **params):
    base, key = os.environ.get("SUPABASE_URL"), os.environ.get("SUPABASE_SERVICE_ROLE_KEY")
    if not base or not key:
        sys.exit("SUPABASE_URL 과 SUPABASE_SERVICE_ROLE_KEY 를 설정하세요.")
    # service_role 키가 암호화되지 않은 채 나가지 않게 한다 (로컬 개발만 예외).
    if not base.startswith(("https://", "http://127.0.0.1", "http://localhost")):
        sys.exit("SUPABASE_URL 은 https:// 여야 합니다.")
    url = f"{base.rstrip('/')}/rest/v1/{path}"
    if params:
        url += "?" + urllib.parse.urlencode(params)
    headers = {"apikey": key, "Authorization": f"Bearer {key}", "Content-Type": "application/json"}
    if prefer:
        headers["Prefer"] = prefer
    data = None if body is None else json.dumps(body).encode()
    try:
        with urllib.request.urlopen(urllib.request.Request(url, data, headers, method=method), timeout=60) as response:
            payload = response.read()
    except urllib.error.HTTPError as error:
        sys.exit(f"{method} {path}: {error.code} {error.read().decode(errors='replace')[:500]}")
    return json.loads(payload) if payload else None


def select_all(table, **params):
    rows = []
    while True:
        page = api("GET", table, limit=PAGE, offset=len(rows), **params)
        rows += page
        if len(page) < PAGE:
            return rows


def keep_author(row):
    """백업의 작성자: 이름(author)과 계정 id(author_id). 복원했던 글은 옛 id와 이름이 남아 있다."""
    profile = row.pop("profiles", None) or {}
    old, name = row.pop("author_old", None), row.pop("author_name", None)
    row["author"] = profile.get("display_name") or name
    row["author_id"] = row.get("author_id") or old


def resource_rows(slug):
    """data/reading/<작품>.json의 기본 항목을 resources 테이블의 행으로 바꾼다."""
    listing = read_json(DATA / "reading" / f"{slug}.json", {})
    blank = {"work_slug": slug, "grp": "", "author": "", "publisher": "", "year": "", "isbn": "", "note": "", "url": ""}
    rows = [{**blank, "kind": "translation", "title": t["title"], "author": t["translator"], "publisher": t["publisher"],
             "year": t["year"], "isbn": t["isbn"], "note": t["note"]} for t in listing.get("translations", [])]
    rows += [{**blank, "kind": "further", "grp": f["group"], "title": f["cite"], "note": f["note"], "url": f["url"]}
             for f in listing.get("further", [])]
    return rows


# 사람이 남긴 것이 달리는 테이블. 하나라도 있는 작품의 줄은 지우지 않는다.
ATTACHED = ("revisions", "comments", "bookmarks", "reports")


def line_key(row):
    return row["ref"], row["seq"], row["text"], row.get("speaker", "")


def replace_changed(slug, rows):
    """원문이나 줄 나눔을 고친 작품: DB의 줄을 지워 새로 넣게 한다. 달린 것이 있으면 그대로 둔다.

    돌려주는 값은 지금 DB에 있는 줄이다(다시 보낼 필요가 없는 줄을 가려낸다).
    """
    if select_all("works", select="slug", slug=f"eq.{slug}", lines_edited="is.true", order="slug"):
        return set()  # 사이트에서 줄을 나누거나 합친 작품은 건드리지 않는다
    current = {line_key(row) for row in select_all("passages", select="ref,seq,text,speaker", work_slug=f"eq.{slug}", order="seq")}
    if current <= {line_key(row) for row in rows}:  # 그대로이거나, 넣다가 만 작품
        return current
    for table in ATTACHED:
        found = api("GET", table, select=f"passage_id,passages!{table}_passage_id_fkey!inner(work_slug)", limit=1,
                    **{"passages.work_slug": f"eq.{slug}"})
        if found:
            print(f"::warning::{slug}: 본문이 바뀌었지만 {table}에 달린 것이 있어 그대로 둡니다.")
            return current
    api("DELETE", "passages", work_slug=f"eq.{slug}")
    print(f"{slug}: 본문이 바뀌어 줄을 다시 넣습니다.")
    return set()


def push(drafts=True):
    for entry in read_json(DATA / "index.json", []):
        work = read_json(DATA / f"{entry['slug']}.json")
        passages = work.pop("passages")
        upsert = "resolution=merge-duplicates,return=minimal"
        api("POST", "works", [work], upsert, on_conflict="slug")
        present = replace_changed(work["slug"], passages)
        # 이미 번역이 붙은 단락의 원문이 조용히 바뀌지 않도록 새 단락만 넣는다.
        # 줄을 손본 작품은 순서(seq)가 저장소와 달라 새 줄을 끼워 넣지 않는다.
        edited = select_all("works", select="slug", slug=f"eq.{work['slug']}", lines_edited="is.true", order="slug")
        for i in range(0, 0 if edited else len(passages), PAGE):
            chunk = passages[i : i + PAGE]
            if all(line_key(p) in present for p in chunk):
                continue
            rows = [{"work_slug": work["slug"], "speaker": "", **p} for p in chunk]
            api("POST", "passages", rows, "resolution=ignore-duplicates,return=minimal", on_conflict="work_slug,ref")
        # 숨긴 항목이 되살아나지 않도록, 없는 것만 넣는다.
        books = resource_rows(work["slug"])
        if books:
            api("POST", "resources", books, "resolution=ignore-duplicates,return=minimal",
                on_conflict="work_slug,kind,title,author,year")
        sections = [{"work_slug": work["slug"], **x} for x in read_json(DATA / "sections" / f"{work['slug']}.json", [])]
        if sections:  # 사이트에서 고친 제목은 덮어쓰지 않는다
            api("POST", "sections", sections, "resolution=ignore-duplicates,return=minimal", on_conflict="work_slug,ref")
        added = 0
        pending = read_json(DRAFTS / f"{work['slug']}.json", {}) if drafts else {}
        if edited:  # 저장소의 초벌은 원래 줄의 번역이다. 나누거나 합쳐 원문이 달라진 줄에는 넣지 않는다.
            now = {r["ref"]: r["text"] for r in select_all("passages", select="ref,text",
                                                           work_slug=f"eq.{work['slug']}", order="id")}
            repo = {p["ref"]: p["text"] for p in passages}
            pending = {ref: draft for ref, draft in pending.items() if now.get(ref) == repo.get(ref)}
        lines = [{"ref": ref, "text": d["text"], "notes": d.get("notes", ""), "model": d.get("model", "")}
                 for ref, d in pending.items()]
        for i in range(0, len(lines), DRAFT_BATCH):
            added += api("POST", "rpc/add_ai_drafts", {"p_work": work["slug"], "p_drafts": lines[i : i + DRAFT_BATCH]}) or 0
        print(f"{work['slug']}: 단락 {len(passages)}개 확인, 새로 넣거나 바꾼 초벌 {added}개")
    # 첫 화면의 진행률: 줄이 바뀐 작품을 몇 개씩 다시 센다(한 번에 다 세면 시간 제한에 걸린다).
    while api("POST", "rpc/refresh_work_stats", {"p_limit": 20}):
        pass
    terms = [{"note": "", "avoid": "", **t} for t in read_json(DATA / "glossary.json", [])]
    if terms:
        # 사이트에서 이미 고친 표기는 덮어쓰지 않는다.
        api("POST", "glossary", terms, "resolution=ignore-duplicates,return=minimal", on_conflict="lang,term")
    # 화면 배치도 사이트에서 바꾼 것이 우선이다.
    config = read_json(DATA / "layout.json", {})
    if config:
        api("POST", "layout", [{"id": True, "config": config}], "resolution=ignore-duplicates,return=minimal", on_conflict="id")


def export():
    for work in select_all("works", select="slug,title,license,lines_edited", order="slug"):
        edited = work.pop("lines_edited")
        passages = select_all("passages", select="id,ref,current_revision_id", work_slug=f"eq.{work['slug']}", order="seq")
        history = select_all(
            "revisions",
            select="id,passage_id,parent_id,body,notes,comment,author_id,author_old,author_name,reviewer_name,is_ai,ai_model,restored_from,created_at,reviewed_at,"
                   "profiles!revisions_author_id_fkey(display_name),"
                   "reviewer:profiles!revisions_reviewed_by_fkey(display_name),passages!revisions_passage_id_fkey!inner(work_slug)",
            **{"passages.work_slug": f"eq.{work['slug']}"}, order="id")
        by_passage = {}
        for row in history:
            row.pop("passages", None)
            keep_author(row)
            row["reviewer"] = (row.pop("reviewer", None) or {}).get("display_name") or row.pop("reviewer_name", None)
            row.pop("reviewer_name", None)
            by_passage.setdefault(row.pop("passage_id"), []).append(row)
        comments = {}
        for row in select_all(
                "comments", order="id", hidden_at="is.null",
                select="id,passage_id,kind,source,body,author_id,author_old,author_name,created_at,profiles!comments_author_id_fkey(display_name),"
                       "passages!comments_passage_id_fkey!inner(work_slug)",
                **{"passages.work_slug": f"eq.{work['slug']}"}):
            row.pop("passages", None)
            keep_author(row)
            comments.setdefault(row.pop("passage_id"), []).append(row)
        rows = []
        for p in passages:
            if p["id"] in by_passage or p["id"] in comments:
                row = {"ref": p["ref"], "current": p["current_revision_id"], "revisions": by_passage.get(p["id"], [])}
                if p["id"] in comments:
                    row["comments"] = comments[p["id"]]
                rows.append(row)
        books = select_all(
            "resources", work_slug=f"eq.{work['slug']}", hidden_at="is.null", order="id",
            select="kind,grp,title,author,publisher,year,isbn,note,url,added_by,added_old,added_name,"
                   "adder:profiles!resources_added_by_fkey(display_name),"
                   "talk:resource_comments(body,created_at,author_id,author_old,author_name,"
                   "profiles!resource_comments_author_id_fkey(display_name))")
        for book in books:
            adder = book.pop("adder", None) or {}
            book["added_by"] = book.pop("added_by") or book.pop("added_old", None)
            book.pop("added_old", None)
            book["added_name"] = adder.get("display_name") or book.get("added_name")
            for talk in book["talk"]:
                keep_author(talk)
        sections = select_all("sections", select="ref,title", work_slug=f"eq.{work['slug']}", order="id")
        info = select_all("work_info", select="about,cover", slug=f"eq.{work['slug']}", order="slug")
        write_json(ROOT / "translations" / f"{work['slug']}.json",
                   {**work, "passages": rows, "resources": books, "sections": sections,
                    **({"info": info[0]} if info else {}),
                    # 사이트에서 줄을 나누거나 합쳤으면 지금의 줄 나눔을 통째로 남긴다(복원용).
                    **({"lines": select_all("passages", select="ref,seq,text,speaker,retired,merged_into",
                                            work_slug=f"eq.{work['slug']}", order="seq,id")} if edited else {})})
        print(f"{work['slug']}: 수정 이력 {len(history)}건 저장")
    terms = select_all("glossary", select="lang,term,korean,note,avoid", order="lang,term")
    if terms:  # 비어 있는 DB가 저장소의 표기집을 지우지 않게 한다
        write_json(DATA / "glossary.json", terms)
    for row in select_all("layout", select="config", order="id"):
        write_json(DATA / "layout.json", row["config"])


if __name__ == "__main__":
    commands = {"push": push, "export": export}
    if len(sys.argv) != 2 or sys.argv[1] not in commands:
        sys.exit(__doc__)
    commands[sys.argv[1]]()
