import assert from "node:assert/strict";
import { test } from "node:test";
import { formatDueDate, getUrgency } from "./due-date.ts";

const now = new Date("2026-12-18T15:00:00");

test("due today or earlier is overdue, within two days is soon", () => {
  assert.equal(getUrgency("2026-12-17", now), "overdue");
  assert.equal(getUrgency("2026-12-18", now), "overdue");
  assert.equal(getUrgency("2026-12-19", now), "soon");
  assert.equal(getUrgency("2026-12-20", now), "soon");
  assert.equal(getUrgency("2026-12-21", now), "normal");
  assert.equal(getUrgency(null, now), "normal");
});

test("the date is shown as day and month, in Spanish", () => {
  assert.match(formatDueDate("2026-12-20"), /^20 dic/);
});
