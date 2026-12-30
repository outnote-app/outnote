import React, { useMemo, useState } from "react";
import {
  Calendar,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Droplet,
  FileCheck2,
  Hash,
  Inbox,
  RefreshCw,
  UserCheck,
} from "lucide-react";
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
}) => {
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(() => new Set());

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
      if (!f.workspaceId) continue;
      const g = map.get(f.workspaceId) ?? {
        id: f.workspaceId,
        name: f.workspaceName || "Team",
        projects: [],
        folders: [],
      };
      g.folders.push(f);
      map.set(f.workspaceId, g);
    }
    return Array.from(map.values());
  }, [projects, folders]);

  const favFilters = filters.filter((f) => f.isFavorite);
  const favProjects = projects.filter((p) => p.isFavorite && !p.isInbox);

  const toggleFolder = (fid: string) => {
    setCollapsedFolders((prev) => {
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
        {(favFilters.length > 0 || favProjects.length > 0) && (
          <div className="mt-5 space-y-0.5">
            <div
              className="px-2 pb-1 text-[10.5px] font-semibold uppercase tracking-[0.06em]"
              style={{ color: "var(--text-muted)" }}
            >
              Favorites
            </div>
            {favFilters.map((f) =>
              renderItem(
                f.id,
                { kind: "filter", filterId: f.id },
                f.name,
                <Droplet size={13} strokeWidth={1.7} />,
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
          </div>
        )}

        {/* Personal Projects */}
        {personalProjects.length > 0 && (
          <div className="mt-5 space-y-0.5">
            <div
              className="px-2 pb-1 text-[10.5px] font-semibold uppercase tracking-[0.06em]"
              style={{ color: "var(--text-muted)" }}
            >
              My Projects
            </div>
            {personalProjects.map((p) =>
              renderItem(
                p.id,
                { kind: "project", projectId: p.id },
                p.name,
                <Hash size={13} strokeWidth={1.7} />,
                openByProject.get(p.id),
              ),
            )}
          </div>
        )}

        {/* Team / Company Workspaces & Folders */}
        {workspaceGroups.map((ws) => {
          const rootProjects = ws.projects.filter((p) => !p.folderId);
          return (
            <div key={ws.id} className="mt-5 space-y-0.5">
              <div
                className="px-2 pb-1 text-[10.5px] font-semibold uppercase tracking-[0.06em]"
                style={{ color: "var(--text-muted)" }}
              >
                {ws.name}
              </div>
              {rootProjects.map((p) =>
                renderItem(
                  p.id,
                  { kind: "project", projectId: p.id },
                  p.name,
                  <Hash size={13} strokeWidth={1.7} />,
                  openByProject.get(p.id),
                ),
              )}
              {ws.folders.map((f) => {
                const fProjects = ws.projects.filter((p) => p.folderId === f.remoteId || p.folderId === f.id);
                const collapsed = collapsedFolders.has(f.id);
                return (
                  <div key={f.id}>
                    <button
                      type="button"
                      onClick={() => toggleFolder(f.id)}
                      className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1 text-left text-[12.2px] font-medium hover:bg-[var(--bg-hover)]"
                      style={{ color: "var(--text-secondary)" }}
                    >
                      {collapsed ? (
                        <ChevronRight size={11} className="opacity-60" />
                      ) : (
                        <ChevronDown size={11} className="opacity-60" />
                      )}
                      <span className="truncate">{f.name}</span>
                    </button>
                    {!collapsed && (
                      <div className="pl-3 space-y-0.5">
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
