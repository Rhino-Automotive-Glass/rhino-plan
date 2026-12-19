-- Migration: only plan.edit.origin_links may link a task to an origin sheet,
-- change that link or remove it.
-- Run by hand in the Supabase SQL editor (never `supabase db push`), AFTER
-- supabase-migration-task-permissions.sql and AFTER the app version that checks
-- origin link permissions is live. The older app offers the sheet search to
-- everyone who creates tasks, and this trigger would refuse them with an error.
--
-- Who has it: super_admin, admin and editor, from their role in Rhino Access
-- (unchanged here). Someone a super_admin added to the Plan list who should
-- also link sheets needs "Edit Origin Links" on /users/<id>.
--
-- plan.view.origin_links is checked by the app only. Row level security works
-- on rows, so the database cannot hide one column per permission. Every role
-- has it today.
--
-- Deleting a sheet: a linked task keeps Rhino Origin from deleting its sheet,
-- on purpose (foreign key tasks_origin_sheet_id_fkey, no ON DELETE action).
-- Rhino Origin tells the person why. Removing the link in Plan's task dialog
-- makes the sheet deletable. Nothing here changes that.

BEGIN;

DO $$
BEGIN
  IF (SELECT count(*) FROM public.permissions
      WHERE app = 'plan' AND resource = 'origin_links' AND action IN ('view', 'edit')) <> 2 THEN
    RAISE EXCEPTION 'The Plan origin link permissions are missing';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_trigger
             WHERE tgrelid = 'public.tasks'::regclass AND tgname = 'guard_task_origin_link') THEN
    RAISE EXCEPTION 'guard_task_origin_link already exists: this migration has already run';
  END IF;
END $$;

CREATE FUNCTION public.guard_task_origin_link() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = ''
AS $$
BEGIN
  -- Not an API user (service role, SQL editor), or an update made by a foreign
  -- key's own trigger, such as created_by becoming NULL when an account is
  -- deleted: the depth is above 1 there.
  IF auth.uid() IS NULL OR pg_trigger_depth() > 1 THEN
    RETURN NEW;
  END IF;

  IF (TG_OP = 'INSERT' AND (NEW.origin_sheet_id IS NOT NULL OR NEW.origin_sheet_code IS NOT NULL))
     OR (TG_OP = 'UPDATE' AND (NEW.origin_sheet_id IS DISTINCT FROM OLD.origin_sheet_id
                               OR NEW.origin_sheet_code IS DISTINCT FROM OLD.origin_sheet_code)) THEN
    IF NOT public.user_has_permission('plan', 'edit', 'origin_links') THEN
      RAISE EXCEPTION 'Changing the origin sheet of a task needs plan.edit.origin_links'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END $$;

COMMENT ON FUNCTION public.guard_task_origin_link() IS
  'tasks: only plan.edit.origin_links sets, changes or removes origin_sheet_id and origin_sheet_code. See supabase-migration-origin-links.sql in rhino-plan.';

-- A trigger needs no EXECUTE grant to fire, so nobody needs to call it.
REVOKE ALL ON FUNCTION public.guard_task_origin_link() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER guard_task_origin_link
  BEFORE INSERT OR UPDATE ON public.tasks
  FOR EACH ROW EXECUTE FUNCTION public.guard_task_origin_link();

COMMIT;

-- Check afterwards: one row, guard_task_origin_link.
-- SELECT tgname FROM pg_trigger WHERE tgrelid = 'public.tasks'::regclass AND NOT tgisinternal;

-- Rollback:
-- BEGIN;
-- DROP TRIGGER guard_task_origin_link ON public.tasks;
-- DROP FUNCTION public.guard_task_origin_link();
-- COMMIT;
