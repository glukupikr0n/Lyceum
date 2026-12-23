"""실제 환경 점검: Supabase·구글 로그인·API 키가 제대로 설정됐는지 확인한다. 아무것도 바꾸지 않는다.

    SUPABASE_URL=... SUPABASE_ANON_KEY=... SUPABASE_SERVICE_ROLE_KEY=... python pipeline/check_setup.py
ANTHROPIC_API_KEY가 있으면 키와 모델 이름도 확인한다 (모델 정보 조회라 번역 비용은 들지 않는다).
Actions의 "Check setup"이 이 파일을 실행한다. 키 값은 출력하지 않는다.
"""
import base64
import json
import os
import sys
import urllib.error
import urllib.request


def http(base):
    def request(method, path, key, body=None):
        headers = {"apikey": key, "Authorization": f"Bearer {key}", "Content-Type": "application/json"}
        data = None if body is None else json.dumps(body).encode()
        try:
            with urllib.request.urlopen(urllib.request.Request(base.rstrip("/") + path, data, headers, method=method), timeout=30) as response:
                status, payload = response.status, response.read()
        except urllib.error.HTTPError as error:
            status, payload = error.code, error.read()
        except (urllib.error.URLError, TimeoutError):
            return 0, None
        try:
            return status, json.loads(payload or b"null")
        except ValueError:
            return status, None
    return request


def is_secret_key(key):
    """브라우저에 넣으면 안 되는 키인가 (새 형식 sb_secret_, 옛 형식은 JWT의 role)."""
    if key.startswith("sb_secret_"):
        return True
    try:
        part = key.split(".")[1]
        return json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4))).get("role") == "service_role"
    except (IndexError, ValueError):
        return False


def checks(request, anon, service):
    """[(통과 여부, 설명, 고치는 법)]"""
    out = []
    add = lambda ok, what, fix="": out.append((bool(ok), what, fix))
    if is_secret_key(anon):
        add(False, "SUPABASE_ANON_KEY에 비밀키가 들어 있습니다", "지금 Supabase에서 그 키를 폐기하고 anon(publishable) 키로 바꾸세요. 사이트에 공개됩니다.")
        return out

    status, auth = request("GET", "/auth/v1/settings", anon)
    add(status == 200, "Supabase에 연결됨", "SUPABASE_URL과 SUPABASE_ANON_KEY를 확인하세요.")
    if status == 200:
        external = auth.get("external", {})
        add(external.get("google"), "구글 로그인이 켜짐", "Authentication → Providers → Google을 켜세요.")
        others = sorted(name for name, on in external.items() if on and name != "google")
        add(not others, "구글 외 로그인이 꺼짐", f"Authentication → Providers에서 끄세요: {', '.join(others)}")

    for table in ("works", "passages", "resources", "resource_comments", "layout", "sections", "work_info"):
        status, _ = request("GET", f"/rest/v1/{table}?limit=1", anon)
        add(status == 200, f"테이블 {table}", "SQL Editor에서 supabase/schema.sql을 (다시) 실행하세요.")
    status, _ = request("GET", "/rest/v1/reports?limit=1", anon)
    add(status in (401, 403), "신고 내용은 비공개", "schema.sql을 다시 실행하세요.")
    status, _ = request("POST", "/rest/v1/works", anon, {})
    add(status in (401, 403), "로그인 없이 쓸 수 없음", "schema.sql을 다시 실행하고, 직접 만든 정책이 있으면 지우세요.")
    status, _ = request("POST", "/rest/v1/rpc/add_ai_draft", anon,
                        {"p_work": "-", "p_ref": "-", "p_body": "-", "p_notes": "", "p_model": ""})
    add(status in (401, 403), "관리용 함수는 비공개", "schema.sql을 다시 실행하세요.")

    if service:
        status, rows = request("GET", "/rest/v1/works?select=slug", service)
        add(status == 200 and rows, "원문이 DB에 있음", 'Actions의 "Load texts"를 실행하세요.')
        status, rows = request("GET", "/rest/v1/profiles?select=id&is_admin=eq.true&limit=1", service)
        add(status == 200 and rows, "관리자가 지정됨", "한 번 로그인한 뒤 README의 '첫 관리자' SQL을 실행하세요.")
    else:
        add(False, "SUPABASE_SERVICE_ROLE_KEY가 없음", "GitHub Secrets에 등록하세요.")
    return out


def check_anthropic():
    import anthropic

    from translate import MODEL

    try:
        anthropic.Anthropic().models.retrieve(MODEL)
    except anthropic.APIStatusError as error:
        return False, f"Claude API (HTTP {error.status_code})", "ANTHROPIC_API_KEY와 LYKEION_MODEL을 확인하세요."
    except anthropic.APIConnectionError:
        return False, "Claude API에 연결하지 못함", "잠시 뒤 다시 실행하세요."
    return True, f"Claude API 키와 모델 {MODEL}", ""


def main():
    url, anon = os.environ.get("SUPABASE_URL", ""), os.environ.get("SUPABASE_ANON_KEY", "")
    if not url.startswith(("https://", "http://127.0.0.1", "http://localhost")) or not anon:
        sys.exit("SUPABASE_URL(https)과 SUPABASE_ANON_KEY를 설정하세요.")
    results = checks(http(url), anon, os.environ.get("SUPABASE_SERVICE_ROLE_KEY", ""))
    if os.environ.get("ANTHROPIC_API_KEY"):
        results.append(check_anthropic())
    else:
        print("-    Claude API: 키가 없어 건너뜀 (AI 번역을 쓰려면 필요)")
    for ok, what, fix in results:
        print(f"{'OK ' if ok else '실패'}  {what}" + ("" if ok else f"\n      → {fix}"))
    print("\n직접 확인: Authentication → URL Configuration의 주소, 사이트에서 실제 구글 로그인과 저장 한 번.")
    sys.exit(0 if all(ok for ok, _, _ in results) else 1)


if __name__ == "__main__":
    main()
