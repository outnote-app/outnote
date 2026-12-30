import React, { useEffect } from "react";
import { X } from "lucide-react";
import type { EditorHeadingItem } from "../lib/headingFoldExtension";

interface TocPopoverProps {
  open: boolean;
  onClose: () => void;
  headings: EditorHeadingItem[];
  tasksCompleted: number;
  tasksTotal: number;
  wordCount: number;
  onJumpToHeading: (pos: number) => void;
}

export const TocPopover: React.FC<TocPopoverProps> = ({
  open,
  onClose,
  headings,
  tasksCompleted,
  tasksTotal,
  wordCount,
  onJumpToHeading,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const pct = tasksTotal > 0 ? Math.round((tasksCompleted / tasksTotal) * 100) : 0;

  return (
    <>
      <div className="fixed inset-0 z-30" onClick={onClose} />
      <aside
        role="dialog"
        aria-label="Table of Contents"
        className="fixed bottom-14 right-5 z-40 w-[252px] overflow-hidden rounded-2xl"
        style={{
          background: "var(--bg-elevated)",
          boxShadow: "var(--shadow-pop)",
          border: "1px solid var(--border-subtle)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center justify-between px-3.5 py-2.5"
          style={{ borderBottom: "1px solid var(--border-subtle)" }}
        >
          <span
            className="text-[10.5px] font-semibold uppercase tracking-wider"
            style={{ color: "var(--text-muted)" }}
          >
            Outline
          </span>
          <button
            type="button"
            className="icon-btn"
            style={{ width: 22, height: 22 }}
            onClick={onClose}
            aria-label="Close Table of Contents"
          >
            <X size={13} />
          </button>
        </div>

        <div className="max-h-[280px] overflow-y-auto p-1.5">
          {headings.length === 0 ? (
            <div className="px-3 py-5 text-center text-[12px]" style={{ color: "var(--text-muted)" }}>
              No headings yet.
            </div>
          ) : (
            headings.map((h) => (
              <button
                key={`${h.pos}-${h.text}`}
                type="button"
                onClick={() => {
                  onJumpToHeading(h.pos);
                  onClose();
                }}
                className="flex w-full items-center gap-1.5 rounded-lg py-1.5 pr-2.5 text-left text-[12.2px] transition-colors hover:bg-[var(--bg-hover)]"
                style={{
                  paddingLeft: `${10 + Math.max(0, h.level - 1) * 12}px`,
                  color: h.level === 1 ? "var(--text-primary)" : "var(--text-secondary)",
                  fontWeight: h.level === 1 ? 600 : 450,
                }}
              >
                <span className="min-w-0 flex-1 truncate">{h.text}</span>
                {h.folded && (
                  <span className="text-[10px]" style={{ color: "var(--text-faint)" }}>
                    ▸
                  </span>
                )}
              </button>
            ))
          )}
        </div>

        <div
          className="px-3.5 py-2.5 space-y-2"
          style={{ borderTop: "1px solid var(--border-subtle)" }}
        >
          {tasksTotal > 0 && (
            <div className="space-y-1">
              <div
                className="flex items-center justify-between text-[11px] tabular-nums"
                style={{ color: "var(--text-muted)" }}
              >
                <span>Tasks</span>
                <span>
                  {tasksCompleted} / {tasksTotal} ({pct}%)
                </span>
              </div>
              <div
                className="h-1.5 w-full overflow-hidden rounded-full"
                style={{ background: "var(--bg-hover)" }}
              >
                <div
                  className="h-full rounded-full transition-all"
                  style={{ width: `${pct}%`, background: "var(--calc-result)" }}
                />
              </div>
            </div>
          )}
          <div className="text-[11px] tabular-nums" style={{ color: "var(--text-muted)" }}>
            {wordCount} words · {Math.max(1, Math.round(wordCount / 220))} min read
          </div>
        </div>
      </aside>
    </>
  );
};
