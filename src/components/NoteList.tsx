import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpDown,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRight,
  CornerLeftUp,
  Pin,
  Search,
  X,
} from "lucide-react";
import {
  buildNestedNoteTree,
  collectDescendantNoteIds,
  type NestedNoteTreeNode,
} from "../lib/api";
import { extractDisplayEmoji } from "../lib/emojiIcons";
import { useOutsideDismiss } from "../lib/useOutsideDismiss";
import { useAnchoredPopover } from "../lib/useAnchoredPopover";
import type { NoteSummary, Workspace } from "../lib/types";

export interface TagWorkspaceOption {
  workspaceId: string;
  name: string;
  count: number;
}

interface NoteListProps {
  visible: boolean;
  scopeTitle: string;
  groupHierarchy: boolean;
  notes: NoteSummary[];
  activeNoteId: string | null;
  onSelectNote: (noteId: string) => void;
  onCreateNote: () => void;
  onOpenDailyNote?: () => void;
  filterQuery: string;
  onFilterQueryChange: (q: string) => void;
  sortBy: "updated" | "title" | "created";
  onSortByChange: (s: "updated" | "title" | "created") => void;
  workspaces?: Workspace[];
  showWorkspaceOrigin?: boolean;
  tagWorkspaceOptions?: TagWorkspaceOption[];
  selectedTagWorkspaceId?: string | null;
  onSelectTagWorkspaceId?: (workspaceId: string | null) => void;
  onNoteContextMenu?: (e: React.MouseEvent, note: NoteSummary) => void;
  allNotes?: NoteSummary[];
  draggingNote?: NoteSummary | null;
  onDragNoteStart?: (note: NoteSummary) => void;
  onDragNoteEnd?: () => void;
  onReparentNote?: (
    noteId: string,
    collectionId: string,
    parentNoteId: string | null,
  ) => Promise<void>;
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
  visible,
  scopeTitle,
  groupHierarchy,
  notes,
  activeNoteId,
  onSelectNote,
  onCreateNote,
  onOpenDailyNote,
  filterQuery,
  onFilterQueryChange,
  sortBy,
  onSortByChange,
  workspaces = [],
  showWorkspaceOrigin = false,
  tagWorkspaceOptions = [],
  selectedTagWorkspaceId = null,
  onSelectTagWorkspaceId,
  onNoteContextMenu,
  allNotes,
  draggingNote = null,
  onDragNoteStart,
  onDragNoteEnd,
  onReparentNote,
}) => {
  const [filterOpen, setFilterOpen] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);
  const [collapsedParents, setCollapsedParents] = useState<Set<string>>(() => new Set());
  const [dropTargetNoteId, setDropTargetNoteId] = useState<string | null>(null);
  const [rootDropActive, setRootDropActive] = useState(false);
  const sortRef = useRef<HTMLDivElement | null>(null);
  const sortBtnRef = useRef<HTMLButtonElement | null>(null);
  const sortPopRef = useRef<HTMLDivElement | null>(null);
  const expandHoverTimerRef = useRef<number | null>(null);
  const expandHoverNoteIdRef = useRef<string | null>(null);

  const clearExpandHoverTimer = () => {
    if (expandHoverTimerRef.current !== null) {
      window.clearTimeout(expandHoverTimerRef.current);
      expandHoverTimerRef.current = null;
    }
    expandHoverNoteIdRef.current = null;
  };

  useEffect(() => clearExpandHoverTimer, []);

  useEffect(() => {
    if (!draggingNote) {
      setDropTargetNoteId(null);
      setRootDropActive(false);
      clearExpandHoverTimer();
    }
  }, [draggingNote]);

  useOutsideDismiss(sortRef, sortOpen, () => setSortOpen(false));
  const sortPopPos = useAnchoredPopover({
    open: sortOpen,
    anchorRef: sortBtnRef,
    popoverRef: sortPopRef,
    align: "end",
    gap: 6,
    preferredWidth: 144,
    preferredHeight: 112,
  });

  const wsNameById = useMemo(
    () => new Map(workspaces.map((w) => [w.id, w.name])),
    [workspaces],
  );

  const treeItems: NestedNoteTreeNode[] = useMemo(
    () =>
      groupHierarchy
        ? buildNestedNoteTree(notes)
        : notes.map((n) => ({ note: n, depth: 0, children: [] })),
    [groupHierarchy, notes],
  );

  const draggedDescendantIds = useMemo(() => {
    if (!draggingNote) return new Set<string>();
    return collectDescendantNoteIds(allNotes ?? notes, draggingNote.id);
  }, [draggingNote, allNotes, notes]);

  const canNestDraggedInto = (target: NoteSummary): boolean => {
    if (!onReparentNote || !target.collectionId) return false;
    if (!draggingNote) return true;
    if (draggingNote.id === target.id) return false;
    if (draggingNote.workspaceId !== target.workspaceId) return false;
    if (draggedDescendantIds.has(target.id)) return false;
    if (
      draggingNote.parentNoteId === target.id &&
      draggingNote.collectionId === target.collectionId
    ) {
      return false;
    }
    return true;
  };

  const showTopLevelDropZone = Boolean(
    onReparentNote && draggingNote && draggingNote.parentNoteId && draggingNote.collectionId,
  );

  const toggleParent = (noteId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setCollapsedParents((prev) => {
      const next = new Set(prev);
      if (next.has(noteId)) next.delete(noteId);
      else next.add(noteId);
      return next;
    });
  };

  const renderCard = (n: NoteSummary, depth = 0, hasChildren = false) => {
    const active = n.id === activeNoteId;
    const isCollapsed = collapsedParents.has(n.id);
    const isBeingDragged = draggingNote?.id === n.id;
    const isDropTarget = dropTargetNoteId === n.id;
    const displayEmoji = extractDisplayEmoji(n.icon);
    const wsOrigin =
      showWorkspaceOrigin && workspaces.length > 1
        ? wsNameById.get(n.workspaceId) ?? null
        : null;
    const statusDot = n.hasConflict
      ? "var(--accent)"
      : n.localDirty
        ? "var(--text-faint)"
        : null;

    const totalTasks = n.tasksTotal ?? 0;
    const doneTasks = n.tasksCompleted ?? 0;
    const ringRadius = 4.5;
    const ringCirc = 2 * Math.PI * ringRadius;
    const ringDash = totalTasks > 0 ? (doneTasks / totalTasks) * ringCirc : 0;
    const visualDepth = Math.min(depth, 3);

    return (
      <button
        key={n.id}
        draggable
        onDragStart={(e) => {
          e.dataTransfer?.setData("application/x-outnote-note-id", n.id);
          if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
          onDragNoteStart?.(n);
        }}
        onDragEnd={() => {
          setDropTargetNoteId(null);
          setRootDropActive(false);
          clearExpandHoverTimer();
          onDragNoteEnd?.();
        }}
        onDragOver={
          onReparentNote
            ? (e) => {
                const hasNotePayload =
                  Boolean(draggingNote) ||
                  Array.from(e.dataTransfer?.types ?? []).includes("application/x-outnote-note-id");
                if (!hasNotePayload || !canNestDraggedInto(n)) return;
                e.preventDefault();
                e.stopPropagation();
                if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
                setRootDropActive(false);
                if (dropTargetNoteId !== n.id) setDropTargetNoteId(n.id);
                if (hasChildren && isCollapsed && expandHoverNoteIdRef.current !== n.id) {
                  clearExpandHoverTimer();
                  expandHoverNoteIdRef.current = n.id;
                  expandHoverTimerRef.current = window.setTimeout(() => {
                    setCollapsedParents((prev) => {
                      if (!prev.has(n.id)) return prev;
                      const next = new Set(prev);
                      next.delete(n.id);
                      return next;
                    });
                    clearExpandHoverTimer();
                  }, 450);
                }
              }
            : undefined
        }
        onDragLeave={
          onReparentNote
            ? (e) => {
                if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                setDropTargetNoteId((prev) => (prev === n.id ? null : prev));
                if (expandHoverNoteIdRef.current === n.id) clearExpandHoverTimer();
              }
            : undefined
        }
        onDrop={
          onReparentNote
            ? (e) => {
                const draggedId =
                  e.dataTransfer?.getData("application/x-outnote-note-id") || draggingNote?.id;
                setDropTargetNoteId(null);
                setRootDropActive(false);
                clearExpandHoverTimer();
                onDragNoteEnd?.();
                if (!draggedId || !n.collectionId || draggedId === n.id) return;
                e.preventDefault();
                e.stopPropagation();
                setCollapsedParents((prev) => {
                  if (!prev.has(n.id)) return prev;
                  const next = new Set(prev);
                  next.delete(n.id);
                  return next;
                });
                void onReparentNote(draggedId, n.collectionId, n.id);
              }
            : undefined
        }
        onClick={() => onSelectNote(n.id)}
        onContextMenu={(e) => {
          if (e.shiftKey || !onNoteContextMenu) return;
          e.preventDefault();
          e.stopPropagation();
          onNoteContextMenu(e, n);
        }}
        className={`group relative w-full rounded-xl px-3 py-2.5 text-left transition-all ${
          active || isDropTarget ? "" : "hover:bg-[var(--bg-hover)]"
        } ${isBeingDragged ? "opacity-50" : ""}`}
        style={{
          paddingLeft: 12 + visualDepth * 14,
          background: isDropTarget
            ? "var(--bg-active)"
            : active
              ? "var(--bg-list-active)"
              : undefined,
          boxShadow: isDropTarget
            ? "0 0 0 1.5px var(--accent)"
            : active
              ? "var(--shadow-card)"
              : "none",
        }}
      >
        {active && !isDropTarget && (
          <span
            aria-hidden="true"
            className="absolute left-0 top-2.5 bottom-2.5 w-[2.5px] rounded-full"
            style={{ background: "var(--accent)" }}
          />
        )}
        <div className="flex items-center gap-1.5">
          {hasChildren && (
            <span
              onClick={(e) => toggleParent(n.id, e)}
              className="flex h-4 w-4 shrink-0 items-center justify-center rounded opacity-55 hover:opacity-100"
              style={{ color: "var(--text-muted)" }}
            >
              {isCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
            </span>
          )}
          {displayEmoji && (
            <span className="shrink-0 text-[13px] leading-none" aria-hidden="true">
              {displayEmoji}
            </span>
          )}
          <span
            className="min-w-0 flex-1 truncate text-[13.2px] font-semibold leading-snug"
            style={{ color: isDropTarget ? "var(--accent)" : "var(--text-primary)" }}
          >
            {n.title || "Untitled"}
          </span>
          {isDropTarget ? (
            <span
              aria-hidden="true"
              className="shrink-0 text-[10px] font-medium"
              style={{ color: "var(--accent)" }}
            >
              ↳ Sub-note
            </span>
          ) : (
            <>
              {n.pinned && (
                <Pin
                  size={10}
                  className="shrink-0 opacity-70"
                  style={{ color: "var(--accent)" }}
                />
              )}
              {statusDot && (
                <span
                  className="h-[5px] w-[5px] shrink-0 rounded-full"
                  style={{ background: statusDot }}
                  title={n.hasConflict ? "Conflict needs review" : "Pending sync"}
                />
              )}
            </>
          )}
        </div>

        {n.excerpt && (
          <p
            className="mt-1 line-clamp-2 text-[12px] leading-[1.48]"
            style={{ color: "var(--text-secondary)" }}
          >
            {n.excerpt}
          </p>
        )}

        <div
          className="mt-1.5 flex items-center justify-between gap-2 text-[10.8px] tabular-nums"
          style={{ color: "var(--text-muted)" }}
        >
          <span className="truncate">
            {formatRelativeTime(n.updatedAt)}
            {wsOrigin ? ` · ${wsOrigin}` : ""}
          </span>
          {totalTasks > 0 && (
            <span
              className="inline-flex items-center gap-1"
              title={`${doneTasks} of ${totalTasks} tasks complete`}
              style={{
                color: doneTasks === totalTasks ? "var(--calc-result)" : "var(--text-muted)",
              }}
            >
              <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                <circle
                  cx="6"
                  cy="6"
                  r={ringRadius}
                  fill="none"
                  stroke="var(--border-strong)"
                  strokeWidth="1.5"
                />
                {doneTasks > 0 && (
                  <circle
                    cx="6"
                    cy="6"
                    r={ringRadius}
                    fill="none"
                    stroke={doneTasks === totalTasks ? "var(--calc-result)" : "var(--accent)"}
                    strokeWidth="1.5"
                    strokeDasharray={`${ringDash} ${ringCirc}`}
                    strokeLinecap="round"
                    transform="rotate(-90 6 6)"
                  />
                )}
              </svg>
              <span>
                {doneTasks}/{totalTasks}
              </span>
            </span>
          )}
        </div>
      </button>
    );
  };

  return (
    <section
      aria-label="Notes"
      className="pane-shell h-full shrink-0"
      style={{
        width: visible ? 256 : 0,
        opacity: visible ? 1 : 0,
        background: "var(--bg-list)",
        borderRight: visible ? "1px solid var(--border-subtle)" : "none",
      }}
    >
      <div className="flex h-full w-[256px] flex-col">
        {/* Minimal 36px Header */}
        <div className="relative flex h-[38px] shrink-0 items-center justify-between px-3">
          <h2
            className="truncate text-[12.5px] font-semibold tracking-tight"
            style={{ color: "var(--text-secondary)" }}
          >
            {scopeTitle}
          </h2>
          <div className="flex items-center gap-0.5">
            {onOpenDailyNote && (
              <button
                className="icon-btn"
                style={{ width: 24, height: 24 }}
                onClick={onOpenDailyNote}
                title="Today's Daily Note (Ctrl+Shift+T)"
                aria-label="Open Today's Daily Note"
              >
                <CalendarDays size={13} strokeWidth={1.75} />
              </button>
            )}
            <button
              className="icon-btn"
              style={{ width: 24, height: 24 }}
              data-active={filterOpen || Boolean(filterQuery)}
              onClick={() => {
                if (filterOpen && filterQuery) onFilterQueryChange("");
                setFilterOpen((v) => !v);
                setSortOpen(false);
              }}
              title="Filter list"
              aria-label="Filter list"
            >
              <Search size={13} strokeWidth={1.75} />
            </button>
            <div ref={sortRef} className="relative">
              <button
                ref={sortBtnRef}
                className="icon-btn"
                style={{ width: 24, height: 24 }}
                data-active={sortOpen}
                onClick={() => setSortOpen((v) => !v)}
                title="Sort notes"
                aria-label="Sort notes"
              >
                <ArrowUpDown size={13} strokeWidth={1.75} />
              </button>
              {sortOpen && (
                <div
                  ref={sortPopRef}
                  className="fixed z-[80] w-[144px] overflow-y-auto rounded-xl p-1"
                  style={{
                    left: sortPopPos.left,
                    top: sortPopPos.top,
                    maxHeight: sortPopPos.maxHeight,
                    background: "var(--bg-elevated)",
                    boxShadow: "var(--shadow-menu)",
                    border: "1px solid var(--border-strong)",
                  }}
                >
                  {(
                    [
                      ["updated", "Last updated"],
                      ["created", "Date created"],
                      ["title", "Title (A–Z)"],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      onClick={() => {
                        onSortByChange(id);
                        setSortOpen(false);
                      }}
                      className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-[12px] hover:bg-[var(--bg-hover)]"
                      style={{
                        color: sortBy === id ? "var(--accent)" : "var(--text-primary)",
                        fontWeight: sortBy === id ? 600 : 450,
                      }}
                    >
                      <span>{label}</span>
                      {sortBy === id && <Check size={12} />}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Toggleable inline filter input */}
        {(filterOpen || filterQuery) && (
          <div className="px-2.5 pb-2">
            <div
              className="flex items-center gap-1.5 rounded-lg px-2 py-1"
              style={{
                background: "var(--bg-editor)",
                border: "1px solid var(--border-subtle)",
              }}
            >
              <Search size={11.5} style={{ color: "var(--text-muted)" }} />
              <input
                autoFocus
                value={filterQuery}
                onChange={(e) => onFilterQueryChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    onFilterQueryChange("");
                    setFilterOpen(false);
                  }
                }}
                placeholder="Filter notes…"
                className="w-full bg-transparent text-[12px] outline-none"
                style={{ color: "var(--text-primary)" }}
              />
              {filterQuery && (
                <button
                  onClick={() => onFilterQueryChange("")}
                  style={{ color: "var(--text-muted)" }}
                >
                  <X size={11.5} />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Quiet workspace filter strip when a unified #tag spans multiple workspaces */}
        {tagWorkspaceOptions.length > 1 && onSelectTagWorkspaceId && (
          <div
            role="group"
            aria-label="Filter tag by workspace"
            className="flex flex-wrap items-center gap-1 px-2.5 pb-2"
          >
            <button
              type="button"
              onClick={() => onSelectTagWorkspaceId(null)}
              className="rounded-full px-2 py-0.5 text-[10.8px] font-medium transition-colors"
              style={{
                background: selectedTagWorkspaceId === null ? "var(--bg-active)" : "var(--bg-hover)",
                color: selectedTagWorkspaceId === null ? "var(--accent)" : "var(--text-secondary)",
              }}
            >
              All ({tagWorkspaceOptions.reduce((sum, o) => sum + o.count, 0)})
            </button>
            {tagWorkspaceOptions.map((opt) => {
              const activeWs = selectedTagWorkspaceId === opt.workspaceId;
              return (
                <button
                  key={opt.workspaceId}
                  type="button"
                  onClick={() => onSelectTagWorkspaceId(activeWs ? null : opt.workspaceId)}
                  className="max-w-[116px] truncate rounded-full px-2 py-0.5 text-[10.8px] font-medium transition-colors"
                  style={{
                    background: activeWs ? "var(--bg-active)" : "var(--bg-hover)",
                    color: activeWs ? "var(--accent)" : "var(--text-secondary)",
                  }}
                >
                  {opt.name} ({opt.count})
                </button>
              );
            })}
          </div>
        )}

        {/* Quiet top-level un-nest drop target (only shown while dragging a sub-note) */}
        {showTopLevelDropZone && draggingNote && draggingNote.collectionId && (
          <div className="px-2 pb-1.5">
            <div
              role="region"
              aria-label="Move to top level"
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
                setDropTargetNoteId(null);
                if (!rootDropActive) setRootDropActive(true);
              }}
              onDragLeave={(e) => {
                if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                setRootDropActive(false);
              }}
              onDrop={(e) => {
                const draggedId =
                  e.dataTransfer?.getData("application/x-outnote-note-id") || draggingNote.id;
                setRootDropActive(false);
                setDropTargetNoteId(null);
                clearExpandHoverTimer();
                onDragNoteEnd?.();
                if (!draggedId || !onReparentNote || !draggingNote.collectionId) return;
                e.preventDefault();
                e.stopPropagation();
                void onReparentNote(draggedId, draggingNote.collectionId, null);
              }}
              className="flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-medium transition-colors"
              style={{
                border: rootDropActive
                  ? "1.5px solid var(--accent)"
                  : "1px dashed var(--border-strong)",
                background: rootDropActive ? "var(--bg-active)" : "transparent",
                color: rootDropActive ? "var(--accent)" : "var(--text-muted)",
              }}
            >
              <CornerLeftUp size={12} />
              <span>Drop here to move to top level</span>
            </div>
          </div>
        )}

        {/* Calm Bear cards */}
        <div
          className="flex-1 overflow-y-auto px-2 pb-4 space-y-0.5"
          onDragOver={
            showTopLevelDropZone
              ? (e) => {
                  e.preventDefault();
                  if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
                  setDropTargetNoteId(null);
                  if (!rootDropActive) setRootDropActive(true);
                }
              : undefined
          }
          onDragLeave={
            showTopLevelDropZone
              ? (e) => {
                  if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                  setRootDropActive(false);
                }
              : undefined
          }
          onDrop={
            showTopLevelDropZone && draggingNote && draggingNote.collectionId
              ? (e) => {
                  const draggedId =
                    e.dataTransfer?.getData("application/x-outnote-note-id") || draggingNote.id;
                  setRootDropActive(false);
                  setDropTargetNoteId(null);
                  clearExpandHoverTimer();
                  onDragNoteEnd?.();
                  if (!draggedId || !onReparentNote || !draggingNote.collectionId) return;
                  e.preventDefault();
                  void onReparentNote(draggedId, draggingNote.collectionId, null);
                }
              : undefined
          }
        >
          {treeItems.length === 0 ? (
            <div className="px-4 py-14 text-center">
              <p className="text-[12.5px]" style={{ color: "var(--text-muted)" }}>
                No notes yet.
              </p>
              <button
                onClick={onCreateNote}
                className="mt-3 rounded-lg px-3 py-1.5 text-[12px] font-medium"
                style={{ background: "var(--bg-tag)", color: "var(--accent)" }}
              >
                New note
              </button>
            </div>
          ) : (
            (() => {
              const renderTreeNode = (node: NestedNoteTreeNode): React.ReactNode => {
                const hasKids = node.children.length > 0;
                const expanded = !collapsedParents.has(node.note.id);
                return (
                  <div key={node.note.id}>
                    {renderCard(node.note, node.depth, hasKids)}
                    {hasKids && expanded && (
                      <div className="space-y-0.5">
                        {node.children.map((child) => renderTreeNode(child))}
                      </div>
                    )}
                  </div>
                );
              };
              return treeItems.map((root) => renderTreeNode(root));
            })()
          )}
        </div>
      </div>
    </section>
  );
};
