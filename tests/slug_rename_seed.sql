-- 옛 slug로 들어 있던 작품이 schema.sql을 다시 적용하면 새 slug로 옮겨지는지 확인하기 위한 자료.
insert into public.works values ('apology', 'u', 'grc', 'a', 'a', 't', 't', 's', 'l');
insert into public.passages (work_slug, ref, seq, text) values ('apology', '17a', 1, 'x');
insert into public.work_info (slug, about) values ('apology', '개요');
