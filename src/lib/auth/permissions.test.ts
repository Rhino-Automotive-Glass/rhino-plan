import assert from "node:assert/strict";
import { test } from "node:test";
import type { TaskRow } from "@/types";
import { NO_PLAN_PERMISSIONS, toBoardTask, toPlanPermissions } from "./permissions.ts";

const row = (action: string, resource: string | null, app = "plan") => ({ app, action, resource });

test("reads each Plan permission, and nothing from other apps", () => {
  assert.deepEqual(
    toPlanPermissions([
      row("view", "tasks"),
      row("edit", "tasks"),
      row("view", "origin_links"),
      row("create", "tasks", "stock"),
      row("delete", "tasks", "stock"),
      row("edit", "origin_links", "origin"),
    ]),
    { ...NO_PLAN_PERMISSIONS, canView: true, canEdit: true, canViewOriginLinks: true }
  );
});

test("a permission on another resource is not a task permission", () => {
  assert.deepEqual(toPlanPermissions([row("edit", "origin_links"), row("create", null)]), {
    ...NO_PLAN_PERMISSIONS,
    canEditOriginLinks: true,
  });
});

const task: TaskRow = {
  id: "t1",
  title: "Cortar",
  description: null,
  column: "todo",
  position: 1024,
  origin_sheet_id: "HO-1",
  origin_sheet_code: "RC-0001",
  due_date: null,
  created_at: "2026-12-18T00:00:00Z",
  created_by: "me",
};
const everything = toPlanPermissions(
  ["view", "create", "edit", "delete"].map((action) => row(action, "tasks"))
    .concat(["view", "edit"].map((action) => row(action, "origin_links")))
);

test("who added a task never reaches the board", () => {
  assert.equal("created_by" in toBoardTask(task, everything, "me"), false);
});

test("delete: any task with delete, your own with create, nothing otherwise", () => {
  const can = (permissions: typeof everything, userId: string, created_by: string | null = "me") =>
    toBoardTask({ ...task, created_by }, permissions, userId).can_delete;
  const createOnly = { ...NO_PLAN_PERMISSIONS, canView: true, canCreate: true };

  assert.equal(can(everything, "someone else"), true);
  assert.equal(can(createOnly, "me"), true);
  assert.equal(can(createOnly, "someone else"), false);
  assert.equal(can(createOnly, "me", null), false);
  assert.equal(can({ ...NO_PLAN_PERMISSIONS, canView: true, canEdit: true }, "me"), false);
});

test("the origin sheet goes only to people who may see it", () => {
  const withoutLinks = { ...everything, canViewOriginLinks: false };
  assert.deepEqual(
    [toBoardTask(task, withoutLinks, "me").origin_sheet_id, toBoardTask(task, withoutLinks, "me").origin_sheet_code],
    [null, null]
  );
  assert.equal(toBoardTask(task, everything, "me").origin_sheet_code, "RC-0001");
});
