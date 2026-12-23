# Lykeion

그리스어·라틴어 원전에 AI 한국어 초벌 번역을 붙이고, 사람들이 함께 고치는 웹사이트.

## 구성

| 위치 | 내용 |
|---|---|
| `web/` | 정적 사이트 (GitHub Pages) |
| `supabase/schema.sql` | DB 테이블과 권한 (Supabase = Postgres + 구글 로그인) |
| `pipeline/` | 원문 수집, AI 번역, DB 동기화, 형태 분석·사전 생성 |
| `sources.json` | 수집할 작품 목록 (CTS URN) |
| `web/public/data/` | 수집한 원문과 AI 초벌 (커밋됨) |
| `translations/` | DB의 번역과 전체 수정 이력 백업 (매일 커밋) |

- 누구나 읽을 수 있고, 구글로 로그인한 뒤 **관리자의 승인**을 받아야 고칠 수 있습니다.
- 화면의 한 줄은 **운문이면 원문의 한 행, 산문이면 한 문장**입니다. 번역·수정·검토를 줄마다 합니다.
  산문은 마침표·느낌표·물음표(그리스어는 `;`)와 그리스어 윗점(`·`)에서만 끊습니다. 쉼표에서는 끊지 않습니다. 플라톤의 긴 문장은 한 줄이 1,000자를 넘기도 합니다.
- 플라톤은 Stephanus 번호를 씁니다. 저장하는 번호 `17a#3`은 "17a에서 시작하는 셋째 문장"이고(`#3`은 이 사이트의 번호), 화면의 줄 옆에는 판본처럼 첫 문장에만 `17a`, 다음 줄부터 `2`, `3`을 적습니다. 목록에서는 `17a·3`으로 보입니다. 문장이 절 경계를 넘으면 시작하는 절에 속합니다.
- 모든 수정은 사용자 ID(Supabase `auth.users.id`)와 함께 새 판으로 쌓입니다. 덮어쓰거나 지우지 않습니다.
- 두 사람이 같은 단락을 동시에 고치면 나중 저장은 거절됩니다.
- 표시 이름과 수정 이력, 토론 댓글은 **공개**됩니다. 이메일은 공개 테이블에 저장하지 않습니다.

## 처음 설정

1. **Supabase**: 프로젝트를 만들고 SQL Editor에서 `supabase/schema.sql` 전체를 실행합니다.
2. **구글 로그인**
   - Google Cloud Console에서 OAuth 클라이언트(웹 애플리케이션)를 만듭니다.
   - 승인된 리디렉션 URI: `https://<프로젝트>.supabase.co/auth/v1/callback`
   - Supabase의 Authentication → Providers → Google에 클라이언트 ID와 비밀키를 넣습니다.
   - Authentication → URL Configuration의 Site URL과 Redirect URLs에 사이트 주소를 **정확히** 넣습니다(`*` 와일드카드 금지).
   - Authentication → Providers에서 **Email 등 Google 이외의 로그인은 모두 끕니다.** DB도 거절하지만 가입 자체를 막습니다.
3. **GitHub** (Settings → Secrets and variables → Actions)
   - Variables: `SUPABASE_URL`, `SUPABASE_ANON_KEY`
   - Secrets: `SUPABASE_SERVICE_ROLE_KEY`, 번역에 쓸 `OPENAI_API_KEY` 또는 `ANTHROPIC_API_KEY`
4. **GitHub Pages**: Settings → Pages → Source를 "GitHub Actions"로 지정합니다. 비공개 저장소는 유료 요금제가 필요합니다.
5. **원문 올리기**: Actions의 **"Load texts"**를 실행합니다. AI를 부르지 않아 비용이 없습니다.
6. **첫 관리자**: 한 번 로그인한 뒤 SQL Editor에서 실행합니다.
   ```sql
   update public.profiles set is_admin = true where id = '<Authentication → Users의 내 ID>';
   ```
7. **점검**: Actions의 **"Check setup"**을 실행합니다. 빠진 설정과 고치는 법이 로그에 나옵니다. 아무것도 바꾸지 않습니다.
   그 뒤 사이트에서 구글로 로그인해 번역을 한 줄 저장해 보고, AI 번역은 "AI draft translation"을 limit `1`로 먼저 시험합니다. 기본 모델은 ChatGPT(`gpt-6-luna`)이고, 실행할 때 Claude 모델 이름으로 바꿀 수 있습니다.

### DB 구조 자동 적용

`main`의 `supabase/schema.sql`이 바뀌면 Actions의 **"Apply DB schema"**가 권한 테스트를 거쳐 DB에 적용합니다. 저장한 데이터는 지우지 않습니다.
처음 한 번만 비밀값을 넣으면 됩니다.

1. Supabase 대시보드 위쪽의 **Connect**에서 **Session pooler**의 연결 문자열(`postgresql://postgres.<프로젝트>:[YOUR-PASSWORD]@…pooler.supabase.com:5432/postgres`)을 복사합니다.
   "Direct connection"은 IPv6 전용이라 GitHub Actions에서 접속되지 않습니다.
2. `[YOUR-PASSWORD]`를 DB 비밀번호로 바꿉니다. 비밀번호의 `@ : / # ?` 같은 기호는 `%40`처럼 바꿔 적어야 하므로, 영문·숫자만으로 다시 설정하면 편합니다.
3. GitHub의 Settings → Secrets and variables → Actions → **Secrets**에 `SUPABASE_DB_URL`로 넣습니다.

이 값은 DB의 모든 권한을 가집니다. 코드, 채팅, Variables에 적지 마세요. 비밀값이 없으면 작업은 경고만 남기고 건너뜁니다.

### 개인정보와 탈퇴

안내 페이지는 `web/public/privacy.html`이며 `<사이트 주소>/privacy.html`입니다. Google OAuth 동의 화면의
개인정보처리방침 주소에 넣습니다. **운영자 연락처를 직접 확인해 고치세요**(지금은 GitHub Issues).

탈퇴 요청이 오면 SQL Editor에서 이름을 바꾼 뒤, Authentication → Users에서 계정을 삭제합니다.

```sql
update public.profiles set display_name = '탈퇴한 사용자', role = 'pending', is_admin = false where id = '<사용자 ID>';
delete from public.bookmarks where user_id = '<사용자 ID>';
```

## 읽기와 협업 기능

| 기능 | 설명 |
|---|---|
| 행·절 바로가기 | 운문은 "1.33", 플라톤은 "17a"처럼 입력해 이동하고, 줄 번호를 눌러 그 줄의 주소를 씁니다 |
| 운율 | 헥사메터 장단 표시(기계 분석)를 켜고 끕니다 |
| 여러 줄 편집 | 여러 줄의 번역을 한 화면에서 고쳐 저장합니다 (10분에 150줄까지) |
| 표기집 | 용어·고유명사 표기를 모읍니다. 검토자 이상이 고치고, AI 초벌에 반영됩니다 |
| 문단 단위 보기 | 작품 화면에서 "읽기 설정 → 보기 방식"으로 바꿉니다. 번역문만 절 단위 문단으로 이어 보며, 원문을 함께 볼 수도 있습니다 |
| 주석·토론 | 줄마다 문법·역사·철학 주석(출처 포함)과 댓글 (승인된 사람, 10분에 20개). 본인과 관리자가 숨길 수 있습니다 |
| 번역안 비교 | 한 줄에 여러 번역안을 올리고, 검토자가 하나를 채택합니다. 작성자는 번역안을 낸 사람으로 남습니다 |
| 핵심어 색인 | 한 표제어가 나오는 모든 줄과 번역을 나란히 봅니다 |
| 인용 | 저자·작품·번호, 원문, 번역, 번역자, 주소를 한 번에 복사 |
| 알림 | 내가 고치거나 글을 남긴 줄의 새 수정·댓글, 내 번역안의 채택 |
| 신고 | 기여자가 문제를 관리자에게 알립니다 (10분에 5건). 관리자만 봅니다 |
| 검토 화면 | 작품별 진행률과 검토를 기다리는 줄 |
| 검색 | 원문(그리스어 악센트 무시)과 번역 검색, 같은 표제어의 다른 용례 |
| 문법서 링크 | 분석 결과에서 Smyth, Allen & Greenough의 해당 절로 |
| 국역본·읽을거리 | 한국어 번역본의 서점 검색 링크와 참고 문헌. 승인된 사용자가 추가하고 댓글을 답니다 |
| 내보내기 | 인쇄용 화면(PDF 저장), EPUB |

국역본과 참고 문헌의 기본 항목은 `web/public/data/reading/<작품>.json`이며 `sync.py push`가 DB에 올립니다(**확인한 서지만** 넣으세요).
올린 뒤의 추가·삭제는 화면에서 합니다. 이용자가 넣은 항목에는 "확인되지 않은 서지"라고 표시되고, 링크는 `https`만 받습니다.

## 승인제와 검토 상태

| 역할 | 할 수 있는 것 | 되는 방법 |
|---|---|---|
| 승인 대기 | 읽기 | 첫 로그인 |
| 기여자 | 수정 | 관리자가 "관리" 화면에서 승인 |
| 검토자 | 수정, 남의 판 검토 | 관리자가 지정하거나 자동 승격 |
| 관리자 | 전부 (자기 판 검토 포함), 회원 관리, 작품 개요·표지, 롤백 | 첫 관리자는 SQL, 그다음은 "관리" 화면 |

**자동 승격:** 남의 검토를 통과한 줄이 기준(기본 50줄) 이상인 기여자는 검토자가 됩니다. 기준은 "관리" 화면에서 바꾸며, 0이면 끕니다. 관리자가 검토자에서 내린 사람은 다시 올리지 않습니다.

**수록 작품:** 플라톤, 아리스토텔레스, 호메로스, 아이스퀼로스, 소포클레스, 에우리피데스의 그리스어 원문 120편(Perseus canonical-greekLit, First1KGreek, CC BY-SA 4.0). 낱말 분석 파일은 용량 때문에 gzip으로 압축해 두고 브라우저에서 풉니다.

**줄 번호:** 원문에 Stephanus(플라톤)나 Bekker(아리스토텔레스) 표시가 있으면 그 번호를 쓰고, 없으면 권.장.절(운문은 권.행)을 씁니다. First1KGreek 판본은 여백 주석의 Bekker 번호를 읽으며, 파일에 번호가 없는 14편은 [aristotle-reader](https://github.com/johnhboyer-sys/aristotle-reader)의 행 구분과 대조해 번호의 위치만 가져왔습니다(`bekker/`, `pipeline/align_bekker.py`). Bekker 행은 원문에 적힌 5행 간격의 표시를 따르므로 `1094a5`는 "1094a 5행 이후"라는 뜻입니다.

**역할별 권한:** "관리" 화면의 표에서 기여자와 검토자가 할 수 있는 일(번역, 댓글, 신고, 읽을거리, 검토, 표기집, 목차)을 켜고 끕니다. 위 표는 기본값입니다.

**작품 개요:** 작품 목록에서 작품을 누르면 표지, 설명, 진행률, 기여자가 나옵니다. 설명과 표지는 관리자만 고칩니다. 표지는 올릴 때 작은 JPEG로 줄여 DB에 저장합니다. 설명과 표지도 매일 백업됩니다(공개 저장소에 올라갑니다). 쓸 권리가 있는 그림만 올리세요.

**연락용 이메일:** 관리자가 "화면 배치"에서 적으면 사이트 아래에 보입니다. **탈퇴**는 이용자가 마이페이지에서 직접 합니다.

번역마다 **AI 초벌 → 수정됨 → 검토 완료**가 표시됩니다. 검토는 그 판에만 붙으므로, 다시 고치면 "수정됨"으로 돌아갑니다.
이미 쓰던 DB라면 `schema.sql`을 다시 실행하고, 기존 사용자를 "관리" 화면에서 승인하세요.

**줄 나누기·합치기:** 검토자와 관리자는 줄 옆의 "줄 고치기"에서 한 줄을 나누거나 다음 줄과 합칩니다. 번역·댓글·책갈피는 앞 줄에 남고 검토 표시는 풀립니다. 이렇게 손본 작품은 원문 적재가 줄을 덮어쓰지 않으며(저장소의 원문을 고쳐도 반영되지 않습니다), 화면과 검색은 DB를 읽습니다. 누가 언제 나누고 합쳤는지는 "줄 고치기" 상자 아래에 나옵니다.

**화면 점검:** `cd web && npm run smoke`는 사이트를 빌드해 브라우저로 작품 열기, 검색, 읽기 설정, 없는 주소, 좁은 화면, 다크모드, 키보드 조작, 줄 나누기·합치기(가짜 DB 응답)를 확인합니다. CI에서도 돕니다.

**사전:** "사전" 화면에서 그리스어·라틴어 낱말(형태 또는 표제어, 악센트 없이 가능)을 찾으면 분석과 LSJ 등 항목이 나옵니다. 한국어는 표기집에서 찾습니다. 본문에 나온 낱말만 찾을 수 있습니다. 자료는 배포할 때 `pipeline/lexicon.py`가 만듭니다.

## 코드를 숨기고 Cloudflare Pages로 옮기기

GitHub 무료 요금제의 Pages는 공개 저장소에서만 됩니다. 저장소를 비공개로 바꾸려면 **아래 순서대로** 사이트를 먼저 옮깁니다.

1. [Cloudflare](https://dash.cloudflare.com/sign-up)에 가입합니다. 대시보드의 "Workers & Pages" 화면(또는 주소창)에서 **Account ID**를 확인합니다.
2. My Profile → API Tokens → Create Token → Custom token. 권한은 **Account · Cloudflare Pages · Edit** 하나만 줍니다.
3. GitHub 저장소 Settings → Secrets and variables → Actions
   - Secrets: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`
   - Variables: `CLOUDFLARE_PROJECT` (프로젝트 이름. 주소가 `<이름>.pages.dev`가 됩니다. 소문자·숫자·`-`)
4. Actions → **Deploy site** → Run workflow. 끝나면 새 주소를 열어 봅니다. 이름이 이미 쓰이고 있으면 주소 뒤에 글자가 붙을 수 있으니 Cloudflare 화면에서 확인합니다.
5. Supabase → Authentication → URL Configuration의 Site URL과 Redirect URLs를 새 주소로 바꿉니다. 로그인해 봅니다.
6. Google 동의 화면의 홈페이지·개인정보처리방침 주소도 새 주소로 바꿉니다.
7. 모두 되면 GitHub Settings → General → Change visibility → **Private**. 옛 `github.io` 주소는 이때 사라집니다.

비공개 저장소의 GitHub Actions는 무료 요금제에서 월 2,000분까지이고, `main` 보호 규칙은 적용되지 않습니다. 이미 공개했던 코드와 번역을 누가 내려받았다면 되돌릴 수 없습니다.

## 백업과 복원

Actions의 백업이 번역, 수정 이력, 주석을 `translations/`에 매일 저장합니다. DB를 잃었을 때:

1. 새 Supabase 프로젝트를 만들고 `supabase/schema.sql`을 실행합니다(구글 로그인 설정 포함).
2. `SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... python pipeline/restore.py`

원문, **수정 이력 전체와 검토 표시, 댓글**, 읽을거리, 목차, 표기집, 화면 배치가 돌아옵니다. 계정은 되살릴 수 없어
글에는 이름만 남으며, 그 사람이 다시 로그인하면 관리자가 "관리" → "이전 기록 연결"에서 이어 줍니다.
책갈피(개인 정보라 백업하지 않음), 신고, 작품 요청 기록은 돌아오지 않습니다.

### 줄 나누기 방식이 바뀌었을 때

예전 방식으로 원문을 올린 DB가 있으면 줄 번호가 맞지 않습니다. **보존할 번역이 없을 때에만** SQL Editor에서 비우고
`sync.py push`를 다시 실행하세요. 번역·수정 이력이 모두 지워집니다.

```sql
truncate public.passages, public.revisions, public.comments, public.reports, public.works restart identity cascade;
```

## 훼손 대응 (관리자)

관리자로 로그인하면 "최근 수정"과 각 단락의 "이력"에 **차단 + 전체 롤백** 버튼이 보입니다.

- 바뀔 건수를 먼저 보여 주고 확인을 받습니다.
- 현재 번역이 그 사용자의 것인 단락은, 차단되지 않은 사람(또는 AI)의 가장 최근 판을 새 판으로 복원합니다. 없으면 미번역이 됩니다.
- 그 뒤에 다른 사람이 덧고친 단락은 건드리지 않고 목록으로 알려 줍니다.
- 그 사용자의 토론 댓글은 숨기고, 표기집에서 고친 항목은 직접 확인하도록 알려 줍니다.
- 그 사용자가 한 검토 표시는 모두 풀리고 역할은 승인 대기가 됩니다.
- 이력은 지워지지 않으므로 훼손 글도 이력에는 남습니다. 차단은 "관리" 화면에서 풀 수 있습니다.
- `schema.sql`을 이미 실행한 DB라면 다시 한 번 실행하세요.

## 단어 분석과 사전

원문의 단어를 누르면 **그 문맥에서의 분석**(한국어·영어 문법 용어, 구문 관계)과 사전 항목(영어, 용례·출전 포함)이 옆 창에 뜹니다.

| 표시 | 뜻 | 대상 |
|---|---|---|
| 사람이 분석 | 트리뱅크의 분석을 본문에 맞춰 붙임 | 일리아스 1권(Perseus AGLDT), 변명(Gorman), 갈리아 전기 1권(PROIEL) |
| 추정 | 다른 본문에서 그 형태의 가장 흔한 분석 | 사람 분석이 없는 단어 |
| AI 판별 / AI 뜻풀이 | Morpheus 후보 중 AI가 고름, 문맥상의 한국어 뜻 | `gloss.py`를 실행한 단락 |

> PROIEL과 Gorman 자료는 **비상업(CC BY-NC-SA)** 조건입니다. 광고·유료 서비스를 붙이려면 빼야 합니다.

```bash
python pipeline/gloss.py plato-apologia-socratis --limit 5 && python pipeline/lexicon.py   # AI 비용 발생
```

| 언어 | 사전 | 출처 / 라이선스 |
|---|---|---|
| 그리스어 | LSJ | PerseusDL/lexica, CC BY-SA |
| | Middle Liddell | PerseusDL/canonical-pdlrefwk, CC BY-SA 4.0 |
| | Autenrieth (호메로스) | alpheios-project/aut. 원저는 1891년, 저장소에 라이선스 표기 없음 |
| | Abbott-Smith (신약) | translatable-exegetical-tools, 퍼블릭 도메인 |
| 라틴어 | Lewis & Short | PerseusDL/lexica, CC BY-SA |

- 가능한 형태 분석 전체는 [Morpheus](https://github.com/perseids-tools/morpheus)(MPL 2.0)를 직접 빌드해 미리 계산합니다.
- Slater의 핀다로스 사전(1969)은 저작권 때문에 싣지 않고 Perseus 링크만 제공합니다.
- 생성물(`web/public/data/lex/`)은 커밋하지 않고 배포 때 만듭니다. **작품을 추가하면 다시 배포해야** 새 단어가 분석됩니다.
- 로컬에서 보려면 (git, curl, make, gcc, flex, libfl-dev 필요, 약 400MB 내려받음):
  ```bash
  pipeline/setup_lexicon.sh && python pipeline/lexicon.py
  ```

## 유지보수와 보안

코드 지도, 고친 뒤 확인하는 법, 보안 규칙은 [docs/MAINTENANCE.md](docs/MAINTENANCE.md)에 있습니다.

### 윗점에서도 끊도록 바꾼 뒤 (2026-12)

그 전에 원문을 올린 DB는 줄 번호가 맞지 않습니다. 아래를 순서대로 하세요. **DB에 저장한 번역, 댓글, 책갈피, 목차 수정이 모두 지워집니다.**
남길 것이 있으면 먼저 Actions의 백업을 실행해 `translations/`에 받아 두고 손으로 옮기세요(`restore.py`는 옛 줄 번호를 씁니다).

```sql
truncate public.passages, public.revisions, public.comments, public.reports, public.works restart identity cascade;
```

그다음 Actions의 "Load texts"를 실행합니다.

## 작품 추가와 번역

지금은 시험용으로 『소크라테스의 변명』 하나만 들어 있습니다. 나머지 네 작품(일리아스 1권, 선서, 갈리아 전기 1권,
아이네이스 1권)은 "Keep only the Apology" 커밋을 `git revert`하면 돌아옵니다.

`sources.json`에 항목을 추가합니다. `slug`는 저자-작품 순서로 서양 학계에서 통용되는 라틴어 표기를 씁니다(예: `plato-apologia-socratis`, `aristoteles-de-anima`). `urn`은 [canonical-greekLit](https://github.com/PerseusDL/canonical-greekLit),
[canonical-latinLit](https://github.com/PerseusDL/canonical-latinLit),
[First1KGreek](https://github.com/OpenGreekAndLatin/First1KGreek)의 `data/` 파일명에서 가져옵니다.
`refs`를 넣으면 해당 권/장만 수집합니다.

```bash
pip install --require-hashes -r pipeline/requirements.txt
python pipeline/ingest.py plato-apologia-socratis
python pipeline/translate.py plato-apologia-socratis --limit 12   # ANTHROPIC_API_KEY 필요, 비용 발생
LYKEION_MODEL=gpt-6-luna python pipeline/translate.py plato-apologia-socratis --limit 12   # OPENAI_API_KEY 필요, 비용 발생
```

번역 기준은 [초벌 번역 가이드라인](docs/TRANSLATION_GUIDE.md)에 있고, AI 초벌은 이 문서를 지침으로 받습니다.

번역 모델을 고를 때는 Actions의 **Compare translators**를 실행합니다. 같은 원문을 Claude, ChatGPT, Gemini에 번역시켜 실행 화면의 Summary에 나란히 보여 줍니다.
Secrets의 `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY` 가운데 있는 것만 부릅니다. 요금이 들고, 결과는 공개 저장소에서 누구나 볼 수 있습니다.

PDF 원문은 `python pipeline/ingest_pdf.py --help`를 보세요. 텍스트 레이어가 있어야 하며,
**공개 배포가 허용된 자료만** 넣으세요.

`sync.py push`는 원문이나 줄 나눔이 바뀐 작품의 줄을 다시 넣습니다. 번역·댓글·책갈피·신고가 하나라도 있는 작품은 바꾸지 않습니다.
예전 방식(10행 묶음)으로 이미 올린 DB가 있다면, 사람의 수정이 쌓이기 전에 비우고 다시 올리세요.
```sql
truncate public.passages, public.revisions restart identity cascade;
```

## 로컬 실행과 테스트

```bash
cd web && npm ci && npm run dev        # .env.local이 없으면 읽기 전용 미리보기
python -m unittest discover tests
tests/run_schema_test.sh               # 로컬 PostgreSQL 필요 (버릴 수 있는 서버에서만)
```

## 그 밖의 기능

| 기능 | 누가 | 어디서 |
|---|---|---|
| 알림 숫자(가입 대기·신고·검토 대기) | 관리자, 검토자 | 위 메뉴 |
| 목차 | 보기는 누구나, 고치기는 검토자 | 작품 화면의 "목차" |
| 마이페이지 (표시 이름 바꾸기, 내 활동) | 로그인 | 오른쪽 위 "○○ 님" 메뉴 |
| 읽던 자리, 책갈피와 메모(본인만) | 누구나 / 로그인 | 첫 화면, 줄의 ☆, "책갈피" |
| 내 기여 | 로그인 | "○○ 님" → "내 기여" |
| 저장 전 글 임시 보관, 나갈 때 확인, Ctrl+Enter 저장 | 기여자 | 번역 칸 (이 브라우저에만 보관) |
| 다음 빈 줄, 쪽 고르기, ← → 키 | 누구나 (다음 빈 줄은 기여자) | 작품 화면 |
| 용어 점검 (표기집의 "피할 표기") | 누구나 | 표기집 → "용어 점검" |
| 작품 추가 (Perseus, First1KGreek) | 관리자 | "관리" → "회원·작품 관리" → "작품 추가". 6시간마다 처리, 급하면 Actions "Add requested works" |

## 첫 화면과 화면색

작품은 저자별로 묶이며, 처음에는 읽던 저자와 번역 중인 저자 몇 명만 펼칩니다. 접고 펼친 상태는 이 브라우저에 남습니다.
진행 막대는 DB의 `work_progress` 뷰를 씁니다. 화면색(라이트·다크·세피아)은 오른쪽 위 "읽기 설정"에서 고릅니다.

## 작품 수의 한계

방문자는 연 작품의 파일만 받습니다. 한계는 배포 용량입니다. 『변명』 크기의 작품이 분석 데이터까지 약 7MB라
GitHub Pages 한도(1GB)에서는 대략 100편 남짓이며, 긴 작품은 더 적게 들어갑니다. 그 전에 분석 데이터를
별도 저장소로 옮기는 것을 검토하세요.

## 화면 배치

관리자는 메뉴의 **"화면 배치"**에서 위 메뉴와 작품 화면 버튼의 순서·표시, 본문 열의 순서와 너비, 첫 화면 문구를
바꿉니다. 끌어 놓거나 ▲▼를 누르고 "저장"하면 모든 방문자에게 적용되며, 코드를 고치거나 다시 배포할 필요가 없습니다.
Supabase를 연결하기 전에는 같은 화면이 **자기 브라우저에만** 적용되는 시험용으로 열립니다.

## 글꼴

KoPub의 웹 사용 승인과 웹폰트를 끄는 방법은 [docs/KOPUB.md](docs/KOPUB.md).

화면 위의 **"읽기 설정"**에서 고릅니다. 모두 사이트에서 직접 내려줍니다.

- **세리프(기본):** 라틴 문자·그리스어는 EB Garamond(OFL), 한국어는 KoPubWorld 바탕
- **산세리프:** KoPubWorld 돋움. 돋움에 없는 고대 그리스어 숨표·억양 글자 때문에 그리스어만 Noto Sans(OFL)

> KoPubWorld 파일에 든 약관은 무료 사용·삽입·재배포를 허용하지만, 한국출판인회의의
> [안내 페이지](https://www.kopus.org/biz-electronic-font2/)는 서버에 올려 웹서비스에 쓰려면 별도 승인이 필요하다고 합니다.
> 공개 서비스 전에 승인을 받으세요. KoPub 웹 글꼴을 끄는 방법은 `docs/KOPUB.md`에 있습니다.

## 저작권

원문: Perseus Digital Library, Open Greek and Latin — CC BY-SA 4.0. 번역도 CC BY-SA 4.0으로 공개합니다.
저장소의 예시 초벌(『소크라테스의 변명』 일부)은 검토되지 않은 AI 번역입니다.
