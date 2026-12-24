-- 권한 규칙 검증. 실패하면 psql이 0이 아닌 코드로 끝난다.
create function pg_temp.must_fail(stmt text, expected text) returns void language plpgsql as $$
begin
  execute stmt;
  raise exception 'SHOULD HAVE FAILED: %', stmt;
exception when others then
  if sqlerrm like 'SHOULD HAVE FAILED%' or position(expected in sqlerrm) = 0 then
    raise exception '% -> %', stmt, sqlerrm;
  end if;
end $$;

insert into auth.users values
  ('00000000-0000-0000-0000-00000000000a', '{"full_name":"위조한 이름"}'),
  ('00000000-0000-0000-0000-00000000000b', '{}'),
  ('00000000-0000-0000-0000-00000000000c', '{"full_name":"갑"}');
insert into auth.identities values
  ('00000000-0000-0000-0000-00000000000a', 'google', '{"full_name":"갑"}'),
  ('00000000-0000-0000-0000-00000000000b', 'google', '{"name":"을"}'),
  ('00000000-0000-0000-0000-00000000000c', 'email', '{}');
-- 승인제: 승인 전에는 저장할 수 없다.
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select ensure_profile();
reset role;
insert into works values ('w','urn:x','lat','a','a','t','t','u','l');
insert into passages (work_slug, ref, seq, text) values ('w','1',1,'Gallia est');

set role service_role;
do $$ begin
  assert add_ai_draft('w','1','옛 초벌','','m');
  assert not add_ai_draft('w','1','옛 초벌','','m2'), 'same draft must not add a revision';
  assert add_ai_draft('w','1','초벌','','m'), 'untouched AI draft is replaced';
end $$;
reset role;
do $$ begin
  assert (select count(*) from revisions) = 2;
  assert (select r.body = '초벌' and r.parent_id is not null from passages p join revisions r on r.id = p.current_revision_id where p.ref = '1');
end $$;
-- 뒤의 검사들이 번호 1의 판 하나에서 시작하도록 되돌린다.
update revisions set parent_id = null;
update passages set current_revision_id = (select min(id) from revisions);
delete from revisions where id <> (select min(id) from revisions);
update revisions set body = '초벌';
select setval(pg_get_serial_sequence('revisions', 'id'), 1);
-- 검토했거나 되돌리기로 고른 AI 판은 바꾸지 않는다.
update revisions set reviewed_at = now();
set role service_role;
do $$ begin assert not add_ai_draft('w','1','덮어쓰기','','m'), 'reviewed draft must stay'; end $$;
reset role;
update revisions set reviewed_at = null, restored_from = id;
set role service_role;
do $$ begin assert not add_ai_draft('w','1','덮어쓰기','','m'), 'restored draft must stay'; end $$;
reset role;
update revisions set restored_from = null;
reset role;

set role anon;
select pg_temp.must_fail('select save_translation(1,''x'','''','''',1)', 'permission denied');
select pg_temp.must_fail('insert into revisions (passage_id, body, is_ai) values (1,''x'',true)', 'permission denied');
do $$ begin assert (select count(*) from revisions) = 1; end $$;
reset role;

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
-- 이메일 가입 계정은 쓸 수 없다.
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
select pg_temp.must_fail('select save_translation(1,''사칭'','''','''',1)', 'google_required');
select pg_temp.must_fail('select ensure_profile()', 'google_required');
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select ensure_profile();
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select pg_temp.must_fail('select save_translation(1,''x'','''','''',1)', 'not_approved');
select pg_temp.must_fail('select set_role(''00000000-0000-0000-0000-00000000000a'', ''reviewer'')', 'admin_required');
select pg_temp.must_fail('select * from list_members()', 'admin_required');
reset role;
update profiles set role = 'editor';
set role authenticated;
select save_translation(1, '갑의 수정', '', '어미 수정', 1);
select pg_temp.must_fail('select set_reviewed(2, true)', 'reviewer_required');
select pg_temp.must_fail('select is_admin from profiles', 'permission denied');
select pg_temp.must_fail('select save_translation(1,''늦은 수정'','''','''',1)', 'conflict');
select pg_temp.must_fail('select save_translation(1,''  '','''','''',2)', 'empty');
select pg_temp.must_fail('update revisions set body = ''위조''', 'permission denied');
reset role;
set role service_role;
do $$ begin assert not add_ai_draft('w','1','덮어쓰기','','m'), 'human edit must stay'; end $$;
do $$ begin
  assert add_ai_drafts('w', '[{"ref":"1","text":"덮어쓰기","notes":"","model":"m"}]') = 0, 'batch keeps the human edit';
  assert add_ai_drafts('w', '[{"ref":"없는 줄","text":"x"}]') = 0, 'batch skips unknown lines';
end $$;
reset role;
set role authenticated;
select pg_temp.must_fail('delete from revisions', 'permission denied');
select pg_temp.must_fail('update profiles set is_admin = true', 'permission denied');
select pg_temp.must_fail('select add_ai_draft(''w'',''1'',''x'','''',''m'')', 'permission denied');
select pg_temp.must_fail('select add_ai_drafts(''w'',''[]'')', 'permission denied');
select pg_temp.must_fail('select set_blocked(''00000000-0000-0000-0000-00000000000b'', true)', 'admin_required');
reset role;

update profiles set is_admin = true where display_name = '갑';
set role authenticated;
select set_blocked('00000000-0000-0000-0000-00000000000b', true);
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select pg_temp.must_fail('select save_translation(1,''x'','''','''',2)', 'blocked');
reset role;

do $$ begin
  assert (select p.display_name from revisions r join profiles p on p.id = r.author_id where r.id = 2) = '갑';
  assert (select current_revision_id from passages where id = 1) = 2;
end $$;
-- 횟수 제한
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
do $$
declare base bigint := 2;
begin
  for i in 1..149 loop base := save_translation(1, 'v' || i, '', '', base); end loop;
  begin
    perform save_translation(1, 'over', '', '', base);
    assert false, 'rate limit missing';
  exception when raise_exception then assert sqlerrm = 'rate_limited', sqlerrm;
  end;
end $$;
reset role;
-- 전체 롤백 준비: 승인
update profiles set role = 'editor';
-- 전체 롤백: 갑(a)=관리자, 을(b)=차단 해제 후 훼손자, 병(d)=선량한 사용자
update profiles set is_blocked = false;
insert into auth.users values ('00000000-0000-0000-0000-00000000000d', '{}');
insert into auth.identities values ('00000000-0000-0000-0000-00000000000d', 'google', '{"name":"병"}');
insert into profiles (id, display_name, role) values ('00000000-0000-0000-0000-00000000000d', '병', 'editor');
insert into passages (work_slug, ref, seq, text) select 'w', r, r::int, 'x' from unnest(array['2','3','4']) r;
set role service_role;
select add_ai_draft('w', '2', 'AI2', '', 'm'), add_ai_draft('w', '4', 'AI4', '', 'm');
reset role;
create temp table ids as select ref, id, current_revision_id as rev from passages;
grant select on ids to authenticated;

set role authenticated;
-- 2: AI -> 훼손 -> 훼손,  3: 미번역 -> 훼손,  4: AI -> 훼손 -> 병의 수정
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select save_translation(id, '훼손', '', '', rev) from ids where ref in ('2','3','4');
select save_translation(id, '훼손 또', '', '', current_revision_id) from passages where ref = '2';
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000d';
select save_translation(id, '병의 수정', '', '', current_revision_id) from passages where ref = '4';
select pg_temp.must_fail('select rollback_user(''00000000-0000-0000-0000-00000000000b'', false)', 'admin_required');
select pg_temp.must_fail('select * from list_members()', 'admin_required');

set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select pg_temp.must_fail('select rollback_user(''00000000-0000-0000-0000-00000000000a'', false)', 'cannot_rollback_admin');
do $$
declare
  bad uuid := '00000000-0000-0000-0000-00000000000b';
  preview jsonb;
  done jsonb;
  total bigint;
begin
  select count(*) into total from revisions;
  preview := rollback_user(bad);
  assert (select count(*) from revisions) = total, 'dry run must not write';
  assert (select count(*) from list_members() where is_blocked) = 0, 'dry run must not block';
  done := rollback_user(bad, false);
  assert done = preview, done::text;
  assert done ->> 'restored' = '1' and done ->> 'cleared' = '1', done::text;
  assert done -> 'review' = '[{"ref":"4","seq":4,"work":"w"}]', done::text;
  assert (select r.body from passages p join revisions r on r.id = p.current_revision_id where p.ref = '2') = 'AI2';
  assert (select current_revision_id from passages where ref = '3') is null;
  assert (select r.body from passages p join revisions r on r.id = p.current_revision_id where p.ref = '4') = '병의 수정';
  assert (select count(*) from revisions) = total + 1, 'history is kept';
  assert (select count(*) from list_members() where is_blocked) = 1;
  done := rollback_user(bad, false);
  assert done ->> 'restored' = '0' and done ->> 'cleared' = '0', 'second run is a no-op: ' || done::text;
end $$;
reset role;
-- 차단당한 관리자는 스스로 풀 수 없다.
update profiles set is_blocked = true where id = '00000000-0000-0000-0000-00000000000a';
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select pg_temp.must_fail('select set_blocked(''00000000-0000-0000-0000-00000000000a'', false)', 'admin_required');
select pg_temp.must_fail('select rollback_user(''00000000-0000-0000-0000-00000000000d'', false)', 'admin_required');
reset role;
-- 로그인하지 않은 사람은 어떤 쓰기 함수도 부를 수 없다.
-- ---------- 표시 이름 ----------
reset role;
insert into auth.users values ('00000000-0000-0000-0000-0000000000d1', '{}'), ('00000000-0000-0000-0000-0000000000d2', '{}');
insert into auth.identities values ('00000000-0000-0000-0000-0000000000d1', 'google', '{"name":"병"}'),
  ('00000000-0000-0000-0000-0000000000d2', 'google', '{"name":"정"}');
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000d1';
select ensure_profile();
do $$ begin
  assert set_display_name('  새   이름 ') = '새 이름';
  perform ensure_profile();
  assert my_status() ->> 'name' = '새 이름', 'login does not overwrite a chosen name';
end $$;
select pg_temp.must_fail('select set_display_name(''a'')', 'bad_name');
select pg_temp.must_fail('select set_display_name(repeat(''가'', 31))', 'bad_name');
select pg_temp.must_fail('select set_display_name(U&''갑\200B'')', 'bad_name');
select pg_temp.must_fail('select set_display_name(''AI 초벌'')', 'name_taken');
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000d2';
select pg_temp.must_fail('select set_display_name(''새 이름'')', 'name_taken');
reset role;
update profiles set is_blocked = true where id = '00000000-0000-0000-0000-0000000000d1';
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000d1';
select pg_temp.must_fail('select set_display_name(''다른 이름'')', 'blocked');
set role anon;
select pg_temp.must_fail('select set_display_name(''누구'')', 'permission denied');
reset role;

-- 판 숨기기: 관리자만. 지금 번역은 못 숨기고, 숨긴 글은 누구도 읽지 못한다.
reset request.jwt.claim.sub;
insert into works values ('hide','urn:h','lat','a','a','t','t','u','l');
insert into passages (work_slug, ref, seq, text) values ('hide','1',1,'x');
insert into revisions (passage_id, body, notes, is_ai) select id, '전화번호 010', '메모', true from passages where work_slug = 'hide';
insert into revisions (passage_id, body, is_ai) select id, '고친 글', true from passages where work_slug = 'hide';
update passages set current_revision_id = (select max(id) from revisions) where work_slug = 'hide';
create temp table bad_rev as select id from revisions where body = '전화번호 010';
create temp table cur_rev as select max(id) as id from revisions;
grant select on bad_rev, cur_rev to authenticated;
update profiles set is_admin = true, is_blocked = false where id = '00000000-0000-0000-0000-00000000000a';
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
select pg_temp.must_fail('select hide_revision((select id from bad_rev), true)', 'admin_required');
select pg_temp.must_fail('select * from hidden_revisions', 'permission denied');
select pg_temp.must_fail('select name_problem(''x'', null)', 'permission denied');
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select pg_temp.must_fail('select hide_revision((select id from cur_rev), true)', 'current_revision');
do $$ begin
  assert hide_revision((select id from bad_rev), true) = 1;
  assert not exists (select 1 from revisions where body = '전화번호 010' or notes = '메모');
  assert hide_revision((select id from bad_rev), false) = 1;
  assert exists (select 1 from revisions where body = '전화번호 010' and notes = '메모' and hidden_at is null);
end $$;
reset role;

-- 구글 이름도 검사한다.
insert into auth.users values ('00000000-0000-0000-0000-0000000000e1', '{}'), ('00000000-0000-0000-0000-0000000000e2', '{}');
insert into auth.identities values ('00000000-0000-0000-0000-0000000000e1', 'google', '{"name":"관 리 자"}'),
  ('00000000-0000-0000-0000-0000000000e2', 'google', '{"name":"새이름"}');
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000e1';
select ensure_profile();
select pg_temp.must_fail('select set_display_name(''AI초벌'')', 'name_taken');
select pg_temp.must_fail('select set_display_name(''ＡＩ 초벌'')', 'name_taken');
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000e2';
select ensure_profile();
reset role;
do $$ begin
  assert (select display_name from profiles where id = '00000000-0000-0000-0000-0000000000e1') like '이용자 %';
  assert (select display_name from profiles where id = '00000000-0000-0000-0000-0000000000e2') like '새이름 %', 'duplicate gets a suffix';
end $$;

-- 작품 개요·표지와 역할. 아래의 확인은 모두 되돌린다.
begin;
update profiles set role = 'editor', is_admin = false, is_blocked = false, auto_promote = true;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select pg_temp.must_fail('select save_work_about(''w'', ''x'')', 'admin_required');
select pg_temp.must_fail('select save_work_cover(''w'', '''')', 'admin_required');
select pg_temp.must_fail('select set_admin(''00000000-0000-0000-0000-00000000000b'', true)', 'admin_required');
select pg_temp.must_fail('select save_promotion(1)', 'admin_required');
select pg_temp.must_fail('select auto_promote(''00000000-0000-0000-0000-00000000000a'')', 'permission denied');
select pg_temp.must_fail('update work_info set about = ''x''', 'permission denied');
reset role;
update profiles set is_admin = true where id = '00000000-0000-0000-0000-00000000000a';
set local role authenticated;
select save_work_about('w', ' 개요 ');
select save_work_cover('w', 'data:image/jpeg;base64,AAAA');
select pg_temp.must_fail('select save_work_cover(''w'', ''data:image/svg+xml;base64,AAAA'')', 'check');
select pg_temp.must_fail('select save_work_cover(''w'', ''https://example.com/a.jpg'')', 'check');
select pg_temp.must_fail('select save_work_about(''없는작품'', ''x'')', 'no_work');
select pg_temp.must_fail('select set_admin(''00000000-0000-0000-0000-00000000000a'', false)', 'own_admin');
select set_admin('00000000-0000-0000-0000-00000000000b', true);
select set_admin('00000000-0000-0000-0000-00000000000b', false);
reset role;
do $$ begin
  assert (select about = '개요' and cover like 'data:image/jpeg%' from work_info where slug = 'w');
end $$;
-- 승격: B가 쓴 판을 A가 검토해 기준(1줄)을 넘으면 검토자가 된다.
update revisions set reviewed_at = null, reviewed_by = null;  -- 앞 시험의 검토 표시를 지운다
update revisions set is_ai = false, author_id = '00000000-0000-0000-0000-00000000000b', reviewed_at = null, reviewed_by = null
 where id = (select current_revision_id from passages where ref = '1' and work_slug = 'w');
set local role authenticated;
do $$ begin assert save_promotion(1) = 0 and get_promotion() = 1; end $$;
select set_reviewed((select current_revision_id from passages where ref = '1' and work_slug = 'w'), true);
reset role;
do $$ begin
  assert (select role from profiles where id = '00000000-0000-0000-0000-00000000000b') = 'reviewer', 'promotion';
  assert (select lines from work_contributors where slug = 'w' and name <> '갑' limit 1) >= 1;
end $$;
-- 관리자가 내리면 다시 올리지 않는다.
set local role authenticated;
select set_role('00000000-0000-0000-0000-00000000000b', 'editor');
do $$ begin assert save_promotion(1) = 0; end $$;
reset role;
do $$ begin assert (select role from profiles where id = '00000000-0000-0000-0000-00000000000b') = 'editor'; end $$;
set local role anon;
do $$ begin
  assert (select count(*) from work_info) = 1 and (select count(*) from work_contributors) >= 1;
end $$;
select pg_temp.must_fail('select * from settings', 'permission denied');
rollback;

-- 역할별 권한
begin;
update profiles set role = 'editor', is_admin = false, is_blocked = false;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select pg_temp.must_fail('select set_permission(''editor'', ''review'', true)', 'admin_required');
select pg_temp.must_fail('select * from list_permissions()', 'admin_required');
select pg_temp.must_fail('select can(''edit'')', 'permission denied');
select pg_temp.must_fail('select save_glossary(''lat'', ''a'', ''b'', '''')', 'reviewer_required');
reset role;
update profiles set is_admin = true where id = '00000000-0000-0000-0000-00000000000a';
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select set_permission('editor', 'glossary', true);
select set_permission('editor', 'comment', false);
select pg_temp.must_fail('select set_permission(''pending'', ''edit'', true)', 'check');
select pg_temp.must_fail('select set_permission(''editor'', ''admin'', true)', 'check');
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select save_glossary('lat', 'a', 'b', '');
select pg_temp.must_fail('select add_comment(1, ''x'', ''note'', '''')', 'not_approved');
do $$ begin assert my_status() -> 'perms' ? 'glossary' and not my_status() -> 'perms' ? 'comment'; end $$;
reset role;
-- 차단한 사람은 기여자 목록에서 빠진다.
update revisions set is_ai = false, author_id = '00000000-0000-0000-0000-00000000000b' where id = (select max(id) from revisions);
update profiles set is_blocked = true where id = '00000000-0000-0000-0000-00000000000b';
set local role anon;
do $$ begin assert not exists (select 1 from work_contributors where name = '을'); end $$;
rollback;

-- 탈퇴
begin;
update profiles set role = 'editor', is_admin = (id = '00000000-0000-0000-0000-00000000000a'), is_blocked = false;
update revisions set is_ai = false, author_id = '00000000-0000-0000-0000-00000000000b', author_name = '을' where id = (select max(id) from revisions);
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select pg_temp.must_fail('select delete_account()', 'last_admin');
reset role;
update profiles set is_blocked = true where id = '00000000-0000-0000-0000-00000000000b';
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select pg_temp.must_fail('select delete_account()', 'blocked');
reset role;
update profiles set is_blocked = false where id = '00000000-0000-0000-0000-00000000000b';
set local role authenticated;
select delete_account();
select pg_temp.must_fail('select ensure_profile()', 'google_required');
reset role;
do $$ begin
  assert not exists (select 1 from auth.users where id = '00000000-0000-0000-0000-00000000000b');
  assert (select display_name = '탈퇴한 사용자' and role = 'pending' from profiles where id = '00000000-0000-0000-0000-00000000000b');
  assert (select author_name is null from revisions where id = (select max(id) from revisions));
end $$;
set local role anon;
select pg_temp.must_fail('select delete_account()', 'permission denied');
rollback;

do $$ begin
  assert not exists (
    select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace
      and has_function_privilege('anon', p.oid, 'execute')), 'anon can execute a function';
end $$;
-- ---------- 검토 상태 ----------
update profiles set is_blocked = false, role = 'editor';
update profiles set role = 'reviewer' where id in ('00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-0000000000d1');
insert into passages (work_slug, ref, seq, text) values ('w', '5', 5, 'x');
set role service_role;
select add_ai_draft('w', '5', 'AI5', '', 'm');
reset role;
create temp table five as select id as passage, current_revision_id as ai from passages where ref = '5';
grant select on five to authenticated, anon;

set role authenticated;
-- 검토자 병이 AI 초벌을 검토 완료로 표시
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000d1';
select set_reviewed(ai, true) from five;
do $$ begin assert (select reviewed_by is not null from revisions where id = (select ai from five)); end $$;
-- 누가 고치면 새 판은 검토 전이고, 옛 판은 더 이상 검토할 수 없다.
select save_translation(passage, '병의 고침', '', '', ai) from five;
select pg_temp.must_fail('select set_reviewed(ai, true) from five', 'conflict');
do $$ begin assert (select reviewed_at is null from revisions r join passages p on p.current_revision_id = r.id where p.ref = '5'); end $$;
select pg_temp.must_fail('select set_reviewed(current_revision_id, true) from passages where ref = ''5''', 'own_revision');
select pg_temp.must_fail('update revisions set reviewed_at = now()', 'permission denied');
-- 다른 검토자 을은 검토할 수 있다.
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select set_reviewed(current_revision_id, true) from passages where ref = '5';
-- 을이 덧고친 뒤 차단되면: 병의 판이 검토 상태까지 복원되어야 하는데, 검토자가 을이므로 검토는 풀린다.
select save_translation(id, '을의 훼손', '', '', current_revision_id) from passages where ref = '5';
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select rollback_user('00000000-0000-0000-0000-00000000000b', false);
do $$ begin
  assert (select r.body = '병의 고침' and r.reviewed_at is null and r.reviewed_by is null
            from passages p join revisions r on r.id = p.current_revision_id where p.ref = '5');
  assert not exists (select 1 from revisions where reviewed_by = '00000000-0000-0000-0000-00000000000b');
  assert (select role from list_members() where id = '00000000-0000-0000-0000-00000000000b') = 'pending';
  assert my_status() ->> 'admin' = 'true';
end $$;
select set_role('00000000-0000-0000-0000-0000000000d1', 'pending');
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000d1';
select pg_temp.must_fail('select set_reviewed(current_revision_id, true) from passages where ref = ''5''', 'reviewer_required');
select pg_temp.must_fail('select save_translation(id,''x'','''','''',current_revision_id) from passages where ref = ''5''', 'not_approved');
reset role;
-- 수정·검토를 한 적 없는 사람의 이름은 공개되지 않는다.
insert into profiles (id, display_name) values ('00000000-0000-0000-0000-00000000000c', '구경꾼');
set role anon;
do $$ begin
  assert not exists (select 1 from profiles where display_name = '구경꾼');
  assert exists (select 1 from profiles where display_name = '병');
end $$;
reset role;
-- ---------- 토론, 표기집, 진행률 ----------
update profiles set is_blocked = false;
update profiles set role = 'editor' where id in ('00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-0000000000d1');
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select add_comment(id, '을의 댓글') from passages where ref = '5';
select add_comment(id, '을의 댓글 2') from passages where ref = '5';
select pg_temp.must_fail('select add_comment(id, '' '') from passages where ref = ''5''', 'empty');
select pg_temp.must_fail('select add_comment(id, repeat(''x'', 2001)) from passages where ref = ''5''', 'too_long');
select pg_temp.must_fail('insert into comments (passage_id, author_id, body) select id, auth.uid(), ''x'' from passages limit 1', 'permission denied');
select pg_temp.must_fail('update comments set body = ''위조''', 'permission denied');
-- 편집자는 표기집을 고칠 수 없다.
select pg_temp.must_fail('select save_glossary(''lat'', ''Roma'', ''로마'', '''')', 'reviewer_required');
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000d1';
select pg_temp.must_fail('select hide_comment(min(id)) from comments', 'not_yours');
select add_comment(id, '병의 댓글') from passages where ref = '5';
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select hide_comment(min(id)) from comments;
do $$ begin assert (select count(*) from comments) = 2, 'hidden comment is not readable'; end $$;
reset role;
update profiles set role = 'reviewer' where id = '00000000-0000-0000-0000-00000000000b';
set role authenticated;
select save_glossary('lat', 'Roma', '로마', '');
select save_glossary('lat', 'Roma', '로마시', '고침');
do $$ begin assert (select korean from glossary where term = 'Roma') = '로마시'; end $$;
select pg_temp.must_fail('insert into glossary (lang, term, korean) values (''lat'', ''a'', ''b'')', 'permission denied');
select pg_temp.must_fail('select updated_by from glossary', 'permission denied');
select pg_temp.must_fail('select save_glossary(''eng'', ''a'', ''b'', '''')', 'check constraint');
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
do $$
declare done jsonb;
begin
  done := rollback_user('00000000-0000-0000-0000-00000000000b', false);
  assert done ->> 'comments' = '1' and done -> 'glossary' = '["Roma"]', done::text;
  assert (select count(*) from comments) = 1, 'blocked user comments are hidden';
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select pg_temp.must_fail('select add_comment(id, ''x'') from passages where ref = ''5''', 'blocked');
select pg_temp.must_fail('select delete_glossary(id) from glossary', 'reviewer_required');
reset role;
set role anon;
do $$ begin
  assert (select count(*) from comments) = 1;
  assert (select count(*) from glossary) = 1;
  assert (select total >= translated and translated >= edited from work_progress where slug = 'w');
  perform last_at, first_empty from work_progress where slug = 'w';
end $$;
select pg_temp.must_fail('select add_comment(1, ''x'')', 'permission denied');
reset role;
-- ---------- 주석, 번역안, 신고, 알림, 복원 ----------
update profiles set is_blocked = false, role = 'editor'
 where id in ('00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-0000000000d1');
delete from comments;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select add_comment(id, '주석', 'grammar', 'Smyth §1') from passages where ref = '5';
select add_comment(id, '새 번역안', 'proposal') from passages where ref = '5';
select pg_temp.must_fail('select add_comment(id, ''x'', ''evil'') from passages where ref = ''5''', 'check constraint');
select pg_temp.must_fail('select adopt_proposal(max(id), null) from comments', 'reviewer_required');
select report_line(id, '훼손 같아요') from passages where ref = '5';
select pg_temp.must_fail('select report_line(id, '' '') from passages where ref = ''5''', 'empty');
select pg_temp.must_fail('select * from reports', 'permission denied');
select pg_temp.must_fail('select * from list_reports()', 'admin_required');
select pg_temp.must_fail('select restore_history(''w'', ''5'', ''[]'', null, ''[]'')', 'permission denied');
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
do $$
declare target passages%rowtype; proposal bigint; rev bigint;
begin
  select * into target from passages where ref = '5';
  select id into proposal from comments where kind = 'proposal';
  begin
    perform adopt_proposal(proposal, -1);
    assert false, 'stale base must fail';
  exception when raise_exception then assert sqlerrm = 'conflict', sqlerrm; end;
  rev := adopt_proposal(proposal, target.current_revision_id);
  assert (select body = '새 번역안' and author_id = '00000000-0000-0000-0000-00000000000b' from revisions where id = rev);
  assert (select count(*) from list_reports()) = 1;
  perform resolve_report(id) from list_reports();
  assert (select count(*) from list_reports()) = 0;
end $$;
select add_comment(id, '관리자 댓글') from passages where ref = '5';
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
do $$ begin
  assert exists (select 1 from my_activity() where body = '관리자 댓글'), 'comment on my line';
  assert exists (select 1 from my_activity() where kind = 'adopted'), 'adopted proposal is announced';
  assert not exists (select 1 from my_activity() where body = '주석'), 'own events are excluded';
end $$;
reset role;
set role anon;
select pg_temp.must_fail('select * from my_activity()', 'permission denied');
select pg_temp.must_fail('select * from reports', 'permission denied');
reset role;
update passages set current_revision_id = null where ref = '5';
set role service_role;
do $$ begin
  assert not restore_history('w', '5', '[{"id":1,"body":"덮어쓰기"}]', 1, '[]'), 'existing history is kept';
end $$;
reset role;

-- ---------- 읽을거리 ----------
update profiles set is_blocked = false, role = 'editor' where id = '00000000-0000-0000-0000-00000000000b';
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select add_resource('w', 'translation', '', '새 번역', '옮긴이', '출판사', '2024', '978-89-5733-668-7', '', '');
select add_resource('w', 'further', '', '논문', '', '', '', '', '', 'https://example.org/a');
select pg_temp.must_fail('select add_resource(''w'',''further'','''',''x'','''','''','''','''','''',''javascript:alert(1)'')', 'check constraint');
select pg_temp.must_fail('select add_resource(''w'',''further'','''',''논문'','''','''','''','''','''','''')', 'duplicate');
select pg_temp.must_fail('select require_editor()', 'permission denied');
select pg_temp.must_fail('insert into resources (work_slug, kind, title) values (''w'', ''further'', ''x'')', 'permission denied');
select add_resource_comment(id, '좋은 번역') from resources where title = '새 번역';
do $$ begin
  assert (select isbn = '9788957336687' from resources where title = '새 번역'), 'isbn is normalised';
  assert (select grp = '기타' from resources where title = '논문');
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select add_resource_comment(id, '관리자 의견') from resources where title = '새 번역';
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
do $$ begin
  assert exists (select 1 from my_activity() where kind = 'resource' and body = '관리자 의견' and ref = ''), 'reading comment is announced';
  assert not exists (select 1 from my_activity() where body = '좋은 번역'), 'own comment is not';
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
do $$
declare done jsonb;
begin
  done := rollback_user('00000000-0000-0000-0000-00000000000b', false);
  assert done ->> 'resources' = '2', done::text;
  assert not exists (select 1 from resources) and not exists (select 1 from resource_comments where author_id = '00000000-0000-0000-0000-00000000000b'), 'hidden after rollback';
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select pg_temp.must_fail('select add_resource_comment(1, ''x'')', 'blocked');
reset role;
set role anon;
select pg_temp.must_fail('select add_resource_comment(1, ''x'')', 'permission denied');
reset role;

-- 탈퇴: 계정을 지워도 프로필(이름만 바꾼)과 이력은 남는다.
update profiles set display_name = '탈퇴한 사용자' where id = '00000000-0000-0000-0000-00000000000b';
delete from auth.identities where user_id = '00000000-0000-0000-0000-00000000000b';
delete from auth.users where id = '00000000-0000-0000-0000-00000000000b';

-- 화면 배치: 관리자만 저장하고 누구나 읽는다.
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
do $$ begin
  begin perform save_layout('{}'); raise exception 'not blocked';
  exception when others then assert sqlerrm = 'admin_required', sqlerrm; end;
  begin insert into layout (config) values ('{}'); raise exception 'not blocked';
  exception when insufficient_privilege then null; end;
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select save_layout('{"title":"처음"}');
select save_layout('{"title":"새 제목"}');
do $$ begin
  begin perform save_layout('[]'); raise exception 'not blocked';
  exception when check_violation then null; end;
  begin perform save_layout(jsonb_build_object('x', repeat('a', 5000))); raise exception 'not blocked';
  exception when check_violation then null; end;
end $$;
set role anon;
do $$ begin assert (select config ->> 'title' from layout) = '새 제목'; end $$;
reset role;

-- ---------- 이력 전체 복원과 계정 연결 ----------
insert into passages (work_slug, ref, seq, text) values ('w', 'r1', 90, 'x');
set role service_role;
do $$ begin
  assert restore_history('w', 'r1',
    '[{"id":902,"parent_id":901,"body":"둘째","author":"옛사람","author_id":"11111111-1111-1111-1111-111111111111","reviewer":"옛검토","reviewed_at":"2025-01-02T00:00:00Z","created_at":"2025-01-01T00:00:00Z"},
      {"id":901,"body":"초벌","is_ai":true,"ai_model":"m"}]', 902,
    '[{"kind":"grammar","body":"옛 주석","author":"옛사람","author_id":"11111111-1111-1111-1111-111111111111"}]');
end $$;
reset role;
do $$ begin
  assert (select r.body = '둘째' and r.author_name = '옛사람' and r.reviewer_name = '옛검토' and r.reviewed_at is not null
            and q.body = '초벌' and q.is_ai and r.created_at = '2025-01-01T00:00:00Z'
          from passages p join revisions r on r.id = p.current_revision_id join revisions q on q.id = r.parent_id
          where p.ref = 'r1'), 'history, parent links and review mark survive';
end $$;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
select pg_temp.must_fail('select link_restored(''11111111-1111-1111-1111-111111111111'', auth.uid())', 'admin_required');
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
do $$ begin
  assert (select items from restored_authors() where name = '옛사람') = 2;
  perform link_restored('11111111-1111-1111-1111-111111111111', auth.uid());
  assert not exists (select 1 from restored_authors());
  assert exists (select 1 from my_lines() where ref = 'r1' and state = 'done'), 'linked work shows up as mine';
end $$;

-- ---------- 목차, 책갈피, 알림 숫자, 작품 요청 ----------
select save_section('w', 'r1', '서론');
select save_section('w', 'r1', '고친 서론');
select pg_temp.must_fail('select save_section(''w'', ''없는줄'', ''x'')', 'no_passage');
select set_bookmark(id, true, '내 메모') from passages where ref = 'r1';
do $$ begin
  assert (select title from sections) = '고친 서론' and (select memo from bookmarks) = '내 메모';
  assert (badges() ->> 'pending')::int >= 0 and badges() ? 'reports';
end $$;
select add_work_request('new-work', 'OpenGreekAndLatin/First1KGreek', 'urn:cts:greekLit:tlg0627.tlg013.1st1K-grc1', 'grc', 'a', '가', 't', '제');
select pg_temp.must_fail('select add_work_request(''x'', ''evil/repo'', ''urn:cts:greekLit:a.b.c'', ''grc'', ''a'', ''a'', ''a'', ''a'')', 'check');
select pg_temp.must_fail('select add_work_request(''x'', ''PerseusDL/canonical-greekLit'', ''urn:cts:greekLit:../../x.b.c'', ''grc'', ''a'', ''a'', ''a'', ''a'')', 'check');
select pg_temp.must_fail('select add_work_request(''../x'', ''PerseusDL/canonical-greekLit'', ''urn:cts:greekLit:a.b.c'', ''grc'', ''a'', ''a'', ''a'', ''a'')', 'check');
select pg_temp.must_fail('select add_work_request(''new-work'', ''PerseusDL/canonical-greekLit'', ''urn:cts:greekLit:a.b.c'', ''grc'', ''a'', ''a'', ''a'', ''a'')', 'duplicate');
select pg_temp.must_fail('select * from work_requests', 'permission denied');
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
do $$ begin
  assert not exists (select 1 from bookmarks), 'other people cannot read bookmarks';
  assert badges() = '{"pending":0,"reports":0,"review":0}';
end $$;
select pg_temp.must_fail('select save_section(''w'', ''r1'', ''x'')', 'reviewer_required');
select pg_temp.must_fail('select * from list_work_requests()', 'admin_required');
set role anon;
select pg_temp.must_fail('select * from bookmarks', 'permission denied');
reset role;

-- 작품 개요·표지와 역할. 아래의 확인은 모두 되돌린다.
begin;
update profiles set role = 'editor', is_admin = false, is_blocked = false, auto_promote = true;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select pg_temp.must_fail('select save_work_about(''w'', ''x'')', 'admin_required');
select pg_temp.must_fail('select save_work_cover(''w'', '''')', 'admin_required');
select pg_temp.must_fail('select set_admin(''00000000-0000-0000-0000-00000000000b'', true)', 'admin_required');
select pg_temp.must_fail('select save_promotion(1)', 'admin_required');
select pg_temp.must_fail('select auto_promote(''00000000-0000-0000-0000-00000000000a'')', 'permission denied');
select pg_temp.must_fail('update work_info set about = ''x''', 'permission denied');
reset role;
update profiles set is_admin = true where id = '00000000-0000-0000-0000-00000000000a';
set local role authenticated;
select save_work_about('w', ' 개요 ');
select save_work_cover('w', 'data:image/jpeg;base64,AAAA');
select pg_temp.must_fail('select save_work_cover(''w'', ''data:image/svg+xml;base64,AAAA'')', 'check');
select pg_temp.must_fail('select save_work_cover(''w'', ''https://example.com/a.jpg'')', 'check');
select pg_temp.must_fail('select save_work_about(''없는작품'', ''x'')', 'no_work');
select pg_temp.must_fail('select set_admin(''00000000-0000-0000-0000-00000000000a'', false)', 'own_admin');
select set_admin('00000000-0000-0000-0000-00000000000b', true);
select set_admin('00000000-0000-0000-0000-00000000000b', false);
reset role;
do $$ begin
  assert (select about = '개요' and cover like 'data:image/jpeg%' from work_info where slug = 'w');
end $$;
-- 승격: B가 쓴 판을 A가 검토해 기준(1줄)을 넘으면 검토자가 된다.
update revisions set reviewed_at = null, reviewed_by = null;  -- 앞 시험의 검토 표시를 지운다
update revisions set is_ai = false, author_id = '00000000-0000-0000-0000-00000000000b', reviewed_at = null, reviewed_by = null
 where id = (select current_revision_id from passages where ref = '1' and work_slug = 'w');
set local role authenticated;
do $$ begin assert save_promotion(1) = 0 and get_promotion() = 1; end $$;
select set_reviewed((select current_revision_id from passages where ref = '1' and work_slug = 'w'), true);
reset role;
do $$ begin
  assert (select role from profiles where id = '00000000-0000-0000-0000-00000000000b') = 'reviewer', 'promotion';
  assert (select lines from work_contributors where slug = 'w' and name <> '갑' limit 1) >= 1;
end $$;
-- 관리자가 내리면 다시 올리지 않는다.
set local role authenticated;
select set_role('00000000-0000-0000-0000-00000000000b', 'editor');
do $$ begin assert save_promotion(1) = 0; end $$;
reset role;
do $$ begin assert (select role from profiles where id = '00000000-0000-0000-0000-00000000000b') = 'editor'; end $$;
set local role anon;
do $$ begin
  assert (select count(*) from work_info) = 1 and (select count(*) from work_contributors) >= 1;
end $$;
select pg_temp.must_fail('select * from settings', 'permission denied');
rollback;

-- 줄 나누기·합치기
begin;
insert into works values ('ln','urn:ln','grc','a','a','t','t','u','l');
insert into passages (work_slug, ref, seq, text) values ('ln','1a#1',1,'alpha beta'), ('ln','1a#2',2,'gamma'), ('ln','1a#3',3,'delta');
select add_ai_draft('ln','1a#1','하나','','m'), add_ai_draft('ln','1a#2','둘','','m');
update profiles set role = 'editor', is_admin = false, is_blocked = false where id = '00000000-0000-0000-0000-00000000000b';
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select pg_temp.must_fail($q$select split_line((select id from passages where work_slug='ln' and ref='1a#1'), 'alpha')$q$, 'reviewer_required');
reset role;
update profiles set role = 'reviewer' where id = '00000000-0000-0000-0000-00000000000b';
set local role authenticated;
select pg_temp.must_fail($q$select split_line((select id from passages where work_slug='ln' and ref='1a#1'), 'alpha beta')$q$, 'bad_split');
select pg_temp.must_fail($q$select split_line((select id from passages where work_slug='ln' and ref='1a#1'), 'beta')$q$, 'bad_split');
do $$ begin
  assert split_line((select id from passages where work_slug='ln' and ref='1a#1'), 'alpha ') = '1a#1+1';
  assert (select string_agg(ref || ':' || text || ':' || seq, ',' order by seq) from passages where work_slug='ln')
         = '1a#1:alpha:1,1a#1+1:beta:2,1a#2:gamma:3,1a#3:delta:4';
  assert (select lines_edited from works where slug='ln');
end $$;
select merge_line((select id from passages where work_slug='ln' and ref='1a#1+1'));
select merge_line((select id from passages where work_slug='ln' and ref='1a#1'));
do $$ begin
  assert (select string_agg(ref || ':' || text || ':' || seq, ',' order by seq) from passages where work_slug='ln')
         = '1a#1:alpha beta gamma:1,1a#3:delta:2', 'retired lines are hidden';
  assert (select r.body from passages p join revisions r on r.id = p.current_revision_id where p.work_slug='ln' and p.ref='1a#1') = '하나 둘';
  assert (select total from work_progress where slug='ln') = 2;
  assert (select string_agg(action || ':' || ref || ':' || other_ref, ',') from list_line_edits('ln'))
         = 'merge:1a#1:1a#1+1,merge:1a#1:1a#2,split:1a#1:1a#1+1';
end $$;
select pg_temp.must_fail('select * from line_edits', 'permission denied');
set local role anon;
do $$ begin
  assert (select string_agg(ref || '>' || merged_into, ',' order by ref) from moved_lines where slug='ln')
         = '1a#1+1>1a#1,1a#2>1a#1', 'old refs point at the surviving line';
end $$;
set local role authenticated;
select pg_temp.must_fail($q$select merge_line((select id from passages where work_slug='ln' and ref='1a#3'))$q$, 'no_next');
reset role;
set local role service_role;
do $$ begin
  assert (select count(*) from passages where work_slug='ln' and retired) = 2;
  assert not add_ai_draft('ln','1a#2','되살리기','','m'), 'no draft on a retired line';
end $$;
reset role;
rollback;

do $$ begin
  assert not exists (
    select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace
      and has_function_privilege('anon', p.oid, 'execute')), 'anon can execute a function';
end $$;
\echo SCHEMA TESTS PASSED

-- 뺀 작품: 달린 것이 없으면 지워지고, 번역이 있으면 남는다.
insert into works values ('anonymus-londinensis-iatrica','urn:i','grc','a','a','t','t','u','l'),
  ('anonymus-londinensis-fragmenta','urn:f','grc','a','a','t','t','u','l');
insert into passages (work_slug, ref, seq, text) values
  ('anonymus-londinensis-iatrica','1',1,'x'), ('anonymus-londinensis-fragmenta','1',1,'x');
select add_ai_draft('anonymus-londinensis-fragmenta','1','초벌','','m');
\i supabase/schema.sql
do $$ begin
  assert not exists (select 1 from works where slug = 'anonymus-londinensis-iatrica'), 'untouched removed work';
  assert exists (select 1 from works where slug = 'anonymus-londinensis-fragmenta'), 'translated work stays';
end $$;

-- 진행률 저장: 뷰와 같은 값을 내고, 번역이 늘면 다시 센다.
do $$ begin
  perform public.refresh_work_stats(100000);
  assert not exists ((select slug, total, translated, edited, reviewed, last_at, first_empty from work_progress)
    except (select slug, total, translated, edited, reviewed, last_at, first_empty from work_progress_all())), 'stats match view';
end $$;
insert into works values ('stats','urn:s','grc','s','s','t','t','u','l');
insert into passages (work_slug, ref, seq, text) values ('stats','1',1,'α'), ('stats','2',2,'β');
do $$ begin assert (select total = 2 and translated = 0 from work_progress_all() where slug = 'stats'), 'new work'; end $$;
select add_ai_draft('stats','1','초벌','','m');
do $$ begin assert (select translated = 1 and first_empty = '2' from work_progress_all() where slug = 'stats'), 'after draft'; end $$;
update passages set retired = true where work_slug = 'stats' and ref = '2';
do $$ begin assert (select total = 1 from work_progress_all() where slug = 'stats'), 'retired line'; end $$;

-- 작품 정리: 관리자만. 익명은 읽기만.
set role anon;
select pg_temp.must_fail($$select save_work_meta('stats','x','{}')$$, 'permission denied');
select pg_temp.must_fail($$select set_author_order('{t}')$$, 'permission denied');
select pg_temp.must_fail($$select work_progress_all()$$, 'permission denied');
select count(*) from work_stats;
select count(*) from author_info;
reset role;
set role authenticated;
select pg_temp.must_fail($$select save_work_meta('stats','x','{}')$$, 'admin_required');
select pg_temp.must_fail($$select save_author_name('t','x')$$, 'admin_required');
select pg_temp.must_fail($$select set_work_order('{stats}')$$, 'admin_required');
reset role;
