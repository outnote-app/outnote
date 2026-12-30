import React, { useEffect, useState } from "react";
import {
  Archive,
  ArrowUpCircle,
  Calculator,
  Command,
  Copy,
  FilePlus2,
  FileText,
  History,
  Keyboard,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  Search,
  Share2,
  SquarePen,
} from "lucide-react";
import { api } from "../lib/api";
import type { Collection, SearchHit, Workspace } from "../lib/types";

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  workspaces: Workspace[];
  collections: Collection[];
  onSelectNote: (noteId: string, workspaceId: string) => void;
  onCreateNote: () => void;
  onDuplicateNote: () => void;
  onFindInNote: () => void;
  onResetZoom: () => void;
  onOpenShortcuts: () => void;
  onToggleCalculator: () => void;
  onCheckForUpdates: () => void;
  onToggleFocus: () => void;
  onSync: () => void;
  onOpenWorkspaces: () => void;
  isOutlineWorkspace: boolean;
  onOpenTemplates: () => void;
  onOpenHistory: () => void;
  onOpenShare: () => void;
  onToggleComments: () => void;
  onOpenArchive: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onClose,
  workspaces,
  collections,
  onSelectNote,
  onCreateNote,
  onDuplicateNote,
  onFindInNote,
  onResetZoom,
  onOpenShortcuts,
  onToggleCalculator,
  onCheckForUpdates,
  onToggleFocus,
  onSync,
  onOpenWorkspaces,
  isOutlineWorkspace,
  onOpenTemplates,
  onOpenHistory,
  onOpenShare,
  onToggleComments,
  onOpenArchive,
}) => {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setHits([]);
      setActiveIndex(0);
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
      // Search across ALL connected workspaces simultaneously
      api
        .searchNotes(null, q, 24)
        .then((res) => {
          setHits(res);
          setActiveIndex(0);
        })
        .catch(() => setHits([]));
    }, 55);
    return () => window.clearTimeout(timer);
  }, [open, query]);

  if (!open) return null;

  const quickActions = [
    { id: "new", label: "New Note", shortcut: "Ctrl+N", icon: <SquarePen size={14} />, run: onCreateNote },
    ...(isOutlineWorkspace
      ? [
          { id: "tpl", label: "New from Template…", shortcut: "", icon: <FilePlus2 size={14} />, run: onOpenTemplates },
          { id: "cmt", label: "Toggle Comments", shortcut: "", icon: <MessageSquare size={14} />, run: onToggleComments },
          { id: "hist", label: "Version History", shortcut: "", icon: <History size={14} />, run: onOpenHistory },
          { id: "share", label: "Share Note…", shortcut: "", icon: <Share2 size={14} />, run: onOpenShare },
          { id: "arch", label: "Archived & Trash…", shortcut: "", icon: <Archive size={14} />, run: onOpenArchive },
        ]
      : []),
    { id: "find", label: "Find in Note", shortcut: "Ctrl+F", icon: <Search size={14} />, run: onFindInNote },
    { id: "dup", label: "Duplicate Note", shortcut: "Ctrl+Shift+D", icon: <Copy size={14} />, run: onDuplicateNote },
    { id: "focus", label: "Toggle Focus Mode", shortcut: "Ctrl+\\", icon: <Command size={14} />, run: onToggleFocus },
    { id: "calc", label: "Toggle Calculator Gutter", shortcut: "Ctrl+Shift+M", icon: <Calculator size={14} />, run: onToggleCalculator },
    { id: "zoom", label: "Reset Zoom to 100%", shortcut: "Ctrl+0", icon: <RotateCcw size={14} />, run: onResetZoom },
    { id: "sync", label: "Sync Workspace", shortcut: "Ctrl+Shift+S", icon: <RefreshCw size={14} />, run: onSync },
    { id: "shortcuts", label: "Keyboard Shortcuts", shortcut: "Ctrl+/", icon: <Keyboard size={14} />, run: onOpenShortcuts },
    { id: "update", label: "Check for Updates", shortcut: "", icon: <ArrowUpCircle size={14} />, run: onCheckForUpdates },
    { id: "ws", label: "Manage Workspaces", shortcut: "", icon: <Command size={14} />, run: onOpenWorkspaces },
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
        onSelectNote(hits[activeIndex].noteId, hits[activeIndex].workspaceId);
        onClose();
      } else if (!query.trim() && quickActions[activeIndex]) {
        quickActions[activeIndex].run();
        onClose();
      }
    }
  };

  const contextLabel = (hit: SearchHit) => {
    const ws = workspaces.find((w) => w.id === hit.workspaceId)?.name;
    const col = collections.find((c) => c.id === hit.collectionId)?.name;
    if (ws && col) return `${ws} / ${col}`;
    return ws || col || "";
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[15vh] px-4"
      style={{ background: "rgba(18, 16, 14, 0.38)", backdropFilter: "blur(3px)" }}
      onClick={onClose}
    >
      <div
        className="w-full max-w-[540px] overflow-hidden rounded-2xl"
        style={{
          background: "var(--bg-elevated)",
          boxShadow: "var(--shadow-pop)",
          border: "1px solid var(--border-subtle)",
        }}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div
          className="flex items-center gap-3 px-4 py-3"
          style={{ borderBottom: "1px solid var(--border-subtle)" }}
        >
          <Search size={16} style={{ color: "var(--accent)" }} />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search across all workspaces…"
            className="flex-1 bg-transparent text-[14.5px] outline-none"
            style={{ color: "var(--text-primary)" }}
          />
          <kbd
            className="rounded px-1.5 py-0.5 text-[10px]"
            style={{ color: "var(--text-muted)", border: "1px solid var(--border-subtle)" }}
          >
            Esc
          </kbd>
        </div>

        <div className="max-h-[360px] overflow-y-auto p-1.5">
          {query.trim() ? (
            hits.length === 0 ? (
              <div className="px-4 py-8 text-center text-[13px]" style={{ color: "var(--text-muted)" }}>
                No results for “{query}”.
              </div>
            ) : (
              hits.map((hit, idx) => (
                <button
                  key={hit.noteId}
                  onClick={() => {
                    onSelectNote(hit.noteId, hit.workspaceId);
                    onClose();
                  }}
                  onMouseEnter={() => setActiveIndex(idx)}
                  className="flex w-full items-start gap-2.5 rounded-xl px-3 py-2 text-left transition-colors"
                  style={{
                    background: idx === activeIndex ? "var(--bg-active)" : "transparent",
                  }}
                >
                  <FileText
                    size={14}
                    className="mt-1 shrink-0"
                    style={{
                      color: idx === activeIndex ? "var(--accent)" : "var(--text-muted)",
                    }}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className="truncate text-[13.2px] font-semibold"
                        style={{ color: "var(--text-primary)" }}
                      >
                        {hit.title || "Untitled"}
                      </span>
                      <span
                        className="shrink-0 text-[10.5px]"
                        style={{ color: "var(--text-muted)" }}
                      >
                        {contextLabel(hit)}
                      </span>
                    </div>
                    {hit.snippet && (
                      <div
                        className="outnote-snippet mt-0.5 line-clamp-1 text-[12px]"
                        style={{ color: "var(--text-secondary)" }}
                        dangerouslySetInnerHTML={{ __html: hit.snippet }}
                      />
                    )}
                  </div>
                </button>
              ))
            )
          ) : (
            quickActions.map((act, idx) => (
              <button
                key={act.id}
                onClick={() => {
                  act.run();
                  onClose();
                }}
                onMouseEnter={() => setActiveIndex(idx)}
                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13px]"
                style={{
                  background: idx === activeIndex ? "var(--bg-active)" : "transparent",
                  color: idx === activeIndex ? "var(--accent)" : "var(--text-primary)",
                }}
              >
                <span className="opacity-75">{act.icon}</span>
                <span className="flex-1">{act.label}</span>
                {act.shortcut && (
                  <kbd
                    className="rounded px-1.5 py-0.5 text-[10px] opacity-65"
                    style={{ border: "1px solid var(--border-subtle)" }}
                  >
                    {act.shortcut}
                  </kbd>
                )}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
