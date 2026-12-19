# Rhino Plan

Kanban board (Next.js App Router) on the Supabase project shared by every Rhino app. Production data is live.

## Permissions

What a person can do comes from the `plan.*.tasks` permissions in Rhino Access: role grants plus per-user overrides, where a denial wins. `src/lib/auth/permissions.ts` reads them once per request, the server actions refuse what is missing, and the board hides it. Row level security on `tasks` checks the same permissions.

| Permission | Allows | Roles that have it |
|---|---|---|
| `plan.view.tasks` | See the board | All six |
| `plan.create.tasks` | Add tasks, and delete the ones you added | super_admin, admin |
| `plan.edit.tasks` | Move cards and change their text | super_admin, admin |
| `plan.delete.tasks` | Delete any task | super_admin, admin |

- Everyone else, editors included, only views the board until a super_admin grants them permissions on `/users/<id>` in Rhino Access. Editors and viewers get Create and Edit; QA gets Edit. Only a super_admin can change those grants.
- `tasks.created_by` exists only for the "delete the ones you added" rule. The database sets it and app users cannot write it. Who moves or deletes tasks is deliberately not recorded.
- `plan.view.origin_links` and `plan.edit.origin_links` exist in Rhino Access, but nothing here checks them.

## Database changes

- Apply SQL by hand in the Supabase SQL editor. Never run `supabase db push`: the project's migration history is shared with the other Rhino repos.
- `supabase-schema.sql` mirrors production; update it in the same PR as a migration.
- App users can only write the `tasks` columns granted to them, so a new column needs its own `GRANT`.
