"""백업(translations/*.json)으로 빈 DB를 되살린다.

    1. 새 Supabase 프로젝트에서 supabase/schema.sql 을 실행한다.
    2. SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... python pipeline/restore.py

되살리는 것: 원문, 수정 이력 전체와 검토 표시, 댓글, 읽을거리와 그 댓글, 목차, 작품 설명과 표지, 표기집, 화면 배치.
되살리지 못하는 것: 로그인 계정(글에는 이름이 남고, 관리자가 "관리" 화면에서 새 계정에 연결한다),
책갈피(개인 정보라 백업하지 않는다), 신고, 처리한 작품 요청.
이력이 이미 있는 줄은 건드리지 않으므로 여러 번 실행해도 된다.
"""
from common import ROOT, read_json
from sync import PAGE, api, push


def current_of(row):
    """현재 판의 id. 옛 백업에는 "current"가 없어 마지막 판을 쓴다."""
    if "current" in row:
        return row["current"]
    return max((r["id"] for r in row["revisions"]), default=None)


def restore_resources(slug, books):
    for book in books:
        talk = book.pop("talk", None) or []
        book.pop("adder", None)
        old, name = book.pop("added_by", None), book.pop("added_name", None)
        row = {**book, "work_slug": slug, "added_old": old, "added_name": name}
        api("POST", "resources", [row], "resolution=ignore-duplicates,return=minimal",
            on_conflict="work_slug,kind,title,author,year")
        if not talk:
            continue
        key = {k: f"eq.{book.get(k, '')}" for k in ("kind", "title", "author", "year")}
        found = api("GET", "resources", select="id,talk:resource_comments(id)", work_slug=f"eq.{slug}", **key)
        if found and not found[0]["talk"]:
            api("POST", "resource_comments", [{
                "resource_id": found[0]["id"], "body": t["body"], "created_at": t["created_at"],
                "author_name": t.get("author") or "이름 없음", "author_old": t.get("author_id")} for t in talk],
                "return=minimal")


def restore():
    push(drafts=False)  # 초벌을 먼저 넣으면 사람의 번역이 들어갈 자리가 없어진다
    for path in sorted((ROOT / "translations").glob("*.json")):
        work, done = read_json(path), 0
        if work.get("lines"):  # 사이트에서 손본 줄 나눔을 먼저 되살린다. 이력은 이 번호에 붙는다.
            rows = [{"work_slug": work["slug"], **line} for line in work["lines"]]
            for i in range(0, len(rows), PAGE):
                api("POST", "passages", rows[i : i + PAGE], "resolution=merge-duplicates,return=minimal",
                    on_conflict="work_slug,ref")
            api("PATCH", "works", {"lines_edited": True}, "return=minimal", slug=f"eq.{work['slug']}")
        for row in work["passages"]:
            done += bool(api("POST", "rpc/restore_history", {
                "p_work": work["slug"], "p_ref": row["ref"], "p_revisions": row["revisions"],
                "p_current": current_of(row), "p_comments": row.get("comments", [])}))
        restore_resources(work["slug"], work.get("resources", []))
        if work.get("info"):  # 작품 설명과 표지
            api("POST", "work_info", [{"slug": work["slug"], **work["info"]}], "resolution=merge-duplicates,return=minimal",
                on_conflict="slug")
        sections = [{"work_slug": work["slug"], **s} for s in work.get("sections", [])]
        if sections:  # push()가 저장소의 기본 제목을 먼저 넣었으므로 백업의 제목으로 덮어쓴다
            api("POST", "sections", sections, "resolution=merge-duplicates,return=minimal", on_conflict="work_slug,ref")
        print(f"{work['slug']}: {done}줄 복원")
    push()  # 백업에 없는 줄은 저장소의 AI 초벌로 채운다


if __name__ == "__main__":
    restore()
