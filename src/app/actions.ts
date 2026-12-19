"use server";

import { getPlanPermissions, toBoardTask } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import { COLUMNS } from "@/types";
import type { ColumnId, OriginSheet, TaskRow } from "@/types";

type Supabase = Awaited<ReturnType<typeof createClient>>;
type Session = NonNullable<Awaited<ReturnType<typeof getSession>>>;

async function getSession() {
  const supabase = await createClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return null;

  return { supabase, user, permissions: await getPlanPermissions(supabase) };
}

const text = (formData: FormData, name: string) =>
  ((formData.get(name) as string | null) ?? "").trim();

const isColumn = (value: string): value is ColumnId =>
  COLUMNS.some(({ id }) => id === value);

/** Below the last task of a column. */
async function bottomOf(supabase: Supabase, column: ColumnId) {
  const { data: last } = await supabase
    .from("tasks")
    .select("position")
    .eq("column", column)
    .order("position", { ascending: false })
    .limit(1)
    .maybeSingle();

  return (last?.position ?? 0) + 1024;
}

/**
 * The origin sheet a form asks for. The code shown on the card comes from the
 * sheet itself, never from the browser. With `isChange`, an empty value means
 * "remove the link"; otherwise it means "no link".
 */
async function readOriginLink(
  formData: FormData,
  { supabase, permissions }: Session,
  isChange: boolean
): Promise<
  | { fields: { origin_sheet_id?: string | null; origin_sheet_code?: string | null } }
  | { error: string }
> {
  if (!formData.has("origin_sheet_id")) return { fields: {} };
  const id = text(formData, "origin_sheet_id");
  if (!id && !isChange) return { fields: {} };
  if (!permissions.canEditOriginLinks) return { error: "Access denied" };
  if (!id) return { fields: { origin_sheet_id: null, origin_sheet_code: null } };

  const { data: sheet, error } = await supabase
    .from("origin_sheets")
    .select("id, rhino_code")
    .eq("id", id)
    .maybeSingle();

  if (error) return { error: error.message };
  if (!sheet) return { error: "Origin sheet not found" };

  return { fields: { origin_sheet_id: sheet.id, origin_sheet_code: sheet.rhino_code ?? sheet.id } };
}

export async function createTask(formData: FormData) {
  const session = await getSession();
  if (!session?.permissions.canCreate) return { error: "Access denied" };
  const { supabase, user, permissions } = session;

  const title = text(formData, "title");
  const column = text(formData, "column") || "backlog";

  if (!title) {
    return { error: "Title is required" };
  }
  if (!isColumn(column)) {
    return { error: "Unknown column" };
  }

  const link = await readOriginLink(formData, session, false);
  if ("error" in link) return { error: link.error };

  const { data, error } = await supabase
    .from("tasks")
    .insert({
      title,
      description: text(formData, "description") || null,
      column,
      position: await bottomOf(supabase, column),
      due_date: text(formData, "due_date") || null,
      ...link.fields,
    })
    .select()
    .single();

  if (error) {
    return { error: error.message };
  }

  return { task: toBoardTask(data as TaskRow, permissions, user.id) };
}

/** Title, description, due date and column; the origin sheet only when the form sends it. */
export async function updateTask(taskId: string, formData: FormData) {
  const session = await getSession();
  if (!session?.permissions.canEdit) return { error: "Access denied" };
  const { supabase, user, permissions } = session;

  const title = text(formData, "title");
  const column = text(formData, "column");

  if (!title) {
    return { error: "Title is required" };
  }
  if (!isColumn(column)) {
    return { error: "Unknown column" };
  }

  const link = await readOriginLink(formData, session, true);
  if ("error" in link) return { error: link.error };

  const { data: current, error: readError } = await supabase
    .from("tasks")
    .select("column")
    .eq("id", taskId)
    .maybeSingle();

  if (readError) {
    return { error: readError.message };
  }
  if (!current) {
    return { error: "Task not found or access denied" };
  }

  const { data, error } = await supabase
    .from("tasks")
    .update({
      title,
      description: text(formData, "description") || null,
      due_date: text(formData, "due_date") || null,
      // A task moved through the form goes to the bottom of its new column.
      ...(column === current.column ? {} : { column, position: await bottomOf(supabase, column) }),
      ...link.fields,
    })
    .eq("id", taskId)
    .select();

  if (error) {
    return { error: error.message };
  }

  // Row level security refuses by matching no rows, without an error.
  if (data.length === 0) {
    return { error: "Task not found or access denied" };
  }

  return { task: toBoardTask(data[0] as TaskRow, permissions, user.id) };
}

export async function moveTask(
  taskId: string,
  newColumn: ColumnId,
  newPosition: number
) {
  const session = await getSession();
  if (!session?.permissions.canEdit) return { error: "Access denied" };

  const { data, error } = await session.supabase
    .from("tasks")
    .update({ column: newColumn, position: newPosition })
    .eq("id", taskId)
    .select("id");

  if (error) {
    return { error: error.message };
  }

  // Row level security refuses by matching no rows, without an error.
  if (data.length === 0) {
    return { error: "Task not found or access denied" };
  }

  return { success: true };
}

export async function searchOriginSheets(
  query: string
): Promise<{ data: OriginSheet[] | null; error: string | null }> {
  const term = query.trim();
  if (term.length < 2) {
    return { data: [], error: null };
  }

  // Searching is only for linking a task to a sheet.
  const session = await getSession();
  if (!session?.permissions.canEditOriginLinks) return { data: null, error: "Access denied" };

  // Quoted, so commas and parentheses in the term stay part of the text
  // instead of changing the filter.
  const pattern = `"%${term.replace(/[\\"]/g, "\\$&")}%"`;

  const { data, error } = await session.supabase
    .from("origin_sheets")
    .select("id, rhino_code, descripcion, clave_externa, data")
    .or(`rhino_code.ilike.${pattern},descripcion.ilike.${pattern}`)
    .order("created_at", { ascending: false })
    .limit(20);

  if (error) {
    return { data: null, error: error.message };
  }

  return { data: data as OriginSheet[], error: null };
}

export async function deleteTask(taskId: string) {
  const session = await getSession();
  if (!session) return { error: "Access denied" };
  const { supabase, user, permissions } = session;

  if (!permissions.canDeleteAny && !permissions.canCreate) {
    return { error: "Access denied" };
  }

  let query = supabase.from("tasks").delete().eq("id", taskId);
  if (!permissions.canDeleteAny) query = query.eq("created_by", user.id);
  const { data, error } = await query.select("id");

  if (error) {
    return { error: error.message };
  }

  // Row level security refuses by matching no rows, without an error.
  if (data.length === 0) {
    return { error: "Task not found or access denied" };
  }

  return { success: true };
}
