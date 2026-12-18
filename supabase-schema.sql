-- Production is the source of truth. This file mirrors public.tasks as inspected on 2026-09-23,
-- plus supabase-migration-task-permissions.sql (which also changes role grants; not repeated here)
-- and supabase-migration-origin-links.sql.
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

-- Only plan.edit.origin_links sets, changes or removes a task's origin sheet.
-- A linked task keeps Rhino Origin from deleting the sheet, on purpose.
create or replace function public.guard_task_origin_link() returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  if auth.uid() is null or pg_trigger_depth() > 1 then
    return new;
  end if;

  if (tg_op = 'INSERT' and (new.origin_sheet_id is not null or new.origin_sheet_code is not null))
     or (tg_op = 'UPDATE' and (new.origin_sheet_id is distinct from old.origin_sheet_id
                               or new.origin_sheet_code is distinct from old.origin_sheet_code)) then
    if not public.user_has_permission('plan', 'edit', 'origin_links') then
      raise exception 'Changing the origin sheet of a task needs plan.edit.origin_links'
        using errcode = '42501';
    end if;
  end if;

  return new;
end $$;

revoke all on function public.guard_task_origin_link() from public, anon, authenticated;

drop trigger if exists guard_task_origin_link on public.tasks;
create trigger guard_task_origin_link
  before insert or update on public.tasks
  for each row execute function public.guard_task_origin_link();
