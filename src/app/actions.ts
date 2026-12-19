"use server";

import { getPlanPermissions, toBoardTask } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import type { ColumnId, OriginSheet, TaskRow } from "@/types";

async function getSession() {
  const supabase = await createClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return null;

  return { supabase, user, permissions: await getPlanPermissions(supabase) };
}

export async function createTask(formData: FormData) {
  const session = await getSession();
  if (!session?.permissions.canCreate) return { error: "Access denied" };
  const { supabase, user, permissions } = session;

  const title = (formData.get("title") as string)?.trim();
  const description = (formData.get("description") as string)?.trim() || null;
  const column = (formData.get("column") as ColumnId) ?? "backlog";
  const originSheetId = (formData.get("origin_sheet_id") as string)?.trim() || null;
  const originSheetCode = (formData.get("origin_sheet_code") as string)?.trim() || null;
  const dueDate = (formData.get("due_date") as string)?.trim() || null;

  if (!title) {
    return { error: "Title is required" };
  }

  // Place the new task at the bottom of the target column
  const { data: last } = await supabase
    .from("tasks")
    .select("position")
    .eq("column", column)
    .order("position", { ascending: false })
    .limit(1)
    .single();

  const position = (last?.position ?? 0) + 1024;

  const { data, error } = await supabase
    .from("tasks")
    .insert({
      title,
      description,
      column,
      position,
      origin_sheet_id: originSheetId,
      origin_sheet_code: originSheetCode,
      due_date: dueDate,
    })
    .select()
    .single();

  if (error) {
    return { error: error.message };
  }

  return { task: toBoardTask(data as TaskRow, permissions, user.id) };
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

  // Only the new-task form searches origin sheets.
  const session = await getSession();
  if (!session?.permissions.canCreate) return { data: null, error: "Access denied" };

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
