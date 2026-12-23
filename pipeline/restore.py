"""백업(translations/*.json)으로 빈 DB를 되살린다.

    1. 새 Supabase 프로젝트에서 supabase/schema.sql 을 실행한다.
    2. SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... python pipeline/restore.py

되살리는 것: 원문, 각 줄의 현재 번역과 주석, 표기집, 읽을거리 목록.
되살리지 못하는 것: 사용자 계정, 수정 이력, 검토 표시, 댓글 (백업 파일에는 남아 있다).
번역이 이미 있는 줄은 건드리지 않으므로 여러 번 실행해도 된다.
"""
from common import ROOT, read_json
from sync import api, push


def current_revision(row):
    """백업의 한 줄에서 현재 판. 옛 백업에는 "current"가 없어 마지막 판을 쓴다."""
    if "current" not in row:
        return row["revisions"][-1] if row["revisions"] else None
    return next((r for r in row["revisions"] if r["id"] == row["current"]), None)


def restore():
    push(drafts=False)  # 초벌을 먼저 넣으면 사람의 번역이 들어갈 자리가 없어진다
    for path in sorted((ROOT / "translations").glob("*.json")):
        work, done = read_json(path), 0
        for row in work["passages"]:
            rev = current_revision(row)
            if rev:
                done += bool(api("POST", "rpc/restore_line", {
                    "p_work": work["slug"], "p_ref": row["ref"], "p_body": rev["body"], "p_notes": rev["notes"],
                    "p_is_ai": rev["is_ai"], "p_author": rev.get("author")}))
        books = [{"work_slug": work["slug"], **{k: v for k, v in b.items() if k not in ("adder", "talk")}}
                 for b in work.get("resources", [])]
        if books:
            api("POST", "resources", books, "resolution=ignore-duplicates,return=minimal",
                on_conflict="work_slug,kind,title,author,year")
        print(f"{work['slug']}: {done}줄 복원")
    push()  # 백업에 없는 줄은 저장소의 AI 초벌로 채운다


if __name__ == "__main__":
    restore()
