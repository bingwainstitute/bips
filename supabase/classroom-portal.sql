-- =====================================================================
-- BIPS: tutors, student files (timetable / fees / transcripts), class
-- announcements, tutor appraisals and online-class links.
-- Run ONCE in Supabase -> SQL Editor (safe to run again).
-- Needs schema.sql and student-portal.sql to have been run first.
-- =====================================================================

create table if not exists public.tutors (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  email text not null unique,
  phone text,
  active boolean not null default true,
  created_at timestamptz default now()
);

-- password hashes in a table no browser can read
create table if not exists public.tutor_credentials (
  tutor_id uuid primary key references public.tutors(id) on delete cascade,
  password_hash text not null,
  password_changed boolean not null default false,
  updated_at timestamptz default now()
);

-- a tutor's "classes" = the courses admin assigns to them
create table if not exists public.tutor_courses (
  tutor_id uuid not null references public.tutors(id) on delete cascade,
  course_id uuid not null references public.courses(id) on delete cascade,
  primary key (tutor_id, course_id)
);

-- files admin sends to students: timetable, fee structure, other documents, personal transcripts
create table if not exists public.student_resources (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('timetable','fees','document','transcript')),
  title text not null,
  note text,
  course_id uuid references public.courses(id) on delete set null,   -- empty = all students
  student_id uuid references public.students(id) on delete cascade,  -- transcripts only
  period text,                                                       -- transcripts only, e.g. 'End of course 2027'
  file_path text,
  file_name text,
  created_at timestamptz default now()
);

-- notices to a class (course). Written by admin or by a tutor.
create table if not exists public.class_announcements (
  id uuid primary key default gen_random_uuid(),
  course_id uuid references public.courses(id) on delete cascade,   -- empty = all students
  author_type text not null check (author_type in ('admin','tutor')),
  tutor_id uuid references public.tutors(id) on delete set null,
  author_name text not null,
  title text not null,
  body text,
  link text,
  created_at timestamptz default now()
);

-- student ratings of tutors (1 lowest ... 5 highest); needed before a transcript can be downloaded
create table if not exists public.tutor_appraisals (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete cascade,
  tutor_id uuid not null references public.tutors(id) on delete cascade,
  period text not null,
  rating int not null check (rating between 1 and 5),
  comment text,
  created_at timestamptz default now(),
  unique (student_id, tutor_id, period)
);

-- online class links (valid 3 hours)
create table if not exists public.class_rooms (
  id text primary key,
  tutor_id uuid not null references public.tutors(id) on delete cascade,
  course_id uuid references public.courses(id) on delete set null,
  title text not null,
  mode text not null check (mode in ('video','audio','text')),
  created_at timestamptz default now(),
  expires_at timestamptz not null,
  ended_at timestamptz
);
alter table public.class_rooms add column if not exists course_ids uuid[];

alter table public.tutors enable row level security;
alter table public.tutor_credentials enable row level security;
alter table public.tutor_courses enable row level security;
alter table public.student_resources enable row level security;
alter table public.class_announcements enable row level security;
alter table public.tutor_appraisals enable row level security;
alter table public.class_rooms enable row level security;

-- admins read everything here; the server (service role) does the rest
drop policy if exists "tutors_admin_read" on public.tutors;
create policy "tutors_admin_read" on public.tutors for select to authenticated using (public.is_admin());
drop policy if exists "tutor_courses_admin_read" on public.tutor_courses;
create policy "tutor_courses_admin_read" on public.tutor_courses for select to authenticated using (public.is_admin());
drop policy if exists "appraisals_admin_read" on public.tutor_appraisals;
create policy "appraisals_admin_read" on public.tutor_appraisals for select to authenticated using (public.is_admin());
drop policy if exists "rooms_admin_read" on public.class_rooms;
create policy "rooms_admin_read" on public.class_rooms for select to authenticated using (public.is_admin());
drop policy if exists "resources_admin_all" on public.student_resources;
create policy "resources_admin_all" on public.student_resources for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "class_ann_admin_all" on public.class_announcements;
create policy "class_ann_admin_all" on public.class_announcements for all to authenticated using (public.is_admin()) with check (public.is_admin());

revoke all on public.tutor_credentials from anon, authenticated;
revoke all on public.tutors from anon;
revoke all on public.tutor_courses from anon;
revoke all on public.tutor_appraisals from anon;
revoke all on public.class_rooms from anon;
revoke all on public.student_resources from anon;
revoke all on public.class_announcements from anon;
revoke insert, update, delete on public.tutors from authenticated;
revoke insert, update, delete on public.tutor_courses from authenticated;
revoke insert, update, delete on public.tutor_appraisals from authenticated;
revoke insert, update, delete on public.class_rooms from authenticated;

-- private bucket for timetables, fee structures and transcripts (admins upload; students download through the server)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('student-files', 'student-files', false, 10485760,
   array['application/pdf','image/jpeg','image/png','application/msword',
         'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
         'application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "sfiles_admin_insert" on storage.objects;
create policy "sfiles_admin_insert" on storage.objects for insert to authenticated with check (bucket_id = 'student-files' and public.is_admin());
drop policy if exists "sfiles_admin_select" on storage.objects;
create policy "sfiles_admin_select" on storage.objects for select to authenticated using (bucket_id = 'student-files' and public.is_admin());
drop policy if exists "sfiles_admin_delete" on storage.objects;
create policy "sfiles_admin_delete" on storage.objects for delete to authenticated using (bucket_id = 'student-files' and public.is_admin());
