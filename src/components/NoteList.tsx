import React from "react";
import { AlertTriangle, CloudOff, Pin, Plus, Search, X } from "lucide-react";
import type { NoteSummary } from "../lib/types";

interface NoteListProps {
  scopeTitle: string;
  notes: NoteSummary[];
  activeNoteId: string | null;
  onSelectNote: (noteId: string) => void;
  onCreateNote: () => void;
  filterQuery: string;
  onFilterQueryChange: (q: string) => void;
  sortBy: "updated" | "title" | "created";
  onSortByChange: (s: "updated" | "title" | "created") => void;
}

function formatRelativeTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const diffMs = Date.now() - date.getTime();
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return "now";
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d`;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export const NoteList: React.FC<NoteListProps> = ({
  scopeTitle,
  notes,
  activeNoteId,
  onSelectNote,
  onCreateNote,
  filterQuery,
  onFilterQueryChange,
  sortBy,
  onSortByChange,
}) => {
  return (
    <section
      className="flex h-full w-[276px] shrink-0 flex-col"
      style={{
        background: "var(--bg-list)",
        borderRight: "1px solid var(--border-subtle)",
      }}
    >
      {/* Header */}
      <div className="flex items-center justify-between px-3.5 pt-3.5 pb-2">
        <div className="min-w-0 flex-1">
          <h2
            className="truncate text-[14px] font-semibold tracking-tight"
            style={{ color: "var(--text-primary)" }}
          >
            {scopeTitle}
          </h2>
          <div className="text-[11px]" style={{ color: "var(--text-muted)" }}>
            {notes.length} {notes.length === 1 ? "note" : "notes"}
          </div>
        </div>
        <button
          onClick={onCreateNote}
          title="New note (Ctrl+N)"
          className="flex h-7 w-7 items-center justify-center rounded-lg transition-colors"
          style={{
            background: "var(--accent)",
            color: "var(--accent-text)",
          }}
        >
          <Plus size={15} strokeWidth={2.2} />
        </button>
      </div>

      {/* Inline filter + sort */}
      <div className="flex items-center gap-1.5 px-3 pb-2.5">
        <div
          className="flex flex-1 items-center gap-1.5 rounded-lg px-2 py-1"
          style={{
            background: "var(--bg-editor)",
            border: "1px solid var(--border-subtle)",
          }}
        >
          <Search size={12} style={{ color: "var(--text-muted)" }} />
          <input
            value={filterQuery}
            onChange={(e) => onFilterQueryChange(e.target.value)}
            placeholder="Filter…"
            className="w-full bg-transparent text-[12px] outline-none"
            style={{ color: "var(--text-primary)" }}
          />
          {filterQuery && (
            <button
              onClick={() => onFilterQueryChange("")}
              className="opacity-60 hover:opacity-100"
              style={{ color: "var(--text-muted)" }}
            >
              <X size={12} />
            </button>
          )}
        </div>
        <select
          aria-label="Sort notes"
          value={sortBy}
          onChange={(e) => onSortByChange(e.target.value as "updated" | "title" | "created")}
          className="rounded-lg px-1.5 py-1 text-[11.5px] outline-none"
          style={{
            background: "var(--bg-editor)",
            border: "1px solid var(--border-subtle)",
            color: "var(--text-secondary)",
          }}
        >
          <option value="updated">Updated</option>
          <option value="created">Created</option>
          <option value="title">Title</option>
        </select>
      </div>

      {/* Note cards */}
      <div className="flex-1 overflow-y-auto px-2 pb-4 space-y-1">
        {notes.length === 0 ? (
          <div className="px-4 py-12 text-center">
            <p className="text-[13px]" style={{ color: "var(--text-muted)" }}>
              No notes here yet.
            </p>
            <button
              onClick={onCreateNote}
              className="mt-3 rounded-lg px-3 py-1.5 text-[12.5px] font-medium"
              style={{ background: "var(--bg-tag)", color: "var(--accent)" }}
            >
              Create a note
            </button>
          </div>
        ) : (
          notes.map((n) => {
            const active = n.id === activeNoteId;
            return (
              <button
                key={n.id}
                onClick={() => onSelectNote(n.id)}
                className="w-full rounded-xl px-3 py-2.5 text-left transition-all"
                style={{
                  background: active ? "var(--bg-list-active)" : "transparent",
                  boxShadow: active ? "var(--shadow-card)" : "none",
                }}
              >
                <div className="flex items-start justify-between gap-2">
                  <span
                    className="truncate text-[13.5px] font-semibold leading-snug"
                    style={{ color: "var(--text-primary)" }}
                  >
                    {n.title || "Untitled"}
                  </span>
                  <span
                    className="mt-0.5 shrink-0 text-[11px] tabular-nums"
                    style={{ color: "var(--text-muted)" }}
                  >
                    {formatRelativeTime(n.updatedAt)}
                  </span>
                </div>

                {n.excerpt && (
                  <p
                    className="mt-1 line-clamp-2 text-[12.2px] leading-relaxed"
                    style={{ color: "var(--text-secondary)" }}
                  >
                    {n.excerpt}
                  </p>
                )}

                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  {n.pinned && (
                    <span
                      className="inline-flex items-center gap-0.5 text-[10.5px] font-medium"
                      style={{ color: "var(--accent)" }}
                    >
                      <Pin size={10} /> Pinned
                    </span>
                  )}
                  {n.hasConflict && (
                    <span
                      className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-semibold"
                      style={{ background: "var(--danger-bg)", color: "var(--danger-text)" }}
                    >
                      <AlertTriangle size={10} /> Conflict
                    </span>
                  )}
                  {n.localDirty && !n.hasConflict && (
                    <span
                      className="inline-flex items-center gap-0.5 text-[10.5px]"
                      style={{ color: "var(--text-muted)" }}
                      title="Pending sync"
                    >
                      <CloudOff size={10} /> Unsynced
                    </span>
                  )}
                  {n.isDraft && (
                    <span
                      className="rounded px-1.5 py-0.5 text-[10px] font-medium"
                      style={{ background: "var(--bg-sidebar-hover)", color: "var(--text-muted)" }}
                    >
                      Draft
                    </span>
                  )}
                  {n.tags.slice(0, 2).map((tag) => (
                    <span
                      key={tag}
                      className="rounded px-1.5 py-0.5 text-[10.5px] font-medium"
                      style={{ background: "var(--bg-tag)", color: "var(--accent)" }}
                    >
                      #{tag}
                    </span>
                  ))}
                </div>
              </button>
            );
          })
        )}
      </div>
    </section>
  );
};
