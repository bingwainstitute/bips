-- =====================================================================
-- BIPS Student Portal: registration numbers + student logins
-- Run this ONCE in Supabase -> SQL Editor (safe to run again).
-- Students are created only by the server when an application is Approved.
-- =====================================================================

-- one counter row per year -> BIPS2026 + 0001, 0002, ...
create table if not exists public.reg_counters (
  year int primary key,
  last_no int not null default 0
);

create table if not exists public.students (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null unique references public.applications(id) on delete cascade,
  reg_no text not null unique,
  created_at timestamptz default now()
);

-- password hashes live in their own table that no browser can read
create table if not exists public.student_credentials (
  student_id uuid primary key references public.students(id) on delete cascade,
  password_hash text not null,
  password_changed boolean not null default false,
  updated_at timestamptz default now()
);

alter table public.reg_counters enable row level security;
alter table public.students enable row level security;
alter table public.student_credentials enable row level security;

drop policy if exists "students_admin_read" on public.students;
create policy "students_admin_read" on public.students for select using (public.is_admin());

revoke all on public.reg_counters from anon, authenticated;
revoke all on public.student_credentials from anon, authenticated;
revoke insert, update, delete on public.students from anon, authenticated;

-- atomic, gap-free next registration number, e.g. BIPS20260001
create or replace function public.next_reg_no(p_year int) returns text
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  insert into public.reg_counters (year, last_no) values (p_year, 1)
  on conflict (year) do update set last_no = public.reg_counters.last_no + 1
  returning last_no into n;
  return 'BIPS' || p_year::text || lpad(n::text, 4, '0');
end $$;
revoke all on function public.next_reg_no(int) from public, anon, authenticated;
grant execute on function public.next_reg_no(int) to service_role;
