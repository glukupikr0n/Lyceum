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
insert into works values ('w','urn:x','lat','a','a','t','t','u','l');
insert into passages (work_slug, ref, seq, text) values ('w','1',1,'Gallia est');

set role service_role;
do $$ begin
  assert add_ai_draft('w','1','초벌','','m');
  assert not add_ai_draft('w','1','덮어쓰기','','m'), 'draft must not overwrite';
end $$;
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
select save_translation(1, '갑의 수정', '', '어미 수정', 1);
select pg_temp.must_fail('select is_admin from profiles', 'permission denied');
select pg_temp.must_fail('select save_translation(1,''늦은 수정'','''','''',1)', 'conflict');
select pg_temp.must_fail('select save_translation(1,''  '','''','''',2)', 'empty');
select pg_temp.must_fail('update revisions set body = ''위조''', 'permission denied');
select pg_temp.must_fail('delete from revisions', 'permission denied');
select pg_temp.must_fail('update profiles set is_admin = true', 'permission denied');
select pg_temp.must_fail('select add_ai_draft(''w'',''1'',''x'','''',''m'')', 'permission denied');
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
  for i in 1..29 loop base := save_translation(1, 'v' || i, '', '', base); end loop;
  begin
    perform save_translation(1, 'over', '', '', base);
    assert false, 'rate limit missing';
  exception when raise_exception then assert sqlerrm = 'rate_limited', sqlerrm;
  end;
end $$;
reset role;
-- 전체 롤백: 갑(a)=관리자, 을(b)=차단 해제 후 훼손자, 병(d)=선량한 사용자
update profiles set is_blocked = false;
insert into auth.users values ('00000000-0000-0000-0000-00000000000d', '{}');
insert into auth.identities values ('00000000-0000-0000-0000-00000000000d', 'google', '{"name":"병"}');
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
select pg_temp.must_fail('select list_blocked()', 'admin_required');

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
  assert (select count(*) from list_blocked()) = 0, 'dry run must not block';
  done := rollback_user(bad, false);
  assert done = preview, done::text;
  assert done ->> 'restored' = '1' and done ->> 'cleared' = '1', done::text;
  assert done -> 'review' = '[{"ref":"4","seq":4,"work":"w"}]', done::text;
  assert (select r.body from passages p join revisions r on r.id = p.current_revision_id where p.ref = '2') = 'AI2';
  assert (select current_revision_id from passages where ref = '3') is null;
  assert (select r.body from passages p join revisions r on r.id = p.current_revision_id where p.ref = '4') = '병의 수정';
  assert (select count(*) from revisions) = total + 1, 'history is kept';
  assert (select count(*) from list_blocked()) = 1;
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
do $$ begin
  assert not exists (
    select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace
      and has_function_privilege('anon', p.oid, 'execute')), 'anon can execute a function';
end $$;
\echo SCHEMA TESTS PASSED
