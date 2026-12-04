-- Run once in Supabase -> SQL Editor (safe to run again).
-- Lets one online-class link be shared with several courses.
alter table public.class_rooms add column if not exists course_ids uuid[];
