import React, { useState } from "react";
import { Plus, X } from "lucide-react";
import { parseTaskQuickAdd } from "../lib/taskQuickAdd";
import type { TaskCollaborator, TaskProject } from "../lib/types";

interface QuickTaskModalProps {
  open: boolean;
  onClose: () => void;
  projects: TaskProject[];
  collaborators: TaskCollaborator[];
  defaultProjectId: string | null;
  onSubmit: (rawText: string, projectId: string | null) => Promise<void>;
}

export const QuickTaskModal: React.FC<QuickTaskModalProps> = ({
  open,
  onClose,
  projects,
  collaborators,
  defaultProjectId,
  onSubmit,
}) => {
  const [text, setText] = useState("");
  const [projectId, setProjectId] = useState<string>(defaultProjectId ?? "");
  const [busy, setBusy] = useState(false);

  if (!open) return null;

  const parsed = parseTaskQuickAdd(text, collaborators, projects);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim() || busy) return;
    setBusy(true);
    try {
      await onSubmit(text.trim(), parsed.project?.id ?? (projectId || defaultProjectId));
      setText("");
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[16vh] px-4"
      style={{ background: "rgba(18, 16, 14, 0.38)", backdropFilter: "blur(3px)" }}
      onClick={onClose}
    >
      <form
        role="dialog"
        aria-label="Quick Add Task"
        onSubmit={(e) => void handleSave(e)}
        className="w-full max-w-[500px] overflow-hidden rounded-2xl p-4 space-y-3"
        style={{
          background: "var(--bg-elevated)",
          boxShadow: "var(--shadow-pop)",
          border: "1px solid var(--border-subtle)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <span className="text-[12px] font-semibold uppercase tracking-wider" style={{ color: "var(--text-muted)" }}>
            Quick Add Task
          </span>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close quick task">
            <X size={15} />
          </button>
        </div>

        <input
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Call vendor tomorrow @Alex p1 #ops"
          className="w-full rounded-xl px-3.5 py-2.5 text-[14px] outline-none"
          style={{
            background: "var(--bg-editor)",
            border: "1px solid var(--border-strong)",
            color: "var(--text-primary)",
          }}
        />

        {(parsed.dueString || parsed.assignee || parsed.priority < 4 || parsed.project || parsed.labels.length > 0) && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            {parsed.dueString && (
              <span className="rounded-md px-2 py-0.5" style={{ background: "var(--callout-tip-bg)", color: "var(--calc-result)" }}>
                {parsed.isRecurring ? "↻ " : ""}{parsed.dueString}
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
            {parsed.labels.map((l) => (
              <span key={l} className="rounded-md px-2 py-0.5" style={{ background: "var(--bg-hover)", color: "var(--text-secondary)" }}>
                #{l}
              </span>
            ))}
          </div>
        )}

        <div className="flex items-center justify-between gap-2 pt-1">
          <select
            value={projectId || defaultProjectId || ""}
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
                {p.workspaceName ? `${p.workspaceName} / ${p.name}` : p.name}
              </option>
            ))}
          </select>

          <button
            type="submit"
            disabled={!text.trim() || busy}
            className="inline-flex items-center gap-1 rounded-xl px-3.5 py-1.5 text-[12.5px] font-semibold disabled:opacity-40"
            style={{ background: "var(--accent)", color: "var(--accent-text)" }}
          >
            <Plus size={14} /> Add Task
          </button>
        </div>
      </form>
    </div>
  );
};
