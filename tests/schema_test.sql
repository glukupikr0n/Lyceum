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
  ('00000000-0000-0000-0000-00000000000a', '{"full_name":"갑"}'),
  ('00000000-0000-0000-0000-00000000000b', '{"name":"을"}');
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
select save_translation(1, '갑의 수정', '', '어미 수정', 1);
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
\echo SCHEMA TESTS PASSED
