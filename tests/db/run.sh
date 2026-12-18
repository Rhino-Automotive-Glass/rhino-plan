#!/usr/bin/env bash
# Loads the local test database and runs the database tests.
#
#   npm run test:db            load, then test
#   tests/db/run.sh --load     load only (used by the browser tests)
#
# Never touches a remote project: the URL comes from the local Supabase CLI
# stack and must point at this machine. Needs Docker, the Supabase CLI and psql.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../.."

# Production structure, kept in the repo that owns the shared tables.
SCHEMA="${RHINO_SCHEMA:-../rhino-product-code-description/supabase/e2e/schema.sql}"
INVARIANTS="$(dirname "$SCHEMA")/../diagnostics/security-invariants.sql"
SERVICES_OFF="studio,imgproxy,mailpit,logflare,vector,supavisor,edge-runtime,postgres-meta,realtime,storage-api"
MIGRATIONS=(supabase-migration-task-permissions.sql supabase-migration-origin-links.sql)

if [ ! -f "$SCHEMA" ]; then
  echo "[test-db] ERROR: $SCHEMA not found. Check out rhino-product-code-description next to this repo, or set RHINO_SCHEMA." >&2
  exit 1
fi

status() { (cd tests/stack && supabase status -o env 2>/dev/null); }
status >/dev/null || (cd tests/stack && supabase start -x "$SERVICES_OFF" >/dev/null)

DB_URL="${DB_URL:-$(status | sed -n 's/^DB_URL="\(.*\)"$/\1/p')}"
case "$DB_URL" in
  postgresql://*@127.0.0.1:*|postgresql://*@localhost:*) ;;
  *)
    echo "[test-db] ERROR: refusing a database that is not local." >&2
    exit 1
    ;;
esac

# Prints only errors, unless a caller asks for tuples with -At.
sql() { PGOPTIONS='-c client_min_messages=warning' psql "$DB_URL" -X -q -v ON_ERROR_STOP=1 "$@"; }
fail() { echo "[test-db] FAIL $1" >&2; exit 1; }
expect() { # expect <label> <got> <want>
  [ "$2" = "$3" ] || fail "$1: got '$2', want '$3'"
}
# The SQL under "-- Rollback" at the end of a migration, uncommented.
rollback_of() { sed -n '/^-- Rollback/,$p' "$1" | tail -n +2 | sed 's/^-- \{0,1\}//'; }

sql <<'SQL'
DROP SCHEMA IF EXISTS public CASCADE;
DROP SCHEMA IF EXISTS private CASCADE;
CREATE SCHEMA public;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
CREATE SCHEMA private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;
SQL
sql -o /dev/null -f "$SCHEMA"
sql -f tests/db/seed.sql
for migration in "${MIGRATIONS[@]}"; do
  sql -f "$migration"
done
sql -f "$INVARIANTS"
sql -c "NOTIFY pgrst, 'reload schema'"
echo "[test-db] Loaded."
[ "${1:-}" = "--load" ] && exit 0

# Each migration refuses to run twice, and changes nothing when it refuses.
policies() { sql -At -c "SELECT string_agg(cmd || ' ' || policyname, '; ' ORDER BY cmd) FROM pg_policies WHERE tablename = 'tasks'"; }
triggers() { sql -At -c "SELECT coalesce(string_agg(tgname, ','), '') FROM pg_trigger WHERE tgrelid = 'public.tasks'::regclass AND NOT tgisinternal"; }
grants() { sql -At -c "SELECT string_agg(r.name || ':' || p.action, ',' ORDER BY r.name, p.action) FROM public.role_permissions rp JOIN public.roles r ON r.id = rp.role_id JOIN public.permissions p ON p.id = rp.permission_id WHERE p.app = 'plan' AND p.resource = 'tasks'"; }

after_policies="$(policies)"
after_grants="$(grants)"
for migration in "${MIGRATIONS[@]}"; do
  if sql -f "$migration" >/dev/null 2>&1; then fail "$migration ran a second time"; fi
done
expect "policies after a second run" "$(policies)" "$after_policies"
expect "trigger after a second run" "$(triggers)" guard_task_origin_link
expect "grants after a second run" "$(grants)" "$after_grants"

# Each rollback restores what was there before, and the migration runs again after it.
rollback_of supabase-migration-origin-links.sql | sql
expect "triggers after the origin links rollback" "$(triggers)" ""
rollback_of supabase-migration-task-permissions.sql | sql
expect "policies after the permissions rollback" "$(policies)" "ALL Users with a role can access tasks"
expect "editor grants after the permissions rollback" \
  "$(sql -At -c "SELECT string_agg(p.action, ',' ORDER BY p.action) FROM public.role_permissions rp JOIN public.roles r ON r.id = rp.role_id JOIN public.permissions p ON p.id = rp.permission_id WHERE r.name = 'editor' AND p.app = 'plan' AND p.resource = 'tasks'")" \
  "create,edit,view"
for migration in "${MIGRATIONS[@]}"; do
  sql -f "$migration"
done
expect "policies after running again" "$(policies)" "$after_policies"
expect "grants after running again" "$(grants)" "$after_grants"

sql -o /dev/null -f tests/db/tasks.sql
echo "[test-db] All database checks passed."
