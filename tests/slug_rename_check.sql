do $$ begin
  assert not exists (select 1 from public.works where slug = 'apology'), 'old work remains';
  assert (select work_slug from public.passages where ref = '17a') = 'plato-apologia-socratis';
  assert (select slug from public.work_info where about = '개요') = 'plato-apologia-socratis';
end $$;
delete from public.work_info where slug = 'plato-apologia-socratis';
delete from public.passages where work_slug = 'plato-apologia-socratis';
delete from public.works where slug = 'plato-apologia-socratis';
-- 뒤의 권한 테스트는 첫 줄의 id가 1이라고 가정한다.
alter table public.passages alter column id restart with 1;
