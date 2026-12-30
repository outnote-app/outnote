import React, { useMemo, useState } from "react";
import {
  Calendar,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Droplet,
  FileCheck2,
  Folder,
  FolderOpen,
  Hash,
  Inbox,
  RefreshCw,
  UserCheck,
} from "lucide-react";
import { matchesTaskFilterQuery } from "../lib/taskFilters";
import type {
  TaskAccount,
  TaskFilter,
  TaskFolder,
  TaskItem,
  TaskProject,
  TaskScope,
} from "../lib/types";

interface TasksSidebarProps {
  visible: boolean;
  account: TaskAccount | null;
  folders: TaskFolder[];
  projects: TaskProject[];
  filters: TaskFilter[];
  tasks: TaskItem[];
  noteTasksOpenCount: number;
  todayCount: number;
  scope: TaskScope;
  syncing: boolean;
  onSelectScope: (scope: TaskScope) => void;
  onSync: () => void;
  onOpenIntegrations: () => void;
  collapsedFolderIds?: string[];
  onToggleFolder?: (folderId: string) => void;
  collapsedSectionIds?: string[];
  onToggleSection?: (sectionId: string) => void;
}

function isSameScope(a: TaskScope, b: TaskScope): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "project" && b.kind === "project") return a.projectId === b.projectId;
  if (a.kind === "filter" && b.kind === "filter") return a.filterId === b.filterId;
  return true;
}

export const TasksSidebar: React.FC<TasksSidebarProps> = ({
  visible,
  account,
  folders,
  projects,
  filters,
  tasks,
  noteTasksOpenCount,
  todayCount,
  scope,
  syncing,
  onSelectScope,
  onSync,
  onOpenIntegrations,
  collapsedFolderIds,
  onToggleFolder,
  collapsedSectionIds,
  onToggleSection,
}) => {
  const [localCollapsedFolders, setLocalCollapsedFolders] = useState<Set<string>>(
    () => new Set(),
  );
  const collapsedSet = useMemo(
    () => (onToggleFolder ? new Set(collapsedFolderIds ?? []) : localCollapsedFolders),
    [onToggleFolder, collapsedFolderIds, localCollapsedFolders],
  );
  const [localCollapsedSections, setLocalCollapsedSections] = useState<Set<string>>(
    () => new Set(),
  );
  const collapsedSectionsSet = useMemo(
    () => (onToggleSection ? new Set(collapsedSectionIds ?? []) : localCollapsedSections),
    [onToggleSection, collapsedSectionIds, localCollapsedSections],
  );

  const toggleSection = (sectionId: string) => {
    if (onToggleSection) {
      onToggleSection(sectionId);
      return;
    }
    setLocalCollapsedSections((prev) => {
      const next = new Set(prev);
      if (next.has(sectionId)) next.delete(sectionId);
      else next.add(sectionId);
      return next;
    });
  };

  const openByProject = useMemo(() => {
    const map = new Map<string, number>();
    for (const t of tasks) {
      if (t.completed || !t.projectId) continue;
      map.set(t.projectId, (map.get(t.projectId) || 0) + 1);
    }
    return map;
  }, [tasks]);

  const inboxProject = projects.find((p) => p.isInbox);
  const inboxCount = inboxProject ? openByProject.get(inboxProject.id) || 0 : 0;
  const assignedCount = useMemo(
    () =>
      tasks.filter(
        (t) =>
          !t.completed &&
          account?.remoteUserId &&
          t.assigneeId === account.remoteUserId,
      ).length,
    [tasks, account?.remoteUserId],
  );

  const personalProjects = projects.filter((p) => !p.isInbox && !p.workspaceId);
  const workspaceGroups = useMemo(() => {
    const map = new Map<string, { id: string; name: string; projects: TaskProject[]; folders: TaskFolder[] }>();
    for (const p of projects) {
      if (!p.workspaceId) continue;
      const g = map.get(p.workspaceId) ?? {
        id: p.workspaceId,
        name: p.workspaceName || "Team",
        projects: [],
        folders: [],
      };
      g.projects.push(p);
      map.set(p.workspaceId, g);
    }
    for (const f of folders) {
      const inferredWsId =
        f.workspaceId ||
        projects.find((p) => p.folderId === f.remoteId || p.folderId === f.id)
          ?.workspaceId ||
        null;
      if (!inferredWsId) continue;
      const g = map.get(inferredWsId) ?? {
        id: inferredWsId,
        name: f.workspaceName || "Team",
        projects: [],
        folders: [],
      };
      g.folders.push(f);
      map.set(inferredWsId, g);
    }
    return Array.from(map.values());
  }, [projects, folders]);

  const todayStr = useMemo(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }, []);

  const favFilters = filters.filter((f) => f.isFavorite);
  const favProjects = projects.filter((p) => p.isFavorite && !p.isInbox);

  const filterCount = (query: string) =>
    tasks.filter(
      (t) =>
        !t.parentTaskId &&
        matchesTaskFilterQuery(t, query, account?.remoteUserId, todayStr),
    ).length;

  const toggleFolder = (fid: string) => {
    if (onToggleFolder) {
      onToggleFolder(fid);
      return;
    }
    setLocalCollapsedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(fid)) next.delete(fid);
      else next.add(fid);
      return next;
    });
  };

  const renderItem = (
    key: string,
    target: TaskScope,
    label: string,
    icon: React.ReactNode,
    count?: number,
    highlight = false,
  ) => {
    const active = isSameScope(scope, target);
    return (
      <button
        key={key}
        type="button"
        onClick={() => onSelectScope(target)}
        className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12.8px] transition-colors hover:bg-[var(--bg-hover)]"
        style={{
          background: active ? "var(--bg-active)" : undefined,
          color: active ? "var(--accent)" : "var(--text-secondary)",
          fontWeight: active ? 600 : 450,
        }}
      >
        <span className="shrink-0 opacity-75">{icon}</span>
        <span className="flex-1 truncate">{label}</span>
        {count !== undefined && count > 0 && (
          <span
            className="text-[11px] tabular-nums"
            style={{
              color: highlight || active ? "var(--accent)" : "var(--text-muted)",
              fontWeight: highlight ? 600 : 400,
            }}
          >
            {count}
          </span>
        )}
      </button>
    );
  };

  return (
    <aside
      aria-label="Tasks Sidebar"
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
          {renderItem(
            "t-today",
            { kind: "today" },
            "Today",
            <Calendar size={14} strokeWidth={1.7} />,
            todayCount,
            todayCount > 0,
          )}
          {renderItem(
            "t-upcoming",
            { kind: "upcoming" },
            "Upcoming",
            <CalendarClock size={14} strokeWidth={1.7} />,
          )}
          {renderItem(
            "t-inbox",
            { kind: "inbox" },
            "Inbox",
            <Inbox size={14} strokeWidth={1.7} />,
            inboxCount,
          )}
          {assignedCount > 0 &&
            renderItem(
              "t-assigned",
              { kind: "assigned" },
              "Assigned to me",
              <UserCheck size={14} strokeWidth={1.7} />,
              assignedCount,
            )}
          {renderItem(
            "t-notes",
            { kind: "from_notes" },
            "From Notes",
            <FileCheck2 size={14} strokeWidth={1.7} />,
            noteTasksOpenCount,
          )}
        </div>

        {/* Favorites (Todoist saved filters & starred projects) */}
        {(favFilters.length > 0 || favProjects.length > 0) && (() => {
          const collapsed = collapsedSectionsSet.has("favorites");
          const favCount = favFilters.length + favProjects.length;
          return (
            <div className="mt-5 space-y-0.5">
              <button
                type="button"
                aria-expanded={!collapsed}
                onClick={() => toggleSection("favorites")}
                className="flex w-full items-center gap-1.5 px-2 pb-1 text-left text-[10.5px] font-semibold uppercase tracking-[0.06em]"
                style={{ color: "var(--text-muted)" }}
              >
                {collapsed ? (
                  <ChevronRight size={11} className="shrink-0 opacity-65" />
                ) : (
                  <ChevronDown size={11} className="shrink-0 opacity-65" />
                )}
                <span className="truncate">Favorites</span>
                {collapsed && favCount > 0 && (
                  <span className="ml-auto shrink-0 text-[10px] font-normal tabular-nums opacity-65">
                    {favCount}
                  </span>
                )}
              </button>
              {!collapsed && (
                <>
                  {favFilters.map((f) =>
                    renderItem(
                      f.id,
                      { kind: "filter", filterId: f.id },
                      f.name,
                      <Droplet size={13} strokeWidth={1.7} />,
                      filterCount(f.query),
                    ),
                  )}
                  {favProjects.map((p) =>
                    renderItem(
                      `fav-${p.id}`,
                      { kind: "project", projectId: p.id },
                      p.name,
                      <Hash size={13} strokeWidth={1.7} />,
                      openByProject.get(p.id),
                    ),
                  )}
                </>
              )}
            </div>
          );
        })()}

        {/* Personal Projects */}
        {personalProjects.length > 0 && (() => {
          const collapsed = collapsedSectionsSet.has("personal");
          const personalOpenCount = personalProjects.reduce(
            (acc, p) => acc + (openByProject.get(p.id) || 0),
            0,
          );
          return (
            <div className="mt-5 space-y-0.5">
              <button
                type="button"
                aria-expanded={!collapsed}
                onClick={() => toggleSection("personal")}
                className="flex w-full items-center gap-1.5 px-2 pb-1 text-left text-[10.5px] font-semibold uppercase tracking-[0.06em]"
                style={{ color: "var(--text-muted)" }}
              >
                {collapsed ? (
                  <ChevronRight size={11} className="shrink-0 opacity-65" />
                ) : (
                  <ChevronDown size={11} className="shrink-0 opacity-65" />
                )}
                <span className="truncate">My Projects</span>
                {collapsed && personalOpenCount > 0 && (
                  <span className="ml-auto shrink-0 text-[10px] font-normal tabular-nums opacity-65">
                    {personalOpenCount}
                  </span>
                )}
              </button>
              {!collapsed &&
                personalProjects.map((p) =>
                  renderItem(
                    p.id,
                    { kind: "project", projectId: p.id },
                    p.name,
                    <Hash size={13} strokeWidth={1.7} />,
                    openByProject.get(p.id),
                  ),
                )}
            </div>
          );
        })()}

        {/* Team / Company Workspaces & Folders */}
        {workspaceGroups.map((ws) => {
          const matchedFolderIds = new Set<string>();
          for (const f of ws.folders) {
            matchedFolderIds.add(f.id);
            matchedFolderIds.add(f.remoteId);
          }
          const sortedProjects = [...ws.projects].sort(
            (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name),
          );
          const sortedFolders = [...ws.folders].sort(
            (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name),
          );
          // Never hide projects whose folder metadata wasn't returned by Todoist
          const rootProjects = sortedProjects.filter(
            (p) => !p.folderId || !matchedFolderIds.has(p.folderId),
          );
          const sectionId = `ws:${ws.id}`;
          const wsCollapsed = collapsedSectionsSet.has(sectionId);
          const wsOpenCount = sortedProjects.reduce(
            (acc, p) => acc + (openByProject.get(p.id) || 0),
            0,
          );
          return (
            <div key={ws.id} className="mt-5 space-y-0.5">
              <button
                type="button"
                aria-expanded={!wsCollapsed}
                onClick={() => toggleSection(sectionId)}
                className="flex w-full items-center gap-1.5 px-2 pb-1 text-left text-[10.5px] font-semibold uppercase tracking-[0.06em]"
                style={{ color: "var(--text-muted)" }}
              >
                {wsCollapsed ? (
                  <ChevronRight size={11} className="shrink-0 opacity-65" />
                ) : (
                  <ChevronDown size={11} className="shrink-0 opacity-65" />
                )}
                <span className="truncate">{ws.name}</span>
                {wsCollapsed && wsOpenCount > 0 && (
                  <span className="ml-auto shrink-0 text-[10px] font-normal tabular-nums opacity-65">
                    {wsOpenCount}
                  </span>
                )}
              </button>
              {!wsCollapsed && (
                <>
                  {rootProjects.map((p) =>
                    renderItem(
                      p.id,
                      { kind: "project", projectId: p.id },
                      p.name,
                      <Hash size={13} strokeWidth={1.7} />,
                      openByProject.get(p.id),
                    ),
                  )}
                  {sortedFolders.map((f) => {
                    const fProjects = sortedProjects.filter(
                      (p) => p.folderId === f.remoteId || p.folderId === f.id,
                    );
                    const collapsed =
                      collapsedSet.has(f.id) || collapsedSet.has(f.remoteId);
                    const folderOpenCount = fProjects.reduce(
                      (acc, p) => acc + (openByProject.get(p.id) || 0),
                      0,
                    );
                    return (
                      <div key={f.id}>
                        <button
                          type="button"
                          onClick={() => toggleFolder(f.id)}
                          className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1 text-left text-[12.2px] font-medium hover:bg-[var(--bg-hover)]"
                          style={{ color: "var(--text-secondary)" }}
                        >
                          {collapsed ? (
                            <ChevronRight size={11} className="shrink-0 opacity-60" />
                          ) : (
                            <ChevronDown size={11} className="shrink-0 opacity-60" />
                          )}
                          {collapsed ? (
                            <Folder size={12.5} strokeWidth={1.7} className="shrink-0 opacity-70" />
                          ) : (
                            <FolderOpen size={12.5} strokeWidth={1.7} className="shrink-0 opacity-70" />
                          )}
                          <span className="flex-1 truncate">{f.name}</span>
                          {collapsed && folderOpenCount > 0 && (
                            <span
                              className="text-[10.5px] font-normal tabular-nums"
                              style={{ color: "var(--text-muted)" }}
                            >
                              {folderOpenCount}
                            </span>
                          )}
                        </button>
                        {!collapsed && (
                          <div className="pl-3.5 space-y-0.5">
                            {fProjects.map((p) =>
                              renderItem(
                                p.id,
                                { kind: "project", projectId: p.id },
                                p.name,
                                <Hash size={12.5} strokeWidth={1.7} />,
                                openByProject.get(p.id),
                              ),
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </>
              )}
            </div>
          );
        })}

        {/* Quiet bottom sync / manage control */}
        <div
          className="mt-auto pt-3 flex items-center justify-between px-2 text-[11px]"
          style={{ color: "var(--text-muted)", borderTop: "1px solid var(--border-subtle)" }}
        >
          <button
            type="button"
            onClick={onOpenIntegrations}
            className="inline-flex items-center gap-1.5 truncate hover:underline"
          >
            <CheckCircle2 size={12} />
            <span className="truncate">{account ? account.name : "Connect Todoist"}</span>
          </button>
          {account && (
            <button
              type="button"
              onClick={onSync}
              disabled={syncing}
              title="Sync Todoist"
              className="icon-btn"
              style={{ width: 22, height: 22 }}
            >
              <RefreshCw size={11.5} className={syncing ? "animate-spin" : ""} />
            </button>
          )}
        </div>
      </div>
    </aside>
  );
};
