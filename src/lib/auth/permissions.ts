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
}

const NO_PLAN_PERMISSIONS: PlanPermissions = {
  canView: false,
  canCreate: false,
  canEdit: false,
  canDeleteAny: false,
};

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

  const granted = new Set(
    (data as { app: string; action: string; resource: string | null }[])
      .filter(({ app, resource }) => app === "plan" && resource === "tasks")
      .map(({ action }) => action)
  );

  return {
    canView: granted.has("view"),
    canCreate: granted.has("create"),
    canEdit: granted.has("edit"),
    canDeleteAny: granted.has("delete"),
  };
}

/** What the board needs: who created a task stays on the server. */
export function toBoardTask(
  { created_by, ...task }: TaskRow,
  permissions: PlanPermissions,
  userId: string
): Task {
  return {
    ...task,
    can_delete:
      permissions.canDeleteAny ||
      (permissions.canCreate && created_by === userId),
  };
}
