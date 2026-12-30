import React from "react";
import { History, RotateCcw, X } from "lucide-react";
import type { OutlineRevision } from "../lib/types";

interface HistoryDrawerProps {
  open: boolean;
  onClose: () => void;
  revisions: OutlineRevision[];
  selectedRevision: OutlineRevision | null;
  loading: boolean;
  restoring: boolean;
  onSelectRevision: (rev: OutlineRevision) => void;
  onRestoreRevision: (revisionId: string) => void;
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export const HistoryDrawer: React.FC<HistoryDrawerProps> = ({
  open,
  onClose,
  revisions,
  selectedRevision,
  loading,
  restoring,
  onSelectRevision,
  onRestoreRevision,
}) => {
  if (!open) return null;

  return (
    <aside
      aria-label="Version History"
      className="flex h-full w-[320px] shrink-0 flex-col"
      style={{
        background: "var(--bg-list)",
        borderLeft: "1px solid var(--border-subtle)",
      }}
    >
      <div
        className="flex items-center justify-between px-4 py-3"
        style={{ borderBottom: "1px solid var(--border-subtle)" }}
      >
        <div className="flex items-center gap-2">
          <History size={14} style={{ color: "var(--text-muted)" }} />
          <span className="text-[13px] font-semibold" style={{ color: "var(--text-primary)" }}>
            Version History
          </span>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close history">
          <X size={15} />
        </button>
      </div>

      <div className="max-h-[42%] overflow-y-auto p-2 space-y-1" style={{ borderBottom: "1px solid var(--border-subtle)" }}>
        {loading ? (
          <div className="py-6 text-center text-[12px]" style={{ color: "var(--text-muted)" }}>
            Loading versions…
          </div>
        ) : revisions.length === 0 ? (
          <div className="py-6 text-center text-[12px]" style={{ color: "var(--text-muted)" }}>
            No saved revisions yet.
          </div>
        ) : (
          revisions.map((rev) => {
            const active = selectedRevision?.id === rev.id;
            return (
              <button
                key={rev.id}
                type="button"
                onClick={() => onSelectRevision(rev)}
                className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)]"
                style={{
                  background: active ? "var(--bg-active)" : "transparent",
                }}
              >
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ background: rev.createdByColor || "var(--accent)" }}
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[12px] font-semibold" style={{ color: "var(--text-primary)" }}>
                    {rev.createdByName}
                  </div>
                  <div className="text-[11px] tabular-nums" style={{ color: "var(--text-muted)" }}>
                    {formatDate(rev.createdAt)}
                  </div>
                </div>
              </button>
            );
          })
        )}
      </div>

      <div className="flex flex-1 min-h-0 flex-col p-3">
        {selectedRevision ? (
          <>
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="truncate text-[12px] font-semibold" style={{ color: "var(--text-primary)" }}>
                {selectedRevision.title}
              </span>
              <button
                type="button"
                disabled={restoring}
                onClick={() => onRestoreRevision(selectedRevision.id)}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold disabled:opacity-45"
                style={{ background: "var(--accent)", color: "var(--accent-text)" }}
              >
                <RotateCcw size={11} />
                {restoring ? "Restoring…" : "Restore"}
              </button>
            </div>
            <pre
              className="flex-1 overflow-auto rounded-xl p-3 text-[11.5px] font-mono whitespace-pre-wrap leading-relaxed"
              style={{
                background: "var(--bg-editor)",
                color: "var(--text-secondary)",
                border: "1px solid var(--border-subtle)",
              }}
            >
              {selectedRevision.text ?? "Loading snapshot…"}
            </pre>
          </>
        ) : (
          <div className="flex flex-1 items-center justify-center text-[12px]" style={{ color: "var(--text-muted)" }}>
            Select a version to preview
          </div>
        )}
      </div>
    </aside>
  );
};
