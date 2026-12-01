-- =====================================================================
-- 교회 헌금 회계 프로그램 - Supabase(PostgreSQL) 스키마
-- Supabase 대시보드 > SQL Editor 에 통째로 붙여넣고 실행하세요.
-- 여러 번 실행해도 안전하도록 IF NOT EXISTS / OR REPLACE 를 사용합니다.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. 사용자 역할
--   admin   : 사용자·권한 관리, 모든 기능
--   clerk   : 헌금 업로드·수정 (집계부)
--   viewer  : 임원 (대시보드·보고서·헌금번호 조회)
--   pending : 가입 직후 기본값. 관리자가 역할을 줄 때까지 아무것도 못 봄
-- ---------------------------------------------------------------------
create table if not exists public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  email       text not null,
  display_name text,
  role        text not null default 'pending'
              check (role in ('admin','clerk','viewer','pending')),
  created_at  timestamptz not null default now()
);

alter table public.profiles add column if not exists affiliation text;  -- 소속 (사용자 권한 화면에서 관리자가 입력)

-- 이전 버전의 '재정(finance)' 역할 정리: 승인 대기로 돌리고 허용 역할을 다시 정의
update public.profiles set role = 'pending' where role not in ('admin','clerk','viewer','pending');
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in ('admin','clerk','viewer','pending'));

-- 새 계정이 생기면 자동으로 profiles 행을 만든다 (역할은 pending)
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email) values (new.id, new.email)
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 관리자가 아닌 사용자는 본인 역할·이메일을 바꿀 수 없다 (SQL Editor 처럼 로그인 없이 실행하는 경우는 허용)
create or replace function public.profiles_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null
     and coalesce((select role from public.profiles where id = auth.uid()), 'pending') <> 'admin'
     and (new.role is distinct from old.role or new.email is distinct from old.email or new.id is distinct from old.id) then
    raise exception '역할과 이메일은 관리자만 바꿀 수 있습니다.';
  end if;
  return new;
end $$;
drop trigger if exists profiles_guard on public.profiles;
create trigger profiles_guard before update on public.profiles
  for each row execute function public.profiles_guard();

-- 현재 로그인한 사용자의 역할 (RLS 정책에서 사용)
create or replace function public.my_role()
returns text language sql stable security definer set search_path = public as $$
  select coalesce((select role from public.profiles where id = auth.uid()), 'pending');
$$;

create or replace function public.has_role(variadic roles text[])
returns boolean language sql stable security definer set search_path = public as $$
  select public.my_role() = any(roles);
$$;

-- ---------------------------------------------------------------------
-- 2. 헌금 항목 (관리 화면에서 이름 변경 가능)
--   grp: general(일반재정) / other(그 외)
--   campaign: 목표·작정 관리 대상(건축, 수양관)이면 키를 넣는다
-- ---------------------------------------------------------------------
create table if not exists public.categories (
  id          serial primary key,
  code        text unique not null,
  name        text not null,
  grp         text not null check (grp in ('general','other')),
  sort_order  int  not null default 0,
  aliases     text[] not null default '{}',  -- 업로드 파일의 다른 표기 (예: '집회헌금')
  active      boolean not null default true
);

insert into public.categories (code, name, grp, sort_order, aliases) values
  ('tithe',        '십일조',                 'general', 10, '{}'),
  ('thanks',       '감사헌금',               'general', 20, '{}'),
  ('revival',      '집회헌금',               'general', 30, '{전도집회헌금}'),
  ('etc',          '기타헌금',               'general', 40, '{기타헌금(서적부)}'),
  ('mission',      '선교헌금(총회)',         'other',   50, '{선교회비(총회),선교회비,선교헌금}'),
  ('partner',      '해외선교헌금(후원교회)', 'other',   60, '{후원교회(광주수완),해외선교헌금,후원교회}'),
  ('school',       '교회학교후원',           'other',   70, '{교회학교 후원회비,교회학교후원회비}'),
  ('sunday',       '주일헌금',               'other',   80, '{}'),
  ('building',     '건축헌금',               'other',   90, '{}'),
  ('retreat',      '수양관건축헌금',         'other',  100, '{수양관 건축헌금,수양관}')
on conflict (code) do nothing;

-- 헌금 프로그램 엑셀(일자별 개인별 헌금집계)의 열 이름을 별칭으로 추가 (재실행해도 중복되지 않음)
update public.categories c set aliases = (select array(select distinct unnest(c.aliases || v.extra)))
from (values
  ('partner', '{후원교회헌금}'::text[]),
  ('school',  '{후원회비}'::text[]),
  ('retreat', '{기타}'::text[])   -- 11/29 오프라인 '기타' 330,000 = 사진의 수양관건축헌금 현금. 사용자 확인 필요
) as v(code, extra)
where c.code = v.code;

-- ---------------------------------------------------------------------
-- 3. 성도 / 헌금번호
-- ---------------------------------------------------------------------
create table if not exists public.members (
  id          serial primary key,
  offering_no int unique,                  -- 헌금번호 (없을 수 있음)
  name        text not null,
  gender      text check (gender in ('M','F')),   -- 안내문자 호칭(형제님/자매님)
  phone       text,
  note        text,
  updated_at  timestamptz not null default now()
);
create index if not exists members_name_idx on public.members (name);
-- 헌금번호 기장파일의 부가 정보
alter table public.members add column if not exists zone text;        -- 구역
alter table public.members add column if not exists affiliation text; -- 소속 (어머니회, 청년회 등)

-- ---------------------------------------------------------------------
-- 3-1. 성도주소록 (이름·전화번호). 전화번호는 개인정보라 관리자·집계부만 본다.
--   offering_no: 헌금번호 명단과 이름(+소속)으로 맞춘 번호. 못 맞췄으면 비어 있다.
--   데이터는 PC 폴더의 directory_insert.sql 로 넣는다 (GitHub 에 올리지 않음)
-- ---------------------------------------------------------------------
create table if not exists public.directory (
  id          serial primary key,
  name        text not null,
  birth_year  int,
  phone       text,
  affiliation text,
  offering_no int,
  source      text,           -- 예: '2026 성도주소록'
  updated_at  timestamptz not null default now()
);
create index if not exists directory_name_idx on public.directory (name);
create index if not exists directory_no_idx on public.directory (offering_no);

-- ---------------------------------------------------------------------
-- 4. 업로드 묶음 (파일 1개 = 1행)
-- ---------------------------------------------------------------------
create table if not exists public.uploads (
  id           serial primary key,
  kind         text not null check (kind in ('online','cash','members','expense')),
  file_name    text,
  period_start date,
  period_end   date,
  row_count    int,
  skipped_out_of_period int default 0,
  skipped_duplicate     int default 0,
  uploaded_by  uuid references auth.users(id) default auth.uid(),
  uploaded_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- 5. 헌금 내역 (성도 1명 × 항목 1개 = 1행)
--   week_date : 집계 기준 주일 (보고서의 '일자')
--   tx_date   : 실제 입금/수납 일자
--   dedupe_key: 같은 거래가 다음 주 파일에 또 들어와도 중복 저장되지 않게 하는 키
-- ---------------------------------------------------------------------
create table if not exists public.offerings (
  id           bigserial primary key,
  week_date    date not null,
  tx_date      date,
  channel      text not null check (channel in ('online','cash')),
  category_id  int  not null references public.categories(id),
  member_id    int  references public.members(id),
  offering_no  int,
  donor_name   text,                -- 파일에 적힌 이름 그대로
  number_written boolean not null default true, -- 입금자가 헌금번호를 적었는지 (안내문자 대상)
  amount       bigint not null check (amount >= 0),
  memo         text,
  upload_id    int references public.uploads(id) on delete set null,
  dedupe_key   text unique,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists offerings_week_idx on public.offerings (week_date);
create index if not exists offerings_member_idx on public.offerings (member_id);

-- 주별 합계 (대시보드·보고서용). 상세 행 수천 건 대신 주×항목×구분 합계만 내려받는다.
-- 임원은 성도별 헌금 내역(offerings)은 못 보지만 이 합계는 본다: 뷰 소유자 권한으로 읽고, 역할은 where 에서 검사
drop view if exists public.offering_week_sums;
create view public.offering_week_sums as
  select week_date, category_id, channel, sum(amount)::bigint as amount, count(*)::int as row_count
  from public.offerings
  where public.has_role('admin','clerk','viewer')
  group by week_date, category_id, channel;

-- 참여인원 계산용: 이름·번호·금액 없이 (항목, 사람 식별값의 해시, 헌금일자)만 돌려준다
create or replace function public.week_participant_keys(p_week date)
returns table (category_id int, k text, d date)
language sql stable security definer set search_path = public as $$
  select distinct o.category_id,
         md5(coalesce('m' || o.member_id, 'n' || o.offering_no, 'x' || trim(o.donor_name))),
         coalesce(o.tx_date, o.week_date)
  from public.offerings o
  where o.week_date = p_week
    and public.has_role('admin','clerk','viewer')
    and coalesce(o.member_id::text, o.offering_no::text, nullif(trim(o.donor_name), '')) is not null;
$$;

-- ---------------------------------------------------------------------
-- 6. 건축/수양관 목표·작정
-- ---------------------------------------------------------------------
create table if not exists public.campaigns (
  category_id  int primary key references public.categories(id),
  goal_amount  bigint,   -- 교회 전체 목표금액 (나중에 입력, 지금은 비움)
  pledge_amount bigint,  -- 작정 총액 (보고서 '작정액', 나중에 입력, 지금은 비움)
  start_year   int       -- 보고서 연도별 합계를 시작하는 해
);

-- 목표·작정 금액은 비워 두고 시작 연도만 지정 (2023년 합계에는 그 이전 누계가 포함됨)
insert into public.campaigns (category_id, start_year)
select id, case code when 'building' then 2023 else 2024 end
from public.categories where code in ('building','retreat')
on conflict (category_id) do nothing;

-- 성도별 작정 (선택 사항, 건축헌금용. 수양관은 개인별 작정 없음)
create table if not exists public.pledges (
  id          serial primary key,
  category_id int not null references public.categories(id),
  member_id   int not null references public.members(id),
  amount      bigint not null,
  unique (category_id, member_id)
);

-- ---------------------------------------------------------------------
-- 7. 과거 연도 이월 합계 (프로그램 도입 전 데이터)
--   상세 내역 없이 합계만 있는 연도를 입력
--   건축헌금 2023년 합계는 2022년 이전 누계까지 포함한 금액으로 입력 (확인됨)
--   category_id 가 null 이면 '전체 헌금' 합계
-- ---------------------------------------------------------------------
create table if not exists public.yearly_totals (
  id           serial primary key,
  category_id  int references public.categories(id),
  year         int not null,
  online_amount bigint,   -- 은행입금 (모르면 null)
  cash_amount   bigint,   -- 직접입금 (모르면 null)
  total_amount  bigint not null,
  unique nulls not distinct (category_id, year)
);
-- 기초값: 이 날짜(집계 주일)까지의 합계. 이 날짜 이전 주의 상세 내역은 연도 합계에 다시 더하지 않는다(이중 계산 방지)
alter table public.yearly_totals add column if not exists through_date date;
alter table public.yearly_totals add column if not exists note text;

-- ---------------------------------------------------------------------
-- 8. 지출 + 영수증 (4단계에서 화면 구현, 테이블은 미리 생성)
-- ---------------------------------------------------------------------
create table if not exists public.expenses (
  id            bigserial primary key,
  spent_on      date not null,
  account       text not null,      -- 지출 항목(계정)
  description   text,
  amount        bigint not null check (amount >= 0),
  receipt_path  text,               -- Storage 'receipts' 버킷 경로
  upload_id     int references public.uploads(id) on delete set null,
  created_by    uuid references auth.users(id) default auth.uid(),
  created_at    timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- 8-1. 헌금 정산: 현금 금종별 매수 (주일 × 항목 × 금종)
-- ---------------------------------------------------------------------
create table if not exists public.cash_counts (
  id            bigserial primary key,
  week_date     date not null,
  category_id   int  not null references public.categories(id),
  denomination  int  not null check (denomination in (50000,10000,5000,1000,500,100,50,10)),
  qty           int  not null check (qty >= 0),
  updated_by    uuid references auth.users(id) default auth.uid(),
  updated_at    timestamptz not null default now(),
  unique (week_date, category_id, denomination)
);

-- ---------------------------------------------------------------------
-- 8-2. 설정 (안내문자 문구 등, 모든 사용자가 같은 값을 씀)
-- ---------------------------------------------------------------------
create table if not exists public.app_settings (
  key         text primary key,
  value       text,
  updated_by  uuid references auth.users(id) default auth.uid(),
  updated_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- 9. 수정 이력 (누가, 언제, 무엇을 바꿨는지)
-- ---------------------------------------------------------------------
create table if not exists public.audit_log (
  id          bigserial primary key,
  table_name  text not null,
  row_id      text not null,
  action      text not null,
  old_data    jsonb,
  new_data    jsonb,
  changed_by  uuid default auth.uid(),
  changed_at  timestamptz not null default now()
);

create or replace function public.audit_trigger()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.audit_log (table_name, row_id, action, old_data, new_data)
  values (
    tg_table_name,
    -- id 열이 없는 표(campaigns: category_id, app_settings: key)도 있으므로 jsonb 로 꺼낸다
    coalesce((case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end) ->> 'id',
             (case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end) ->> 'category_id',
             (case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end) ->> 'key', ''),
    tg_op,
    case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end,
    case when tg_op in ('UPDATE','INSERT') then to_jsonb(new) end
  );
  return coalesce(new, old);
end $$;

do $$
declare t text;
begin
  foreach t in array array['offerings','members','categories','campaigns','pledges','yearly_totals','expenses','profiles',
                           'uploads','cash_counts','app_settings'] loop
    execute format('drop trigger if exists audit_%1$s on public.%1$s', t);
    execute format('drop trigger if exists audit_ins_%1$s on public.%1$s', t);
    -- 수정/삭제는 모두 기록
    execute format('create trigger audit_%1$s after update or delete on public.%1$s
                    for each row execute function public.audit_trigger()', t);
    -- 추가도 기록. 단 헌금 내역(offerings)과 금종 계수(cash_counts)는 한 번에 수백 줄이 들어가므로
    -- 줄마다 남기지 않고, 누가 언제 올렸는지는 uploads(업로드 기록)와 아래 집계 기록으로 남긴다
    if t not in ('offerings','cash_counts') then
      execute format('create trigger audit_ins_%1$s after insert on public.%1$s
                      for each row execute function public.audit_trigger()', t);
    end if;
  end loop;
end $$;

-- 금종 계수 저장은 한 주를 통째로 지우고 다시 넣으므로, 저장 1번 = 기록 1줄로 남긴다
create or replace function public.audit_cash_counts_stmt()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.audit_log (table_name, row_id, action, new_data)
  select 'cash_counts', coalesce(min(week_date)::text, ''), 'INSERT',
         jsonb_build_object('week_date', min(week_date), 'rows', count(*), 'amount', sum(denomination * qty))
  from new_rows;
  return null;
end $$;
drop trigger if exists audit_cash_counts_stmt on public.cash_counts;
create trigger audit_cash_counts_stmt after insert on public.cash_counts
  referencing new table as new_rows for each statement execute function public.audit_cash_counts_stmt();

-- ---------------------------------------------------------------------
-- 9-1. 조회 기록 (누가, 언제, 어떤 화면/내역을 봤는지)
--   화면에서 log_access() 를 불러 남긴다. 기록은 추가만 되고 누구도 고치거나 지울 수 없다.
-- ---------------------------------------------------------------------
create table if not exists public.access_log (
  id         bigserial primary key,
  user_id    uuid not null,
  screen     text not null,
  detail     text,
  viewed_at  timestamptz not null default now()
);
create index if not exists access_log_at_idx on public.access_log (viewed_at desc);

create or replace function public.log_access(p_screen text, p_detail text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return; end if;
  insert into public.access_log (user_id, screen, detail)
  values (auth.uid(), left(p_screen, 100), left(p_detail, 500));
end $$;

-- ---------------------------------------------------------------------
-- 10. 행 단위 보안 (RLS) - 권한 검사는 서버(DB)에서 강제됨
-- ---------------------------------------------------------------------
alter table public.profiles      enable row level security;
alter table public.categories    enable row level security;
alter table public.members       enable row level security;
alter table public.uploads       enable row level security;
alter table public.offerings     enable row level security;
alter table public.campaigns     enable row level security;
alter table public.pledges       enable row level security;
alter table public.yearly_totals enable row level security;
alter table public.expenses      enable row level security;
alter table public.audit_log     enable row level security;
alter table public.access_log    enable row level security;
alter table public.directory     enable row level security;
alter table public.cash_counts   enable row level security;
alter table public.app_settings  enable row level security;

-- 기존 정책 제거 후 재생성 (재실행 대비)
do $$
declare r record;
begin
  for r in select policyname, tablename from pg_policies where schemaname = 'public' loop
    execute format('drop policy if exists %I on public.%I', r.policyname, r.tablename);
  end loop;
end $$;

-- profiles: 본인 행은 읽기, 관리자는 전체 읽기/역할 변경
create policy profiles_self_read  on public.profiles for select using (id = auth.uid() or public.has_role('admin'));
create policy profiles_admin_upd  on public.profiles for update using (public.has_role('admin')) with check (public.has_role('admin'));
-- 마이페이지: 본인 행은 고칠 수 있다. 단 이름·소속만 (역할·이메일은 아래 트리거가 막음)
create policy profiles_self_upd   on public.profiles for update using (id = auth.uid()) with check (id = auth.uid());

-- 항목: 승인된 사용자 모두 읽기, 관리자/집계부만 수정
create policy categories_read  on public.categories for select using (public.has_role('admin','clerk','viewer'));
create policy categories_write on public.categories for all    using (public.has_role('admin','clerk')) with check (public.has_role('admin','clerk'));

-- 헌금 관련 (성도·헌금·업로드·목표·작정·이월): 조회는 admin/clerk/viewer, 수정은 admin/clerk
do $$
declare t text;
begin
  foreach t in array array['members','campaigns','pledges','yearly_totals','cash_counts'] loop
    execute format('create policy %1$s_read  on public.%1$s for select using (public.has_role(''admin'',''clerk'',''viewer''))', t);
    execute format('create policy %1$s_write on public.%1$s for all using (public.has_role(''admin'',''clerk'')) with check (public.has_role(''admin'',''clerk''))', t);
  end loop;
end $$;

-- 성도별 헌금 내역: 관리자·집계부만 (임원은 대시보드·보고서의 합계만 봄)
create policy offerings_read  on public.offerings for select using (public.has_role('admin','clerk'));
create policy offerings_write on public.offerings for all using (public.has_role('admin','clerk')) with check (public.has_role('admin','clerk'));

create policy uploads_read  on public.uploads for select using (public.has_role('admin','clerk'));

-- 성도주소록(전화번호): 관리자·집계부만
create policy directory_all on public.directory for all using (public.has_role('admin','clerk')) with check (public.has_role('admin','clerk'));
create policy uploads_write on public.uploads for all
  using (
    (kind in ('online','cash','members') and public.has_role('admin','clerk'))
    or (kind = 'expense' and public.has_role('admin','clerk')))
  with check (
    (kind in ('online','cash','members') and public.has_role('admin','clerk'))
    or (kind = 'expense' and public.has_role('admin','clerk')));

-- 지출: admin/clerk
create policy expenses_all on public.expenses for all using (public.has_role('admin','clerk')) with check (public.has_role('admin','clerk'));

create policy settings_read  on public.app_settings for select using (public.has_role('admin','clerk','viewer'));
create policy settings_write on public.app_settings for all using (public.has_role('admin','clerk')) with check (public.has_role('admin','clerk'));

-- 이력: 관리자만 조회 (쓰기는 트리거만)
create policy audit_read on public.audit_log for select using (public.has_role('admin'));
create policy access_read on public.access_log for select using (public.has_role('admin'));

-- ---------------------------------------------------------------------
-- 11. 영수증 이미지 저장소 (비공개 버킷)
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('receipts', 'receipts', false)
on conflict (id) do nothing;

drop policy if exists receipts_rw on storage.objects;
create policy receipts_rw on storage.objects for all
  using (bucket_id = 'receipts' and public.has_role('admin','clerk'))
  with check (bucket_id = 'receipts' and public.has_role('admin','clerk'));

-- ---------------------------------------------------------------------
-- 11-1. 테이블 사용 권한 (GRANT)
--   최근 Supabase 프로젝트는 새 테이블에 기본 권한을 주지 않아
--   "permission denied for table ..." 오류가 난다. 로그인한 사용자에게만 열고,
--   어떤 줄을 보고 고칠 수 있는지는 위의 RLS 정책이 역할별로 막는다.
--   로그인 안 한 사용자(anon)에게는 아무 테이블도 열지 않는다.
-- ---------------------------------------------------------------------
grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
-- 서버 함수(Edge Function invite-user)는 service_role 로 읽고 쓴다. 이 프로젝트는 표 권한이 자동으로 주어지지 않으므로 직접 준다
grant usage on schema public to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
grant execute on function public.my_role() to authenticated;
grant execute on function public.has_role(variadic text[]) to authenticated;
grant execute on function public.log_access(text, text) to authenticated;
grant execute on function public.week_participant_keys(date) to authenticated;
revoke execute on function public.week_participant_keys(date) from anon, public;
revoke all on public.offering_week_sums from anon;
revoke execute on function public.log_access(text, text) from anon, public;
-- 기록 표는 화면에서 직접 쓰거나 지울 수 없다 (트리거와 log_access 만 쓴다)
revoke insert, update, delete on public.audit_log, public.access_log from authenticated;
revoke all on all tables in schema public from anon;

-- ---------------------------------------------------------------------
-- 11-2. 기본값 채우기 (수정 기록 트리거가 준비된 뒤에 실행)
-- ---------------------------------------------------------------------
-- 건축헌금 작정액: 2026-11-29 보고서(남은 금액 767,784,459 + 2023~2026 합계 3,063,915,541 = 3,831,700,000, 진행비율 79.96%)
-- 비어 있을 때만 채운다 (나중에 바꾼 값은 다시 실행해도 덮어쓰지 않음)
update public.campaigns set pledge_amount = 3831700000
where pledge_amount is null and category_id = (select id from public.categories where code = 'building');

-- 과거 연도 합계 기초값: 2026-11-29 건축헌금내역 보고서(사진) 숫자. 2023년 건축은 그 이전 누계 포함.
--   2026년은 11/29 주까지 포함한다. 11/29 이전 주의 상세 내역을 올려도 연도 합계에는 더해지지 않고,
--   12/6 주부터 올리는 내역만 더해진다. 나중에 전체 데이터를 올려 기초값을 없애려면:
--     delete from public.yearly_totals where note = '2026-11-29 보고서 기초값';
insert into public.yearly_totals (category_id, year, online_amount, cash_amount, total_amount, through_date, note)
select c.id, v.year, v.online, v.cash, v.total, v.through::date, '2026-11-29 보고서 기초값'
from (values
  ('building', 2023, 1279835230::bigint, 230080700::bigint, 1509915930::bigint, '2023-12-31'),
  ('building', 2024,  553433794,  126744750,  680178544, '2024-12-31'),
  ('building', 2025,  457154939,   80433300,  537588239, '2025-12-31'),
  ('building', 2026,  264136528,   72096300,  336232828, '2026-11-29'),
  ('retreat',  2024,       null,       null,   63108412, '2024-12-31'),
  ('retreat',  2025,       null,       null,   60500000, '2025-12-31'),
  ('retreat',  2026,   18305966,   13850000,   32155966, '2026-11-29')
) as v(code, year, online, cash, total, through)
join public.categories c on c.code = v.code
on conflict (category_id, year) do nothing;

insert into public.yearly_totals (category_id, year, online_amount, cash_amount, total_amount, through_date, note)
values
  (null, 2023,  527190324,  228442580,  755632904, '2023-12-31', '2026-11-29 보고서 기초값'),
  (null, 2024, 1137311037,  462963190, 1600274227, '2024-12-31', '2026-11-29 보고서 기초값'),
  (null, 2025, 1058341206,  392226680, 1450567886, '2025-12-31', '2026-11-29 보고서 기초값'),
  (null, 2026,  839499555,  367014810, 1206514365, '2026-11-29', '2026-11-29 보고서 기초값')
on conflict (category_id, year) do nothing;

-- ---------------------------------------------------------------------
-- 12. 첫 관리자 지정
--   대시보드 > Authentication > Users 에서 본인 계정을 만든 뒤
--   아래 이메일을 바꿔서 이 한 줄만 따로 실행하세요.
-- ---------------------------------------------------------------------
-- update public.profiles set role = 'admin' where email = 'you@example.com';
