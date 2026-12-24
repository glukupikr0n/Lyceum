-- Lykeion DB. Supabase SQL Editor에 통째로 붙여 실행한다. 다시 실행해도 안전하다.
-- 원칙: 누구나 읽기, 로그인 사용자는 save_translation()으로만 쓰기, 이력은 지우지 않는다.
--
-- 보안 구조 (고칠 때 반드시 지킬 것)
--   1. 사이트의 화면 코드는 믿지 않는다. 모든 권한 검사는 이 파일에서 한다.
--   2. anon/authenticated에는 SELECT만 준다. 쓰기는 security definer 함수를 거친다.
--   3. 새 함수를 만들면 맨 아래 "실행 권한"에 revoke/grant를 꼭 추가한다.
--      (PostgreSQL은 기본으로 누구나 함수를 실행할 수 있다.)
--   4. security definer 함수에는 set search_path = '' 를 붙이고 이름을 public.xxx 로 쓴다.
--   5. 고친 뒤에는 tests/run_schema_test.sh 를 실행한다.
--
-- 테이블: profiles(사용자) - works(작품) - passages(한 줄, 현재 판을 가리킴) - revisions(모든 판)
--         comments(줄별 토론) - glossary(용어·고유명사 표기집)

create table if not exists public.profiles (
  id uuid primary key references auth.users (id),
  display_name text not null,
  is_admin boolean not null default false,
  is_blocked boolean not null default false,
  created_at timestamptz not null default now()
);

-- 탈퇴: Authentication에서 계정(이메일 포함)을 지워도 번역 이력은 남아야 하므로 auth.users를 참조하지 않는다.
alter table public.profiles drop constraint if exists profiles_id_fkey;

create table if not exists public.works (
  slug text primary key,
  urn text not null,
  lang text not null,
  author text not null,
  author_ko text not null,
  title text not null,
  title_ko text not null,
  source_url text not null,
  license text not null
);

create table if not exists public.passages (
  id bigint generated always as identity primary key,
  work_slug text not null references public.works (slug),
  ref text not null,
  seq int not null,
  text text not null,
  current_revision_id bigint,
  unique (work_slug, ref)
);
create index if not exists passages_order on public.passages (work_slug, seq);
-- 희곡·대화편에서 말하는 사람. 본문과 따로 둔다.
alter table public.passages add column if not exists speaker text not null default '';
-- 검토자가 줄을 합치면 뒤 줄은 지우지 않고 숨긴다(retired). 그 줄의 번역 이력이 남고,
-- 번호(ref)가 남아 원문을 다시 올려도 되살아나지 않는다.
alter table public.passages add column if not exists retired boolean not null default false;
-- 줄을 손으로 나누거나 합친 작품. 원문 적재(sync.py)가 덮어쓰지 않고, 화면은 저장소 파일 대신 DB를 읽는다.
alter table public.works add column if not exists lines_edited boolean not null default false;
-- 합쳐 없앤 줄이 옮겨 간 줄의 번호. 옛 주소를 앞 줄로 보내는 데 쓴다(moved_lines).
alter table public.passages add column if not exists merged_into text not null default '';

create table if not exists public.revisions (
  id bigint generated always as identity primary key,
  passage_id bigint not null references public.passages (id),
  parent_id bigint references public.revisions (id),
  body text not null,
  notes text not null default '',
  comment text not null default '',
  author_id uuid references public.profiles (id),  -- AI 초벌은 null
  is_ai boolean not null default false,
  ai_model text,
  created_at timestamptz not null default now()
);
-- AI 초벌에는 작성자가 없다. 사람의 판에는 작성자가 있지만, 백업에서 복원한 판은 계정이 없어 비어 있다.
-- (클라이언트는 직접 insert할 수 없으므로 작성자 없는 판은 service_role만 만들 수 있다.)
alter table public.revisions drop constraint if exists revisions_check;
alter table public.revisions drop constraint if exists revisions_ai_author;
alter table public.revisions add constraint revisions_ai_author check (not is_ai or author_id is null);
-- 롤백으로 복원한 판이면 원본 판의 id.
alter table public.revisions add column if not exists restored_from bigint references public.revisions (id);
-- 검토 상태는 "판"에 붙는다. 새로 고치면 새 판이 생기므로 검토 완료가 자동으로 풀린다.
--   AI 초벌(is_ai) / 수정됨 / 검토 완료(reviewed_at이 있음)
alter table public.revisions add column if not exists reviewed_by uuid references public.profiles (id);
alter table public.revisions add column if not exists reviewed_at timestamptz;
-- 역할: pending(승인 대기, 읽기만) / editor(수정) / reviewer(수정 + 검토). 관리자는 is_admin.
alter table public.profiles add column if not exists role text not null default 'pending'
  check (role in ('pending', 'editor', 'reviewer'));
-- 관리자가 숨긴 판: 개인정보, 욕설, 저작권 있는 글. 원문은 아무도 직접 읽을 수 없는 표로 옮기고
-- 판에는 안내 문구만 남긴다. 그래서 화면, 알림, 백업 어디에도 원문이 나가지 않는다.
alter table public.revisions add column if not exists hidden_at timestamptz;
alter table public.revisions add column if not exists hidden_by uuid references public.profiles (id);
create table if not exists public.hidden_revisions (
  revision_id bigint primary key references public.revisions (id) on delete cascade,
  body text not null,
  notes text not null,
  comment text not null
);
alter table public.hidden_revisions enable row level security;
revoke all on public.hidden_revisions from anon, authenticated;
grant all on public.hidden_revisions to service_role;
create index if not exists revisions_reviewer on public.revisions (reviewed_by);
create index if not exists revisions_passage on public.revisions (passage_id, id desc);
create index if not exists revisions_author on public.revisions (author_id, id desc);

do $$ begin
  alter table public.passages add constraint passages_current_fk
    foreign key (current_revision_id) references public.revisions (id);
exception when duplicate_object then null; end $$;

-- 줄별 토론. 지우면 숨길 뿐(hidden_at) 남겨 둔다.
create table if not exists public.comments (
  id bigint generated always as identity primary key,
  passage_id bigint not null references public.passages (id) on delete cascade,
  author_id uuid not null references public.profiles (id),
  body text not null,
  created_at timestamptz not null default now(),
  hidden_at timestamptz,
  hidden_by uuid references public.profiles (id)
);
-- kind: talk(토론) / grammar·history·philosophy(주석) / proposal(번역안). source: 주석의 출처.
alter table public.comments add column if not exists kind text not null default 'talk'
  check (kind in ('talk', 'grammar', 'history', 'philosophy', 'proposal'));
alter table public.comments add column if not exists source text not null default '' check (length(source) <= 300);
create index if not exists comments_passage on public.comments (passage_id, id);
create index if not exists comments_author on public.comments (author_id, created_at);

-- 표기집. 여기 적힌 표기는 AI 초벌에도 반영되므로 검토자와 관리자만 고친다.
create table if not exists public.glossary (
  id bigint generated always as identity primary key,
  lang text not null check (lang in ('grc', 'lat')),
  term text not null check (length(term) between 1 and 80),
  korean text not null check (length(korean) between 1 and 80),
  note text not null default '' check (length(note) <= 300),
  updated_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  unique (lang, term)
);

-- 훼손 신고. 관리자만 본다(클라이언트에는 아무 권한도 주지 않고 함수로만 다룬다).
create table if not exists public.reports (
  id bigint generated always as identity primary key,
  passage_id bigint not null references public.passages (id) on delete cascade,
  reporter_id uuid not null references public.profiles (id),
  reason text not null check (length(reason) between 1 and 500),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references public.profiles (id)
);
create index if not exists reports_reporter on public.reports (reporter_id, created_at);

-- 국역본과 읽을거리. added_by가 null이면 저장소(data/reading/)에서 온 기본 항목. 지우면 숨긴다.
create table if not exists public.resources (
  id bigint generated always as identity primary key,
  work_slug text not null references public.works (slug) on delete cascade,
  kind text not null check (kind in ('translation', 'further')),
  grp text not null default '' check (grp in ('', '주석서', '고전적 연구', '최근 연구', '기타')),
  title text not null check (length(title) between 1 and 500),
  author text not null default '' check (length(author) <= 200),
  publisher text not null default '' check (length(publisher) <= 200),
  year text not null default '' check (year ~ '^([0-9]{4})?$'),
  isbn text not null default '' check (isbn ~ '^((97[89])?[0-9]{9}[0-9X])?$'),
  note text not null default '' check (length(note) <= 500),
  -- https 주소만. javascript: 같은 주소가 화면의 링크가 되지 않게 한다.
  url text not null default '' check (url = '' or (url ~ '^https://[^[:space:]]+$' and length(url) <= 500)),
  added_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  hidden_at timestamptz,
  hidden_by uuid references public.profiles (id),
  unique (work_slug, kind, title, author, year)
);
create index if not exists resources_adder on public.resources (added_by, created_at);

create table if not exists public.resource_comments (
  id bigint generated always as identity primary key,
  resource_id bigint not null references public.resources (id) on delete cascade,
  author_id uuid not null references public.profiles (id),
  body text not null check (length(body) between 1 and 2000),
  created_at timestamptz not null default now(),
  hidden_at timestamptz,
  hidden_by uuid references public.profiles (id)
);
create index if not exists resource_comments_resource on public.resource_comments (resource_id, id);
create index if not exists resource_comments_author on public.resource_comments (author_id, created_at);

-- 구글로 로그인한 계정만 프로필(=수정 권한)을 얻는다. 화면이 아니라 DB에서 강제한다.
-- 이름은 사용자가 바꿀 수 있는 user_metadata가 아니라 구글이 준 identity_data에서 가져온다.
drop trigger if exists on_auth_user_created on auth.users;
drop function if exists public.handle_new_user();

-- 이름 비교용: 전각 글자 같은 변형을 풀고, 띄어쓰기와 대소문자를 무시한다.
create or replace function public.name_key(p_name text) returns text
language sql immutable set search_path = '' as $$
  select lower(regexp_replace(normalize(p_name, nfkc), '\s', '', 'g'))
$$;

-- 쓸 수 없는 이름이면 이유를, 괜찮으면 null을 돌려준다.
--   bad_name: 길이, 보이지 않는 문자나 글 방향을 바꾸는 문자
--   reserved: 사이트의 표시 문구를 흉내 냄 / name_taken: 다른 사람이 씀
create or replace function public.name_problem(p_name text, p_uid uuid, p_min int default 2) returns text
language sql stable set search_path = '' as $$
  select case
    when length(p_name) < p_min or length(p_name) > 30
      or p_name ~ '[[:cntrl:]\u00AD\u115F\u1160\u200B-\u200F\u202A-\u202E\u2060-\u2069\u3164\uFEFF\uFFA0]' then 'bad_name'
    when public.name_key(p_name) in ('ai', 'ai초벌', '관리자', '운영자', '탈퇴한사용자', '이름없음') then 'reserved'
    when exists (select 1 from public.profiles
                  where id <> p_uid and public.name_key(display_name) = public.name_key(p_name)) then 'name_taken'
  end
$$;

create or replace function public.ensure_profile() returns void
language plpgsql security definer set search_path = '' as $$
declare
  google jsonb;
  uid uuid := auth.uid();
  v text;
  problem text;
begin
  select identity_data into google from auth.identities
    where user_id = uid and provider = 'google' limit 1;
  if not found then raise exception 'google_required'; end if;
  if exists (select 1 from public.profiles where id = uid) then return; end if;
  -- 구글 이름도 같은 규칙으로 검사한다. 동명이인은 뒤에 짧은 구분 문자를 붙인다.
  v := btrim(left(btrim(regexp_replace(coalesce(nullif(google ->> 'full_name', ''), google ->> 'name', ''),
                                       '\s+', ' ', 'g')), 30));
  problem := public.name_problem(v, uid, 1); -- 구글에서 온 한 글자 이름은 그대로 둔다
  if problem = 'name_taken' then
    v := btrim(left(v, 25)) || ' ' || left(md5(uid::text), 4);
  elsif problem is not null then
    v := '이용자 ' || left(md5(uid::text), 6);
  end if;
  insert into public.profiles (id, display_name) values (uid, v) on conflict (id) do nothing;
end $$;

-- 화면 배치 설정: 한 줄짜리 표. 누구나 읽고 save_layout(관리자)만 쓴다. 해석은 web/src/layout.js.
create table if not exists public.layout (
  id boolean primary key default true check (id),
  config jsonb not null check (jsonb_typeof(config) = 'object' and length(config::text) <= 4000),
  updated_at timestamptz not null default now()
);
alter table public.layout enable row level security;
revoke all on public.layout from anon, authenticated;
grant select on public.layout to anon, authenticated;
grant select, insert on public.layout to service_role;
drop policy if exists public_read on public.layout;
create policy public_read on public.layout for select using (true);

-- 작품 목차: "이 줄부터 이 제목". 누구나 읽고 검토자·관리자가 고친다.
create table if not exists public.sections (
  id bigint generated always as identity primary key,
  work_slug text not null references public.works (slug) on delete cascade,
  ref text not null,
  title text not null check (length(title) between 1 and 100),
  unique (work_slug, ref)
);
alter table public.sections enable row level security;
revoke all on public.sections from anon, authenticated;
grant select on public.sections to anon, authenticated;
grant all on public.sections to service_role;
drop policy if exists public_read on public.sections;
create policy public_read on public.sections for select using (true);

-- 책갈피와 개인 메모: 본인만 본다. 공개 저장소 백업에 넣지 않는다.
create table if not exists public.bookmarks (
  user_id uuid not null references public.profiles (id) on delete cascade,
  passage_id bigint not null references public.passages (id) on delete cascade,
  memo text not null default '' check (length(memo) <= 500),
  created_at timestamptz not null default now(),
  primary key (user_id, passage_id)
);
alter table public.bookmarks enable row level security;
revoke all on public.bookmarks from anon, authenticated;
grant select on public.bookmarks to authenticated;
grant all on public.bookmarks to service_role;
drop policy if exists own_read on public.bookmarks;
create policy own_read on public.bookmarks for select using (user_id = auth.uid());

-- 관리자가 요청한 새 작품. pipeline/works.py(Actions)가 처리한다. 클라이언트는 함수로만 다룬다.
-- 값은 파일 경로와 다운로드 주소가 되므로 모양을 여기서 엄격히 제한한다(works.py도 다시 검사한다).
create table if not exists public.work_requests (
  id bigint generated always as identity primary key,
  slug text not null check (slug ~ '^[a-z0-9][a-z0-9-]{0,63}$'
    and slug not in ('index', 'drafts', 'gloss', 'lex', 'english', 'meter', 'glossary', 'reading', 'layout', 'sections')),
  repo text not null check (repo in ('PerseusDL/canonical-greekLit', 'PerseusDL/canonical-latinLit', 'OpenGreekAndLatin/First1KGreek')),
  urn text not null check (urn ~ '^urn:cts:(greekLit|latinLit):[A-Za-z0-9]+\.[A-Za-z0-9]+\.[A-Za-z0-9_-]+$'),
  lang text not null check (lang in ('grc', 'lat')),
  author text not null check (length(author) between 1 and 100),
  author_ko text not null check (length(author_ko) between 1 and 100),
  title text not null check (length(title) between 1 and 100),
  title_ko text not null check (length(title_ko) between 1 and 100),
  meter boolean not null default false,
  status text not null default 'pending' check (status in ('pending', 'done', 'failed')),
  message text not null default '',
  created_at timestamptz not null default now()
);
alter table public.work_requests enable row level security;
revoke all on public.work_requests from anon, authenticated;
grant all on public.work_requests to service_role;

-- 표기집의 "피할 표기" (쉼표로 구분). 용어 점검이 쓴다.
alter table public.glossary add column if not exists avoid text not null default '' check (length(avoid) <= 300);

-- 백업에서 복원한 글은 계정이 없다. 이름과 옛 계정 id를 남겨 두고, 관리자가 새 계정에 연결할 수 있다.
alter table public.revisions add column if not exists author_name text;
alter table public.revisions add column if not exists author_old uuid;
alter table public.revisions add column if not exists reviewer_name text;
alter table public.comments alter column author_id drop not null;
alter table public.comments add column if not exists author_name text;
alter table public.comments add column if not exists author_old uuid;
alter table public.resources add column if not exists added_name text;
alter table public.resources add column if not exists added_old uuid;
alter table public.resource_comments alter column author_id drop not null;
alter table public.resource_comments add column if not exists author_name text;
alter table public.resource_comments add column if not exists author_old uuid;

alter table public.profiles enable row level security;
alter table public.works enable row level security;
alter table public.passages enable row level security;
alter table public.revisions enable row level security;
alter table public.comments enable row level security;
alter table public.glossary enable row level security;
alter table public.reports enable row level security;
revoke all on public.reports from anon, authenticated;
grant all on public.reports to service_role;
alter table public.resources enable row level security;
alter table public.resource_comments enable row level security;
revoke all on public.resources, public.resource_comments from anon, authenticated;
grant select on public.resources, public.resource_comments to anon, authenticated;
grant all on public.resources, public.resource_comments to service_role;
drop policy if exists public_read on public.resources;
create policy public_read on public.resources for select using (hidden_at is null);
drop policy if exists public_read on public.resource_comments;
create policy public_read on public.resource_comments for select using (hidden_at is null);

revoke all on public.profiles, public.works, public.passages, public.revisions from anon, authenticated;
grant select on public.works, public.passages, public.revisions to anon, authenticated;
revoke all on public.comments, public.glossary from anon, authenticated;
-- 숨긴 댓글은 행 자체가 안 보이므로(아래 policy) 열은 모두 읽게 한다. 댓글 수 세기에 필요하다.
grant select on public.comments to anon, authenticated;
grant select (id, lang, term, korean, note, avoid, updated_at) on public.glossary to anon, authenticated;
grant all on public.comments, public.glossary to service_role;
drop policy if exists public_read on public.comments;
create policy public_read on public.comments for select using (hidden_at is null);
drop policy if exists public_read on public.glossary;
create policy public_read on public.glossary for select using (true);

-- 작품별 진행률. security_invoker: 보는 사람의 권한으로 읽는다.
create or replace view public.work_progress with (security_invoker = true) as
  select p.work_slug as slug,
         count(*) as total,
         count(r.id) as translated,
         count(*) filter (where not r.is_ai) as edited,
         count(r.reviewed_at) as reviewed,
         max(r.created_at) filter (where not r.is_ai) as last_at,
         (array_agg(p.ref order by p.seq) filter (where r.id is null))[1] as first_empty
    from public.passages p left join public.revisions r on r.id = p.current_revision_id
   where not p.retired
   group by p.work_slug;
revoke all on public.work_progress from anon, authenticated;
grant select on public.work_progress to anon, authenticated, service_role;

-- 합친 줄의 옛 번호 -> 지금 줄. 숨긴 줄은 읽을 수 없으므로 번호만 따로 보인다.
create or replace view public.moved_lines with (security_invoker = false) as
  select work_slug as slug, ref, merged_into from public.passages where retired and merged_into <> '';
revoke all on public.moved_lines from anon, authenticated;
grant select on public.moved_lines to anon, authenticated, service_role;

-- 작품 개요와 표지. 표지는 브라우저가 줄여 만든 작은 JPEG를 data: 주소로 담는다.
-- works를 가리키는 외래키를 두지 않는다. 원문을 비우고 다시 올려도 개요와 표지는 남는다.
create table if not exists public.work_info (
  slug text primary key,
  about text not null default '' check (char_length(about) <= 3000),
  cover text not null default ''
    check (cover = '' or (char_length(cover) <= 200000 and cover ~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+={0,2}$')),
  updated_at timestamptz not null default now()
);
alter table public.work_info enable row level security;
revoke all on public.work_info from anon, authenticated;
grant select on public.work_info to anon, authenticated;
grant all on public.work_info to service_role;
drop policy if exists public_read on public.work_info;
create policy public_read on public.work_info for select using (true);

-- 작품별 기여자. 이름은 이력에 이미 공개돼 있다. AI 초벌, 숨긴 판, 차단한 사람의 수정은 세지 않는다.
-- 차단 여부(비공개)를 봐야 해서 만든 사람의 권한으로 읽는다. 내보내는 열은 작품, 이름, 줄 수뿐이다.
create or replace view public.work_contributors with (security_invoker = false) as
  select p.work_slug as slug,
         coalesce(a.display_name, r.author_name, '이름 없음') as name,
         count(distinct r.passage_id) as lines
    from public.revisions r
    join public.passages p on p.id = r.passage_id
    left join public.profiles a on a.id = r.author_id
   where not r.is_ai and r.hidden_at is null and a.is_blocked is not true
   group by p.work_slug, r.author_id, coalesce(a.display_name, r.author_name, '이름 없음');
revoke all on public.work_contributors from anon, authenticated;
grant select on public.work_contributors to anon, authenticated, service_role;

-- 검토자 자동 승격의 기준: 남의 검토를 통과한 줄 수. 0이면 자동 승격을 하지 않는다.
create table if not exists public.settings (
  id boolean primary key default true check (id),
  promote_after int not null default 50 check (promote_after between 0 and 100000)
);
insert into public.settings (id) values (true) on conflict (id) do nothing;
alter table public.settings enable row level security;
revoke all on public.settings from anon, authenticated;
grant all on public.settings to service_role;
-- 관리자가 검토자에서 내린 사람은 자동으로 다시 올리지 않는다.
alter table public.profiles add column if not exists auto_promote boolean not null default true;

-- 역할·차단·관리자 여부는 공개하지 않는다. 이름은 수정·검토·토론을 한 사람만 보인다.
grant select (id, display_name) on public.profiles to anon, authenticated;
grant all on public.profiles, public.works, public.passages, public.revisions to service_role;

do $$
declare t text;
begin
  foreach t in array array['works', 'passages', 'revisions'] loop
    execute format('drop policy if exists public_read on public.%I', t);
    execute format('create policy public_read on public.%I for select using (true)', t);
  end loop;
end $$;

drop policy if exists public_read on public.passages;
create policy public_read on public.passages for select using (not retired);

drop policy if exists public_read on public.profiles;
create policy public_read on public.profiles for select using (
  exists (select 1 from public.revisions r where r.author_id = profiles.id or r.reviewed_by = profiles.id)
  or exists (select 1 from public.comments c where c.author_id = profiles.id)
  or exists (select 1 from public.resources s where s.added_by = profiles.id)
  or exists (select 1 from public.resource_comments rc where rc.author_id = profiles.id));

-- 사용자 수정. p_base는 편집을 시작할 때 보던 판. 그 사이 남이 고쳤으면 거절한다.
create or replace function public.save_translation(
  p_passage bigint, p_body text, p_notes text, p_comment text, p_base bigint
) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  current_id bigint;
  new_id bigint;
begin
  if uid is null then raise exception 'login_required'; end if;
  perform public.ensure_profile();
  -- 같은 사용자의 저장을 줄 세워 횟수 제한이 동시 요청에 뚫리지 않게 한다.
  perform 1 from public.profiles where id = uid for update;
  if not exists (select 1 from public.profiles where id = uid and not is_blocked) then
    raise exception 'blocked';
  end if;
  -- 승인제: 관리자가 편집자 이상으로 승인한 사람만 저장할 수 있다.
  if not public.can('edit') then
    raise exception 'not_approved';
  end if;
  if coalesce(btrim(p_body), '') = '' then raise exception 'empty'; end if;
  if length(p_body) > 20000 or length(coalesce(p_notes, '')) > 20000
     or length(coalesce(p_comment, '')) > 500 then
    raise exception 'too_long';
  end if;
  -- 대량 훼손을 늦추는 제한: 10분에 150건. 줄 단위 편집(한 번에 20줄)에 맞춘 값이다.
  if (select count(*) from public.revisions
      where author_id = uid and restored_from is null and created_at > now() - interval '10 minutes') >= 150 then
    raise exception 'rate_limited';
  end if;

  select current_revision_id into current_id
    from public.passages where id = p_passage and not retired for update;
  if not found then raise exception 'no_passage'; end if;
  if current_id is distinct from p_base then raise exception 'conflict'; end if;

  insert into public.revisions (passage_id, parent_id, body, notes, comment, author_id)
  values (p_passage, current_id, p_body, coalesce(p_notes, ''), coalesce(p_comment, ''), uid)
  returning id into new_id;
  update public.passages set current_revision_id = new_id where id = p_passage;
  return new_id;
end $$;

-- AI 초벌. 파이프라인(service_role)만 호출한다. 번역이 이미 있으면, 현재 판이 아무도 손대거나
-- 검토하지 않은 AI 초벌이고 내용이 달라진 경우에만 새 초벌로 바꾼다. 예전 판은 이력에 남는다.
create or replace function public.add_ai_draft(
  p_work text, p_ref text, p_body text, p_notes text, p_model text
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  target public.passages%rowtype;
  old public.revisions%rowtype;
  new_id bigint;
begin
  select * into target from public.passages
    where work_slug = p_work and ref = p_ref for update;
  if not found or target.retired then return false; end if;
  if target.current_revision_id is not null then
    select * into old from public.revisions where id = target.current_revision_id;
    -- 사람이 고른 판(되돌리기), 검토한 판, 숨긴 판은 AI가 쓴 글이어도 바꾸지 않는다.
    if not old.is_ai or old.restored_from is not null or old.reviewed_at is not null or old.hidden_at is not null
       or (old.body = p_body and old.notes = coalesce(p_notes, '')) then
      return false;
    end if;
  end if;
  insert into public.revisions (passage_id, parent_id, body, notes, is_ai, ai_model)
  values (target.id, old.id, p_body, coalesce(p_notes, ''), true, p_model)
  returning id into new_id;
  update public.passages set current_revision_id = new_id where id = target.id;
  return true;
end $$;

-- 여러 줄의 초벌을 한 번의 요청으로 넣는다. 규칙은 add_ai_draft와 같고, 넣거나 바꾼 줄 수를 돌려준다.
create or replace function public.add_ai_drafts(p_work text, p_drafts jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare
  draft jsonb;
  added int := 0;
begin
  for draft in select value from jsonb_array_elements(p_drafts) loop
    if public.add_ai_draft(p_work, draft->>'ref', draft->>'text', draft->>'notes', draft->>'model') then
      added := added + 1;
    end if;
  end loop;
  return added;
end $$;

-- 지금 로그인한 사람이 (차단되지 않은) 관리자인가.
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and is_admin and not is_blocked)
$$;

-- 관리자의 차단/해제. 첫 관리자는 SQL Editor에서 직접 지정한다(README 참조).
create or replace function public.set_blocked(p_user uuid, p_blocked boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  -- is_admin()은 차단된 관리자를 거절한다. 그러지 않으면 차단당한 관리자가 스스로 풀 수 있다.
  if not public.is_admin() then raise exception 'admin_required'; end if;
  update public.profiles set is_blocked = p_blocked where id = p_user;
end $$;

drop function if exists public.list_blocked();

-- 로그인한 본인의 상태. 화면 표시용이며 권한 검사는 각 함수가 따로 한다.
-- 검토를 통과한 줄 수 (남이 검토한 것만).
create or replace function public.passed_lines(p_user uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select count(distinct passage_id) from public.revisions
   where author_id = p_user and not is_ai and hidden_at is null
     and reviewed_at is not null and reviewed_by is distinct from p_user
$$;

-- 역할별 권한. 관리자는 언제나 모두 할 수 있고, 승인 대기는 읽기만 한다.
-- 회원 관리, 차단·롤백, 작품 관리, 화면 배치는 관리자 전용이며 여기서 열 수 없다.
create table if not exists public.role_permissions (
  role text not null check (role in ('editor', 'reviewer')),
  perm text not null check (perm in ('edit', 'comment', 'report', 'resource', 'review', 'glossary', 'sections')),
  primary key (role, perm)
);
alter table public.role_permissions enable row level security;
revoke all on public.role_permissions from anon, authenticated;
grant all on public.role_permissions to service_role;
-- 기본값은 처음 한 번만 넣는다. 다시 실행해도 관리자가 끈 권한이 켜지지 않는다.
alter table public.settings add column if not exists perms_seeded boolean not null default false;
insert into public.role_permissions (role, perm)
select d.role, d.perm from (values
    ('editor', 'edit'), ('editor', 'comment'), ('editor', 'report'), ('editor', 'resource'),
    ('reviewer', 'edit'), ('reviewer', 'comment'), ('reviewer', 'report'), ('reviewer', 'resource'),
    ('reviewer', 'review'), ('reviewer', 'glossary'), ('reviewer', 'sections')) as d(role, perm)
 where not (select perms_seeded from public.settings)
on conflict do nothing;
update public.settings set perms_seeded = true where id and not perms_seeded;

create or replace function public.can(p_perm text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p
    where p.id = auth.uid() and not p.is_blocked
      and (p.is_admin or exists (select 1 from public.role_permissions r where r.role = p.role and r.perm = p_perm)))
$$;

create or replace function public.list_permissions() returns table (role text, perm text)
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admin_required'; end if;
  return query select r.role, r.perm from public.role_permissions r;
end $$;

create or replace function public.set_permission(p_role text, p_perm text, p_on boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admin_required'; end if;
  if p_on then
    insert into public.role_permissions (role, perm) values (p_role, p_perm) on conflict do nothing;  -- 값은 check가 검사한다
  else
    delete from public.role_permissions where role = p_role and perm = p_perm;
  end if;
end $$;

create or replace function public.my_status() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce((select jsonb_build_object('role', role, 'admin', is_admin and not is_blocked, 'blocked', is_blocked,
                                             'name', display_name, 'since', created_at,
                                             'passed', public.passed_lines(id),
                                             'perms', (select coalesce(jsonb_agg(r.perm), '[]') from public.role_permissions r
                                                        where r.role = profiles.role),
                                             'need', (select promote_after from public.settings))
                   from public.profiles where id = auth.uid()),
                  jsonb_build_object('role', 'pending', 'admin', false, 'blocked', false))
$$;

-- 마이페이지의 표시 이름 바꾸기. 이름은 수정 이력에 공개되므로 남의 이름이나 사이트의 표시 문구를 흉내 내지 못하게 한다.
create or replace function public.set_display_name(p_name text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  v text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  problem text;
begin
  if uid is null then raise exception 'login_required'; end if;
  perform public.ensure_profile();
  if exists (select 1 from public.profiles where id = uid and is_blocked) then raise exception 'blocked'; end if;
  -- 두 사람이 동시에 같은 이름을 가져가지 못하게 줄 세운다.
  perform pg_advisory_xact_lock(hashtext('lykeion.display_name'));
  problem := public.name_problem(v, uid);
  if problem = 'bad_name' then raise exception 'bad_name'; end if;
  if problem is not null then raise exception 'name_taken'; end if;
  update public.profiles set display_name = v where id = uid;
  return v;
end $$;

-- 관리자용 회원 목록. 이메일은 승인할 사람을 알아보기 위한 것으로, 관리자에게만 보인다.
-- 탈퇴. 로그인 계정(이메일 포함)을 지우고 이름을 바꾼다. 번역과 댓글은 CC BY-SA 4.0에 따라 남는다.
-- 차단된 계정은 새 계정으로 빠져나가지 못하게 관리자에게 요청하도록 한다.
create or replace function public.delete_account() returns void
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  me public.profiles%rowtype;
begin
  if uid is null then raise exception 'login_required'; end if;
  perform pg_advisory_xact_lock(hashtext('lykeion.delete_account'));
  select * into me from public.profiles where id = uid;
  if me.is_blocked then raise exception 'blocked'; end if;
  if me.is_admin and not exists (select 1 from public.profiles where is_admin and not is_blocked and id <> uid) then
    raise exception 'last_admin';
  end if;
  update public.profiles set display_name = '탈퇴한 사용자', role = 'pending', is_admin = false, auto_promote = false where id = uid;
  delete from public.bookmarks where user_id = uid;
  -- 이력에 따로 적어 둔 옛 이름도 지운다.
  update public.revisions set author_name = null where author_id = uid;
  update public.revisions set reviewer_name = null where reviewed_by = uid;
  update public.revisions set comment = '번역안 채택' where comment = left('번역안 채택 (' || me.display_name || ')', 500);
  update public.comments set author_name = null where author_id = uid;
  update public.resources set added_name = null where added_by = uid;
  update public.resource_comments set author_name = null where author_id = uid;
  delete from auth.users where id = uid;
end $$;

-- 돌려주는 열이 늘어 다시 만든다.
drop function if exists public.list_members();
create or replace function public.list_members()
returns table (id uuid, display_name text, email text, role text, is_admin boolean, is_blocked boolean, edits bigint, passed bigint)
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admin_required'; end if;
  return query
    select p.id, p.display_name,
           (select i.identity_data ->> 'email' from auth.identities i
             where i.user_id = p.id and i.provider = 'google' limit 1),
           p.role, p.is_admin, p.is_blocked,
           (select count(*) from public.revisions r where r.author_id = p.id),
           public.passed_lines(p.id)
      from public.profiles p order by p.created_at desc;
end $$;

create or replace function public.set_role(p_user uuid, p_role text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admin_required'; end if;
  update public.profiles
     set auto_promote = case when p_role = 'reviewer' then true
                             when role = 'reviewer' then false else auto_promote end,
         role = p_role                                  -- 값은 테이블 check가 검사한다
   where id = p_user;
  if not found then raise exception 'no_user'; end if;
end $$;

-- 관리자 지정·해제. 자기 자신은 바꿀 수 없으므로 관리자가 한 명도 남지 않는 일은 없다.
create or replace function public.set_admin(p_user uuid, p_admin boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admin_required'; end if;
  if p_user = auth.uid() then raise exception 'own_admin'; end if;
  update public.profiles set is_admin = p_admin where id = p_user and (not is_blocked or not p_admin);
  if not found then raise exception 'no_user'; end if;
end $$;

create or replace function public.auto_promote(p_user uuid) returns void
language sql security definer set search_path = '' as $$
  update public.profiles set role = 'reviewer'
   where id = p_user and role = 'editor' and auto_promote and not is_blocked
     and (select promote_after from public.settings) > 0
     and public.passed_lines(p_user) >= (select promote_after from public.settings)
$$;

create or replace function public.get_promotion() returns int
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admin_required'; end if;
  return (select promote_after from public.settings);
end $$;

-- 기준을 바꾸면 이미 넘은 기여자도 바로 올린다. 올라간 사람 수를 돌려준다.
create or replace function public.save_promotion(p_after int) returns int
language plpgsql security definer set search_path = '' as $$
declare before bigint;
begin
  if not public.is_admin() then raise exception 'admin_required'; end if;
  update public.settings set promote_after = p_after where id;
  select count(*) into before from public.profiles where role = 'reviewer';
  perform public.auto_promote(id) from public.profiles where role = 'editor';
  return (select count(*) from public.profiles where role = 'reviewer') - before;
end $$;

create or replace function public.save_work_about(p_work text, p_about text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admin_required'; end if;
  if not exists (select 1 from public.works where slug = p_work) then raise exception 'no_work'; end if;
  if char_length(p_about) > 3000 then raise exception 'too_long'; end if;
  insert into public.work_info (slug, about) values (p_work, btrim(p_about))
  on conflict (slug) do update set about = excluded.about, updated_at = now();
end $$;

create or replace function public.save_work_cover(p_work text, p_cover text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admin_required'; end if;
  if not exists (select 1 from public.works where slug = p_work) then raise exception 'no_work'; end if;
  insert into public.work_info (slug, cover) values (p_work, p_cover)   -- 형식과 크기는 테이블 check가 검사한다
  on conflict (slug) do update set cover = excluded.cover, updated_at = now();
end $$;

-- 검토 완료 표시/취소. 현재 판만 검토할 수 있고, 자기가 쓴 판은 검토할 수 없다(관리자는 예외).
create or replace function public.set_reviewed(p_revision bigint, p_reviewed boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  author uuid;
begin
  if not public.can('review') then
    raise exception 'reviewer_required';
  end if;
  -- 단락을 잠가, 검토하는 사이에 다른 수정이 끼어들지 못하게 한다.
  perform 1 from public.passages where current_revision_id = p_revision for update;
  if not found then raise exception 'conflict'; end if;
  select author_id into author from public.revisions where id = p_revision;
  if p_reviewed and author = uid and not public.is_admin() then raise exception 'own_revision'; end if;
  update public.revisions
     set reviewed_by = case when p_reviewed then uid end,
         reviewed_at = case when p_reviewed then now() end
   where id = p_revision;
  if p_reviewed then perform public.auto_promote(author); end if;
end $$;

-- 댓글. 승인된 사람만 쓴다.
drop function if exists public.add_comment(bigint, text);
create or replace function public.add_comment(
  p_passage bigint, p_body text, p_kind text default 'talk', p_source text default ''
) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  new_id bigint;
begin
  if uid is null then raise exception 'login_required'; end if;
  perform public.ensure_profile();
  perform 1 from public.profiles where id = uid for update;
  if not exists (select 1 from public.profiles where id = uid and not is_blocked) then raise exception 'blocked'; end if;
  if not public.can('comment') then
    raise exception 'not_approved';
  end if;
  if coalesce(btrim(p_body), '') = '' then raise exception 'empty'; end if;
  if length(p_body) > 2000 then raise exception 'too_long'; end if;
  if (select count(*) from public.comments where author_id = uid and created_at > now() - interval '10 minutes') >= 20 then
    raise exception 'rate_limited';
  end if;
  if not exists (select 1 from public.passages where id = p_passage and not retired) then raise exception 'no_passage'; end if;
  insert into public.comments (passage_id, author_id, body, kind, source)
  values (p_passage, uid, p_body, p_kind, coalesce(btrim(p_source), '')) returning id into new_id;
  return new_id;
end $$;

-- 댓글 숨기기: 쓴 사람 또는 관리자.
create or replace function public.hide_comment(p_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.comments set hidden_at = now(), hidden_by = auth.uid()
   where id = p_id and hidden_at is null
     and (public.is_admin() or (author_id = auth.uid()
          and exists (select 1 from public.profiles where id = auth.uid() and not is_blocked)));
  if not found then raise exception 'not_yours'; end if;
end $$;

-- 화면 배치 저장 (관리자만).
create or replace function public.save_layout(p_config jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and is_admin and not is_blocked) then
    raise exception 'admin_required';
  end if;
  insert into public.layout (config) values (p_config)
  on conflict (id) do update set config = excluded.config, updated_at = now();
end $$;

-- 표기집 저장(같은 언어·원어가 있으면 고침)과 삭제.
drop function if exists public.save_glossary(text, text, text, text);
create or replace function public.save_glossary(
  p_lang text, p_term text, p_korean text, p_note text, p_avoid text default ''
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.can('glossary') then
    raise exception 'reviewer_required';
  end if;
  insert into public.glossary (lang, term, korean, note, avoid, updated_by)
  values (p_lang, btrim(p_term), btrim(p_korean), coalesce(btrim(p_note), ''), coalesce(btrim(p_avoid), ''), auth.uid())
  on conflict (lang, term) do update
    set korean = excluded.korean, note = excluded.note, avoid = excluded.avoid,
        updated_by = excluded.updated_by, updated_at = now();
end $$;

create or replace function public.delete_glossary(p_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.can('glossary') then
    raise exception 'reviewer_required';
  end if;
  delete from public.glossary where id = p_id;
end $$;

-- 사용자를 차단하고 그 사람의 수정을 전부 되돌린다. p_dry_run이면 무엇이 바뀔지만 알려 준다.
--  * 현재 판이 그 사용자의 것: 차단되지 않은 사람(또는 AI)의 가장 최근 판을 새 판으로 복원.
--    그런 판이 없으면 미번역으로 되돌린다.
--  * 그 뒤에 다른 사람이 고친 단락: 건드리지 않고 review 목록에 담는다.
-- 그 사람이 한 검토 표시는 모두 풀고, 댓글은 숨기고, 역할은 승인 대기로 내린다.
-- 그 사람이 고친 표기집 항목은 이전 값이 남지 않으므로 목록(glossary)으로 알려 사람이 확인한다.
-- 이력은 지우지 않는다.
create or replace function public.rollback_user(p_user uuid, p_dry_run boolean default true) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  item record;
  good public.revisions%rowtype;
  new_id bigint;
  restored int := 0;
  cleared int := 0;
  review jsonb := '[]';
  talk int;
  added int;
  terms jsonb;
begin
  if not public.is_admin() then raise exception 'admin_required'; end if;
  if exists (select 1 from public.profiles where id = p_user and is_admin) then
    raise exception 'cannot_rollback_admin';
  end if;
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'no_user'; end if;
  select (select count(*) from public.comments where author_id = p_user and hidden_at is null)
       + (select count(*) from public.resource_comments where author_id = p_user and hidden_at is null) into talk;
  select count(*) into added from public.resources where added_by = p_user and hidden_at is null;
  select coalesce(jsonb_agg(term order by term), '[]') into terms from public.glossary where updated_by = p_user;
  if not p_dry_run then
    update public.comments set hidden_at = now(), hidden_by = auth.uid() where author_id = p_user and hidden_at is null;
    update public.resource_comments set hidden_at = now(), hidden_by = auth.uid() where author_id = p_user and hidden_at is null;
    update public.resources set hidden_at = now(), hidden_by = auth.uid() where added_by = p_user and hidden_at is null;
    update public.profiles set is_blocked = true, role = 'pending' where id = p_user;
    update public.revisions set reviewed_by = null, reviewed_at = null where reviewed_by = p_user;
  end if;

  for item in
    select p.id, p.work_slug, p.ref, p.seq, p.current_revision_id
      from public.passages p
      where not p.retired and p.id in (select r.passage_id from public.revisions r where r.author_id = p_user)
      order by p.id
      for update
  loop
    if not exists (select 1 from public.revisions
                   where id = item.current_revision_id and author_id = p_user) then
      -- 이미 되돌아간(복원된) 단락은 빼고, 남이 위에 덧고친 것만 알린다.
      if exists (select 1 from public.revisions c
                 where c.id = item.current_revision_id and c.author_id is not null and c.restored_from is null
                   and c.id > (select min(id) from public.revisions
                               where passage_id = item.id and author_id = p_user)) then
        review := review || jsonb_build_object('work', item.work_slug, 'ref', item.ref, 'seq', item.seq);
      end if;
      continue;
    end if;

    select r.* into good from public.revisions r
      left join public.profiles a on a.id = r.author_id
      where r.passage_id = item.id
        and r.hidden_at is null
        and r.author_id is distinct from p_user
        and not coalesce(a.is_blocked, false)
      order by r.id desc limit 1;

    if not found then
      cleared := cleared + 1;
      if not p_dry_run then
        update public.passages set current_revision_id = null where id = item.id;
      end if;
    else
      restored := restored + 1;
      if not p_dry_run then
        insert into public.revisions (passage_id, parent_id, body, notes, comment, author_id, restored_from,
                                      reviewed_by, reviewed_at)
        values (item.id, item.current_revision_id, good.body, good.notes,
                '차단 사용자 롤백: #' || good.id || ' 판 복원', auth.uid(), good.id,
                nullif(good.reviewed_by, p_user),
                case when good.reviewed_by <> p_user then good.reviewed_at end)
        returning id into new_id;
        update public.passages set current_revision_id = new_id where id = item.id;
      end if;
    end if;
  end loop;
  return jsonb_build_object('restored', restored, 'cleared', cleared, 'review', review,
                            'comments', talk, 'resources', added, 'glossary', terms);
end $$;

-- 번역안 채택: 검토자·관리자. 새 판의 작성자는 번역안을 낸 사람이다(차단하면 함께 롤백된다).
create or replace function public.adopt_proposal(p_id bigint, p_base bigint) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  proposal public.comments%rowtype;
  current_id bigint;
  new_id bigint;
  adopter text;
begin
  -- 채택은 번역을 바꾸는 일이라 검토와 수정 권한이 모두 있어야 한다.
  if not (public.can('review') and public.can('edit')) then raise exception 'reviewer_required'; end if;
  select display_name into adopter from public.profiles where id = auth.uid();
  select c.* into proposal from public.comments c join public.profiles a on a.id = c.author_id
   where c.id = p_id and c.kind = 'proposal' and c.hidden_at is null and not a.is_blocked;
  if not found then raise exception 'no_proposal'; end if;
  select current_revision_id into current_id from public.passages where id = proposal.passage_id for update;
  if current_id is distinct from p_base then raise exception 'conflict'; end if;
  insert into public.revisions (passage_id, parent_id, body, comment, author_id)
  values (proposal.passage_id, current_id, proposal.body, left('번역안 채택 (' || adopter || ')', 500), proposal.author_id)
  returning id into new_id;
  update public.passages set current_revision_id = new_id where id = proposal.passage_id;
  return new_id;
end $$;

-- 줄 고치기 기록. 검토자와 관리자만 list_line_edits로 읽는다. 저장소 백업에는 넣지 않는다.
create table if not exists public.line_edits (
  id bigint generated always as identity primary key,
  passage_id bigint not null references public.passages (id) on delete cascade,  -- 남은 앞 줄
  action text not null check (action in ('split', 'merge')),
  other_ref text not null,  -- 새로 생겼거나 합쳐 없앤 줄의 번호
  actor_id uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.line_edits enable row level security;
revoke all on public.line_edits from anon, authenticated;
grant all on public.line_edits to service_role;

-- 이 작품에서 최근에 나누고 합친 기록.
-- 이 열이 생기기 전에 합친 줄은 기록에서 채운다.
update public.passages p set merged_into = t.ref
  from public.line_edits e join public.passages t on t.id = e.passage_id
 where e.action = 'merge' and t.work_slug = p.work_slug and e.other_ref = p.ref and p.retired and p.merged_into = '';

create or replace function public.list_line_edits(p_work text)
returns table (ref text, action text, other_ref text, name text, at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.can('review') then raise exception 'reviewer_required'; end if;
  return query
    select p.ref, e.action, e.other_ref, coalesce(a.display_name, '이름 없음'), e.created_at
      from public.line_edits e join public.passages p on p.id = e.passage_id
      left join public.profiles a on a.id = e.actor_id
     where p.work_slug = p_work order by e.id desc limit 20;
end $$;

-- 줄 나누기: p_head는 앞 줄에 남길 앞부분. 번역·댓글·책갈피는 앞 줄에 남고, 검토 표시는 푼다.
-- 새 줄의 번호는 "원래번호+1". 돌려주는 값은 새 번호.
create or replace function public.split_line(p_passage bigint, p_head text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  target public.passages%rowtype;
  head text := regexp_replace(coalesce(p_head, ''), '\s+$', '');
  tail text;
  new_ref text;
  n int := 1;
begin
  if not public.can('review') then raise exception 'reviewer_required'; end if;
  -- 같은 작품의 나누기·합치기를 줄 세운다.
  perform 1 from public.works where slug = (select work_slug from public.passages where id = p_passage) for update;
  select * into target from public.passages where id = p_passage and not retired for update;
  if not found then raise exception 'no_passage'; end if;
  tail := regexp_replace(substr(target.text, length(head) + 1), '^\s+', '');
  if head = '' or tail = '' or not starts_with(target.text, head) then raise exception 'bad_split'; end if;
  loop
    new_ref := target.ref || '+' || n;
    exit when not exists (select 1 from public.passages where work_slug = target.work_slug and ref = new_ref);
    n := n + 1;
  end loop;
  update public.passages set seq = seq + 1 where work_slug = target.work_slug and not retired and seq > target.seq;
  insert into public.passages (work_slug, ref, seq, text) values (target.work_slug, new_ref, target.seq + 1, tail);
  update public.passages set text = head where id = target.id;
  update public.revisions set reviewed_by = null, reviewed_at = null where id = target.current_revision_id;
  update public.works set lines_edited = true where slug = target.work_slug;
  insert into public.line_edits (passage_id, action, other_ref, actor_id) values (target.id, 'split', new_ref, auth.uid());
  return new_ref;
end $$;

-- 다음 줄과 합치기. 두 번역은 이어 붙인 새 판이 되고(검토 전), 댓글·책갈피·신고는 앞 줄로 옮긴다.
-- 뒤 줄의 이력은 숨긴 줄에 그대로 남아 기여자 수와 백업에 들어간다.
create or replace function public.merge_line(p_passage bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  target public.passages%rowtype;
  other public.passages%rowtype;
  a public.revisions%rowtype;
  b public.revisions%rowtype;
  ai boolean;
  new_id bigint;
begin
  if not (public.can('review') and public.can('edit')) then raise exception 'reviewer_required'; end if;
  perform 1 from public.works where slug = (select work_slug from public.passages where id = p_passage) for update;
  select * into target from public.passages where id = p_passage and not retired for update;
  if not found then raise exception 'no_passage'; end if;
  select * into other from public.passages
    where work_slug = target.work_slug and not retired and seq > target.seq order by seq limit 1 for update;
  if not found then raise exception 'no_next'; end if;
  if other.speaker <> '' then raise exception 'other_speaker'; end if;
  select * into a from public.revisions where id = target.current_revision_id;
  select * into b from public.revisions where id = other.current_revision_id;
  if b.id is not null then
    ai := b.is_ai and coalesce(a.is_ai, true);
    insert into public.revisions (passage_id, parent_id, body, notes, comment, author_id, is_ai, ai_model)
    values (target.id, a.id, concat_ws(' ', a.body, b.body),
            coalesce(concat_ws(E'\n', nullif(a.notes, ''), nullif(b.notes, '')), ''), '줄 합치기',
            case when ai then null else uid end, ai, case when ai then b.ai_model end)
    returning id into new_id;
  else
    update public.revisions set reviewed_by = null, reviewed_at = null where id = a.id;
  end if;
  update public.comments set passage_id = target.id where passage_id = other.id;
  update public.reports set passage_id = target.id where passage_id = other.id;
  insert into public.bookmarks (user_id, passage_id, memo)
    select user_id, target.id, memo from public.bookmarks where passage_id = other.id on conflict do nothing;
  delete from public.bookmarks where passage_id = other.id;
  update public.sections set ref = target.ref where work_slug = target.work_slug and ref = other.ref
     and not exists (select 1 from public.sections where work_slug = target.work_slug and ref = target.ref);
  delete from public.sections where work_slug = target.work_slug and ref = other.ref;
  update public.passages set text = target.text || ' ' || other.text,
         current_revision_id = coalesce(new_id, current_revision_id) where id = target.id;
  update public.passages set retired = true, current_revision_id = null, seq = 0, merged_into = target.ref where id = other.id;
  update public.passages set merged_into = target.ref where work_slug = target.work_slug and merged_into = other.ref;
  update public.passages set seq = seq - 1 where work_slug = target.work_slug and not retired and seq > other.seq;
  update public.works set lines_edited = true where slug = target.work_slug;
  update public.line_edits set passage_id = target.id where passage_id = other.id;
  insert into public.line_edits (passage_id, action, other_ref, actor_id) values (target.id, 'merge', other.ref, uid);
end $$;

-- 판 하나를 숨기거나 다시 보인다. 되돌리기로 생긴 똑같은 판들도 함께 처리한다.
-- 지금 번역인 판은 숨길 수 없다. 먼저 고치거나 되돌린다.
create or replace function public.hide_revision(p_revision bigint, p_hidden boolean) returns int
language plpgsql security definer set search_path = '' as $$
declare
  target public.revisions%rowtype;
  current_id bigint;
  text_body text;
  text_notes text;
  ids bigint[];
begin
  if not public.is_admin() then raise exception 'admin_required'; end if;
  select * into target from public.revisions where id = p_revision;
  if not found then raise exception 'no_revision'; end if;
  select current_revision_id into current_id from public.passages where id = target.passage_id for update;
  if p_hidden then
    if target.hidden_at is not null then return 0; end if;
    select array_agg(id) into ids from public.revisions
     where passage_id = target.passage_id and hidden_at is null and body = target.body and notes = target.notes;
    if current_id = any (ids) then raise exception 'current_revision'; end if;
    insert into public.hidden_revisions (revision_id, body, notes, comment)
    select id, body, notes, comment from public.revisions where id = any (ids);
    update public.revisions
       set body = '(관리자가 숨긴 내용)', notes = '', comment = '', hidden_at = now(), hidden_by = auth.uid()
     where id = any (ids);
  else
    select body, notes into text_body, text_notes from public.hidden_revisions where revision_id = p_revision;
    if not found then return 0; end if;
    select array_agg(r.id) into ids from public.revisions r join public.hidden_revisions h on h.revision_id = r.id
     where r.passage_id = target.passage_id and h.body = text_body and h.notes = text_notes;
    update public.revisions r
       set body = h.body, notes = h.notes, comment = h.comment, hidden_at = null, hidden_by = null
      from public.hidden_revisions h where h.revision_id = r.id and r.id = any (ids);
    delete from public.hidden_revisions where revision_id = any (ids);
  end if;
  return cardinality(ids);
end $$;

create or replace function public.report_line(p_passage bigint, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid();
begin
  perform 1 from public.profiles where id = uid for update;
  if not public.can('report') then
    raise exception 'not_approved';
  end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'empty'; end if;
  if length(p_reason) > 500 then raise exception 'too_long'; end if;
  if (select count(*) from public.reports where reporter_id = uid and created_at > now() - interval '10 minutes') >= 5 then
    raise exception 'rate_limited';
  end if;
  if not exists (select 1 from public.passages where id = p_passage) then raise exception 'no_passage'; end if;
  insert into public.reports (passage_id, reporter_id, reason) values (p_passage, uid, btrim(p_reason));
end $$;

create or replace function public.list_reports()
returns table (id bigint, work_slug text, ref text, reporter text, reason text, created_at timestamptz)
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admin_required'; end if;
  return query
    select r.id, p.work_slug, p.ref, a.display_name, r.reason, r.created_at
      from public.reports r join public.passages p on p.id = r.passage_id
      join public.profiles a on a.id = r.reporter_id
     where r.resolved_at is null order by r.id desc limit 100;
end $$;

create or replace function public.resolve_report(p_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admin_required'; end if;
  update public.reports set resolved_at = now(), resolved_by = auth.uid() where id = p_id;
end $$;

-- 알림: 내가 고치거나 댓글 단 줄에 다른 사람이 남긴 수정과 댓글. 공개 자료만 읽으므로 부른 사람 권한으로 돈다.
create or replace function public.my_activity()
returns table (kind text, work_slug text, ref text, actor text, body text, at timestamptz)
language sql stable security invoker set search_path = '' as $$
  with mine as (
    select passage_id from public.revisions where author_id = auth.uid()
    union
    select passage_id from public.comments where author_id = auth.uid()
  ), events as (
    select 'revision'::text as kind, r.passage_id, r.author_id, left(r.body, 200) as body, r.created_at as at
      from public.revisions r
     where r.passage_id in (select passage_id from mine) and r.author_id <> auth.uid()
    union all
    select c.kind, c.passage_id, c.author_id, left(c.body, 200), c.created_at
      from public.comments c
     where c.passage_id in (select passage_id from mine) and c.author_id <> auth.uid() and c.hidden_at is null
    union all
    -- 내 번역안이 채택됨 (작성자가 나라서 위의 '다른 사람의 수정'에는 안 걸린다)
    select 'adopted', r.passage_id, r.author_id, left(r.body, 200), r.created_at
      from public.revisions r where r.author_id = auth.uid() and r.comment like '번역안 채택 (%'
  )
  select * from (
    select e.kind, p.work_slug, p.ref, a.display_name, e.body, e.at
      from events e join public.passages p on p.id = e.passage_id
      join public.profiles a on a.id = e.author_id
    union all
    -- 내가 추가했거나 댓글을 단 읽을거리에 남이 단 댓글. 줄이 없으므로 ref는 비운다.
    select 'resource', s.work_slug, '', a.display_name, left(rc.body, 200), rc.created_at
      from public.resource_comments rc
      join public.resources s on s.id = rc.resource_id
      join public.profiles a on a.id = rc.author_id
     where rc.author_id <> auth.uid() and rc.hidden_at is null and s.hidden_at is null
       and (s.added_by = auth.uid() or exists (select 1 from public.resource_comments m
             where m.resource_id = s.id and m.author_id = auth.uid()))
  ) as feed(kind, work_slug, ref, actor, body, at)
  order by feed.at desc limit 100
$$;

-- 백업 복원 (pipeline/restore.py, service_role 전용): 한 줄의 수정 이력, 검토 표시, 댓글.
-- 이력이나 댓글이 이미 있는 줄은 건드리지 않는다. 계정은 되살릴 수 없어 이름과 옛 id만 남긴다.
drop function if exists public.restore_line(text, text, text, text, boolean, text);
create or replace function public.restore_history(
  p_work text, p_ref text, p_revisions jsonb, p_current bigint, p_comments jsonb
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  target public.passages%rowtype;
  item jsonb;
  new_id bigint;
  ids jsonb := '{}';
  done boolean := false;
begin
  select * into target from public.passages where work_slug = p_work and ref = p_ref for update;
  if not found then return false; end if;
  if not exists (select 1 from public.revisions where passage_id = target.id) then
    for item in select value from jsonb_array_elements(p_revisions) order by (value ->> 'id')::bigint loop
      insert into public.revisions (passage_id, parent_id, restored_from, body, notes, comment, is_ai, ai_model,
                                    author_name, author_old, reviewer_name, reviewed_at, created_at)
      values (target.id, (ids ->> (item ->> 'parent_id'))::bigint, (ids ->> (item ->> 'restored_from'))::bigint,
              item ->> 'body', coalesce(item ->> 'notes', ''), coalesce(item ->> 'comment', ''),
              coalesce((item ->> 'is_ai')::boolean, false), item ->> 'ai_model',
              item ->> 'author', (item ->> 'author_id')::uuid, item ->> 'reviewer',
              (item ->> 'reviewed_at')::timestamptz, coalesce((item ->> 'created_at')::timestamptz, now()))
      returning id into new_id;
      ids := ids || jsonb_build_object(item ->> 'id', new_id);
      done := true;
    end loop;
    update public.passages set current_revision_id = (ids ->> p_current::text)::bigint where id = target.id;
  end if;
  if not exists (select 1 from public.comments where passage_id = target.id) then
    for item in select value from jsonb_array_elements(p_comments) loop
      insert into public.comments (passage_id, kind, source, body, author_name, author_old, created_at)
      values (target.id, coalesce(item ->> 'kind', 'talk'), coalesce(item ->> 'source', ''), item ->> 'body',
              coalesce(item ->> 'author', '이름 없음'), (item ->> 'author_id')::uuid,
              coalesce((item ->> 'created_at')::timestamptz, now()));
      done := true;
    end loop;
  end if;
  return done;
end $$;

-- 복원한 글을 새 계정에 잇는다(관리자). 이름은 누구나 바꿀 수 있으므로 자동으로 잇지 않는다.
create or replace function public.restored_authors()
returns table (old_id uuid, name text, items bigint)
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admin_required'; end if;
  return query
    select x.old, max(x.name), count(*) from (
      select author_old as old, author_name as name from public.revisions where author_id is null and author_old is not null
      union all select author_old, author_name from public.comments where author_id is null and author_old is not null
      union all select added_old, added_name from public.resources where added_by is null and added_old is not null
      union all select author_old, author_name from public.resource_comments where author_id is null and author_old is not null
    ) x group by x.old order by 2;
end $$;

create or replace function public.link_restored(p_old uuid, p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admin_required'; end if;
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'no_user'; end if;
  update public.revisions set author_id = p_user where author_old = p_old and author_id is null and not is_ai;
  update public.comments set author_id = p_user where author_old = p_old and author_id is null;
  update public.resources set added_by = p_user where added_old = p_old and added_by is null;
  update public.resource_comments set author_id = p_user where author_old = p_old and author_id is null;
end $$;

-- 목차 (검토자·관리자). 제목이 비면 지운다.
create or replace function public.save_section(p_work text, p_ref text, p_title text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.can('sections') then
    raise exception 'reviewer_required';
  end if;
  if coalesce(btrim(p_title), '') = '' then
    delete from public.sections where work_slug = p_work and ref = p_ref;
    return;
  end if;
  if not exists (select 1 from public.passages where work_slug = p_work and ref = p_ref) then raise exception 'no_passage'; end if;
  insert into public.sections (work_slug, ref, title) values (p_work, p_ref, btrim(p_title))
  on conflict (work_slug, ref) do update set title = excluded.title;
end $$;

-- 책갈피: 로그인한 누구나(승인 대기 포함), 본인 것만. 최대 500개.
create or replace function public.set_bookmark(p_passage bigint, p_on boolean, p_memo text default '') returns void
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'login_required'; end if;
  perform public.ensure_profile();
  perform 1 from public.profiles where id = uid for update;
  if not p_on then
    delete from public.bookmarks where user_id = uid and passage_id = p_passage;
    return;
  end if;
  if length(coalesce(p_memo, '')) > 500 then raise exception 'too_long'; end if;
  if (select count(*) from public.bookmarks where user_id = uid and passage_id <> p_passage) >= 500 then
    raise exception 'rate_limited';
  end if;
  insert into public.bookmarks (user_id, passage_id, memo) values (uid, p_passage, coalesce(p_memo, ''))
  on conflict (user_id, passage_id) do update set memo = excluded.memo;
end $$;

-- 내 기여: 내가 고친 줄과 지금 상태. waiting(검토 대기) / done(검토 완료) / changed(남이 다시 고침)
create or replace function public.my_lines()
returns table (work_slug text, ref text, state text, body text, at timestamptz)
language sql stable security invoker set search_path = '' as $$
  select p.work_slug, p.ref,
         case when c.author_id is distinct from auth.uid() then 'changed'
              when c.reviewed_at is null then 'waiting' else 'done' end,
         left(c.body, 300), m.at
    from (select passage_id, max(created_at) as at from public.revisions
           where author_id = auth.uid() and restored_from is null group by passage_id) m
    join public.passages p on p.id = m.passage_id
    left join public.revisions c on c.id = p.current_revision_id
   order by m.at desc limit 500
$$;

-- 메뉴의 알림 숫자. 역할에 없는 항목은 0.
create or replace function public.badges() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare me public.profiles%rowtype;
begin
  select * into me from public.profiles where id = auth.uid() and not is_blocked;
  if not found then return jsonb_build_object('pending', 0, 'reports', 0, 'review', 0); end if;
  return jsonb_build_object(
    'pending', case when me.is_admin then (select count(*) from public.profiles
                 where role = 'pending' and not is_admin and not is_blocked) else 0 end,
    'reports', case when me.is_admin then (select count(*) from public.reports where resolved_at is null) else 0 end,
    'review', case when public.can('review') then (select count(*) from public.passages p
                 join public.revisions r on r.id = p.current_revision_id
                 where not r.is_ai and r.reviewed_at is null) else 0 end);
end $$;

-- 새 작품 요청 (관리자). 모양은 work_requests의 check가 검사한다.
create or replace function public.add_work_request(
  p_slug text, p_repo text, p_urn text, p_lang text, p_author text, p_author_ko text,
  p_title text, p_title_ko text, p_meter boolean default false
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admin_required'; end if;
  if exists (select 1 from public.works where slug = p_slug)
     or exists (select 1 from public.work_requests where slug = p_slug and status = 'pending') then
    raise exception 'duplicate';
  end if;
  if (select count(*) from public.work_requests where status = 'pending') >= 10 then raise exception 'rate_limited'; end if;
  insert into public.work_requests (slug, repo, urn, lang, author, author_ko, title, title_ko, meter)
  values (p_slug, p_repo, p_urn, p_lang, btrim(p_author), btrim(p_author_ko), btrim(p_title), btrim(p_title_ko), p_meter);
end $$;

create or replace function public.list_work_requests() returns setof public.work_requests
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admin_required'; end if;
  return query select * from public.work_requests order by id desc limit 50;
end $$;

create or replace function public.delete_work_request(p_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admin_required'; end if;
  delete from public.work_requests where id = p_id;
end $$;

-- 읽을거리 추가와 댓글: 승인된 사람만. 횟수 제한은 각각 10분에 10건, 20건.
create or replace function public.require_editor() returns uuid
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'login_required'; end if;
  perform public.ensure_profile();
  -- 같은 사람의 요청을 줄 세워 횟수 제한이 동시 요청에 뚫리지 않게 한다.
  perform 1 from public.profiles where id = uid for update;
  if exists (select 1 from public.profiles where id = uid and is_blocked) then raise exception 'blocked'; end if;
  if not public.can('resource') then
    raise exception 'not_approved';
  end if;
  return uid;
end $$;

create or replace function public.add_resource(
  p_work text, p_kind text, p_grp text, p_title text, p_author text, p_publisher text,
  p_year text, p_isbn text, p_note text, p_url text
) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := public.require_editor();
  new_id bigint;
begin
  if coalesce(btrim(p_title), '') = '' then raise exception 'empty'; end if;
  if (select count(*) from public.resources where added_by = uid and created_at > now() - interval '10 minutes') >= 10 then
    raise exception 'rate_limited';
  end if;
  if not exists (select 1 from public.works where slug = p_work) then raise exception 'no_work'; end if;
  insert into public.resources (work_slug, kind, grp, title, author, publisher, year, isbn, note, url, added_by)
  values (p_work, p_kind,
          case when p_kind = 'further' then coalesce(nullif(p_grp, ''), '기타') else '' end,
          btrim(p_title), coalesce(btrim(p_author), ''), coalesce(btrim(p_publisher), ''), coalesce(btrim(p_year), ''),
          upper(regexp_replace(coalesce(p_isbn, ''), '[- ]', '', 'g')), coalesce(btrim(p_note), ''),
          coalesce(btrim(p_url), ''), uid)
  returning id into new_id;
  return new_id;
exception when unique_violation then raise exception 'duplicate';
end $$;

create or replace function public.add_resource_comment(p_resource bigint, p_body text) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := public.require_editor();
  new_id bigint;
begin
  if coalesce(btrim(p_body), '') = '' then raise exception 'empty'; end if;
  if length(p_body) > 2000 then raise exception 'too_long'; end if;
  if (select count(*) from public.resource_comments where author_id = uid and created_at > now() - interval '10 minutes') >= 20 then
    raise exception 'rate_limited';
  end if;
  if not exists (select 1 from public.resources where id = p_resource and hidden_at is null) then raise exception 'no_resource'; end if;
  insert into public.resource_comments (resource_id, author_id, body) values (p_resource, uid, p_body) returning id into new_id;
  return new_id;
end $$;

-- 숨기기: 올린 사람 또는 관리자. 기본 항목(added_by null)은 관리자만.
create or replace function public.hide_resource(p_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.resources set hidden_at = now(), hidden_by = auth.uid()
   where id = p_id and hidden_at is null
     and (public.is_admin() or (added_by = auth.uid()
          and exists (select 1 from public.profiles where id = auth.uid() and not is_blocked)));
  if not found then raise exception 'not_yours'; end if;
end $$;

create or replace function public.hide_resource_comment(p_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.resource_comments set hidden_at = now(), hidden_by = auth.uid()
   where id = p_id and hidden_at is null
     and (public.is_admin() or (author_id = auth.uid()
          and exists (select 1 from public.profiles where id = auth.uid() and not is_blocked)));
  if not found then raise exception 'not_yours'; end if;
end $$;

-- ---------- 실행 권한: 함수마다 누가 부를 수 있는지 여기에 모두 적는다 ----------
revoke execute on function public.name_key(text) from public, anon, authenticated;
revoke execute on function public.name_problem(text, uuid, int) from public, anon, authenticated;
revoke execute on function public.hide_revision(bigint, boolean) from public, anon;
grant execute on function public.hide_revision(bigint, boolean) to authenticated;
revoke execute on function public.set_admin(uuid, boolean) from public, anon;
grant execute on function public.set_admin(uuid, boolean) to authenticated;
revoke execute on function public.get_promotion() from public, anon;
grant execute on function public.get_promotion() to authenticated;
revoke execute on function public.save_promotion(int) from public, anon;
grant execute on function public.save_promotion(int) to authenticated;
revoke execute on function public.save_work_about(text, text) from public, anon;
grant execute on function public.save_work_about(text, text) to authenticated;
revoke execute on function public.save_work_cover(text, text) from public, anon;
grant execute on function public.save_work_cover(text, text) to authenticated;
revoke execute on function public.passed_lines(uuid) from public, anon, authenticated;
revoke execute on function public.auto_promote(uuid) from public, anon, authenticated;
revoke execute on function public.can(text) from public, anon, authenticated;
revoke execute on function public.list_permissions() from public, anon;
grant execute on function public.list_permissions() to authenticated;
revoke execute on function public.set_permission(text, text, boolean) from public, anon;
grant execute on function public.set_permission(text, text, boolean) to authenticated;
revoke execute on function public.delete_account() from public, anon;
grant execute on function public.delete_account() to authenticated;
revoke execute on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;
revoke execute on function public.my_status() from public, anon;
grant execute on function public.my_status() to authenticated;
revoke execute on function public.set_display_name(text) from public, anon;
grant execute on function public.set_display_name(text) to authenticated;
revoke execute on function public.list_members() from public, anon;
grant execute on function public.list_members() to authenticated;
revoke execute on function public.set_role(uuid, text) from public, anon;
grant execute on function public.set_role(uuid, text) to authenticated;
revoke execute on function public.set_reviewed(bigint, boolean) from public, anon;
grant execute on function public.set_reviewed(bigint, boolean) to authenticated;
revoke execute on function public.rollback_user(uuid, boolean) from public, anon;
grant execute on function public.rollback_user(uuid, boolean) to authenticated;
revoke execute on function public.ensure_profile() from public, anon;
grant execute on function public.ensure_profile() to authenticated;
revoke execute on function public.save_translation(bigint, text, text, text, bigint) from public, anon;
grant execute on function public.save_translation(bigint, text, text, text, bigint) to authenticated;
revoke execute on function public.add_ai_draft(text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.add_ai_draft(text, text, text, text, text) to service_role;
revoke execute on function public.add_ai_drafts(text, jsonb) from public, anon, authenticated;
grant execute on function public.add_ai_drafts(text, jsonb) to service_role;
revoke execute on function public.set_blocked(uuid, boolean) from public, anon;
grant execute on function public.set_blocked(uuid, boolean) to authenticated;
revoke execute on function public.add_comment(bigint, text, text, text) from public, anon;
grant execute on function public.add_comment(bigint, text, text, text) to authenticated;
revoke execute on function public.adopt_proposal(bigint, bigint) from public, anon;
grant execute on function public.adopt_proposal(bigint, bigint) to authenticated;
revoke execute on function public.list_line_edits(text) from public, anon;
grant execute on function public.list_line_edits(text) to authenticated;
revoke execute on function public.split_line(bigint, text) from public, anon;
grant execute on function public.split_line(bigint, text) to authenticated;
revoke execute on function public.merge_line(bigint) from public, anon;
grant execute on function public.merge_line(bigint) to authenticated;
revoke execute on function public.report_line(bigint, text) from public, anon;
grant execute on function public.report_line(bigint, text) to authenticated;
revoke execute on function public.list_reports() from public, anon;
grant execute on function public.list_reports() to authenticated;
revoke execute on function public.resolve_report(bigint) from public, anon;
grant execute on function public.resolve_report(bigint) to authenticated;
revoke execute on function public.my_activity() from public, anon;
grant execute on function public.my_activity() to authenticated;
-- require_editor는 다른 함수 안에서만 쓴다.
revoke execute on function public.require_editor() from public, anon, authenticated;
revoke execute on function public.add_resource(text, text, text, text, text, text, text, text, text, text) from public, anon;
grant execute on function public.add_resource(text, text, text, text, text, text, text, text, text, text) to authenticated;
revoke execute on function public.add_resource_comment(bigint, text) from public, anon;
grant execute on function public.add_resource_comment(bigint, text) to authenticated;
revoke execute on function public.hide_resource(bigint) from public, anon;
grant execute on function public.hide_resource(bigint) to authenticated;
revoke execute on function public.hide_resource_comment(bigint) from public, anon;
grant execute on function public.hide_resource_comment(bigint) to authenticated;
revoke execute on function public.restore_history(text, text, jsonb, bigint, jsonb) from public, anon, authenticated;
grant execute on function public.restore_history(text, text, jsonb, bigint, jsonb) to service_role;
revoke execute on function public.hide_comment(bigint) from public, anon;
grant execute on function public.hide_comment(bigint) to authenticated;
revoke execute on function public.save_glossary(text, text, text, text, text) from public, anon;
grant execute on function public.save_glossary(text, text, text, text, text) to authenticated;
revoke execute on function public.delete_glossary(bigint) from public, anon;
grant execute on function public.delete_glossary(bigint) to authenticated;
revoke execute on function public.save_layout(jsonb) from public, anon;
grant execute on function public.save_layout(jsonb) to authenticated;
revoke execute on function public.restored_authors() from public, anon;
grant execute on function public.restored_authors() to authenticated;
revoke execute on function public.link_restored(uuid, uuid) from public, anon;
grant execute on function public.link_restored(uuid, uuid) to authenticated;
revoke execute on function public.save_section(text, text, text) from public, anon;
grant execute on function public.save_section(text, text, text) to authenticated;
revoke execute on function public.set_bookmark(bigint, boolean, text) from public, anon;
grant execute on function public.set_bookmark(bigint, boolean, text) to authenticated;
revoke execute on function public.my_lines() from public, anon;
grant execute on function public.my_lines() to authenticated;
revoke execute on function public.badges() from public, anon;
grant execute on function public.badges() to authenticated;
revoke execute on function public.add_work_request(text, text, text, text, text, text, text, text, boolean) from public, anon;
grant execute on function public.add_work_request(text, text, text, text, text, text, text, text, boolean) to authenticated;
revoke execute on function public.list_work_requests() from public, anon;
grant execute on function public.list_work_requests() to authenticated;
revoke execute on function public.delete_work_request(bigint) from public, anon;
grant execute on function public.delete_work_request(bigint) to authenticated;

-- 작품 slug를 영어 이름에서 저자-작품 라틴어 표기로 바꾼다. 번역·댓글·책갈피는 줄(passages)에 달려 있어 그대로 남는다.
-- 옛 이름이 없으면 아무 일도 하지 않으므로 다시 실행해도 된다.
do $$
declare r record;
begin
  for r in select * from (values
    ('apology', 'plato-apologia-socratis'),
    ('iliad', 'homerus-ilias'),
    ('odyssey', 'homerus-odyssea'),
    ('suppliant-women-aeschylus', 'aeschylus-supplices'),
    ('persians', 'aeschylus-persae'),
    ('prometheus-bound', 'aeschylus-prometheus-vinctus'),
    ('seven-against-thebes', 'aeschylus-septem-contra-thebas'),
    ('agamemnon', 'aeschylus-agamemnon'),
    ('libation-bearers', 'aeschylus-choephori'),
    ('eumenides', 'aeschylus-eumenides'),
    ('trachinian-women', 'sophocles-trachiniae'),
    ('antigone', 'sophocles-antigone'),
    ('ajax', 'sophocles-ajax'),
    ('oedipus-tyrannus', 'sophocles-oedipus-tyrannus'),
    ('electra-sophocles', 'sophocles-electra'),
    ('philoctetes', 'sophocles-philoctetes'),
    ('oedipus-at-colonus', 'sophocles-oedipus-coloneus'),
    ('ichneutae', 'sophocles-ichneutae'),
    ('cyclops', 'euripides-cyclops'),
    ('alcestis', 'euripides-alcestis'),
    ('medea', 'euripides-medea'),
    ('heraclidae', 'euripides-heraclidae'),
    ('hippolytus', 'euripides-hippolytus'),
    ('andromache', 'euripides-andromacha'),
    ('hecuba', 'euripides-hecuba'),
    ('suppliant-women-euripides', 'euripides-supplices'),
    ('heracles', 'euripides-hercules'),
    ('ion-euripides', 'euripides-ion'),
    ('trojan-women', 'euripides-troades'),
    ('electra-euripides', 'euripides-electra'),
    ('iphigenia-in-tauris', 'euripides-iphigenia-taurica'),
    ('helen', 'euripides-helena'),
    ('phoenician-women', 'euripides-phoenissae'),
    ('orestes', 'euripides-orestes'),
    ('bacchae', 'euripides-bacchae'),
    ('iphigenia-in-aulis', 'euripides-iphigenia-aulidensis'),
    ('rhesus', 'euripides-rhesus'),
    ('euripides-fragments', 'euripides-fragmenta'),
    ('euthyphro', 'plato-euthyphro'),
    ('crito', 'plato-crito'),
    ('phaedo', 'plato-phaedo'),
    ('cratylus', 'plato-cratylus'),
    ('theaetetus', 'plato-theaetetus'),
    ('sophist', 'plato-sophista'),
    ('statesman', 'plato-politicus'),
    ('parmenides', 'plato-parmenides'),
    ('philebus', 'plato-philebus'),
    ('symposium', 'plato-symposium'),
    ('phaedrus', 'plato-phaedrus'),
    ('alcibiades-1', 'plato-alcibiades-1'),
    ('alcibiades-2', 'plato-alcibiades-2'),
    ('hipparchus', 'plato-hipparchus'),
    ('lovers', 'plato-amatores'),
    ('theages', 'plato-theages'),
    ('charmides', 'plato-charmides'),
    ('laches', 'plato-laches'),
    ('lysis', 'plato-lysis'),
    ('euthydemus', 'plato-euthydemus'),
    ('protagoras', 'plato-protagoras'),
    ('gorgias', 'plato-gorgias'),
    ('meno', 'plato-meno'),
    ('hippias-major', 'plato-hippias-maior'),
    ('hippias-minor', 'plato-hippias-minor'),
    ('ion-plato', 'plato-ion'),
    ('menexenus', 'plato-menexenus'),
    ('cleitophon', 'plato-clitopho'),
    ('republic', 'plato-res-publica'),
    ('timaeus', 'plato-timaeus'),
    ('critias', 'plato-critias'),
    ('minos', 'plato-minos'),
    ('laws', 'plato-leges'),
    ('epinomis', 'plato-epinomis'),
    ('letters', 'plato-epistulae'),
    ('definitions', 'plato-definitiones'),
    ('analytics', 'aristoteles-analytica'),
    ('on-the-soul', 'aristoteles-de-anima'),
    ('constitution-of-athens', 'aristoteles-atheniensium-respublica'),
    ('on-things-heard', 'aristoteles-de-audibilibus'),
    ('on-the-heavens', 'aristoteles-de-caelo'),
    ('categories', 'aristoteles-categoriae'),
    ('on-colors', 'aristoteles-de-coloribus'),
    ('on-divination-in-sleep', 'aristoteles-de-divinatione-per-somnum'),
    ('eudemian-ethics', 'aristoteles-ethica-eudemia'),
    ('nicomachean-ethics', 'aristoteles-ethica-nicomachea'),
    ('aristotle-letters', 'aristoteles-epistulae'),
    ('generation-of-animals', 'aristoteles-de-generatione-animalium'),
    ('generation-and-corruption', 'aristoteles-de-generatione-et-corruptione'),
    ('history-of-animals', 'aristoteles-historia-animalium'),
    ('progression-of-animals', 'aristoteles-de-incessu-animalium'),
    ('on-dreams', 'aristoteles-de-insomniis'),
    ('on-interpretation', 'aristoteles-de-interpretatione'),
    ('youth-and-old-age', 'aristoteles-de-iuventute-et-senectute'),
    ('indivisible-lines', 'aristoteles-de-lineis-insecabilibus'),
    ('length-of-life', 'aristoteles-de-longitudine-et-brevitate-vitae'),
    ('movement-of-animals', 'aristoteles-de-motu-animalium'),
    ('magna-moralia', 'aristoteles-magna-moralia'),
    ('mechanics', 'aristoteles-mechanica'),
    ('on-memory', 'aristoteles-de-memoria-et-reminiscentia'),
    ('metaphysics', 'aristoteles-metaphysica'),
    ('meteorology', 'aristoteles-meteorologica'),
    ('marvellous-things-heard', 'aristoteles-de-mirabilibus-auscultationibus'),
    ('economics', 'aristoteles-oeconomica'),
    ('parts-of-animals', 'aristoteles-de-partibus-animalium'),
    ('physics', 'aristoteles-physica'),
    ('physiognomonics', 'aristoteles-physiognomonica'),
    ('poetics', 'aristoteles-poetica'),
    ('politics', 'aristoteles-politica'),
    ('problems', 'aristoteles-problemata'),
    ('on-respiration', 'aristoteles-de-respiratione'),
    ('rhetoric', 'aristoteles-rhetorica'),
    ('on-plants', 'aristoteles-de-plantis'),
    ('sophistical-refutations', 'aristoteles-de-sophisticis-elenchis'),
    ('sense-and-sensibilia', 'aristoteles-de-sensu-et-sensibilibus'),
    ('on-sleep', 'aristoteles-de-somno-et-vigilia'),
    ('on-breath', 'aristoteles-de-spiritu'),
    ('topics', 'aristoteles-topica'),
    ('virtues-and-vices', 'aristoteles-de-virtutibus-et-vitiis'),
    ('winds', 'aristoteles-ventorum-situs'),
    ('melissus-xenophanes-gorgias', 'aristoteles-de-melisso-xenophane-gorgia'),
    ('divisions', 'aristoteles-divisiones')
  ) as renamed(old_slug, new_slug) loop
    insert into public.works
      select (jsonb_populate_record(null::public.works, to_jsonb(w) || jsonb_build_object('slug', r.new_slug))).*
      from public.works w where w.slug = r.old_slug
      on conflict (slug) do nothing;
    update public.passages set work_slug = r.new_slug where work_slug = r.old_slug;
    update public.resources set work_slug = r.new_slug where work_slug = r.old_slug;
    update public.sections set work_slug = r.new_slug where work_slug = r.old_slug;
    update public.work_info set slug = r.new_slug where slug = r.old_slug;
    update public.work_requests set slug = r.new_slug where slug = r.old_slug;
    delete from public.works where slug = r.old_slug;
  end loop;
end $$;

-- 목록에서 뺀 작품(런던의 익명 저자)을 지운다. 번역·댓글·책갈피·신고가 하나라도 달린 작품은 두고,
-- 그런 경우에는 지울지 사람이 정한다. 여러 번 실행해도 같다.
do $$
declare
  gone text;
begin
  for gone in
    select w.slug from public.works w
    where w.slug in ('anonymus-londinensis-iatrica', 'anonymus-londinensis-fragmenta')
      and not exists (
        select 1 from public.passages p where p.work_slug = w.slug and (
          exists (select 1 from public.revisions r where r.passage_id = p.id)
          or exists (select 1 from public.comments c where c.passage_id = p.id)
          or exists (select 1 from public.bookmarks b where b.passage_id = p.id)
          or exists (select 1 from public.reports x where x.passage_id = p.id)))
  loop
    delete from public.passages where work_slug = gone;
    delete from public.work_info where slug = gone;
    delete from public.works where slug = gone;
  end loop;
end $$;

-- ---------- 작품 정리: 한국어 제목·저자 이름, 순서, 태그 (관리자) ----------
-- works는 원문을 올릴 때마다 저장소 값으로 덮어쓰므로, 사이트에서 고친 것은 따로 둔다.
alter table public.work_info add column if not exists title_ko text not null default '' check (char_length(title_ko) <= 100);
alter table public.work_info add column if not exists tags text[] not null default '{}' check (cardinality(tags) <= 10);
alter table public.work_info add column if not exists position int;

-- 저자는 원어 이름(works.author)으로 가리킨다.
create table if not exists public.author_info (
  author text primary key,
  name_ko text not null default '' check (char_length(name_ko) <= 60),
  position int
);
alter table public.author_info enable row level security;
revoke all on public.author_info from anon, authenticated;
grant select on public.author_info to anon, authenticated;
grant all on public.author_info to service_role;
drop policy if exists public_read on public.author_info;
create policy public_read on public.author_info for select using (true);

create or replace function public.save_work_meta(p_work text, p_title_ko text, p_tags text[]) returns void
language plpgsql security definer set search_path = '' as $$
declare
  clean text[];
begin
  if not public.is_admin() then raise exception 'admin_required'; end if;
  if not exists (select 1 from public.works where slug = p_work) then raise exception 'no_such_work'; end if;
  select coalesce(array_agg(tag order by first), '{}') into clean from (
    select btrim(t) as tag, min(n) as first from unnest(p_tags) with ordinality as u(t, n)
     where btrim(t) <> '' group by btrim(t)) s;
  if exists (select 1 from unnest(clean) t where char_length(t) > 30) then raise exception 'tag_too_long'; end if;
  insert into public.work_info (slug, title_ko, tags) values (p_work, btrim(p_title_ko), clean)
  on conflict (slug) do update set title_ko = excluded.title_ko, tags = excluded.tags, updated_at = now();
end $$;

create or replace function public.save_author_name(p_author text, p_name_ko text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admin_required'; end if;
  if not exists (select 1 from public.works where author = p_author) then raise exception 'no_such_work'; end if;
  insert into public.author_info (author, name_ko) values (p_author, btrim(p_name_ko))
  on conflict (author) do update set name_ko = excluded.name_ko;
end $$;

-- 목록에 적힌 차례대로 번호를 매긴다. 목록에 없는 것은 뒤에 이름순으로 보인다.
create or replace function public.set_author_order(p_authors text[]) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admin_required'; end if;
  insert into public.author_info (author, position)
  select a, min(n) from unnest(p_authors) with ordinality as u(a, n)
   where a in (select author from public.works) group by a
  on conflict (author) do update set position = excluded.position;
end $$;

create or replace function public.set_work_order(p_works text[]) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'admin_required'; end if;
  insert into public.work_info (slug, position)
  select s, min(n) from unnest(p_works) with ordinality as u(s, n)
   where s in (select slug from public.works) group by s
  on conflict (slug) do update set position = excluded.position;
end $$;

revoke execute on function public.save_work_meta(text, text, text[]) from public, anon;
grant execute on function public.save_work_meta(text, text, text[]) to authenticated;
revoke execute on function public.save_author_name(text, text) from public, anon;
grant execute on function public.save_author_name(text, text) to authenticated;
revoke execute on function public.set_author_order(text[]) from public, anon;
grant execute on function public.set_author_order(text[]) to authenticated;
revoke execute on function public.set_work_order(text[]) from public, anon;
grant execute on function public.set_work_order(text[]) to authenticated;

-- ---------- 작품별 진행률 저장 ----------
-- 수십만 줄을 화면을 열 때마다 세면 익명 사용자의 시간 제한(3초)을 넘긴다.
-- 작품별 합계를 두고, 줄이 바뀐 작품만 표시해 두었다가 다시 센다.
create table if not exists public.work_stats (
  slug text primary key,
  total bigint not null default 0,
  translated bigint not null default 0,
  edited bigint not null default 0,
  reviewed bigint not null default 0,
  last_at timestamptz,
  first_empty text,
  stale boolean not null default true
);
alter table public.work_stats enable row level security;
revoke all on public.work_stats from anon, authenticated;
grant select on public.work_stats to anon, authenticated;
drop policy if exists public_read on public.work_stats;
create policy public_read on public.work_stats for select using (true);
grant all on public.work_stats to service_role;

-- 문장 하나당 한 번만 실행되는 트리거. changed·before는 그 문장이 바꾼 줄들이다.
create or replace function public.mark_stats_lines() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.work_stats (slug) select distinct work_slug from changed
  on conflict (slug) do update set stale = true;
  return null;
end $$;

create or replace function public.mark_stats_moved() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.work_stats (slug)
  select work_slug from changed union select work_slug from before
  on conflict (slug) do update set stale = true;
  return null;
end $$;

create or replace function public.mark_stats_revisions() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.work_stats (slug)
  select distinct p.work_slug from changed c join public.passages p on p.id = c.passage_id
  on conflict (slug) do update set stale = true;
  return null;
end $$;

drop trigger if exists stats_insert on public.passages;
create trigger stats_insert after insert on public.passages
  referencing new table as changed for each statement execute function public.mark_stats_lines();
drop trigger if exists stats_delete on public.passages;
create trigger stats_delete after delete on public.passages
  referencing old table as changed for each statement execute function public.mark_stats_lines();
drop trigger if exists stats_update on public.passages;
create trigger stats_update after update on public.passages
  referencing old table as before new table as changed for each statement execute function public.mark_stats_moved();
drop trigger if exists stats_review on public.revisions;
create trigger stats_review after update on public.revisions
  referencing new table as changed for each statement execute function public.mark_stats_revisions();

-- 표시된 작품을 최대 p_limit개 다시 세고, 남은 수를 돌려준다. 다른 쪽에서 고치는 중인 작품은 건너뛴다.
create or replace function public.refresh_work_stats(p_limit int) returns int
language plpgsql security definer set search_path = '' as $$
declare
  due text[];
begin
  select array_agg(s.slug) into due from (
    select slug from public.work_stats where stale order by slug limit p_limit for update skip locked) s;
  if due is not null then
    -- 먼저 표시를 지운다. 세는 동안 들어온 수정은 이 줄의 잠금을 기다렸다가 다시 표시한다.
    update public.work_stats set stale = false, total = 0, translated = 0, edited = 0, reviewed = 0,
           last_at = null, first_empty = null where slug = any(due);
    update public.work_stats w set total = v.total, translated = v.translated, edited = v.edited,
           reviewed = v.reviewed, last_at = v.last_at, first_empty = v.first_empty
      from public.work_progress v where v.slug = w.slug and w.slug = any(due) and v.slug = any(due);
  end if;
  return (select count(*) from public.work_stats where stale);
end $$;

create or replace function public.work_progress_all() returns setof public.work_stats
language plpgsql security definer set search_path = '' as $$
begin
  perform public.refresh_work_stats(3);
  return query select * from public.work_stats where total > 0;
end $$;

revoke execute on function public.mark_stats_lines() from public, anon, authenticated;
revoke execute on function public.mark_stats_moved() from public, anon, authenticated;
revoke execute on function public.mark_stats_revisions() from public, anon, authenticated;
revoke execute on function public.refresh_work_stats(int) from public, anon, authenticated;
grant execute on function public.refresh_work_stats(int) to service_role;
-- 익명 사용자는 저장된 합계(work_stats)를 읽기만 한다. 다시 세는 것은 로그인한 사람과 원문 올리기다.
revoke execute on function public.work_progress_all() from public, anon;
grant execute on function public.work_progress_all() to authenticated, service_role;

-- 지금 있는 줄을 모두 센다(이 파일을 적용할 때는 시간 제한이 넉넉하다).
insert into public.work_stats (slug) select distinct work_slug from public.passages
  on conflict (slug) do update set stale = true;
select public.refresh_work_stats(100000);
