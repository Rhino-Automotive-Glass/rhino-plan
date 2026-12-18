import type { createClient } from "@/lib/supabase/server";
import type { Task, TaskRow } from "@/types";

export interface PlanPermissions {
  /** See the board (plan.view.tasks). */
  canView: boolean;
  /** Add tasks, and delete the ones you added (plan.create.tasks). */
  canCreate: boolean;
  /** Move cards and change their text (plan.edit.tasks). */
  canEdit: boolean;
  /** Delete any task (plan.delete.tasks). */
  canDeleteAny: boolean;
  /** See which origin sheet a task comes from (plan.view.origin_links). */
  canViewOriginLinks: boolean;
  /** Link a task to an origin sheet, change the link or remove it (plan.edit.origin_links). */
  canEditOriginLinks: boolean;
}

export const NO_PLAN_PERMISSIONS: PlanPermissions = {
  canView: false,
  canCreate: false,
  canEdit: false,
  canDeleteAny: false,
  canViewOriginLinks: false,
  canEditOriginLinks: false,
};

type PermissionRow = { app: string; action: string; resource: string | null };

/** The Plan part of what get_my_permissions returns. */
export function toPlanPermissions(rows: PermissionRow[]): PlanPermissions {
  const granted = new Set(
    rows.filter(({ app }) => app === "plan").map(({ action, resource }) => `${action}.${resource}`)
  );

  return {
    canView: granted.has("view.tasks"),
    canCreate: granted.has("create.tasks"),
    canEdit: granted.has("edit.tasks"),
    canDeleteAny: granted.has("delete.tasks"),
    canViewOriginLinks: granted.has("view.origin_links"),
    canEditOriginLinks: granted.has("edit.origin_links"),
  };
}

// Role grants and per-user overrides are managed in Rhino Access. The database
// returns the result of both, with a per-user denial winning. Any failure means
// no permissions.
export async function getPlanPermissions(
  supabase: Awaited<ReturnType<typeof createClient>>
): Promise<PlanPermissions> {
  const { data, error } = await supabase.rpc("get_my_permissions");

  if (error || !data) {
    console.error("Error reading plan permissions:", error);
    return NO_PLAN_PERMISSIONS;
  }

  return toPlanPermissions(data as PermissionRow[]);
}

/**
 * What the board may show: who created a task stays on the server, and the
 * origin sheet only goes to people who may see it.
 */
export function toBoardTask(
  { created_by, ...task }: TaskRow,
  permissions: PlanPermissions,
  userId: string
): Task {
  return {
    ...task,
    ...(permissions.canViewOriginLinks ? {} : { origin_sheet_id: null, origin_sheet_code: null }),
    can_delete:
      permissions.canDeleteAny ||
      (permissions.canCreate && created_by === userId),
  };
}
