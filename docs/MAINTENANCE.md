# 유지보수 안내

## 구조 한눈에

```
sources.json ─ ingest.py ─▶ web/public/data/*.json ─ translate.py ─▶ drafts/
                                   │                      │
                                   │ lexicon.py           │ sync.py push
                                   ▼                      ▼
                             data/lex/ (배포 때 생성)   Supabase DB ─ sync.py export ─▶ translations/
                                   └──────── web/ (정적 사이트) ◀────┘
```

서버 프로그램은 없습니다. 정적 파일(GitHub Pages)과 Supabase뿐입니다.

## 파일 지도

| 하고 싶은 일 | 볼 파일 |
|---|---|
| 저장 전 글 보관, Ctrl+Enter | `web/src/drafts.js` (화면 이탈 확인은 `main.js`) |
| 첫 화면(찾기, 저자 묶음, 진행 막대) | `web/src/home.js`, DB 뷰 `work_progress` |
| 화면색 토글 | `web/src/theme.js`, `style.css` 윗부분 |
| 작품 추가 | `sources.json` |
| 줄 나누기 (운문 한 행, 산문 한 문장) | `pipeline/ingest.py`의 `parse_tei`, `SENTENCE_END` |
| 운율 분석 | `pipeline/meter.py` |
| 표기집 초기값 | `web/public/data/glossary.json` (DB에 올린 뒤에는 "표기집" 화면에서) |
| 국역본·읽을거리 | `web/public/data/reading/`(기본 항목), `web/src/bibliography.js`(화면·서점 주소), `schema.sql`의 `resources` |
| 문법서 링크 | `web/src/grammar.js` |
| 주석·번역안·토론, 검색·검토·표기집 화면 | `web/src/comments.js`, `search.js`, `review.js`, `glossary.js` |
| 문단 단위 보기, 핵심어(기본 낱말 목록), 알림, 인용·신고 | `web/src/flow.js`, `terms.js`, `inbox.js`, `actions.js` |
| 백업 복원 (이력·댓글 포함) | `pipeline/restore.py`, DB `restore_history` |
| 목차, 책갈피, 내 기여, 용어 점검 | `web/src/sections.js`, `marks.js`, `mine.js`, `check.js` |
| 저장 전 글 보관, Ctrl+Enter | `web/src/drafts.js` (화면 이탈 확인은 `main.js`) |
| 작품 추가 | `web/src/admin-extra.js` → DB `work_requests` → `pipeline/works.py` (`.github/workflows/works.yml`) |
| 화면 배치 | `web/src/layout.js`(항목 목록 `ITEMS`), `layout-editor.js`, DB `layout` 표. 새 버튼은 `ITEMS.tools`와 `reading.js`의 `tools`에 같은 이름으로 추가 |
| 설정 점검, 원문 올리기 | `pipeline/check_setup.py`, `.github/workflows/check.yml`, `load.yml` |
| 개인정보 안내 | `web/public/privacy.html` (수집하는 것이 바뀌면 함께 고치기) |
| 바로가기·보기 설정·여러 줄·내보내기 | `web/src/reading.js`, `bulk.js`, `export.js` |
| 번역 지침·모델 | `docs/TRANSLATION_GUIDE.md`, `pipeline/translate.py` (`SYSTEM`, `MODEL`) |
| 낱말 뜻 지침 | `pipeline/gloss.py` |
| 사전 추가 | `pipeline/dictionary.py`, `setup_lexicon.sh`, `web/src/lexicon.js` |
| 트리뱅크 추가 | `pipeline/context.py` (`GOLD`), `setup_lexicon.sh` |
| 권한·횟수 제한·롤백 | `supabase/schema.sql` |
| 마이페이지·표시 이름 | `web/src/me.js`, `schema.sql`의 `set_display_name` |
| 그리스어는 기울이지 않기 | `web/src/style.css`의 `:lang(grc)` (그리스어에는 `lang="grc"`를 붙인다) |
| 상단 드롭다운(화면색, 내 메뉴, 관리) | `web/index.html`, `web/src/menu.js`, `theme.js`, `auth.js` |
| 화면 문구(오류) | `web/src/messages.js` |
| 화면 | `web/src/views.js`, `translation.js`, `lexicon.js`, `admin.js` |
| 색·글꼴 | `web/src/style.css` |

## 고친 뒤 확인

```bash
python -m unittest discover tests
tests/run_schema_test.sh          # schema.sql을 고쳤다면 반드시 (버릴 수 있는 로컬 PostgreSQL)
cd web && npm ci && npm run build
```

`schema.sql`을 고쳐 `main`에 병합하면 `.github/workflows/schema.yml`이 적용합니다(`SUPABASE_DB_URL`이 없으면 SQL Editor에서 직접 실행).
여러 번 실행해도 데이터가 남아야 하므로, 데이터를 지우거나 바꾸는 문장을 넣지 않습니다.
테이블의 열을 바꿀 때는 파일 안의 `alter table ... if not exists` 방식을 따릅니다.

브라우저 저장 키는 옛 이름 `lyceum.`을 그대로 씁니다. 바꾸면 이용자의 책갈피, 화면 설정, 임시 저장 글이 사라집니다.

## 보안 규칙

1. **권한은 DB에서만 판단합니다.** 화면에서 버튼을 숨기는 것은 보안이 아닙니다.
2. 새 DB 함수에는 `revoke`/`grant`를 함께 씁니다. `anon`이 실행할 수 있는 함수가 생기면 테스트가 실패합니다.
3. `innerHTML`을 쓰지 않습니다. `h()`를 씁니다.
4. `service_role` 키와 `ANTHROPIC_API_KEY`·`OPENAI_API_KEY`·`GEMINI_API_KEY`는 GitHub Secrets에만 둡니다. 새었다면 즉시 폐기하고 새로 만듭니다.
5. 워크플로에서 외부 코드를 실행하는 작업에는 비밀키와 쓰기 권한을 주지 않습니다.
6. GitHub Actions는 커밋 ID로, 파이썬은 해시로, npm은 `package-lock.json`으로 고정합니다.

1~3, 6(Actions)은 `tests/`가 일부를 자동으로 검사합니다. 테스트가 모든 문제를 잡지는 않습니다.

### GitHub에서 직접 설정할 것

- 계정 2단계 인증.
- Settings → Branches: `main` 보호(강제 푸시 금지). 자동 백업이 `main`에 푸시하므로 PR 필수로 걸면 백업이 실패합니다.
- Settings → Code security: Secret scanning, Dependabot alerts 켜기.

### 남아 있는 위험

- 승인한 기여자가 나쁜 마음을 먹으면 막을 수 없습니다. 차단 + 전체 롤백으로 되돌립니다.
- 로그인 토큰은 브라우저 localStorage에 있습니다. 전용 도메인을 권장합니다.
- Morpheus, 사전, 트리뱅크는 고정한 커밋을 그대로 믿습니다. 올릴 때는 바뀐 내용을 확인하세요.

## 의존성 올리기 (몇 달에 한 번)

- 파이썬: 새 가상환경에서 `pip install -r pipeline/requirements.in` 후,
  `pip install pip-tools && pip-compile --generate-hashes -o pipeline/requirements.txt pipeline/requirements.in`
- npm: `cd web && npm update && npm audit`
- Actions: 새 버전의 커밋 ID로 바꾸고 옆의 `# vN` 주석도 고칩니다.
- 사전·트리뱅크·Morpheus: `setup_lexicon.sh`의 커밋 ID를 바꿉니다.
