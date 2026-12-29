import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  FileEdit,
  FileText,
  Folder,
  Globe,
  Hash,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  Trash2,
} from "lucide-react";
import { buildTagTree, type TagTreeNode } from "../lib/api";
import type { ActiveScope, Collection, TagCount, Workspace } from "../lib/types";

interface SidebarProps {
  workspaces: Workspace[];
  activeWorkspace: Workspace | null;
  onSelectWorkspace: (wsId: string) => void;
  onOpenAddWorkspace: () => void;
  onDeleteWorkspace: (wsId: string) => void;
  collections: Collection[];
  tags: TagCount[];
  scope: ActiveScope;
  onSelectScope: (scope: ActiveScope) => void;
  conflictCount: number;
  draftCount: number;
  pinnedCount: number;
  totalCount: number;
  syncing: boolean;
  onSync: () => void;
  onOpenSearch: () => void;
  onOpenSettings: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  workspaces,
  activeWorkspace,
  onSelectWorkspace,
  onOpenAddWorkspace,
  onDeleteWorkspace,
  collections,
  tags,
  scope,
  onSelectScope,
  conflictCount,
  draftCount,
  pinnedCount,
  totalCount,
  syncing,
  onSync,
  onOpenSearch,
  onOpenSettings,
}) => {
  const [wsMenuOpen, setWsMenuOpen] = useState(false);
  const [expandedTags, setExpandedTags] = useState<Set<string>>(() => new Set());

  const tagTree = useMemo(() => buildTagTree(tags), [tags]);

  const toggleTagExpand = (fullTag: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setExpandedTags((prev) => {
      const next = new Set(prev);
      if (next.has(fullTag)) next.delete(fullTag);
      else next.add(fullTag);
      return next;
    });
  };

  const renderTagNode = (node: TagTreeNode, depth = 0) => {
    const isActive = scope.kind === "tag" && scope.tag === node.fullTag;
    const hasChildren = node.children.length > 0;
    const isExpanded = expandedTags.has(node.fullTag);
    return (
      <div key={node.fullTag}>
        <button
          onClick={() => onSelectScope({ kind: "tag", tag: node.fullTag })}
          className="group flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-[13px] transition-colors"
          style={{
            paddingLeft: `${10 + depth * 14}px`,
            background: isActive ? "var(--bg-sidebar-active)" : "transparent",
            color: isActive ? "var(--accent)" : "var(--text-secondary)",
            fontWeight: isActive ? 600 : 450,
          }}
        >
          {hasChildren ? (
            <span
              onClick={(e) => toggleTagExpand(node.fullTag, e)}
              className="flex h-4 w-4 shrink-0 items-center justify-center rounded opacity-60 hover:opacity-100"
            >
              {isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            </span>
          ) : (
            <Hash size={13} className="shrink-0 opacity-60" />
          )}
          <span className="truncate flex-1">{node.name}</span>
          <span className="text-[11px] tabular-nums opacity-55">{node.count}</span>
        </button>
        {hasChildren && isExpanded && (
          <div>{node.children.map((child) => renderTagNode(child, depth + 1))}</div>
        )}
      </div>
    );
  };

  const navItem = (
    active: boolean,
    label: string,
    icon: React.ReactNode,
    onClick: () => void,
    badge?: number,
    accentBadge = false,
  ) => (
    <button
      onClick={onClick}
      className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-[13px] transition-colors"
      style={{
        background: active ? "var(--bg-sidebar-active)" : "transparent",
        color: active ? "var(--accent)" : "var(--text-secondary)",
        fontWeight: active ? 600 : 450,
      }}
    >
      <span className="shrink-0 opacity-80">{icon}</span>
      <span className="flex-1 truncate">{label}</span>
      {badge !== undefined && badge > 0 && (
        <span
          className="rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums leading-none"
          style={
            accentBadge
              ? { background: "var(--accent)", color: "var(--accent-text)" }
              : { color: "var(--text-muted)" }
          }
        >
          {badge}
        </span>
      )}
    </button>
  );

  return (
    <aside
      className="flex h-full w-[232px] shrink-0 flex-col select-none"
      style={{
        background: "var(--bg-sidebar)",
        borderRight: "1px solid var(--border-subtle)",
      }}
    >
      {/* Workspace Switcher */}
      <div className="relative px-2.5 pt-3 pb-2">
        <button
          onClick={() => setWsMenuOpen((o) => !o)}
          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition-colors"
          style={{
            background: wsMenuOpen ? "var(--bg-sidebar-hover)" : "transparent",
          }}
        >
          <span
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[11px] font-bold"
            style={{ background: "var(--accent)", color: "var(--accent-text)" }}
          >
            {activeWorkspace ? activeWorkspace.name.slice(0, 1).toUpperCase() : "O"}
          </span>
          <div className="min-w-0 flex-1">
            <div
              className="truncate text-[13px] font-semibold leading-tight"
              style={{ color: "var(--text-primary)" }}
            >
              {activeWorkspace?.name ?? "OutNote"}
            </div>
            <div
              className="truncate text-[11px] leading-tight"
              style={{ color: "var(--text-muted)" }}
            >
              {activeWorkspace?.kind === "outline" ? "Outline Wiki" : "Local Folder"}
            </div>
          </div>
          <ChevronDown size={14} style={{ color: "var(--text-muted)" }} />
        </button>

        {wsMenuOpen && (
          <>
            <div className="fixed inset-0 z-20" onClick={() => setWsMenuOpen(false)} />
            <div
              className="absolute left-2.5 right-2.5 top-[56px] z-30 rounded-xl p-1.5"
              style={{
                background: "var(--bg-elevated)",
                boxShadow: "var(--shadow-pop)",
                border: "1px solid var(--border-subtle)",
              }}
            >
              <div
                className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider"
                style={{ color: "var(--text-muted)" }}
              >
                Workspaces
              </div>
              {workspaces.map((ws) => (
                <div
                  key={ws.id}
                  className="group flex items-center gap-1 rounded-lg px-2 py-1.5 text-[13px] transition-colors cursor-pointer"
                  style={{
                    background:
                      ws.id === activeWorkspace?.id ? "var(--bg-sidebar-active)" : "transparent",
                    color:
                      ws.id === activeWorkspace?.id ? "var(--accent)" : "var(--text-primary)",
                  }}
                  onClick={() => {
                    onSelectWorkspace(ws.id);
                    setWsMenuOpen(false);
                  }}
                >
                  {ws.kind === "outline" ? (
                    <Globe size={13} className="shrink-0 opacity-75" />
                  ) : (
                    <Folder size={13} className="shrink-0 opacity-75" />
                  )}
                  <span className="flex-1 truncate">{ws.name}</span>
                  {workspaces.length > 1 && (
                    <button
                      title="Remove workspace"
                      onClick={(e) => {
                        e.stopPropagation();
                        setWsMenuOpen(false);
                        onDeleteWorkspace(ws.id);
                      }}
                      className="rounded p-0.5 opacity-0 transition-opacity hover:opacity-100 group-hover:opacity-60"
                      style={{ color: "var(--danger-text)" }}
                    >
                      <Trash2 size={12} />
                    </button>
                  )}
                </div>
              ))}
              <div
                className="my-1"
                style={{ borderTop: "1px solid var(--border-subtle)" }}
              />
              <button
                onClick={() => {
                  setWsMenuOpen(false);
                  onOpenAddWorkspace();
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-[13px] font-medium transition-colors"
                style={{ color: "var(--text-secondary)" }}
              >
                <Plus size={14} />
                Add workspace…
              </button>
            </div>
          </>
        )}
      </div>

      {/* Quick Search Trigger */}
      <div className="px-2.5 pb-2">
        <button
          onClick={onOpenSearch}
          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12.5px] transition-colors"
          style={{
            background: "var(--bg-sidebar-hover)",
            color: "var(--text-muted)",
          }}
        >
          <Search size={13} />
          <span className="flex-1 text-left">Search notes…</span>
          <kbd className="rounded px-1 py-0.5 text-[10px] font-medium opacity-70" style={{ border: "1px solid var(--border-subtle)" }}>
            Ctrl+K
          </kbd>
        </button>
      </div>

      {/* Scrollable Navigation */}
      <div className="flex-1 overflow-y-auto px-2 pb-3">
        <div className="space-y-0.5">
          {navItem(
            scope.kind === "all",
            "All Notes",
            <FileText size={14} />,
            () => onSelectScope({ kind: "all" }),
            totalCount,
          )}
          {navItem(
            scope.kind === "pinned",
            "Pinned",
            <Pin size={14} />,
            () => onSelectScope({ kind: "pinned" }),
            pinnedCount,
          )}
          {navItem(
            scope.kind === "drafts",
            "Drafts",
            <FileEdit size={14} />,
            () => onSelectScope({ kind: "drafts" }),
            draftCount,
          )}
          {conflictCount > 0 &&
            navItem(
              scope.kind === "conflicts",
              "Conflicts",
              <AlertTriangle size={14} />,
              () => onSelectScope({ kind: "conflicts" }),
              conflictCount,
              true,
            )}
        </div>

        {/* Collections */}
        {collections.length > 0 && (
          <div className="mt-5">
            <div
              className="px-2.5 pb-1.5 text-[10.5px] font-semibold uppercase tracking-wider"
              style={{ color: "var(--text-muted)" }}
            >
              Collections
            </div>
            <div className="space-y-0.5">
              {collections.map((col) =>
                navItem(
                  scope.kind === "collection" && scope.collectionId === col.id,
                  col.name,
                  <span
                    className="inline-block h-2.5 w-2.5 rounded-[3px]"
                    style={{ background: col.color || "var(--text-faint)" }}
                  />,
                  () => onSelectScope({ kind: "collection", collectionId: col.id }),
                ),
              )}
            </div>
          </div>
        )}

        {/* Tags */}
        {tagTree.length > 0 && (
          <div className="mt-5">
            <div
              className="px-2.5 pb-1.5 text-[10.5px] font-semibold uppercase tracking-wider"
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

      {/* Footer Actions */}
      <div
        className="flex items-center justify-between px-2.5 py-2"
        style={{ borderTop: "1px solid var(--border-subtle)" }}
      >
        <button
          onClick={onSync}
          disabled={syncing || !activeWorkspace}
          title="Sync workspace (Ctrl+Shift+S)"
          className="flex items-center gap-1.5 rounded-md px-2 py-1 text-[12px] transition-colors disabled:opacity-50"
          style={{ color: "var(--text-muted)" }}
        >
          <RefreshCw size={13} className={syncing ? "animate-spin" : ""} />
          <span>{syncing ? "Syncing…" : "Sync"}</span>
        </button>

        <div className="flex items-center gap-1">
          <button
            onClick={onOpenAddWorkspace}
            title="Add workspace"
            className="rounded-md p-1.5 transition-colors"
            style={{ color: "var(--text-muted)" }}
          >
            <Sparkles size={13} />
          </button>
          <button
            onClick={onOpenSettings}
            title="Settings (Ctrl+,)"
            className="rounded-md p-1.5 transition-colors"
            style={{ color: "var(--text-muted)" }}
          >
            <Settings size={14} />
          </button>
        </div>
      </div>
    </aside>
  );
};
