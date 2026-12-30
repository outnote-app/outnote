import React, { useEffect, useState } from "react";
import { CheckSquare, FileText, X } from "lucide-react";
import { parseTaskQuickAdd } from "../lib/taskQuickAdd";
import type { TaskCollaborator, TaskProject } from "../lib/types";

interface QuickCaptureModalProps {
  open: boolean;
  onClose: () => void;
  hasTaskAccount: boolean;
  projects: TaskProject[];
  collaborators: TaskCollaborator[];
  defaultProjectId: string | null;
  onCaptureTask: (rawText: string, projectId: string | null) => Promise<void>;
  onCaptureNote: (text: string, target: "daily" | "new") => Promise<void>;
}

export const QuickCaptureModal: React.FC<QuickCaptureModalProps> = ({
  open,
  onClose,
  hasTaskAccount,
  projects,
  collaborators,
  defaultProjectId,
  onCaptureTask,
  onCaptureNote,
}) => {
  const [mode, setMode] = useState<"note" | "task">(hasTaskAccount ? "task" : "note");
  const [noteTarget, setNoteTarget] = useState<"daily" | "new">("daily");
  const [text, setText] = useState("");
  const [projectId, setProjectId] = useState(defaultProjectId ?? "");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setMode(hasTaskAccount ? "task" : "note");
    setProjectId(defaultProjectId ?? projects.find((p) => p.isInbox)?.id ?? projects[0]?.id ?? "");
    setText("");
  }, [open, hasTaskAccount, defaultProjectId, projects]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "Tab" && hasTaskAccount && !e.shiftKey) {
        e.preventDefault();
        setMode((m) => (m === "task" ? "note" : "task"));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, hasTaskAccount, onClose]);

  if (!open) return null;

  const parsed =
    mode === "task" && text.trim()
      ? parseTaskQuickAdd(text, collaborators, projects)
      : null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim() || busy) return;
    setBusy(true);
    try {
      if (mode === "task" && hasTaskAccount) {
        await onCaptureTask(
          text.trim(),
          parsed?.project?.id ?? (projectId || defaultProjectId),
        );
      } else {
        await onCaptureNote(text.trim(), noteTarget);
      }
      setText("");
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[14vh] px-4"
      style={{ background: "rgba(18, 16, 14, 0.42)", backdropFilter: "blur(4px)" }}
      onClick={onClose}
    >
      <form
        role="dialog"
        aria-label="Quick Capture"
        onSubmit={(e) => void handleSubmit(e)}
        className="w-full max-w-[520px] overflow-hidden rounded-2xl p-4 space-y-3"
        style={{
          background: "var(--bg-elevated)",
          boxShadow: "var(--shadow-pop)",
          border: "1px solid var(--border-subtle)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1 rounded-xl p-0.5" style={{ background: "var(--bg-sidebar)" }}>
            <button
              type="button"
              onClick={() => setMode("note")}
              className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11.5px] font-medium transition-colors"
              style={{
                background: mode === "note" ? "var(--bg-editor)" : "transparent",
                color: mode === "note" ? "var(--text-primary)" : "var(--text-muted)",
                boxShadow: mode === "note" ? "var(--shadow-card)" : "none",
              }}
            >
              <FileText size={12} /> Note
            </button>
            {hasTaskAccount && (
              <button
                type="button"
                onClick={() => setMode("task")}
                className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11.5px] font-medium transition-colors"
                style={{
                  background: mode === "task" ? "var(--bg-editor)" : "transparent",
                  color: mode === "task" ? "var(--text-primary)" : "var(--text-muted)",
                  boxShadow: mode === "task" ? "var(--shadow-card)" : "none",
                }}
              >
                <CheckSquare size={12} /> Task
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            {hasTaskAccount && (
              <span className="text-[10.5px]" style={{ color: "var(--text-faint)" }}>
                Tab to switch
              </span>
            )}
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close quick capture">
              <X size={14} />
            </button>
          </div>
        </div>

        <input
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={
            mode === "task"
              ? "Call vendor tomorrow @Priya p1 #ops"
              : noteTarget === "daily"
                ? "Jot a thought for Today's Daily Note…"
                : "Title or quick note thought…"
          }
          className="w-full rounded-xl px-3.5 py-2.5 text-[14px] outline-none"
          style={{
            background: "var(--bg-editor)",
            border: "1px solid var(--border-strong)",
            color: "var(--text-primary)",
          }}
        />

        {mode === "task" && parsed && (parsed.dueString || parsed.assignee || parsed.priority < 4 || parsed.project) && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            {parsed.dueString && (
              <span className="rounded-md px-2 py-0.5" style={{ background: "var(--callout-tip-bg)", color: "var(--calc-result)" }}>
                {parsed.dueString}
              </span>
            )}
            {parsed.assignee && (
              <span className="rounded-md px-2 py-0.5" style={{ background: "var(--mention-group-bg)", color: "var(--mention-group-text)" }}>
                @{parsed.assignee.name}
              </span>
            )}
            {parsed.priority < 4 && (
              <span className="rounded-md px-2 py-0.5 font-semibold" style={{ background: "var(--bg-active)", color: "var(--accent)" }}>
                P{parsed.priority}
              </span>
            )}
            {parsed.project && (
              <span className="rounded-md px-2 py-0.5" style={{ background: "var(--bg-hover)", color: "var(--text-primary)" }}>
                #{parsed.project.name}
              </span>
            )}
          </div>
        )}

        <div className="flex items-center justify-between gap-2 pt-0.5">
          {mode === "task" ? (
            <select
              aria-label="Capture project"
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              className="rounded-lg px-2.5 py-1.5 text-[12px] outline-none"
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
          ) : (
            <div className="flex items-center gap-1.5 text-[11.5px]">
              <button
                type="button"
                onClick={() => setNoteTarget("daily")}
                className="rounded-full px-2.5 py-1 font-medium"
                style={{
                  background: noteTarget === "daily" ? "var(--bg-active)" : "var(--bg-sidebar)",
                  color: noteTarget === "daily" ? "var(--accent)" : "var(--text-secondary)",
                }}
              >
                Today's Note
              </button>
              <button
                type="button"
                onClick={() => setNoteTarget("new")}
                className="rounded-full px-2.5 py-1 font-medium"
                style={{
                  background: noteTarget === "new" ? "var(--bg-active)" : "var(--bg-sidebar)",
                  color: noteTarget === "new" ? "var(--accent)" : "var(--text-secondary)",
                }}
              >
                New Note
              </button>
            </div>
          )}

          <button
            type="submit"
            disabled={!text.trim() || busy}
            className="rounded-lg px-3.5 py-1.5 text-[12px] font-semibold disabled:opacity-45"
            style={{ background: "var(--accent)", color: "var(--accent-text)" }}
          >
            {busy ? "Saving…" : mode === "task" ? "Add Task" : noteTarget === "daily" ? "Append" : "Create"}
          </button>
        </div>
      </form>
    </div>
  );
};
