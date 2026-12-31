import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  FileEdit,
  FileText,
  Folder,
  Globe,
  Hash,
  Pencil,
  Pin,
  Plus,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { buildTagTree, type TagTreeNode } from "../lib/api";
import { extractDisplayEmoji } from "../lib/emojiIcons";
import { useOutsideDismiss } from "../lib/useOutsideDismiss";
import { useAnchoredPopover } from "../lib/useAnchoredPopover";
import type {
  ActiveScope,
  Collection,
  NoteSummary,
  TagCount,
  TagSortBy,
  Workspace,
} from "../lib/types";

interface SidebarProps {
  visible: boolean;
  workspaces: Workspace[];
  collections: Collection[];
  tags: TagCount[];
  scope: ActiveScope;
  onSelectScope: (scope: ActiveScope) => void;
  onCreateCollection: (workspaceId: string, name: string) => Promise<void>;
  draggingNote?: NoteSummary | null;
  onDropNoteToCollection?: (
    noteId: string,
    workspaceId: string,
    collectionId: string,
  ) => Promise<void>;
  onDropNoteToTag?: (noteId: string, tag: string) => Promise<void>;
  onRenameTag?: (oldTag: string, newTag: string) => Promise<void>;
  collapsedWorkspaceIds?: string[];
  onToggleWorkspaceCollapsed?: (workspaceId: string) => void;
  tagsCollapsed?: boolean;
  onToggleTagsCollapsed?: () => void;
  tagSortBy?: TagSortBy;
  onChangeTagSortBy?: (sort: TagSortBy) => void;
  tagMinCount?: number;
  onChangeTagMinCount?: (minCount: number) => void;
  pinnedTags?: string[];
  hiddenTags?: string[];
  onUnhideTag?: (tag: string) => void;
  onRestoreAllHiddenTags?: () => void;
  onTagContextMenu?: (
    e: React.MouseEvent,
    fullTag: string,
    startInlineRename: () => void,
  ) => void;
  conflictCount: number;
  draftCount: number;
  pinnedCount: number;
  totalCount: number;
}

const MIN_TAG_COUNTS = [
  { value: 1, label: "All" },
  { value: 2, label: "2+" },
  { value: 3, label: "3+" },
  { value: 5, label: "5+" },
] as const;

export const Sidebar: React.FC<SidebarProps> = ({
  visible,
  workspaces,
  collections,
  tags,
  scope,
  onSelectScope,
  onCreateCollection,
  draggingNote = null,
  onDropNoteToCollection,
  onDropNoteToTag,
  onRenameTag,
  collapsedWorkspaceIds,
  onToggleWorkspaceCollapsed,
  tagsCollapsed,
  onToggleTagsCollapsed,
  tagSortBy = "name",
  onChangeTagSortBy,
  tagMinCount = 1,
  onChangeTagMinCount,
  pinnedTags = [],
  hiddenTags = [],
  onUnhideTag,
  onRestoreAllHiddenTags,
  onTagContextMenu,
  conflictCount,
  draftCount,
  pinnedCount,
  totalCount,
}) => {
  const [localCollapsedWs, setLocalCollapsedWs] = useState<Set<string>>(() => new Set());
  const collapsedWsSet = useMemo(
    () => (onToggleWorkspaceCollapsed ? new Set(collapsedWorkspaceIds ?? []) : localCollapsedWs),
    [onToggleWorkspaceCollapsed, collapsedWorkspaceIds, localCollapsedWs],
  );
  const [localTagsCollapsed, setLocalTagsCollapsed] = useState(false);
  const isTagsCollapsed = onToggleTagsCollapsed ? Boolean(tagsCollapsed) : localTagsCollapsed;
  const [localTagSortBy, setLocalTagSortBy] = useState<TagSortBy>(tagSortBy);
  const effectiveTagSort: TagSortBy = onChangeTagSortBy ? tagSortBy : localTagSortBy;
  const [localTagMinCount, setLocalTagMinCount] = useState<number>(tagMinCount);
  const effectiveMinCount = Math.max(1, onChangeTagMinCount ? tagMinCount : localTagMinCount);
  const [tagOptionsOpen, setTagOptionsOpen] = useState(false);
  const tagOptionsRef = useRef<HTMLDivElement | null>(null);
  const tagOptionsBtnRef = useRef<HTMLButtonElement | null>(null);
  const tagOptionsPopRef = useRef<HTMLDivElement | null>(null);
  useOutsideDismiss(tagOptionsRef, tagOptionsOpen, () => setTagOptionsOpen(false));
  const tagPopPos = useAnchoredPopover({
    open: tagOptionsOpen,
    anchorRef: tagOptionsBtnRef,
    popoverRef: tagOptionsPopRef,
    align: "end",
    gap: 6,
    preferredWidth: 204,
    preferredHeight: 200,
  });

  const [expandedTags, setExpandedTags] = useState<Set<string>>(() => new Set());
  const [addingColWsId, setAddingColWsId] = useState<string | null>(null);
  const [newColName, setNewColName] = useState("");
  const [renamingTag, setRenamingTag] = useState<string | null>(null);
  const [renameTagValue, setRenameTagValue] = useState("");
  const [dropTargetKey, setDropTargetKey] = useState<string | null>(null);
  const wsExpandTimerRef = useRef<number | null>(null);
  const wsExpandTargetRef = useRef<string | null>(null);

  const clearWsExpandTimer = () => {
    if (wsExpandTimerRef.current !== null) {
      window.clearTimeout(wsExpandTimerRef.current);
      wsExpandTimerRef.current = null;
    }
    wsExpandTargetRef.current = null;
  };

  useEffect(() => clearWsExpandTimer, []);

  useEffect(() => {
    if (!draggingNote) {
      setDropTargetKey(null);
      clearWsExpandTimer();
    }
  }, [draggingNote]);

  const rawTagTree = useMemo(() => buildTagTree(tags), [tags]);
  const pinnedSet = useMemo(
    () => new Set(pinnedTags.map((t) => t.toLowerCase())),
    [pinnedTags],
  );
  const normalizedHidden = useMemo(
    () => Array.from(new Set(hiddenTags.map((t) => t.toLowerCase()))),
    [hiddenTags],
  );
  const hiddenSet = useMemo(() => new Set(normalizedHidden), [normalizedHidden]);
  const activeTag = scope.kind === "tag" ? scope.tag.toLowerCase() : null;

  const { visibleTagTree, visibleCount, totalNonHiddenCount, filteredOutCount } = useMemo(() => {
    let nonHidden = 0;
    let shown = 0;

    const filterNodes = (nodes: TagTreeNode[]): TagTreeNode[] => {
      const kept: TagTreeNode[] = [];
      for (const node of nodes) {
        if (hiddenSet.has(node.fullTag)) continue;
        nonHidden += 1;
        const filteredChildren = filterNodes(node.children);
        const isPinned = pinnedSet.has(node.fullTag);
        const isActiveNode =
          activeTag !== null &&
          (activeTag === node.fullTag || activeTag.startsWith(`${node.fullTag}/`));
        if (
          isPinned ||
          isActiveNode ||
          node.count >= effectiveMinCount ||
          filteredChildren.length > 0
        ) {
          shown += 1;
          kept.push({ ...node, children: filteredChildren });
        }
      }
      kept.sort((a, b) => {
        const pinDiff = Number(pinnedSet.has(b.fullTag)) - Number(pinnedSet.has(a.fullTag));
        if (pinDiff !== 0) return pinDiff;
        if (effectiveTagSort === "count") {
          const countDiff = b.count - a.count;
          if (countDiff !== 0) return countDiff;
        }
        return a.name.localeCompare(b.name);
      });
      return kept;
    };

    const tree = filterNodes(rawTagTree);
    return {
      visibleTagTree: tree,
      visibleCount: shown,
      totalNonHiddenCount: nonHidden,
      filteredOutCount: effectiveMinCount > 1 ? Math.max(0, nonHidden - shown) : 0,
    };
  }, [rawTagTree, hiddenSet, pinnedSet, activeTag, effectiveMinCount, effectiveTagSort]);

  const hasNonDefaultTagOptions =
    effectiveTagSort !== "name" || effectiveMinCount > 1 || normalizedHidden.length > 0;

  const wsNameById = useMemo(
    () => new Map(workspaces.map((w) => [w.id, w.name])),
    [workspaces],
  );

  useEffect(() => {
    if (scope.kind !== "tag" || !scope.tag.includes("/")) return;
    const parts = scope.tag.split("/");
    setExpandedTags((prev) => {
      const next = new Set(prev);
      let changed = false;
      for (let i = 1; i < parts.length; i++) {
        const ancestor = parts.slice(0, i).join("/");
        if (!next.has(ancestor)) {
          next.add(ancestor);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [scope]);

  const toggleWs = (wsId: string) => {
    if (onToggleWorkspaceCollapsed) {
      onToggleWorkspaceCollapsed(wsId);
      return;
    }
    setLocalCollapsedWs((prev) => {
      const next = new Set(prev);
      if (next.has(wsId)) next.delete(wsId);
      else next.add(wsId);
      return next;
    });
  };

  const toggleTagsSection = () => {
    if (onToggleTagsCollapsed) {
      onToggleTagsCollapsed();
      return;
    }
    setLocalTagsCollapsed((v) => !v);
  };

  const setTagSort = (sort: TagSortBy) => {
    if (onChangeTagSortBy) onChangeTagSortBy(sort);
    else setLocalTagSortBy(sort);
  };

  const setMinCount = (count: number) => {
    if (onChangeTagMinCount) onChangeTagMinCount(count);
    else setLocalTagMinCount(count);
  };

  const toggleTagExpand = (fullTag: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setExpandedTags((prev) => {
      const next = new Set(prev);
      if (next.has(fullTag)) next.delete(fullTag);
      else next.add(fullTag);
      return next;
    });
  };

  const submitNewCollection = async (e: React.FormEvent, wsId: string) => {
    e.preventDefault();
    const trimmed = newColName.trim();
    setAddingColWsId(null);
    setNewColName("");
    if (!trimmed) return;
    await onCreateCollection(wsId, trimmed);
  };

  const renderNavItem = (
    key: string,
    active: boolean,
    label: string,
    icon: React.ReactNode,
    onClick: () => void,
    count?: number,
    highlight = false,
    onNoteDrop?: (noteId: string) => void,
    dropDisabled = false,
  ) => {
    const isDropTarget = !dropDisabled && dropTargetKey === key;
    return (
      <button
        key={key}
        onClick={onClick}
        onDragOver={
          onNoteDrop && !dropDisabled
            ? (e) => {
                if (
                  !draggingNote &&
                  !Array.from(e.dataTransfer?.types ?? []).includes("application/x-outnote-note-id")
                ) {
                  return;
                }
                e.preventDefault();
                if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
                if (dropTargetKey !== key) setDropTargetKey(key);
              }
            : undefined
        }
        onDragLeave={
          onNoteDrop && !dropDisabled
            ? (e) => {
                if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                setDropTargetKey((prev) => (prev === key ? null : prev));
              }
            : undefined
        }
        onDrop={
          onNoteDrop && !dropDisabled
            ? (e) => {
                const nid =
                  e.dataTransfer?.getData("application/x-outnote-note-id") || draggingNote?.id;
                setDropTargetKey(null);
                if (!nid) return;
                e.preventDefault();
                onNoteDrop(nid);
              }
            : undefined
        }
        className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12.8px] transition-all hover:bg-[var(--bg-hover)] ${
          dropDisabled ? "opacity-45" : ""
        }`}
        style={{
          background: active || isDropTarget ? "var(--bg-active)" : undefined,
          color: active || isDropTarget ? "var(--accent)" : "var(--text-secondary)",
          fontWeight: active ? 600 : 450,
          boxShadow: isDropTarget ? "0 0 0 1.5px var(--accent)" : undefined,
        }}
      >
        <span className="shrink-0 opacity-75">{icon}</span>
        <span className="flex-1 truncate">{label}</span>
        {count !== undefined && count > 0 && (
          <span
            className="text-[11px] tabular-nums"
            style={{
              color: highlight ? "var(--accent)" : "var(--text-muted)",
              fontWeight: highlight ? 600 : 400,
            }}
          >
            {count}
          </span>
        )}
      </button>
    );
  };

  const submitRenameTag = async (e: React.FormEvent, oldTag: string) => {
    e.preventDefault();
    const target = renameTagValue.trim().replace(/^#+/, "");
    setRenamingTag(null);
    setRenameTagValue("");
    if (!target || target.toLowerCase() === oldTag.toLowerCase() || !onRenameTag) return;
    await onRenameTag(oldTag, target);
  };

  const renderTagNode = (node: TagTreeNode, depth = 0) => {
    const isActive = scope.kind === "tag" && scope.tag === node.fullTag;
    const isPinned = pinnedSet.has(node.fullTag);
    const hasChildren = node.children.length > 0;
    const isExpanded = expandedTags.has(node.fullTag);
    const dropKey = `tag:${node.fullTag}`;
    const isDropTarget = dropTargetKey === dropKey;
    const isRenaming = renamingTag === node.fullTag;
    const wsNames = node.workspaceIds
      .map((id) => wsNameById.get(id))
      .filter((n): n is string => Boolean(n));
    const tagTitle =
      wsNames.length > 1
        ? `#${node.fullTag} · Shared across ${wsNames.join(", ")}`
        : `#${node.fullTag}`;

    const startInlineRename = () => {
      setRenamingTag(node.fullTag);
      setRenameTagValue(node.fullTag);
    };

    if (isRenaming) {
      return (
        <div key={node.fullTag}>
          <form
            onSubmit={(e) => void submitRenameTag(e, node.fullTag)}
            className="px-1 py-0.5"
            style={{ paddingLeft: `${10 + depth * 12}px` }}
          >
            <input
              autoFocus
              aria-label={`New name for tag #${node.fullTag}`}
              value={renameTagValue}
              onChange={(e) => setRenameTagValue(e.target.value)}
              onBlur={() => setRenamingTag(null)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setRenamingTag(null);
                  setRenameTagValue("");
                }
              }}
              placeholder="new/tag-name"
              className="w-full rounded-md px-2 py-1 text-[12px] outline-none"
              style={{
                background: "var(--bg-editor)",
                border: "1px solid var(--accent)",
                color: "var(--text-primary)",
              }}
            />
          </form>
          {hasChildren && isExpanded && (
            <div>{node.children.map((child) => renderTagNode(child, depth + 1))}</div>
          )}
        </div>
      );
    }

    return (
      <div key={node.fullTag}>
        <div className="group relative flex items-center">
          <button
            onClick={() => onSelectScope({ kind: "tag", tag: node.fullTag })}
            onContextMenu={
              onTagContextMenu
                ? (e) => {
                    if (e.shiftKey) return;
                    e.preventDefault();
                    e.stopPropagation();
                    onTagContextMenu(e, node.fullTag, startInlineRename);
                  }
                : onRenameTag
                  ? (e) => {
                      if (e.shiftKey) return;
                      e.preventDefault();
                      e.stopPropagation();
                      startInlineRename();
                    }
                  : undefined
            }
            title={tagTitle}
            onDragOver={
              onDropNoteToTag
                ? (e) => {
                    if (!Array.from(e.dataTransfer?.types ?? []).includes("application/x-outnote-note-id")) {
                      return;
                    }
                    e.preventDefault();
                    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
                    if (dropTargetKey !== dropKey) setDropTargetKey(dropKey);
                  }
                : undefined
            }
            onDragLeave={
              onDropNoteToTag
                ? () => {
                    setDropTargetKey((prev) => (prev === dropKey ? null : prev));
                  }
                : undefined
            }
            onDrop={
              onDropNoteToTag
                ? (e) => {
                    const nid = e.dataTransfer?.getData("application/x-outnote-note-id");
                    setDropTargetKey(null);
                    if (!nid) return;
                    e.preventDefault();
                    void onDropNoteToTag(nid, node.fullTag);
                  }
                : undefined
            }
            className="flex w-full items-center gap-1.5 rounded-lg py-1 pr-2 text-left text-[12.5px] transition-colors hover:bg-[var(--bg-hover)]"
            style={{
              paddingLeft: `${10 + depth * 12}px`,
              background: isActive || isDropTarget ? "var(--bg-active)" : undefined,
              color: isActive || isDropTarget ? "var(--accent)" : "var(--text-secondary)",
              fontWeight: isActive ? 600 : 450,
              boxShadow: isDropTarget ? "0 0 0 1.5px var(--accent)" : undefined,
            }}
          >
            {hasChildren ? (
              <span
                onClick={(e) => toggleTagExpand(node.fullTag, e)}
                className="flex h-4 w-4 shrink-0 items-center justify-center opacity-55 hover:opacity-100"
              >
                {isExpanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
              </span>
            ) : (
              <Hash size={12} className="shrink-0 opacity-50" />
            )}
            <span className="flex-1 truncate">{node.name}</span>
            {isPinned && (
              <Pin
                size={9.5}
                className="shrink-0 opacity-75"
                style={{ color: "var(--accent)" }}
                aria-hidden="true"
              />
            )}
            <span
              className={`text-[10.5px] tabular-nums opacity-45 ${onRenameTag ? "group-hover:opacity-0" : ""}`}
            >
              {node.count}
            </span>
          </button>
          {onRenameTag && (
            <button
              type="button"
              aria-label="Rename tag"
              data-rename-tag={node.fullTag}
              title={`Rename or merge #${node.fullTag} across all workspaces`}
              onClick={(e) => {
                e.stopPropagation();
                startInlineRename();
              }}
              className="absolute right-1.5 flex h-5 w-5 items-center justify-center rounded opacity-0 transition-opacity hover:bg-[var(--bg-hover)] group-hover:opacity-70 hover:!opacity-100 focus:opacity-100"
              style={{ color: "var(--text-muted)" }}
            >
              <Pencil size={10.5} />
            </button>
          )}
        </div>
        {hasChildren && isExpanded && (
          <div>{node.children.map((child) => renderTagNode(child, depth + 1))}</div>
        )}
      </div>
    );
  };

  return (
    <aside
      aria-label="Sidebar"
      className="pane-shell h-full shrink-0 select-none"
      style={{
        width: visible ? 212 : 0,
        opacity: visible ? 1 : 0,
        background: "var(--bg-sidebar)",
        borderRight: visible ? "1px solid var(--border-subtle)" : "none",
      }}
    >
      <div className="flex h-full w-[212px] flex-col overflow-y-auto px-2.5 py-3">
        {/* Quiet Smart Views */}
        <div className="space-y-0.5">
          {renderNavItem(
            "view-all",
            scope.kind === "all",
            "All Notes",
            <FileText size={14} strokeWidth={1.7} />,
            () => onSelectScope({ kind: "all" }),
            totalCount,
          )}
          {renderNavItem(
            "view-pinned",
            scope.kind === "pinned",
            "Pinned",
            <Pin size={14} strokeWidth={1.7} />,
            () => onSelectScope({ kind: "pinned" }),
            pinnedCount,
          )}
          {draftCount > 0 &&
            renderNavItem(
              "view-drafts",
              scope.kind === "drafts",
              "Drafts",
              <FileEdit size={14} strokeWidth={1.7} />,
              () => onSelectScope({ kind: "drafts" }),
              draftCount,
            )}
          {conflictCount > 0 &&
            renderNavItem(
              "view-conflicts",
              scope.kind === "conflicts",
              "Conflicts",
              <AlertTriangle size={14} strokeWidth={1.7} />,
              () => onSelectScope({ kind: "conflicts" }),
              conflictCount,
              true,
            )}
        </div>

        {/* Unified Notebooks / Collections across all workspaces */}
        <div className="mt-5 space-y-4">
          {workspaces.map((ws) => {
            const wsCols = collections.filter((c) => c.workspaceId === ws.id);
            const isCollapsed = collapsedWsSet.has(ws.id);
            const showGroupHeader = workspaces.length > 1;
            const isDifferentWorkspaceDrag = Boolean(draggingNote && draggingNote.workspaceId !== ws.id);

            return (
              <div key={ws.id}>
                <div className="group flex items-center justify-between gap-1 px-2 pb-1">
                  <button
                    type="button"
                    aria-expanded={!isCollapsed}
                    onClick={() => toggleWs(ws.id)}
                    onDragOver={
                      isCollapsed && !isDifferentWorkspaceDrag && onDropNoteToCollection
                        ? (e) => {
                            if (
                              !draggingNote &&
                              !Array.from(e.dataTransfer?.types ?? []).includes(
                                "application/x-outnote-note-id",
                              )
                            ) {
                              return;
                            }
                            e.preventDefault();
                            if (wsExpandTargetRef.current !== ws.id) {
                              clearWsExpandTimer();
                              wsExpandTargetRef.current = ws.id;
                              wsExpandTimerRef.current = window.setTimeout(() => {
                                toggleWs(ws.id);
                                clearWsExpandTimer();
                              }, 400);
                            }
                          }
                        : undefined
                    }
                    onDragLeave={() => {
                      if (wsExpandTargetRef.current === ws.id) clearWsExpandTimer();
                    }}
                    className={`flex min-w-0 flex-1 items-center gap-1.5 text-left text-[10.5px] font-semibold uppercase tracking-[0.06em] hover:opacity-100 ${
                      isDifferentWorkspaceDrag ? "opacity-45" : ""
                    }`}
                    style={{ color: "var(--text-muted)" }}
                  >
                    {isCollapsed ? (
                      <ChevronRight size={11} className="shrink-0 opacity-65" />
                    ) : (
                      <ChevronDown size={11} className="shrink-0 opacity-65" />
                    )}
                    {showGroupHeader &&
                      (ws.kind === "outline" ? (
                        <Globe size={10} className="shrink-0 opacity-60" />
                      ) : (
                        <Folder size={10} className="shrink-0 opacity-60" />
                      ))}
                    <span className="truncate">
                      {showGroupHeader ? ws.name : "Notebooks"}
                    </span>
                    {isCollapsed && wsCols.length > 0 && (
                      <span className="ml-auto shrink-0 text-[10px] font-normal tabular-nums opacity-65">
                        {wsCols.length}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (collapsedWsSet.has(ws.id)) {
                        if (onToggleWorkspaceCollapsed) {
                          onToggleWorkspaceCollapsed(ws.id);
                        } else {
                          setLocalCollapsedWs((prev) => {
                            const next = new Set(prev);
                            next.delete(ws.id);
                            return next;
                          });
                        }
                      }
                      setAddingColWsId(ws.id);
                      setNewColName("");
                    }}
                    title={`New collection in ${ws.name}`}
                    className="flex h-4 w-4 shrink-0 items-center justify-center rounded opacity-0 transition-opacity hover:bg-[var(--bg-hover)] group-hover:opacity-75"
                    style={{ color: "var(--text-muted)" }}
                  >
                    <Plus size={12} />
                  </button>
                </div>

                {!isCollapsed && (
                  <div className="space-y-0.5">
                    {wsCols.map((col) => {
                      const colEmoji = extractDisplayEmoji(col.icon);
                      return renderNavItem(
                        col.id,
                        scope.kind === "collection" && scope.collectionId === col.id,
                        col.name,
                        colEmoji ? (
                          <span className="text-[12.5px] leading-none">{colEmoji}</span>
                        ) : (
                          <span
                            className="inline-block h-[7px] w-[7px] rounded-full"
                            style={{ background: col.color || "var(--text-faint)" }}
                          />
                        ),
                        () =>
                          onSelectScope({
                            kind: "collection",
                            workspaceId: ws.id,
                            collectionId: col.id,
                          }),
                        undefined,
                        false,
                        onDropNoteToCollection
                          ? (nid) => void onDropNoteToCollection(nid, ws.id, col.id)
                          : undefined,
                        isDifferentWorkspaceDrag,
                      );
                    })}
                    {addingColWsId === ws.id && (
                      <form onSubmit={(e) => void submitNewCollection(e, ws.id)} className="px-1 pt-0.5">
                        <input
                          autoFocus
                          value={newColName}
                          onChange={(e) => setNewColName(e.target.value)}
                          onBlur={() => setAddingColWsId(null)}
                          onKeyDown={(e) => {
                            if (e.key === "Escape") setAddingColWsId(null);
                          }}
                          placeholder="Collection name…"
                          className="w-full rounded-md px-2 py-1 text-[12px] outline-none"
                          style={{
                            background: "var(--bg-editor)",
                            border: "1px solid var(--accent)",
                            color: "var(--text-primary)",
                          }}
                        />
                      </form>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Collapsible Nested #Tags with quiet Bear sort/filter controls */}
        {tags.length > 0 && (
          <div className="mt-5">
            <div className="group relative flex items-center justify-between gap-1 px-2 pb-1">
              <button
                type="button"
                aria-expanded={!isTagsCollapsed}
                onClick={toggleTagsSection}
                className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-[10.5px] font-semibold uppercase tracking-[0.06em]"
                style={{ color: "var(--text-muted)" }}
              >
                {isTagsCollapsed ? (
                  <ChevronRight size={11} className="shrink-0 opacity-65" />
                ) : (
                  <ChevronDown size={11} className="shrink-0 opacity-65" />
                )}
                <span className="truncate">Tags</span>
                {effectiveMinCount > 1 && (
                  <span
                    className="rounded px-1 py-px text-[9.5px] font-semibold tracking-normal"
                    style={{
                      background: "var(--bg-active)",
                      color: "var(--accent)",
                    }}
                  >
                    {effectiveMinCount}+
                  </span>
                )}
                {isTagsCollapsed && visibleCount > 0 && (
                  <span className="ml-auto shrink-0 text-[10px] font-normal tabular-nums opacity-65">
                    {visibleCount}
                  </span>
                )}
              </button>

              <div ref={tagOptionsRef} className="relative shrink-0">
                <button
                  ref={tagOptionsBtnRef}
                  type="button"
                  aria-label="Tag options"
                  title="Sort & filter tags"
                  aria-expanded={tagOptionsOpen}
                  onClick={() => setTagOptionsOpen((v) => !v)}
                  className={`flex h-4 w-4 items-center justify-center rounded transition-opacity hover:bg-[var(--bg-hover)] ${
                    tagOptionsOpen || hasNonDefaultTagOptions
                      ? "opacity-75 hover:opacity-100"
                      : "opacity-0 group-hover:opacity-75 hover:!opacity-100 focus:opacity-100"
                  }`}
                  style={{
                    color: tagOptionsOpen || hasNonDefaultTagOptions ? "var(--accent)" : "var(--text-muted)",
                  }}
                >
                  <SlidersHorizontal size={11.5} strokeWidth={1.75} />
                </button>

                {tagOptionsOpen && (
                  <div
                    ref={tagOptionsPopRef}
                    role="dialog"
                    aria-label="Tag options"
                    className="fixed z-[80] w-[204px] overflow-y-auto rounded-xl p-2.5"
                    style={{
                      left: tagPopPos.left,
                      top: tagPopPos.top,
                      maxHeight: tagPopPos.maxHeight,
                      background: "var(--bg-elevated)",
                      border: "1px solid var(--border-strong)",
                      boxShadow: "var(--shadow-menu)",
                    }}
                  >
                    <div
                      className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.06em]"
                      style={{ color: "var(--text-muted)" }}
                    >
                      Sort
                    </div>
                    <div className="mb-2.5 grid grid-cols-2 gap-1">
                      {(
                        [
                          ["name", "A–Z"],
                          ["count", "Most used"],
                        ] as const
                      ).map(([id, label]) => {
                        const active = effectiveTagSort === id;
                        return (
                          <button
                            key={id}
                            type="button"
                            onClick={() => setTagSort(id)}
                            className="rounded-lg px-2 py-1 text-[11.5px] transition-colors"
                            style={{
                              background: active ? "var(--bg-active)" : "var(--bg-sidebar)",
                              color: active ? "var(--accent)" : "var(--text-secondary)",
                              fontWeight: active ? 600 : 450,
                            }}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>

                    <div
                      className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.06em]"
                      style={{ color: "var(--text-muted)" }}
                    >
                      Minimum notes
                    </div>
                    <div className="grid grid-cols-4 gap-1">
                      {MIN_TAG_COUNTS.map((opt) => {
                        const active = effectiveMinCount === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => setMinCount(opt.value)}
                            className="rounded-lg px-1.5 py-1 text-[11px] tabular-nums transition-colors"
                            style={{
                              background: active ? "var(--bg-active)" : "var(--bg-sidebar)",
                              color: active ? "var(--accent)" : "var(--text-secondary)",
                              fontWeight: active ? 600 : 450,
                            }}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>

                    {normalizedHidden.length > 0 && (
                      <div
                        className="mt-2.5 pt-2"
                        style={{ borderTop: "1px solid var(--border-subtle)" }}
                      >
                        <div className="mb-1.5 flex items-center justify-between">
                          <span
                            className="text-[10px] font-semibold uppercase tracking-[0.06em]"
                            style={{ color: "var(--text-muted)" }}
                          >
                            Hidden ({normalizedHidden.length})
                          </span>
                          {onRestoreAllHiddenTags && (
                            <button
                              type="button"
                              onClick={onRestoreAllHiddenTags}
                              className="text-[10.5px] font-medium hover:underline"
                              style={{ color: "var(--accent)" }}
                            >
                              Restore all
                            </button>
                          )}
                        </div>
                        <div className="flex max-h-[96px] flex-wrap gap-1 overflow-y-auto">
                          {normalizedHidden.map((tag) => (
                            <button
                              key={tag}
                              type="button"
                              onClick={() => onUnhideTag?.(tag)}
                              title={`Restore #${tag}`}
                              className="inline-flex max-w-full items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.8px] transition-colors hover:bg-[var(--bg-hover)]"
                              style={{
                                background: "var(--bg-sidebar)",
                                color: "var(--text-secondary)",
                              }}
                            >
                              <span className="truncate">#{tag}</span>
                              <X size={9.5} className="shrink-0 opacity-60" />
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {!isTagsCollapsed && (
              <div className="space-y-0.5">
                {visibleTagTree.length === 0 ? (
                  <div
                    className="flex flex-wrap items-center justify-between gap-1 px-2 py-1.5 text-[11.5px]"
                    style={{ color: "var(--text-muted)" }}
                  >
                    <span>
                      {totalNonHiddenCount === 0
                        ? "All tags hidden"
                        : `No tags match ${effectiveMinCount}+`}
                    </span>
                    {totalNonHiddenCount === 0 ? (
                      onRestoreAllHiddenTags && (
                        <button
                          type="button"
                          onClick={onRestoreAllHiddenTags}
                          className="font-medium hover:underline"
                          style={{ color: "var(--accent)" }}
                        >
                          Restore all
                        </button>
                      )
                    ) : (
                      <button
                        type="button"
                        onClick={() => setMinCount(1)}
                        className="font-medium hover:underline"
                        style={{ color: "var(--accent)" }}
                      >
                        Show all
                      </button>
                    )}
                  </div>
                ) : (
                  <>
                    {visibleTagTree.map((node) => renderTagNode(node))}
                    {filteredOutCount > 0 && (
                      <button
                        type="button"
                        onClick={() => setMinCount(1)}
                        className="mt-1 flex w-full items-center justify-between rounded-lg px-2 py-1 text-left text-[11px] transition-colors hover:bg-[var(--bg-hover)]"
                        style={{ color: "var(--text-muted)" }}
                      >
                        <span>
                          {filteredOutCount} {filteredOutCount === 1 ? "tag" : "tags"} under{" "}
                          {effectiveMinCount}+
                        </span>
                        <span className="font-medium" style={{ color: "var(--accent)" }}>
                          Show all
                        </span>
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
