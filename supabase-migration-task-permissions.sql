-- Migration: tasks follow the plan.*.tasks permissions from Rhino Access.
-- Run by hand in the Supabase SQL editor (never `supabase db push`), AFTER the
-- app version that checks permissions is live. An older app version against
-- these policies reports a refused move or delete as successful.
--
-- Replaces the single FOR ALL policy, which let any role write, with one policy
-- per command:
--   SELECT  plan.view.tasks
--   INSERT  plan.create.tasks
--   UPDATE  plan.edit.tasks (moving a card and changing its text)
--   DELETE  plan.delete.tasks for any task, or plan.create.tasks for the tasks
--           you added yourself
--
-- Who may work on the board (decided 2026-12-13): super_admin and admin from
-- their role. Everyone else only views it until a super_admin grants them Plan
-- permissions on /users/<id> in Rhino Access. That is why the editor role loses
-- create and edit here. The RBAC tables belong to Rhino Access and are shared
-- by every Rhino app; only these two Plan rows change:
--
--   role               view  create   edit     delete
--   super_admin        x     x        x        x
--   admin              x     x        x        x
--   editor             x     REMOVED  REMOVED
--   quality_assurance  x
--   approver           x
--   viewer             x

BEGIN;

DO $$
BEGIN
  IF (SELECT count(*) FROM pg_policies
      WHERE schemaname = 'public' AND tablename = 'tasks') <> 1
     OR NOT EXISTS (
       SELECT 1 FROM pg_policies
       WHERE schemaname = 'public' AND tablename = 'tasks'
         AND policyname = 'Users with a role can access tasks' AND cmd = 'ALL') THEN
    RAISE EXCEPTION 'tasks policies differ from the recorded state; review them first';
  END IF;
END $$;

-- 1. Role grants ------------------------------------------------------------

DELETE FROM public.role_permissions rp
USING public.roles r, public.permissions p
WHERE rp.role_id = r.id AND rp.permission_id = p.id
  AND r.name = 'editor'
  AND p.app = 'plan' AND p.resource = 'tasks' AND p.action IN ('create', 'edit');

-- Abort, and undo everything above, if any role ends up with other grants than
-- the table in the header.
DO $$
DECLARE
  actual text;
  expected constant text :=
    'admin:create,delete,edit,view '
    'approver:view '
    'editor:view '
    'quality_assurance:view '
    'super_admin:create,delete,edit,view '
    'viewer:view';
BEGIN
  SELECT string_agg(g.name || ':' || g.actions, ' ' ORDER BY g.name COLLATE "C")
  INTO actual
  FROM (
    SELECT r.name, string_agg(p.action, ',' ORDER BY p.action COLLATE "C") AS actions
    FROM public.roles r
    JOIN public.role_permissions rp ON rp.role_id = r.id
    JOIN public.permissions p ON p.id = rp.permission_id
    WHERE p.app = 'plan' AND p.resource = 'tasks'
    GROUP BY r.name
  ) g;

  IF actual IS DISTINCT FROM expected THEN
    RAISE EXCEPTION 'Unexpected Plan grants: %', actual;
  END IF;
END $$;

-- 2. Who added a task -------------------------------------------------------

-- Only used by the delete rule. Tasks from before this migration keep NULL, so
-- only plan.delete.tasks can remove them. IF NOT EXISTS: the rollback below
-- keeps the column, so this migration can run again after it.
ALTER TABLE public.tasks
  ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE public.tasks ALTER COLUMN created_by SET DEFAULT auth.uid();
COMMENT ON COLUMN public.tasks.created_by IS
  'Only used to let people delete the tasks they added. Set by the database; app users cannot write it.';

-- App users write only the columns the app sends. created_by, id and created_at
-- always come from their defaults, so nobody can claim someone else's task.
-- TRUNCATE goes too: row level security does not cover it. A new column needs
-- its own grant here.
REVOKE INSERT, UPDATE, TRUNCATE ON public.tasks FROM authenticated;
GRANT
  INSERT (title, description, "column", position, origin_sheet_id, origin_sheet_code, due_date),
  UPDATE (title, description, "column", position, origin_sheet_id, origin_sheet_code, due_date)
  ON public.tasks TO authenticated;

-- 3. Policies ---------------------------------------------------------------

DROP POLICY "Users with a role can access tasks" ON public.tasks;

CREATE POLICY "Plan view permission can read tasks"
  ON public.tasks
  FOR SELECT
  TO authenticated
  USING ((SELECT public.user_has_permission('plan', 'view', 'tasks')));

CREATE POLICY "Plan create permission can insert tasks"
  ON public.tasks
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (SELECT public.user_has_permission('plan', 'create', 'tasks'))
    AND created_by = (SELECT auth.uid())
  );

CREATE POLICY "Plan edit permission can update tasks"
  ON public.tasks
  FOR UPDATE
  TO authenticated
  USING ((SELECT public.user_has_permission('plan', 'edit', 'tasks')))
  WITH CHECK ((SELECT public.user_has_permission('plan', 'edit', 'tasks')));

CREATE POLICY "Plan delete permission, or own tasks, can be deleted"
  ON public.tasks
  FOR DELETE
  TO authenticated
  USING (
    (SELECT public.user_has_permission('plan', 'delete', 'tasks'))
    OR (
      created_by = (SELECT auth.uid())
      AND (SELECT public.user_has_permission('plan', 'create', 'tasks'))
    )
  );

COMMIT;

-- Check afterwards: four policies, none of them ALL.
-- SELECT policyname, cmd, qual, with_check FROM pg_policies
-- WHERE schemaname = 'public' AND tablename = 'tasks' ORDER BY cmd;

-- Rollback (created_by can stay; the previous app version ignores it):
-- BEGIN;
-- DROP POLICY "Plan view permission can read tasks" ON public.tasks;
-- DROP POLICY "Plan create permission can insert tasks" ON public.tasks;
-- DROP POLICY "Plan edit permission can update tasks" ON public.tasks;
-- DROP POLICY "Plan delete permission, or own tasks, can be deleted" ON public.tasks;
-- CREATE POLICY "Users with a role can access tasks"
--   ON public.tasks
--   FOR ALL
--   TO authenticated
--   USING ((SELECT public.current_user_hierarchy_level()) >= 10)
--   WITH CHECK ((SELECT public.current_user_hierarchy_level()) >= 10);
-- GRANT INSERT, UPDATE, TRUNCATE ON public.tasks TO authenticated;
-- INSERT INTO public.role_permissions (role_id, permission_id)
-- SELECT r.id, p.id FROM public.roles r, public.permissions p
-- WHERE r.name = 'editor' AND p.app = 'plan' AND p.resource = 'tasks'
--   AND p.action IN ('create', 'edit')
-- ON CONFLICT (role_id, permission_id) DO NOTHING;
-- COMMIT;
