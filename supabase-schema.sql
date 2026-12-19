-- Production is the source of truth. This file mirrors public.tasks as inspected on 2026-09-23,
-- plus supabase-migration-task-permissions.sql (which also changes role grants; not repeated here).
-- Rhino-Plan: Kanban board tasks table
-- Run this in your Supabase SQL Editor (Dashboard → SQL Editor → New Query)

create table if not exists tasks (
  id         uuid primary key default gen_random_uuid(),
  title      text not null,
  description text,
  "column"   text not null check ("column" in ('backlog', 'todo', 'doing', 'quality', 'done')),
  position   float8 not null default 0,
  origin_sheet_id   text references public.origin_sheets(id),
  origin_sheet_code text,
  due_date          date,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid() references auth.users(id) on delete set null
);

-- Index for fast ordering within each column
create index if not exists idx_tasks_column_position on tasks ("column", position);

alter table public.tasks enable row level security;

drop policy if exists "Allow anonymous read" on public.tasks;
drop policy if exists "Allow anonymous insert" on public.tasks;
drop policy if exists "Allow anonymous update" on public.tasks;
drop policy if exists "Allow anonymous delete" on public.tasks;
drop policy if exists "Authenticated users can access tasks" on public.tasks;
drop policy if exists "Users with a role can access tasks" on public.tasks;

drop policy if exists "Plan view permission can read tasks" on public.tasks;
drop policy if exists "Plan create permission can insert tasks" on public.tasks;
drop policy if exists "Plan edit permission can update tasks" on public.tasks;
drop policy if exists "Plan delete permission, or own tasks, can be deleted" on public.tasks;

revoke all on public.tasks from anon;

-- created_by, id and created_at always come from their defaults.
revoke insert, update, truncate on public.tasks from authenticated;
grant
  insert (title, description, "column", position, origin_sheet_id, origin_sheet_code, due_date),
  update (title, description, "column", position, origin_sheet_id, origin_sheet_code, due_date)
  on public.tasks to authenticated;

create policy "Plan view permission can read tasks"
  on public.tasks
  for select
  to authenticated
  using ((select public.user_has_permission('plan', 'view', 'tasks')));

create policy "Plan create permission can insert tasks"
  on public.tasks
  for insert
  to authenticated
  with check (
    (select public.user_has_permission('plan', 'create', 'tasks'))
    and created_by = (select auth.uid())
  );

create policy "Plan edit permission can update tasks"
  on public.tasks
  for update
  to authenticated
  using ((select public.user_has_permission('plan', 'edit', 'tasks')))
  with check ((select public.user_has_permission('plan', 'edit', 'tasks')));

create policy "Plan delete permission, or own tasks, can be deleted"
  on public.tasks
  for delete
  to authenticated
  using (
    (select public.user_has_permission('plan', 'delete', 'tasks'))
    or (
      created_by = (select auth.uid())
      and (select public.user_has_permission('plan', 'create', 'tasks'))
    )
  );
