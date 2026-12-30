import type { TaskItem } from "./types";

export function isTaskAssignedToOther(
  task: TaskItem,
  myRemoteUserId?: string | null,
): boolean {
  if (!task.assigneeId || !myRemoteUserId) return false;
  return task.assigneeId !== myRemoteUserId;
}

export function isPersonalScheduleTask(
  task: TaskItem,
  myRemoteUserId?: string | null,
): boolean {
  return !isTaskAssignedToOther(task, myRemoteUserId);
}

export function matchesTaskFilterQuery(
  task: TaskItem,
  rawQuery: string,
  myRemoteUserId: string | null | undefined,
  todayIso: string,
): boolean {
  if (task.completed) return false;
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;

  const clauses = q
    .split("&")
    .map((c) => c.trim())
    .filter(Boolean);

  for (const clause of clauses) {
    if (clause.includes("assigned to: others")) {
      if (!isTaskAssignedToOther(task, myRemoteUserId)) return false;
    } else if (clause.includes("assigned to: me")) {
      if (!myRemoteUserId || task.assigneeId !== myRemoteUserId) return false;
    } else if (clause === "assigned") {
      if (!task.assigneeId) return false;
    } else if (clause === "overdue") {
      if (!task.dueDate || task.dueDate.slice(0, 10) >= todayIso) return false;
    } else if (clause.includes("today")) {
      if (!task.dueDate || task.dueDate.slice(0, 10) > todayIso) return false;
    } else if (/^p[1-4]$/.test(clause)) {
      const targetP = Number(clause.slice(1));
      if (task.priority !== targetP) return false;
    } else if (clause.startsWith("#")) {
      const label = clause.slice(1);
      if (!task.labels.some((l) => l.toLowerCase() === label)) return false;
    }
  }
  return true;
}
