import React, { useEffect, useState } from "react";
import {
  Archive,
  ArrowUpCircle,
  Calculator,
  CalendarDays,
  CheckSquare,
  Command,
  Copy,
  Download,
  FileCode2,
  FilePlus2,
  FileText,
  Hash,
  History,
  Keyboard,
  List,
  MessageSquare,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Share2,
  SmilePlus,
  SquarePen,
  Zap,
} from "lucide-react";
import { api } from "../lib/api";
import { extractDisplayEmoji } from "../lib/emojiIcons";
import type {
  Collection,
  SearchHit,
  TagCount,
  TaskItem,
  TaskProject,
  Workspace,
} from "../lib/types";

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  workspaces: Workspace[];
  collections: Collection[];
  tags?: TagCount[];
  onSelectNote: (noteId: string, workspaceId: string) => void;
  onSelectTag?: (tag: string) => void;
  onSetNoteIcon?: () => void;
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
  hasTaskAccount: boolean;
  tasks: TaskItem[];
  taskProjects: TaskProject[];
  onSwitchToTasks: () => void;
  onQuickAddTask: () => void;
  onSelectTask: (taskId: string) => void;
  onSelectTaskProject: (projectId: string) => void;
  onOpenDailyNote: () => void;
  onToggleToc: () => void;
  onOpenQuickCapture: () => void;
  onOpenExport?: () => void;
  onExportPdf?: () => void;
  onExportHtml?: () => void;
  onExportMarkdown?: () => void;
  onPrintNote?: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onClose,
  workspaces,
  collections,
  tags = [],
  onSelectNote,
  onSelectTag,
  onSetNoteIcon,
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
  hasTaskAccount,
  tasks,
  taskProjects,
  onSwitchToTasks,
  onQuickAddTask,
  onSelectTask,
  onSelectTaskProject,
  onOpenDailyNote,
  onToggleToc,
  onOpenQuickCapture,
  onOpenExport,
  onExportPdf,
  onExportHtml,
  onExportMarkdown,
  onPrintNote,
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
    { id: "daily", label: "Today's Daily Note", shortcut: "Ctrl+Shift+T", icon: <CalendarDays size={14} />, run: onOpenDailyNote },
    { id: "capture", label: "Quick Capture", shortcut: "Ctrl+Alt+Space", icon: <Zap size={14} />, run: onOpenQuickCapture },
    ...(onSetNoteIcon
      ? [{ id: "icon", label: "Set Note Icon…", shortcut: "", icon: <SmilePlus size={14} />, run: onSetNoteIcon }]
      : []),
    { id: "toc", label: "Table of Contents", shortcut: "Ctrl+Shift+O", icon: <List size={14} />, run: onToggleToc },
    ...(hasTaskAccount
      ? [
          { id: "tasks-mode", label: "Switch to Tasks", shortcut: "Ctrl+3", icon: <CheckSquare size={14} />, run: onSwitchToTasks },
          { id: "quick-task", label: "Quick Add Task", shortcut: "Ctrl+Shift+A", icon: <Plus size={14} />, run: onQuickAddTask },
        ]
      : []),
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
    ...(onOpenExport
      ? [{ id: "export-modal", label: "Export Note…", shortcut: "Ctrl+Shift+E", icon: <Download size={14} />, run: onOpenExport }]
      : []),
    ...(onExportPdf
      ? [{ id: "export-pdf", label: "Export as PDF", shortcut: "", icon: <FileText size={14} />, run: onExportPdf }]
      : []),
    ...(onExportHtml
      ? [{ id: "export-html", label: "Export as Styled HTML", shortcut: "", icon: <FileCode2 size={14} />, run: onExportHtml }]
      : []),
    ...(onExportMarkdown
      ? [{ id: "export-md", label: "Export as Markdown (.md)", shortcut: "", icon: <Download size={14} />, run: onExportMarkdown }]
      : []),
    ...(onPrintNote
      ? [{ id: "print-note", label: "Print / Save as PDF", shortcut: "Ctrl+P", icon: <Printer size={14} />, run: onPrintNote }]
      : []),
    { id: "focus", label: "Toggle Focus Mode", shortcut: "Ctrl+\\", icon: <Command size={14} />, run: onToggleFocus },
    { id: "calc", label: "Toggle Calculator Gutter", shortcut: "Ctrl+Shift+M", icon: <Calculator size={14} />, run: onToggleCalculator },
    { id: "zoom", label: "Reset Zoom to 100%", shortcut: "Ctrl+0", icon: <RotateCcw size={14} />, run: onResetZoom },
    { id: "sync", label: "Sync Workspace", shortcut: "Ctrl+Shift+S", icon: <RefreshCw size={14} />, run: onSync },
    { id: "shortcuts", label: "Keyboard Shortcuts", shortcut: "Ctrl+/", icon: <Keyboard size={14} />, run: onOpenShortcuts },
    { id: "update", label: "Check for Updates", shortcut: "", icon: <ArrowUpCircle size={14} />, run: onCheckForUpdates },
    { id: "ws", label: "Manage Workspaces", shortcut: "", icon: <Command size={14} />, run: onOpenWorkspaces },
  ];

  const lowerQuery = query.trim().toLowerCase();
  const tagNeedle = lowerQuery.replace(/^#+/, "");
  const matchedTags =
    onSelectTag && tagNeedle
      ? tags
          .filter((t) => t.tag.toLowerCase().includes(tagNeedle))
          .slice(0, 6)
      : [];
  const matchedTaskProjects = hasTaskAccount && lowerQuery
    ? taskProjects.filter((p) => !p.isInbox && p.name.toLowerCase().includes(lowerQuery)).slice(0, 4)
    : [];
  const matchedTasks = hasTaskAccount && lowerQuery
    ? tasks.filter((t) => !t.completed && (t.title.toLowerCase().includes(lowerQuery) || t.descriptionMd.toLowerCase().includes(lowerQuery))).slice(0, 6)
    : [];

  type CombinedResult =
    | { kind: "tag"; tag: TagCount }
    | { kind: "note"; hit: SearchHit }
    | { kind: "project"; project: TaskProject }
    | { kind: "task"; task: TaskItem };

  const combinedResults: CombinedResult[] = query.trim()
    ? [
        ...(lowerQuery.startsWith("#")
          ? matchedTags.map((tag) => ({ kind: "tag" as const, tag }))
          : []),
        ...hits.map((hit) => ({ kind: "note" as const, hit })),
        ...(!lowerQuery.startsWith("#")
          ? matchedTags.map((tag) => ({ kind: "tag" as const, tag }))
          : []),
        ...matchedTaskProjects.map((project) => ({ kind: "project" as const, project })),
        ...matchedTasks.map((task) => ({ kind: "task" as const, task })),
      ]
    : [];

  const totalItems = query.trim() ? combinedResults.length : quickActions.length;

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
      if (query.trim() && combinedResults[activeIndex]) {
        const entry = combinedResults[activeIndex];
        if (entry.kind === "tag") onSelectTag?.(entry.tag.tag);
        else if (entry.kind === "note") onSelectNote(entry.hit.noteId, entry.hit.workspaceId);
        else if (entry.kind === "project") onSelectTaskProject(entry.project.id);
        else onSelectTask(entry.task.id);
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
        role="dialog"
        aria-label="Command Palette"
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
            combinedResults.length === 0 ? (
              <div className="px-4 py-8 text-center text-[13px]" style={{ color: "var(--text-muted)" }}>
                No results for “{query}”.
              </div>
            ) : (
              combinedResults.map((entry, idx) => {
                if (entry.kind === "tag") {
                  const wsCount = entry.tag.workspaceIds?.length ?? 0;
                  const meta =
                    wsCount > 1
                      ? `${wsCount} workspaces · ${entry.tag.count} note${entry.tag.count === 1 ? "" : "s"}`
                      : `${entry.tag.count} note${entry.tag.count === 1 ? "" : "s"}`;
                  return (
                    <button
                      key={`tag-${entry.tag.tag}`}
                      onClick={() => {
                        onSelectTag?.(entry.tag.tag);
                        onClose();
                      }}
                      onMouseEnter={() => setActiveIndex(idx)}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left transition-colors"
                      style={{ background: idx === activeIndex ? "var(--bg-active)" : "transparent" }}
                    >
                      <Hash size={14} style={{ color: idx === activeIndex ? "var(--accent)" : "var(--text-muted)" }} />
                      <span className="flex-1 truncate text-[13.2px] font-medium" style={{ color: "var(--text-primary)" }}>
                        #{entry.tag.tag}
                      </span>
                      <span className="text-[10.5px]" style={{ color: "var(--text-muted)" }}>
                        {meta}
                      </span>
                    </button>
                  );
                }
                if (entry.kind === "project") {
                  return (
                    <button
                      key={`tp-${entry.project.id}`}
                      onClick={() => {
                        onSelectTaskProject(entry.project.id);
                        onClose();
                      }}
                      onMouseEnter={() => setActiveIndex(idx)}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left transition-colors"
                      style={{ background: idx === activeIndex ? "var(--bg-active)" : "transparent" }}
                    >
                      <Hash size={14} style={{ color: idx === activeIndex ? "var(--accent)" : "var(--text-muted)" }} />
                      <span className="flex-1 truncate text-[13.2px] font-medium" style={{ color: "var(--text-primary)" }}>
                        {entry.project.name}
                      </span>
                      <span className="text-[10.5px]" style={{ color: "var(--text-muted)" }}>
                        Todoist Project
                      </span>
                    </button>
                  );
                }
                if (entry.kind === "task") {
                  return (
                    <button
                      key={`ti-${entry.task.id}`}
                      onClick={() => {
                        onSelectTask(entry.task.id);
                        onClose();
                      }}
                      onMouseEnter={() => setActiveIndex(idx)}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left transition-colors"
                      style={{ background: idx === activeIndex ? "var(--bg-active)" : "transparent" }}
                    >
                      <CheckSquare size={14} style={{ color: idx === activeIndex ? "var(--accent)" : "var(--text-muted)" }} />
                      <span className="flex-1 truncate text-[13.2px] font-medium" style={{ color: "var(--text-primary)" }}>
                        {entry.task.title}
                      </span>
                      <span className="text-[10.5px]" style={{ color: "var(--text-muted)" }}>
                        {entry.task.dueDate ? entry.task.dueDate.slice(0, 10) : "Task"}
                      </span>
                    </button>
                  );
                }
                const hit = entry.hit;
                const hitEmoji = extractDisplayEmoji(hit.icon);
                return (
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
                  {hitEmoji ? (
                    <span className="mt-0.5 shrink-0 text-[14px] leading-none" aria-hidden="true">
                      {hitEmoji}
                    </span>
                  ) : (
                    <FileText
                      size={14}
                      className="mt-1 shrink-0"
                      style={{
                        color: idx === activeIndex ? "var(--accent)" : "var(--text-muted)",
                      }}
                    />
                  )}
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
                );
              })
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
