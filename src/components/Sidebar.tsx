import React, { useEffect, useMemo, useState } from "react";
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
} from "lucide-react";
import { buildTagTree, type TagTreeNode } from "../lib/api";
import { extractDisplayEmoji } from "../lib/emojiIcons";
import type { ActiveScope, Collection, TagCount, Workspace } from "../lib/types";

interface SidebarProps {
  visible: boolean;
  workspaces: Workspace[];
  collections: Collection[];
  tags: TagCount[];
  scope: ActiveScope;
  onSelectScope: (scope: ActiveScope) => void;
  onCreateCollection: (workspaceId: string, name: string) => Promise<void>;
  onDropNoteToCollection?: (
    noteId: string,
    workspaceId: string,
    collectionId: string,
  ) => Promise<void>;
  onDropNoteToTag?: (noteId: string, tag: string) => Promise<void>;
  onRenameTag?: (oldTag: string, newTag: string) => Promise<void>;
  collapsedWorkspaceIds?: string[];
  onToggleWorkspaceCollapsed?: (workspaceId: string) => void;
  conflictCount: number;
  draftCount: number;
  pinnedCount: number;
  totalCount: number;
}

export const Sidebar: React.FC<SidebarProps> = ({
  visible,
  workspaces,
  collections,
  tags,
  scope,
  onSelectScope,
  onCreateCollection,
  onDropNoteToCollection,
  onDropNoteToTag,
  onRenameTag,
  collapsedWorkspaceIds,
  onToggleWorkspaceCollapsed,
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
  const [expandedTags, setExpandedTags] = useState<Set<string>>(() => new Set());
  const [addingColWsId, setAddingColWsId] = useState<string | null>(null);
  const [newColName, setNewColName] = useState("");
  const [renamingTag, setRenamingTag] = useState<string | null>(null);
  const [renameTagValue, setRenameTagValue] = useState("");
  const [dropTargetKey, setDropTargetKey] = useState<string | null>(null);

  const tagTree = useMemo(() => buildTagTree(tags), [tags]);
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
  ) => {
    const isDropTarget = dropTargetKey === key;
    return (
      <button
        key={key}
        onClick={onClick}
        onDragOver={
          onNoteDrop
            ? (e) => {
                if (!Array.from(e.dataTransfer?.types ?? []).includes("application/x-outnote-note-id")) {
                  return;
                }
                e.preventDefault();
                if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
                if (dropTargetKey !== key) setDropTargetKey(key);
              }
            : undefined
        }
        onDragLeave={
          onNoteDrop
            ? () => {
                setDropTargetKey((prev) => (prev === key ? null : prev));
              }
            : undefined
        }
        onDrop={
          onNoteDrop
            ? (e) => {
                const nid = e.dataTransfer?.getData("application/x-outnote-note-id");
                setDropTargetKey(null);
                if (!nid) return;
                e.preventDefault();
                onNoteDrop(nid);
              }
            : undefined
        }
        className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12.8px] transition-colors hover:bg-[var(--bg-hover)]"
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
              onRenameTag
                ? (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setRenamingTag(node.fullTag);
                    setRenameTagValue(node.fullTag);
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
                setRenamingTag(node.fullTag);
                setRenameTagValue(node.fullTag);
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

            return (
              <div key={ws.id}>
                <div className="group flex items-center justify-between px-2 pb-1">
                  <button
                    onClick={() => (showGroupHeader ? toggleWs(ws.id) : undefined)}
                    className="flex min-w-0 items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.06em]"
                    style={{
                      color: "var(--text-muted)",
                      cursor: showGroupHeader ? "pointer" : "default",
                    }}
                  >
                    {showGroupHeader &&
                      (isCollapsed ? (
                        <ChevronRight size={11} className="opacity-65" />
                      ) : (
                        <ChevronDown size={11} className="opacity-65" />
                      ))}
                    {showGroupHeader &&
                      (ws.kind === "outline" ? (
                        <Globe size={10} className="opacity-60" />
                      ) : (
                        <Folder size={10} className="opacity-60" />
                      ))}
                    <span className="truncate">
                      {showGroupHeader ? ws.name : "Notebooks"}
                    </span>
                  </button>
                  <button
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
                    className="flex h-4 w-4 items-center justify-center rounded opacity-0 transition-opacity hover:bg-[var(--bg-hover)] group-hover:opacity-75"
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

        {/* Nested #Tags */}
        {tagTree.length > 0 && (
          <div className="mt-5">
            <div
              className="px-2 pb-1 text-[10.5px] font-semibold uppercase tracking-[0.06em]"
              style={{ color: "var(--text-muted)" }}
            >
              Tags
            </div>
            <div className="space-y-0.5">
              {tagTree.map((node) => renderTagNode(node))}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
