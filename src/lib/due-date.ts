export type Urgency = "overdue" | "soon" | "normal";

/** Due today or earlier is overdue; within two days is soon. */
export function getUrgency(dueDate: string | null, now = new Date()): Urgency {
  if (!dueDate) return "normal";
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const due = new Date(dueDate + "T00:00:00");
  const diffDays = Math.ceil((due.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays <= 0) return "overdue";
  if (diffDays <= 2) return "soon";
  return "normal";
}

/** "20 dic", from "2026-12-20". */
export function formatDueDate(dueDate: string): string {
  return new Date(dueDate + "T00:00:00").toLocaleDateString("es-MX", {
    day: "numeric",
    month: "short",
  });
}
