import React, { useMemo, useState } from "react";
import { ArrowRight, Check, Plus, X } from "lucide-react";
import { isPersonalScheduleTask } from "../lib/taskFilters";
import { parseTaskQuickAdd } from "../lib/taskQuickAdd";
import type { TaskCollaborator, TaskItem, TaskProject } from "../lib/types";

interface TodayDrawerProps {
  open: boolean;
  onClose: () => void;
  tasks: TaskItem[];
  projects: TaskProject[];
  collaborators: TaskCollaborator[];
  myRemoteUserId?: string | null;
  onToggleComplete: (taskId: string, completed: boolean) => void;
  onQuickAdd: (rawText: string, projectId: string | null) => Promise<void>;
  onOpenFullTasks: () => void;
  onDropNoteTaskToToday?: (payload: {
    noteId: string;
    lineIndex: number;
    text?: string;
    freshMd?: string;
  }) => Promise<void>;
}

function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export const TodayDrawer: React.FC<TodayDrawerProps> = ({
  open,
  onClose,
  tasks,
  projects,
  collaborators,
  myRemoteUserId = null,
  onToggleComplete,
  onQuickAdd,
  onOpenFullTasks,
  onDropNoteTaskToToday,
}) => {
  const [draft, setDraft] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const today = todayIso();

  const dueTasks = useMemo(
    () =>
      tasks
        .filter(
          (t) =>
            !t.completed &&
            isPersonalScheduleTask(t, myRemoteUserId) &&
            t.dueDate &&
            t.dueDate.slice(0, 10) <= today,
        )
        .sort((a, b) => (a.dueDate || "").localeCompare(b.dueDate || "")),
    [tasks, today, myRemoteUserId],
  );

  const projectNameById = useMemo(
    () => new Map(projects.map((p) => [p.id, p.name])),
    [projects],
  );

  if (!open) return null;

  const parsed = draft.trim() ? parseTaskQuickAdd(draft, collaborators, projects) : null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.trim()) return;
    await onQuickAdd(draft.trim(), parsed?.project?.id ?? null);
    setDraft("");
  };

  return (
    <aside
      aria-label="Today Tasks Drawer"
      onDragOver={(e) => {
        if (!Array.from(e.dataTransfer?.types ?? []).includes("application/x-outnote-note-task")) {
          return;
        }
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
        if (!dragOver) setDragOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setDragOver(false);
        }
      }}
      onDrop={(e) => {
        const raw = e.dataTransfer?.getData("application/x-outnote-note-task");
        setDragOver(false);
        if (!raw || !onDropNoteTaskToToday) return;
        e.preventDefault();
        try {
          const payload = JSON.parse(raw) as {
            noteId: string;
            lineIndex: number;
            text?: string;
            freshMd?: string;
          };
          void onDropNoteTaskToToday(payload);
        } catch {
          // Ignore malformed payload
        }
      }}
      className="flex h-full w-[280px] shrink-0 flex-col transition-colors"
      style={{
        background: dragOver ? "var(--bg-active)" : "var(--bg-list)",
        borderLeft: dragOver ? "2px dashed var(--accent)" : "1px solid var(--border-subtle)",
      }}
    >
      <div
        className="flex items-center justify-between px-4 py-3"
        style={{ borderBottom: "1px solid var(--border-subtle)" }}
      >
        <div className="flex items-center gap-2">
          <span className="text-[13px] font-semibold" style={{ color: "var(--text-primary)" }}>
            Today
          </span>
          {dueTasks.length > 0 && (
            <span className="text-[11px] font-semibold tabular-nums" style={{ color: "var(--accent)" }}>
              {dueTasks.length}
            </span>
          )}
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close Today drawer">
          <X size={15} />
        </button>
      </div>

      {dragOver && (
        <div
          className="mx-3 mt-2.5 rounded-xl px-3 py-2 text-center text-[11.5px] font-medium"
          style={{
            border: "1px dashed var(--accent)",
            background: "var(--bg-editor)",
            color: "var(--accent)",
          }}
        >
          Drop to add to Today
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        {dueTasks.length === 0 ? (
          <div className="py-10 text-center text-[12px]" style={{ color: "var(--text-muted)" }}>
            Nothing due today. Drag a checkbox here or add one below.
          </div>
        ) : (
          dueTasks.map((t) => {
            const overdue = Boolean(t.dueDate && t.dueDate.slice(0, 10) < today);
            const projectName = t.projectId ? projectNameById.get(t.projectId) ?? "Todoist" : "Todoist";
            const ringColor =
              t.priority === 1
                ? "var(--accent)"
                : t.priority === 2
                  ? "#c28c45"
                  : t.priority === 3
                    ? "#4e7ab5"
                    : "var(--border-strong)";
            return (
              <div
                key={t.id}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer?.setData(
                    "application/x-outnote-todoist-task",
                    JSON.stringify({
                      taskId: t.id,
                      remoteId: t.remoteId,
                      title: t.title,
                      projectName,
                      dueLabel: overdue ? t.dueDate?.slice(0, 10) : "Today",
                    }),
                  );
                }}
                title="Drag into note to embed as a live synced task"
                className="flex cursor-grab items-start gap-2.5 rounded-xl px-2.5 py-2 transition-colors hover:bg-[var(--bg-hover)] active:cursor-grabbing"
              >
                <button
                  type="button"
                  aria-label={`Complete ${t.title}`}
                  onClick={() => onToggleComplete(t.id, !t.completed)}
                  className="mt-0.5 flex h-[16px] w-[16px] shrink-0 items-center justify-center rounded-full border-[1.6px]"
                  style={{
                    borderColor: ringColor,
                    background: t.completed ? "var(--accent)" : "transparent",
                    color: "#fff",
                  }}
                >
                  {t.completed && <Check size={10} strokeWidth={2.5} />}
                </button>
                <div className="min-w-0 flex-1">
                  <div
                    className={`text-[12.5px] leading-snug ${t.completed ? "line-through opacity-50" : ""}`}
                    style={{ color: "var(--text-primary)" }}
                  >
                    {t.title}
                  </div>
                  <div
                    className="mt-0.5 flex items-center gap-1.5 text-[10.8px]"
                    style={{ color: overdue ? "var(--accent)" : "var(--text-muted)" }}
                  >
                    <span>{overdue ? t.dueDate?.slice(0, 10) : "Today"}</span>
                    {t.projectId && projectNameById.get(t.projectId) && (
                      <>
                        <span>·</span>
                        <span className="truncate">{projectNameById.get(t.projectId)}</span>
                      </>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      <div className="p-3 space-y-2" style={{ borderTop: "1px solid var(--border-subtle)" }}>
        <form
          onSubmit={(e) => void submit(e)}
          className="flex items-center gap-1.5 rounded-xl px-2.5 py-1.5"
          style={{ background: "var(--bg-editor)", border: "1px solid var(--border-strong)" }}
        >
          <Plus size={13} style={{ color: "var(--accent)" }} />
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Add task… today @Alex p1"
            className="flex-1 bg-transparent text-[12px] outline-none"
            style={{ color: "var(--text-primary)" }}
          />
        </form>
        <button
          type="button"
          onClick={onOpenFullTasks}
          className="flex w-full items-center justify-center gap-1 rounded-lg py-1.5 text-[11.5px] font-medium hover:bg-[var(--bg-hover)]"
          style={{ color: "var(--text-secondary)" }}
        >
          Open Tasks view <ArrowRight size={12} />
        </button>
      </div>
    </aside>
  );
};
