import React, { useState } from "react";
import { Archive, RotateCcw, Trash2, X } from "lucide-react";
import type { ArchivedAndDeletedDocs } from "../lib/types";

interface ArchiveTrashModalProps {
  open: boolean;
  onClose: () => void;
  data: ArchivedAndDeletedDocs;
  loading: boolean;
  onRestore: (remoteId: string) => void;
}

export const ArchiveTrashModal: React.FC<ArchiveTrashModalProps> = ({
  open,
  onClose,
  data,
  loading,
  onRestore,
}) => {
  const [tab, setTab] = useState<"archived" | "deleted">("archived");
  if (!open) return null;

  const list = tab === "archived" ? data.archived : data.deleted;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: "rgba(18, 16, 14, 0.42)", backdropFilter: "blur(3px)" }}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="Archived and Trash"
        className="w-full max-w-[480px] overflow-hidden rounded-2xl"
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
            Archived &amp; Trash
          </h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close archive dialog">
            <X size={15} />
          </button>
        </div>

        <div className="flex items-center gap-1 px-4 py-2" style={{ borderBottom: "1px solid var(--border-subtle)" }}>
          <button
            type="button"
            onClick={() => setTab("archived")}
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[12px] font-medium"
            style={{
              background: tab === "archived" ? "var(--bg-active)" : "transparent",
              color: tab === "archived" ? "var(--accent)" : "var(--text-muted)",
            }}
          >
            <Archive size={12.5} /> Archived ({data.archived.length})
          </button>
          <button
            type="button"
            onClick={() => setTab("deleted")}
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[12px] font-medium"
            style={{
              background: tab === "deleted" ? "var(--bg-active)" : "transparent",
              color: tab === "deleted" ? "var(--accent)" : "var(--text-muted)",
            }}
          >
            <Trash2 size={12.5} /> Trash ({data.deleted.length})
          </button>
        </div>

        <div className="max-h-[320px] overflow-y-auto p-3 space-y-1.5">
          {loading ? (
            <div className="py-8 text-center text-[12px]" style={{ color: "var(--text-muted)" }}>
              Loading…
            </div>
          ) : list.length === 0 ? (
            <div className="py-8 text-center text-[12px]" style={{ color: "var(--text-muted)" }}>
              {tab === "archived" ? "No archived notes." : "Trash is empty."}
            </div>
          ) : (
            list.map((doc) => (
              <div
                key={doc.remoteId}
                className="flex items-center justify-between gap-2 rounded-xl px-3 py-2"
                style={{ background: "var(--bg-sidebar)" }}
              >
                <span className="truncate text-[12.5px] font-medium" style={{ color: "var(--text-primary)" }}>
                  {doc.title}
                </span>
                <button
                  type="button"
                  onClick={() => onRestore(doc.remoteId)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold"
                  style={{ background: "var(--bg-active)", color: "var(--accent)" }}
                >
                  <RotateCcw size={11} /> Restore
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
