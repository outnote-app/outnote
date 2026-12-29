import React, { useEffect, useState } from "react";
import { Command, FileText, Hash, Plus, Search } from "lucide-react";
import { api } from "../lib/api";
import type { SearchHit, Workspace } from "../lib/types";

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  activeWorkspace: Workspace | null;
  onSelectNote: (noteId: string) => void;
  onCreateNote: () => void;
  onToggleFocus: () => void;
  onSync: () => void;
  onOpenSettings: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onClose,
  activeWorkspace,
  onSelectNote,
  onCreateNote,
  onToggleFocus,
  onSync,
  onOpenSettings,
}) => {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setHits([]);
      setActiveIndex(0);
      return;
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const q = query.trim();
    if (!q) {
      setHits([]);
      setActiveIndex(0);
      return;
    }
    const timer = window.setTimeout(() => {
      api
        .searchNotes(activeWorkspace?.id ?? null, q, 18)
        .then((res) => {
          setHits(res);
          setActiveIndex(0);
        })
        .catch(() => setHits([]));
    }, 60);
    return () => window.clearTimeout(timer);
  }, [open, query, activeWorkspace?.id]);

  if (!open) return null;

  const quickActions = [
    { id: "new", label: "New Note", shortcut: "Ctrl+N", run: onCreateNote },
    { id: "focus", label: "Toggle Focus Mode", shortcut: "Ctrl+\\", run: onToggleFocus },
    { id: "sync", label: "Sync Workspace Now", shortcut: "Ctrl+Shift+S", run: onSync },
    { id: "settings", label: "Open Settings", shortcut: "Ctrl+,", run: onOpenSettings },
  ];

  const totalItems = query.trim() ? hits.length : quickActions.length;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      onClose();
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => Math.min(i + 1, Math.max(0, totalItems - 1)));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (query.trim() && hits[activeIndex]) {
        onSelectNote(hits[activeIndex].noteId);
        onClose();
      } else if (!query.trim() && quickActions[activeIndex]) {
        quickActions[activeIndex].run();
        onClose();
      }
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[14vh] px-4"
      style={{ background: "rgba(18, 16, 14, 0.42)", backdropFilter: "blur(3px)" }}
      onClick={onClose}
    >
      <div
        className="w-full max-w-[580px] overflow-hidden rounded-2xl"
        style={{
          background: "var(--bg-elevated)",
          boxShadow: "var(--shadow-pop)",
          border: "1px solid var(--border-subtle)",
        }}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div
          className="flex items-center gap-3 px-4 py-3.5"
          style={{ borderBottom: "1px solid var(--border-subtle)" }}
        >
          <Search size={17} style={{ color: "var(--accent)" }} />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search notes, #tags, or run a command…"
            className="flex-1 bg-transparent text-[15px] outline-none"
            style={{ color: "var(--text-primary)" }}
          />
          <kbd
            className="rounded px-1.5 py-0.5 text-[10.5px]"
            style={{ color: "var(--text-muted)", border: "1px solid var(--border-subtle)" }}
          >
            Esc
          </kbd>
        </div>

        <div className="max-h-[380px] overflow-y-auto p-2">
          {query.trim() ? (
            hits.length === 0 ? (
              <div className="px-4 py-8 text-center text-[13px]" style={{ color: "var(--text-muted)" }}>
                No matching notes for “{query}”.
              </div>
            ) : (
              hits.map((hit, idx) => (
                <button
                  key={hit.noteId}
                  onClick={() => {
                    onSelectNote(hit.noteId);
                    onClose();
                  }}
                  onMouseEnter={() => setActiveIndex(idx)}
                  className="flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left transition-colors"
                  style={{
                    background:
                      idx === activeIndex ? "var(--bg-sidebar-active)" : "transparent",
                  }}
                >
                  <FileText
                    size={15}
                    className="mt-0.5 shrink-0"
                    style={{
                      color: idx === activeIndex ? "var(--accent)" : "var(--text-muted)",
                    }}
                  />
                  <div className="min-w-0 flex-1">
                    <div
                      className="truncate text-[13.5px] font-semibold"
                      style={{ color: "var(--text-primary)" }}
                    >
                      {hit.title || "Untitled"}
                    </div>
                    {hit.snippet && (
                      <div
                        className="outnote-snippet mt-0.5 line-clamp-2 text-[12px]"
                        style={{ color: "var(--text-secondary)" }}
                        dangerouslySetInnerHTML={{ __html: hit.snippet }}
                      />
                    )}
                  </div>
                </button>
              ))
            )
          ) : (
            <div>
              <div
                className="px-3 py-1.5 text-[10.5px] font-semibold uppercase tracking-wider"
                style={{ color: "var(--text-muted)" }}
              >
                Quick Actions
              </div>
              {quickActions.map((act, idx) => (
                <button
                  key={act.id}
                  onClick={() => {
                    act.run();
                    onClose();
                  }}
                  onMouseEnter={() => setActiveIndex(idx)}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-[13.5px]"
                  style={{
                    background:
                      idx === activeIndex ? "var(--bg-sidebar-active)" : "transparent",
                    color:
                      idx === activeIndex ? "var(--accent)" : "var(--text-primary)",
                  }}
                >
                  {act.id === "new" ? (
                    <Plus size={14} />
                  ) : act.id === "sync" ? (
                    <Hash size={14} />
                  ) : (
                    <Command size={14} />
                  )}
                  <span className="flex-1">{act.label}</span>
                  <kbd
                    className="rounded px-1.5 py-0.5 text-[10.5px] opacity-70"
                    style={{ border: "1px solid var(--border-subtle)" }}
                  >
                    {act.shortcut}
                  </kbd>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
