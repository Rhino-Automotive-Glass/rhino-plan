// Signing in and direct SQL for the browser tests. Local only: the addresses are
// fixed, and the password exists only in tests/db/seed.sql.
import type { BrowserContext } from '@playwright/test'
import { createServerClient } from '@supabase/ssr'
import { getAuthCookieOptions } from '@rhino-automotive-glass/auth-ui/server'
import { execFileSync } from 'node:child_process'

const APP = 'http://localhost:3200'
const SUPABASE = 'http://127.0.0.1:59431'
const DATABASE = 'postgresql://postgres:postgres@127.0.0.1:59432/postgres'

export type Role =
  | 'super_admin' | 'admin' | 'editor' | 'quality_assurance' | 'approver' | 'viewer' | 'norole'

/** Origin sheets from tests/db/seed.sql. */
export const SHEET = { id: 'HO-TEST-1', code: 'RC-0001' }
export const OTHER_SHEET = { id: 'HO-TEST-2', code: 'RC-0002' }

let anonKey: string | undefined
function getAnonKey() {
  anonKey ??= execFileSync('supabase', ['status', '-o', 'env'], {
    cwd: 'tests/stack', encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
  }).match(/^ANON_KEY="(.*)"$/m)![1]
  return anonKey
}

/** Runs SQL on the local test database as its owner, and returns the unaligned output. */
export const sql = (query: string) =>
  execFileSync('psql', [DATABASE, '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-c', query], { encoding: 'utf8' }).trim()

export const quote = (value: string) => `'${value.replaceAll("'", "''")}'`

/** Signs the browser in as the given role, with the cookies the app itself sets. */
export async function signInAs(context: BrowserContext, role: Role) {
  const jar = new Map<string, string>()
  const supabase = createServerClient(SUPABASE, getAnonKey(), {
    cookieOptions: getAuthCookieOptions('localhost:3200'),
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: (cookies) => cookies.forEach(({ name, value }) => jar.set(name, value)),
    },
  })
  const { error } = await supabase.auth.signInWithPassword({
    email: `${role}@example.test`, password: 'local-only-pw',
  })
  if (error) throw error
  // The cookies are written by an auth listener, right after sign-in resolves.
  await new Promise((resolve) => setTimeout(resolve, 50))
  await context.clearCookies()
  await context.addCookies(
    [...jar].map(([name, value]) => ({ name, value: encodeURIComponent(value), url: APP }))
  )
}

/**
 * What a super_admin does on /users/<id> in Rhino Access: grants (or, with
 * false, denies) Plan permissions such as 'create.tasks' to one person.
 */
export function setPlan(role: Role, permissions: string[], granted = true) {
  sql(`INSERT INTO public.user_permissions (user_id, permission_id, granted)
       SELECT u.id, p.id, ${granted} FROM auth.users u, public.permissions p
       WHERE u.email = ${quote(`${role}@example.test`)} AND p.app = 'plan'
         AND p.action || '.' || p.resource IN (${permissions.map(quote).join(', ')})
       ON CONFLICT (user_id, permission_id) DO UPDATE SET granted = excluded.granted`)
}

/** An empty board, no Plan overrides, and both origin sheets. */
export function resetBoard() {
  sql(`DELETE FROM public.tasks;
       DELETE FROM public.user_permissions;
       INSERT INTO public.origin_sheets (id, user_id, rhino_code, descripcion)
       VALUES ('HO-TEST-1', '00000000-0000-4000-8000-000000000002', 'RC-0001', 'Parabrisas de prueba'),
              ('HO-TEST-2', '00000000-0000-4000-8000-000000000002', 'RC-0002', 'Medallón de prueba')
       ON CONFLICT (id) DO NOTHING`)
}

/** A task added from the SQL editor, by nobody in particular, like the tasks from before. */
export function addTask(title: string, options: { column?: string; sheet?: typeof SHEET; description?: string; by?: Role } = {}) {
  const { column = 'todo', sheet, description, by } = options
  // created_by only when asked: the database from before the migration has no such column.
  return sql(`INSERT INTO public.tasks (title, description, "column", position, origin_sheet_id, origin_sheet_code${by ? ', created_by' : ''})
              VALUES (${quote(title)}, ${description ? quote(description) : 'NULL'}, ${quote(column)},
                      (SELECT coalesce(max(position), 0) + 1024 FROM public.tasks WHERE "column" = ${quote(column)}),
                      ${sheet ? quote(sheet.id) : 'NULL'}, ${sheet ? quote(sheet.code) : 'NULL'}
                      ${by ? `, (SELECT id FROM auth.users WHERE email = ${quote(`${by}@example.test`)})` : ''})
              RETURNING id`)
}

/** One task as the database has it: column|title|description|due date|origin sheet id. */
export const taskRow = (id: string) =>
  sql(`SELECT concat_ws('|', "column", title, coalesce(description, ''), coalesce(due_date::text, ''), coalesce(origin_sheet_id, ''))
       FROM public.tasks WHERE id = ${quote(id)}`)
