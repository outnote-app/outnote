import React, { useState } from "react";
import { FilePlus2, Search, X } from "lucide-react";
import type { OutlineTemplate } from "../lib/types";

interface TemplatesModalProps {
  open: boolean;
  onClose: () => void;
  templates: OutlineTemplate[];
  loading: boolean;
  onUseTemplate: (templateId: string) => void;
}

export const TemplatesModal: React.FC<TemplatesModalProps> = ({
  open,
  onClose,
  templates,
  loading,
  onUseTemplate,
}) => {
  const [query, setQuery] = useState("");
  if (!open) return null;

  const q = query.trim().toLowerCase();
  const filtered = templates.filter(
    (t) =>
      !q ||
      t.title.toLowerCase().includes(q) ||
      t.text.toLowerCase().includes(q),
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: "rgba(18, 16, 14, 0.42)", backdropFilter: "blur(3px)" }}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="New from Template"
        className="w-full max-w-[520px] overflow-hidden rounded-2xl"
        style={{
          background: "var(--bg-elevated)",
          boxShadow: "var(--shadow-pop)",
          border: "1px solid var(--border-subtle)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center justify-between px-5 py-3.5"
          style={{ borderBottom: "1px solid var(--border-subtle)" }}
        >
          <h2 className="text-[14.5px] font-semibold" style={{ color: "var(--text-primary)" }}>
            New from Template
          </h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close templates">
            <X size={15} />
          </button>
        </div>

        <div className="p-3" style={{ borderBottom: "1px solid var(--border-subtle)" }}>
          <div
            className="flex items-center gap-2 rounded-lg px-3 py-1.5"
            style={{ background: "var(--bg-sidebar)", border: "1px solid var(--border-subtle)" }}
          >
            <Search size={13.5} style={{ color: "var(--text-muted)" }} />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter templates…"
              className="flex-1 bg-transparent text-[12.5px] outline-none"
              style={{ color: "var(--text-primary)" }}
            />
          </div>
        </div>

        <div className="max-h-[340px] overflow-y-auto p-2 space-y-1">
          {loading ? (
            <div className="py-8 text-center text-[12px]" style={{ color: "var(--text-muted)" }}>
              Loading templates…
            </div>
          ) : filtered.length === 0 ? (
            <div className="py-8 text-center text-[12px]" style={{ color: "var(--text-muted)" }}>
              No templates found.
            </div>
          ) : (
            filtered.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                onClick={() => {
                  onUseTemplate(tpl.id);
                  onClose();
                }}
                className="flex w-full items-start gap-2.5 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-[var(--bg-hover)]"
              >
                <FilePlus2 size={15} className="mt-0.5 shrink-0" style={{ color: "var(--accent)" }} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-semibold" style={{ color: "var(--text-primary)" }}>
                    {tpl.title}
                  </div>
                  <div className="mt-0.5 line-clamp-2 text-[11.5px]" style={{ color: "var(--text-muted)" }}>
                    {tpl.text.replace(/\s+/g, " ").trim() || "Blank template"}
                  </div>
                </div>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
