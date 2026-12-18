-- Who may do what with tasks, after both migrations. Rolls back; any mismatch aborts.
BEGIN;

\ir helpers.sql

-- What a super_admin does on /users/<id> in Rhino Access.
CREATE FUNCTION pg_temp.set_plan(who text, permission text, granted boolean) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.user_permissions (user_id, permission_id, granted)
  SELECT u.id, p.id, granted FROM auth.users u, public.permissions p
  WHERE u.email = who || '@example.test' AND p.app = 'plan' AND p.action || '.' || p.resource = permission;
$$;

CREATE FUNCTION pg_temp.user_id(who text) RETURNS uuid LANGUAGE sql AS $$
  SELECT id FROM auth.users WHERE email = who || '@example.test';
$$;

-- A task added from the SQL editor. Without an owner, like the tasks from before the migration.
CREATE FUNCTION pg_temp.task(title text, sheet text DEFAULT NULL) RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO public.tasks (title, "column", origin_sheet_id, origin_sheet_code)
  VALUES (title, 'todo', sheet, (SELECT rhino_code FROM public.origin_sheets WHERE id = sheet))
  RETURNING id;
$$;

-- Nobody on the list: super_admin and admin work, every other role reads -------
DO $$
DECLARE
  who text;
  theirs uuid;
  works boolean;
BEGIN
  PERFORM pg_temp.owner();
  theirs := pg_temp.task('Nobody''s');

  FOREACH who IN ARRAY ARRAY['super_admin', 'admin', 'editor', 'quality_assurance', 'approver', 'viewer', 'norole'] LOOP
    works := who IN ('super_admin', 'admin');
    PERFORM pg_temp.act_as(who);

    PERFORM pg_temp.eq(who || ' sees the board',
      (SELECT count(*) FROM public.tasks WHERE id = theirs), CASE WHEN who = 'norole' THEN 0::bigint ELSE 1 END);
    IF works THEN
      PERFORM pg_temp.eq(who || ' adds', pg_temp.rows($q$INSERT INTO public.tasks (title, "column") VALUES ('New', 'backlog')$q$), 1::bigint);
    ELSE
      PERFORM pg_temp.fails(who || ' adds', $q$INSERT INTO public.tasks (title, "column") VALUES ('New', 'backlog')$q$, '42501');
    END IF;
    PERFORM pg_temp.eq(who || ' edits',
      pg_temp.rows(format('UPDATE public.tasks SET title = %L, description = %L WHERE id = %L', who, 'text', theirs)),
      CASE WHEN works THEN 1::bigint ELSE 0 END);
    PERFORM pg_temp.eq(who || ' moves',
      pg_temp.rows(format('UPDATE public.tasks SET "column" = %L, position = 5 WHERE id = %L', 'done', theirs)),
      CASE WHEN works THEN 1::bigint ELSE 0 END);
    PERFORM pg_temp.fails(who || ' empties the table', 'TRUNCATE public.tasks', '42501');
    IF who <> 'super_admin' AND who <> 'admin' THEN
      PERFORM pg_temp.eq(who || ' deletes', pg_temp.rows(format('DELETE FROM public.tasks WHERE id = %L', theirs)), 0::bigint);
    END IF;
  END LOOP;

  PERFORM pg_temp.act_as('admin');
  PERFORM pg_temp.eq('admin deletes anyone''s', pg_temp.rows(format('DELETE FROM public.tasks WHERE id = %L', theirs)), 1::bigint);
END $$;

-- On the list: a viewer with Create and Edit, QA with Edit -------------------
DO $$
DECLARE
  theirs uuid;
  mine uuid;
  admins uuid;
  admin_id uuid;
BEGIN
  PERFORM pg_temp.owner();
  admin_id := pg_temp.user_id('admin');
  PERFORM pg_temp.set_plan('viewer', 'create.tasks', true);
  PERFORM pg_temp.set_plan('viewer', 'edit.tasks', true);
  PERFORM pg_temp.set_plan('quality_assurance', 'edit.tasks', true);
  theirs := pg_temp.task('From before');

  PERFORM pg_temp.act_as('viewer');
  INSERT INTO public.tasks (title, "column") VALUES ('Mine', 'todo') RETURNING id INTO mine;
  PERFORM pg_temp.eq('viewer edits', pg_temp.rows(format('UPDATE public.tasks SET title = %L WHERE id = %L', 'Edited', theirs)), 1::bigint);
  PERFORM pg_temp.eq('viewer moves', pg_temp.rows(format('UPDATE public.tasks SET "column" = %L WHERE id = %L', 'doing', theirs)), 1::bigint);
  PERFORM pg_temp.eq('viewer deletes someone else''s', pg_temp.rows(format('DELETE FROM public.tasks WHERE id = %L', theirs)), 0::bigint);
  PERFORM pg_temp.fails('viewer claims a task',
    format('UPDATE public.tasks SET created_by = auth.uid() WHERE id = %L', theirs), '42501');
  PERFORM pg_temp.fails('viewer adds a task as someone else',
    format($q$INSERT INTO public.tasks (title, "column", created_by) VALUES ('Fake', 'todo', %L)$q$, admin_id), '42501');
  PERFORM pg_temp.fails('viewer sets the id', $q$INSERT INTO public.tasks (id, title, "column") VALUES (gen_random_uuid(), 'x', 'todo')$q$, '42501');

  PERFORM pg_temp.owner();
  PERFORM pg_temp.eq('the database records who added it',
    (SELECT created_by FROM public.tasks WHERE id = mine), pg_temp.user_id('viewer'));

  PERFORM pg_temp.act_as('viewer');
  PERFORM pg_temp.eq('viewer deletes their own', pg_temp.rows(format('DELETE FROM public.tasks WHERE id = %L', mine)), 1::bigint);

  PERFORM pg_temp.act_as('quality_assurance');
  PERFORM pg_temp.eq('QA moves', pg_temp.rows(format('UPDATE public.tasks SET "column" = %L WHERE id = %L', 'quality', theirs)), 1::bigint);
  PERFORM pg_temp.fails('QA adds', $q$INSERT INTO public.tasks (title, "column") VALUES ('New', 'backlog')$q$, '42501');
  PERFORM pg_temp.eq('QA deletes', pg_temp.rows(format('DELETE FROM public.tasks WHERE id = %L', theirs)), 0::bigint);

  -- A denial on /users/<id> wins over the role.
  PERFORM pg_temp.owner();
  PERFORM pg_temp.set_plan('admin', 'delete.tasks', false);
  PERFORM pg_temp.act_as('admin');
  PERFORM pg_temp.eq('admin denied delete', pg_temp.rows(format('DELETE FROM public.tasks WHERE id = %L', theirs)), 0::bigint);
  INSERT INTO public.tasks (title, "column") VALUES ('Admin''s', 'todo') RETURNING id INTO admins;
  PERFORM pg_temp.eq('admin denied delete still deletes their own',
    pg_temp.rows(format('DELETE FROM public.tasks WHERE id = %L', admins)), 1::bigint);
END $$;

-- Origin sheet links ----------------------------------------------------------
DO $$
DECLARE
  linked uuid;
  editors uuid;
BEGIN
  PERFORM pg_temp.owner();
  linked := pg_temp.task('Linked', 'HO-TEST-1');

  -- The viewer on the list has Create and Edit, but not Edit Origin Links.
  PERFORM pg_temp.act_as('viewer');
  PERFORM pg_temp.fails('viewer adds a linked task',
    $q$INSERT INTO public.tasks (title, "column", origin_sheet_id, origin_sheet_code) VALUES ('x', 'todo', 'HO-TEST-2', 'RC-0002')$q$, '42501');
  PERFORM pg_temp.fails('viewer changes a link',
    format('UPDATE public.tasks SET origin_sheet_id = %L WHERE id = %L', 'HO-TEST-2', linked), '42501');
  PERFORM pg_temp.fails('viewer removes a link',
    format('UPDATE public.tasks SET origin_sheet_id = NULL, origin_sheet_code = NULL WHERE id = %L', linked), '42501');
  PERFORM pg_temp.fails('viewer changes the code shown',
    format('UPDATE public.tasks SET origin_sheet_code = %L WHERE id = %L', 'FAKE', linked), '42501');
  PERFORM pg_temp.eq('viewer edits a linked task without touching the link',
    pg_temp.rows(format('UPDATE public.tasks SET title = %L, origin_sheet_id = %L WHERE id = %L', 'Renamed', 'HO-TEST-1', linked)), 1::bigint);

  -- Editors have Edit Origin Links from their role; this one is on the list for tasks.
  PERFORM pg_temp.owner();
  PERFORM pg_temp.set_plan('editor', 'create.tasks', true);
  PERFORM pg_temp.set_plan('editor', 'edit.tasks', true);
  PERFORM pg_temp.act_as('editor');
  INSERT INTO public.tasks (title, "column", origin_sheet_id, origin_sheet_code)
  VALUES ('Editor''s', 'todo', 'HO-TEST-1', 'RC-0001') RETURNING id INTO editors;
  PERFORM pg_temp.eq('editor changes a link',
    pg_temp.rows(format('UPDATE public.tasks SET origin_sheet_id = %L, origin_sheet_code = %L WHERE id = %L', 'HO-TEST-2', 'RC-0002', linked)), 1::bigint);

  -- A linked task keeps Rhino Origin from deleting the sheet, until the link is removed.
  PERFORM pg_temp.act_as('admin');
  PERFORM pg_temp.fails('admin deletes a linked sheet', $q$DELETE FROM public.origin_sheets WHERE id = 'HO-TEST-2'$q$, '23503');
  PERFORM pg_temp.act_as('editor');
  PERFORM pg_temp.eq('editor removes a link',
    pg_temp.rows(format('UPDATE public.tasks SET origin_sheet_id = NULL, origin_sheet_code = NULL WHERE id = %L', linked)), 1::bigint);
  PERFORM pg_temp.act_as('admin');
  PERFORM pg_temp.eq('admin deletes the sheet once nothing links to it',
    pg_temp.rows($q$DELETE FROM public.origin_sheets WHERE id = 'HO-TEST-2'$q$), 1::bigint);

  -- Granted on /users/<id>, the viewer may link too.
  PERFORM pg_temp.owner();
  PERFORM pg_temp.set_plan('viewer', 'edit.origin_links', true);
  PERFORM pg_temp.act_as('viewer');
  PERFORM pg_temp.eq('viewer with Edit Origin Links links',
    pg_temp.rows(format('UPDATE public.tasks SET origin_sheet_id = %L, origin_sheet_code = %L WHERE id = %L', 'HO-TEST-1', 'RC-0001', linked)), 1::bigint);

  -- A denial wins over the role.
  PERFORM pg_temp.owner();
  PERFORM pg_temp.set_plan('admin', 'edit.origin_links', false);
  PERFORM pg_temp.act_as('admin');
  PERFORM pg_temp.fails('admin denied Edit Origin Links',
    format('UPDATE public.tasks SET origin_sheet_id = NULL WHERE id = %L', editors), '42501');
  PERFORM pg_temp.eq('admin denied Edit Origin Links still moves the task',
    pg_temp.rows(format('UPDATE public.tasks SET "column" = %L WHERE id = %L', 'done', editors)), 1::bigint);

  -- The SQL editor is not an app user.
  PERFORM pg_temp.owner();
  PERFORM pg_temp.eq('the SQL editor changes a link',
    pg_temp.rows(format('UPDATE public.tasks SET origin_sheet_id = NULL, origin_sheet_code = NULL WHERE id = %L', editors)), 1::bigint);
END $$;

ROLLBACK;
