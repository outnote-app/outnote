import React, { useEffect, useState } from "react";
import {
  ArrowUpRight,
  Calendar,
  Check,
  ExternalLink,
  Flag,
  MessageSquare,
  Send,
  User,
  X,
} from "lucide-react";
import { openExternalUrl } from "../lib/api";
import type { DetectedNoteTask } from "../lib/noteTaskBridgeExtension";
import { parseTaskQuickAdd } from "../lib/taskQuickAdd";
import type {
  PromoteTaskOptions,
  TaskCollaborator,
  TaskComment,
  TaskItem,
  TaskProject,
  UpdateTaskPatch,
} from "../lib/types";

export type TaskBridgePopoverState =
  | {
      mode: "send";
      top: number;
      left: number;
      task: DetectedNoteTask;
    }
  | {
      mode: "batch";
      top: number;
      left: number;
      tasks: DetectedNoteTask[];
    }
  | {
      mode: "peek";
      top: number;
      left: number;
      taskId: string;
    };

interface TaskBridgePopoverProps {
  state: TaskBridgePopoverState | null;
  onClose: () => void;
  projects: TaskProject[];
  collaborators: TaskCollaborator[];
  tasks: TaskItem[];
  defaultProjectId: string | null;
  onSendSingle: (
    lineIndex: number,
    projectId: string | null,
    options: PromoteTaskOptions,
  ) => Promise<void>;
  onSendBatch: (
    items: DetectedNoteTask[],
    projectId: string | null,
    dueString: string | null,
  ) => Promise<void>;
  onToggleComplete: (taskId: string, completed: boolean) => Promise<void>;
  onUpdateTask: (taskId: string, patch: UpdateTaskPatch) => Promise<void>;
  onLoadComments: (taskId: string) => Promise<TaskComment[]>;
  onCreateComment: (taskId: string, content: string) => Promise<TaskComment | null>;
  onOpenInTasks: (remoteId: string) => void;
}

function clampPosition(top: number, left: number): { top: number; left: number } {
  const width = 312;
  const maxLeft = Math.max(12, window.innerWidth - width - 16);
  const maxTop = Math.max(48, window.innerHeight - 360);
  return {
    top: Math.max(48, Math.min(top, maxTop)),
    left: Math.max(12, Math.min(left, maxLeft)),
  };
}

function matchCollaborator(
  collaborators: TaskCollaborator[],
  mentionedName: string | null,
): TaskCollaborator | null {
  if (!mentionedName) return null;
  const needle = mentionedName.toLowerCase();
  return (
    collaborators.find(
      (c) =>
        c.name.toLowerCase().startsWith(needle) ||
        c.name.toLowerCase().includes(needle) ||
        (c.email?.toLowerCase().startsWith(needle) ?? false),
    ) ?? null
  );
}

export const TaskBridgePopover: React.FC<TaskBridgePopoverProps> = ({
  state,
  onClose,
  projects,
  collaborators,
  tasks,
  defaultProjectId,
  onSendSingle,
  onSendBatch,
  onToggleComplete,
  onUpdateTask,
  onLoadComments,
  onCreateComment,
  onOpenInTasks,
}) => {
  const [title, setTitle] = useState("");
  const [projectId, setProjectId] = useState("");
  const [due, setDue] = useState("");
  const [assigneeId, setAssigneeId] = useState("");
  const [priority, setPriority] = useState<1 | 2 | 3 | 4>(4);
  const [selectedLines, setSelectedLines] = useState<Set<number>>(() => new Set());
  const [busy, setBusy] = useState(false);

  const [comments, setComments] = useState<TaskComment[]>([]);
  const [commentDraft, setCommentDraft] = useState("");

  const peekTask =
    state?.mode === "peek" ? tasks.find((t) => t.id === state.taskId) ?? null : null;

  useEffect(() => {
    if (!state) return;
    const fallbackProject =
      defaultProjectId ??
      projects.find((p) => p.isInbox)?.id ??
      projects[0]?.id ??
      "";

    if (state.mode === "send") {
      const parsed = parseTaskQuickAdd(state.task.text, collaborators, projects);
      const mentioned = matchCollaborator(collaborators, state.task.mentionedName);
      setTitle(parsed.title || state.task.text);
      setProjectId(parsed.project?.id ?? fallbackProject);
      setDue(parsed.dueString ?? "");
      setAssigneeId(parsed.assignee?.remoteId ?? mentioned?.remoteId ?? "");
      setPriority(parsed.priority);
    } else if (state.mode === "batch") {
      setProjectId(fallbackProject);
      setDue("");
      setSelectedLines(new Set(state.tasks.map((t) => t.lineIndex)));
    } else if (state.mode === "peek") {
      const target = tasks.find((t) => t.id === state.taskId);
      setDue(target?.dueString ?? target?.dueDate?.slice(0, 10) ?? "");
      setComments([]);
      setCommentDraft("");
      if (target) {
        void onLoadComments(target.id).then(setComments).catch(() => {});
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  useEffect(() => {
    if (!state) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [state, onClose]);

  if (!state) return null;

  const pos = clampPosition(state.top, state.left);

  const handleSendSingle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (state.mode !== "send" || !title.trim() || busy) return;
    setBusy(true);
    try {
      const opts: PromoteTaskOptions = {
        titleOverride: title.trim(),
        dueString: due.trim() || undefined,
        priority,
        assigneeRemoteId: assigneeId || undefined,
      };
      await onSendSingle(state.task.lineIndex, projectId || null, opts);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const handleSendBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (state.mode !== "batch" || busy) return;
    const chosen = state.tasks.filter((t) => selectedLines.has(t.lineIndex));
    if (chosen.length === 0) return;
    setBusy(true);
    try {
      await onSendBatch(chosen, projectId || null, due.trim() || null);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="fixed inset-0 z-40" onClick={onClose} />
      <div
        role="dialog"
        aria-label={
          state.mode === "send"
            ? "Send task to Todoist"
            : state.mode === "batch"
              ? "Send tasks to Todoist"
              : "Linked Todoist task"
        }
        className="fixed z-50 w-[312px] rounded-2xl p-3.5"
        style={{
          top: pos.top,
          left: pos.left,
          background: "var(--bg-elevated)",
          boxShadow: "var(--shadow-pop)",
          border: "1px solid var(--border-subtle)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {state.mode === "send" && (
          <form onSubmit={(e) => void handleSendSingle(e)} className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span
                className="text-[10.5px] font-semibold uppercase tracking-wider"
                style={{ color: "var(--text-muted)" }}
              >
                Send to Todoist
              </span>
              <button
                type="button"
                className="icon-btn"
                style={{ width: 22, height: 22 }}
                onClick={onClose}
                aria-label="Close popover"
              >
                <X size={13} />
              </button>
            </div>

            <input
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Task title"
              className="w-full rounded-lg px-2.5 py-1.5 text-[13px] outline-none"
              style={{
                background: "var(--bg-sidebar)",
                border: "1px solid var(--border-strong)",
                color: "var(--text-primary)",
              }}
            />

            <div className="grid grid-cols-2 gap-1.5 text-[11.5px]">
              <select
                aria-label="Project"
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                className="rounded-lg px-2 py-1.5 outline-none"
                style={{
                  background: "var(--bg-sidebar)",
                  border: "1px solid var(--border-subtle)",
                  color: "var(--text-primary)",
                }}
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>

              <select
                aria-label="Priority"
                value={priority}
                onChange={(e) => setPriority(Number(e.target.value) as 1 | 2 | 3 | 4)}
                className="rounded-lg px-2 py-1.5 outline-none"
                style={{
                  background: "var(--bg-sidebar)",
                  border: "1px solid var(--border-subtle)",
                  color: "var(--text-primary)",
                }}
              >
                <option value={1}>P1 Urgent</option>
                <option value={2}>P2 High</option>
                <option value={3}>P3 Medium</option>
                <option value={4}>P4 Normal</option>
              </select>
            </div>

            <div className="flex items-center gap-1.5 text-[11.5px]">
              <div
                className="flex flex-1 items-center gap-1 rounded-lg px-2 py-1"
                style={{
                  background: "var(--bg-sidebar)",
                  border: "1px solid var(--border-subtle)",
                }}
              >
                <Calendar size={12} style={{ color: "var(--text-muted)" }} />
                <input
                  value={due}
                  onChange={(e) => setDue(e.target.value)}
                  placeholder="Due (today, Fri…)"
                  className="w-full bg-transparent outline-none"
                  style={{ color: "var(--text-primary)" }}
                />
              </div>
              <button
                type="button"
                onClick={() => setDue("today")}
                className="rounded-md px-2 py-1 text-[10.5px] font-medium hover:bg-[var(--bg-active)]"
                style={{ background: "var(--bg-hover)", color: "var(--text-secondary)" }}
              >
                Today
              </button>
              <button
                type="button"
                onClick={() => setDue("tomorrow")}
                className="rounded-md px-2 py-1 text-[10.5px] font-medium hover:bg-[var(--bg-active)]"
                style={{ background: "var(--bg-hover)", color: "var(--text-secondary)" }}
              >
                Tmrw
              </button>
            </div>

            {collaborators.length > 0 && (
              <div
                className="flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11.5px]"
                style={{
                  background: "var(--bg-sidebar)",
                  border: "1px solid var(--border-subtle)",
                }}
              >
                <User size={12} style={{ color: "var(--text-muted)" }} />
                <select
                  aria-label="Assignee"
                  value={assigneeId}
                  onChange={(e) => setAssigneeId(e.target.value)}
                  className="w-full bg-transparent outline-none"
                  style={{ color: "var(--text-primary)" }}
                >
                  <option value="">Unassigned</option>
                  {collaborators.map((c) => (
                    <option key={c.remoteId} value={c.remoteId}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="flex items-center justify-end gap-1.5 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg px-2.5 py-1 text-[11.5px]"
                style={{ color: "var(--text-secondary)" }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!title.trim() || busy}
                className="inline-flex items-center gap-1 rounded-lg px-3 py-1 text-[12px] font-semibold disabled:opacity-45"
                style={{ background: "var(--accent)", color: "var(--accent-text)" }}
              >
                <ArrowUpRight size={12.5} />
                {busy ? "Sending…" : "Send to Todoist"}
              </button>
            </div>
          </form>
        )}

        {state.mode === "batch" && (
          <form onSubmit={(e) => void handleSendBatch(e)} className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span
                className="text-[10.5px] font-semibold uppercase tracking-wider"
                style={{ color: "var(--text-muted)" }}
              >
                Send {selectedLines.size} task{selectedLines.size === 1 ? "" : "s"}
              </span>
              <button
                type="button"
                className="icon-btn"
                style={{ width: 22, height: 22 }}
                onClick={onClose}
                aria-label="Close popover"
              >
                <X size={13} />
              </button>
            </div>

            <div className="max-h-[168px] overflow-y-auto space-y-1 pr-1">
              {state.tasks.map((item) => {
                const checked = selectedLines.has(item.lineIndex);
                return (
                  <label
                    key={item.lineIndex}
                    className="flex cursor-pointer items-start gap-2 rounded-lg px-2 py-1 text-[12px] hover:bg-[var(--bg-hover)]"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => {
                        setSelectedLines((prev) => {
                          const next = new Set(prev);
                          if (next.has(item.lineIndex)) next.delete(item.lineIndex);
                          else next.add(item.lineIndex);
                          return next;
                        });
                      }}
                      className="mt-0.5 h-3.5 w-3.5 accent-[#d44d49]"
                    />
                    <span className="min-w-0 flex-1 truncate" style={{ color: "var(--text-primary)" }}>
                      {item.text}
                    </span>
                    {item.mentionedName && (
                      <span
                        className="shrink-0 rounded px-1 text-[10px]"
                        style={{
                          background: "var(--mention-user-bg)",
                          color: "var(--mention-user-text)",
                        }}
                      >
                        @{item.mentionedName}
                      </span>
                    )}
                  </label>
                );
              })}
            </div>

            <div className="grid grid-cols-2 gap-1.5 text-[11.5px]">
              <select
                aria-label="Destination project"
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                className="rounded-lg px-2 py-1.5 outline-none"
                style={{
                  background: "var(--bg-sidebar)",
                  border: "1px solid var(--border-subtle)",
                  color: "var(--text-primary)",
                }}
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <div className="flex items-center gap-1">
                <input
                  value={due}
                  onChange={(e) => setDue(e.target.value)}
                  placeholder="Due (optional)"
                  className="w-full rounded-lg px-2 py-1.5 outline-none"
                  style={{
                    background: "var(--bg-sidebar)",
                    border: "1px solid var(--border-subtle)",
                    color: "var(--text-primary)",
                  }}
                />
                <button
                  type="button"
                  onClick={() => setDue("today")}
                  className="shrink-0 rounded-md px-1.5 py-1 text-[10px] font-medium"
                  style={{ background: "var(--bg-hover)", color: "var(--text-secondary)" }}
                >
                  Today
                </button>
              </div>
            </div>

            <div className="flex items-center justify-end gap-1.5 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg px-2.5 py-1 text-[11.5px]"
                style={{ color: "var(--text-secondary)" }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={selectedLines.size === 0 || busy}
                className="rounded-lg px-3 py-1 text-[12px] font-semibold disabled:opacity-45"
                style={{ background: "var(--accent)", color: "var(--accent-text)" }}
              >
                {busy
                  ? "Sending…"
                  : `Send ${selectedLines.size} task${selectedLines.size === 1 ? "" : "s"}`}
              </button>
            </div>
          </form>
        )}

        {state.mode === "peek" && peekTask && (
          <div className="space-y-2.5">
            <div className="flex items-start gap-2">
              <button
                type="button"
                aria-label={peekTask.completed ? "Reopen task" : "Complete task"}
                onClick={() => void onToggleComplete(peekTask.id, !peekTask.completed)}
                className="mt-0.5 flex h-[17px] w-[17px] shrink-0 items-center justify-center rounded-full border-[1.6px]"
                style={{
                  borderColor:
                    peekTask.priority === 1
                      ? "var(--accent)"
                      : peekTask.priority === 2
                        ? "#c28c45"
                        : peekTask.priority === 3
                          ? "#4e7ab5"
                          : "var(--border-strong)",
                  background: peekTask.completed ? "var(--accent)" : "transparent",
                  color: "#fff",
                }}
              >
                {peekTask.completed && <Check size={10} strokeWidth={2.5} />}
              </button>
              <div className="min-w-0 flex-1">
                <div
                  className={`text-[13px] font-semibold leading-snug ${peekTask.completed ? "line-through opacity-55" : ""}`}
                  style={{ color: "var(--text-primary)" }}
                >
                  {peekTask.title}
                </div>
                {peekTask.projectId && (
                  <div className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                    #{projects.find((p) => p.id === peekTask.projectId)?.name ?? "Todoist"}
                  </div>
                )}
              </div>
              <button
                type="button"
                className="icon-btn"
                style={{ width: 22, height: 22 }}
                onClick={onClose}
                aria-label="Close popover"
              >
                <X size={13} />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-1.5 text-[11.5px]">
              <div
                className="flex items-center gap-1 rounded-lg px-2 py-1"
                style={{
                  background: "var(--bg-sidebar)",
                  border: "1px solid var(--border-subtle)",
                }}
              >
                <Calendar size={11.5} style={{ color: "var(--text-muted)" }} />
                <input
                  value={due}
                  onChange={(e) => setDue(e.target.value)}
                  onBlur={() => {
                    const trimmed = due.trim();
                    if (!trimmed && peekTask.dueDate) {
                      void onUpdateTask(peekTask.id, { clearDue: true });
                    } else if (
                      trimmed &&
                      trimmed !== (peekTask.dueString ?? peekTask.dueDate?.slice(0, 10))
                    ) {
                      void onUpdateTask(peekTask.id, { dueString: trimmed });
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                  }}
                  placeholder="Due date"
                  className="w-full bg-transparent outline-none"
                  style={{ color: "var(--text-primary)" }}
                />
              </div>
              <div
                className="flex items-center gap-1 rounded-lg px-2 py-1"
                style={{
                  background: "var(--bg-sidebar)",
                  border: "1px solid var(--border-subtle)",
                }}
              >
                <Flag size={11.5} style={{ color: "var(--text-muted)" }} />
                <select
                  aria-label="Task priority"
                  value={peekTask.priority}
                  onChange={(e) =>
                    void onUpdateTask(peekTask.id, {
                      priority: Number(e.target.value) as 1 | 2 | 3 | 4,
                    })
                  }
                  className="w-full bg-transparent outline-none"
                  style={{ color: "var(--text-primary)" }}
                >
                  <option value={1}>P1 Urgent</option>
                  <option value={2}>P2 High</option>
                  <option value={3}>P3 Medium</option>
                  <option value={4}>P4 Normal</option>
                </select>
              </div>
            </div>

            {collaborators.length > 0 && (
              <div
                className="flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11.5px]"
                style={{
                  background: "var(--bg-sidebar)",
                  border: "1px solid var(--border-subtle)",
                }}
              >
                <User size={11.5} style={{ color: "var(--text-muted)" }} />
                <select
                  aria-label="Task assignee"
                  value={peekTask.assigneeId ?? ""}
                  onChange={(e) =>
                    void onUpdateTask(
                      peekTask.id,
                      e.target.value
                        ? { assigneeRemoteId: e.target.value }
                        : { clearAssignee: true },
                    )
                  }
                  className="w-full bg-transparent outline-none"
                  style={{ color: "var(--text-primary)" }}
                >
                  <option value="">Unassigned</option>
                  {collaborators.map((c) => (
                    <option key={c.remoteId} value={c.remoteId}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div
              className="space-y-1.5 pt-2"
              style={{ borderTop: "1px solid var(--border-subtle)" }}
            >
              <div
                className="flex items-center gap-1 text-[10.5px] font-medium"
                style={{ color: "var(--text-muted)" }}
              >
                <MessageSquare size={11} />
                {comments.length} comment{comments.length === 1 ? "" : "s"}
              </div>
              {comments.slice(-2).map((c) => (
                <div key={c.id} className="text-[11.5px] leading-snug">
                  <span className="font-semibold" style={{ color: "var(--text-primary)" }}>
                    {c.authorName}:
                  </span>{" "}
                  <span style={{ color: "var(--text-secondary)" }}>{c.contentMd}</span>
                </div>
              ))}
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!commentDraft.trim()) return;
                  const created = await onCreateComment(peekTask.id, commentDraft.trim());
                  if (created) setComments((prev) => [...prev, created]);
                  setCommentDraft("");
                }}
                className="flex items-center gap-1 rounded-lg px-2 py-1"
                style={{
                  background: "var(--bg-sidebar)",
                  border: "1px solid var(--border-subtle)",
                }}
              >
                <input
                  value={commentDraft}
                  onChange={(e) => setCommentDraft(e.target.value)}
                  placeholder="Quick comment…"
                  className="flex-1 bg-transparent text-[11.5px] outline-none"
                  style={{ color: "var(--text-primary)" }}
                />
                <button
                  type="submit"
                  disabled={!commentDraft.trim()}
                  className="text-[var(--accent)] disabled:opacity-35"
                  aria-label="Send comment"
                >
                  <Send size={11.5} />
                </button>
              </form>
            </div>

            <div
              className="flex items-center justify-between pt-2 text-[11.5px]"
              style={{ borderTop: "1px solid var(--border-subtle)" }}
            >
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenInTasks(peekTask.remoteId);
                }}
                className="font-medium hover:underline"
                style={{ color: "var(--accent)" }}
              >
                Open in Tasks →
              </button>
              {peekTask.remoteUrl && (
                <button
                  type="button"
                  onClick={() => void openExternalUrl(peekTask.remoteUrl!)}
                  className="inline-flex items-center gap-1 hover:underline"
                  style={{ color: "var(--text-muted)" }}
                >
                  <ExternalLink size={11} /> Todoist
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </>
  );
};
