# Rhino Plan

Kanban board (Next.js App Router) on the Supabase project shared by every Rhino app. Production data is live.

## Permissions

What a person can do comes from the `plan.*` permissions in Rhino Access: role grants plus per-user overrides, where a denial wins. `src/lib/auth/permissions.ts` reads them once per request, the server actions refuse what is missing, and the board hides it. Row level security on `tasks` checks the same permissions, and the trigger `guard_task_origin_link` checks the origin sheet columns.

| Permission | Allows | Roles that have it |
|---|---|---|
| `plan.view.tasks` | See the board | All six |
| `plan.create.tasks` | Add tasks, and delete the ones you added | super_admin, admin |
| `plan.edit.tasks` | Move cards and change title, description, due date and column in the task dialog | super_admin, admin |
| `plan.delete.tasks` | Delete any task | super_admin, admin |
| `plan.view.origin_links` | See a task's origin sheet. Checked by the app only: the database cannot hide one column per permission | All six |
| `plan.edit.origin_links` | Link a task to an origin sheet, change the link or remove it | super_admin, admin, editor |

- Everyone else, editors included, only views the board until a super_admin grants them permissions on `/users/<id>` in Rhino Access. Editors and viewers get Create and Edit; QA gets Edit. Viewers who link origin sheets also need Edit Origin Links (editors have it from their role). Only a super_admin can change those grants.
- `tasks.created_by` exists only for the "delete the ones you added" rule. The database sets it and app users cannot write it. Who moves or deletes tasks is deliberately not recorded.
- The card shows the sheet's code, copied from `origin_sheets.rhino_code` by the server when the link is set; the browser never sends it.
- A linked task stops Rhino Origin from deleting the sheet (foreign key `tasks_origin_sheet_id_fkey`, no `ON DELETE` action). That is on purpose: Rhino Origin explains it, and removing the link in the task dialog makes the sheet deletable. Do not change the foreign key from here.

## Database changes

- Apply SQL by hand in the Supabase SQL editor. Never run `supabase db push`: the project's migration history is shared with the other Rhino repos.
- `supabase-schema.sql` mirrors production; update it in the same PR as a migration.
- App users can only write the `tasks` columns granted to them, so a new column needs its own `GRANT`.
- Each migration aborts if it has already run, and ends with its rollback in comments. `npm run test:db` runs both, a second time, and each rollback.

## Tests

```bash
npm test           # helpers, no setup
npm run test:db    # who may do what, in the database
npm run test:e2e   # the board in Chrome, one role at a time
```

The last two use a local Supabase on its own ports (`tests/stack`, 59430-59439, app on 3200), never production. They need Docker, the Supabase CLI, `psql`, Chrome, and `rhino-product-code-description` checked out next to this repo: it has the production schema. `(cd tests/stack && supabase stop)` stops it.
