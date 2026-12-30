import React, { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  KeyRound,
  MoreHorizontal,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import {
  api,
  isTauri,
  listenSsoReady,
  openExternalUrl,
  pickLocalFolder,
} from "../lib/api";
import {
  CONNECTOR_CATALOG,
  CONNECTOR_DISCUSSIONS_URL,
  ConnectorIcon,
  UPCOMING_CONNECTORS,
  type ConnectorCategory,
  type ConnectorId,
} from "../lib/connectors";
import { computeAnchoredPosition } from "../lib/useAnchoredPopover";
import type { TaskAccount, Workspace } from "../lib/types";

export interface AddWorkspaceModalProps {
  open: boolean;
  onClose: () => void;
  workspaces: Workspace[];
  taskAccounts: TaskAccount[];
  expiredWorkspaceIds?: Set<string>;
  onWorkspaceAdded: (ws: Workspace) => void;
  onDeleteWorkspace: (wsId: string) => void;
  onSyncWorkspace: (wsId: string) => void;
  onReauthWorkspace: (ws: Workspace) => void;
  onTodoistConnected: (account: TaskAccount) => void;
  onDeleteTaskAccount: (accountId: string) => void;
  onSyncTaskAccount: (accountId: string) => void;
}

type ModalView = "overview" | "picker" | "setup";
type OutlineAuthTab = "sso" | "token";

export const AddWorkspaceModal: React.FC<AddWorkspaceModalProps> = ({
  open,
  onClose,
  workspaces,
  taskAccounts,
  expiredWorkspaceIds,
  onWorkspaceAdded,
  onDeleteWorkspace,
  onSyncWorkspace,
  onReauthWorkspace,
  onTodoistConnected,
  onDeleteTaskAccount,
  onSyncTaskAccount,
}) => {
  const hasConnections = workspaces.length > 0 || taskAccounts.length > 0;
  const [view, setView] = useState<ModalView>(hasConnections ? "overview" : "picker");
  const [focusCategory, setFocusCategory] = useState<ConnectorCategory | null>(null);
  const [connector, setConnector] = useState<ConnectorId>("outline");
  const [outlineAuth, setOutlineAuth] = useState<OutlineAuthTab>("sso");

  const [name, setName] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiToken, setApiToken] = useState("");
  const [todoistToken, setTodoistToken] = useState("");
  const [localPath, setLocalPath] = useState("");
  const [ssoWaiting, setSsoWaiting] = useState(false);
  const [ssoReady, setSsoReady] = useState<{ teamName: string; userName: string } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openRowMenu, setOpenRowMenu] = useState<string | null>(null);
  const [rowMenuPos, setRowMenuPos] = useState<{ left: number; top: number; maxHeight: number }>({
    left: 8,
    top: 8,
    maxHeight: 200,
  });
  const [confirmDisconnectId, setConfirmDisconnectId] = useState<string | null>(null);

  const toggleRowMenu = (menuKey: string, btnEl: HTMLButtonElement) => {
    setConfirmDisconnectId(null);
    if (openRowMenu === menuKey) {
      setOpenRowMenu(null);
      return;
    }
    const rect = btnEl.getBoundingClientRect();
    setRowMenuPos(
      computeAnchoredPosition(rect, {
        align: "end",
        gap: 6,
        preferredWidth: 184,
        preferredHeight: 84,
        viewportWidth: window.innerWidth || 1280,
        viewportHeight: window.innerHeight || 820,
      }),
    );
    setOpenRowMenu(menuKey);
  };

  const nameRef = useRef(name);
  nameRef.current = name;

  useEffect(() => {
    if (!open) {
      setError(null);
      setSsoWaiting(false);
      setSsoReady(null);
      setOpenRowMenu(null);
      setConfirmDisconnectId(null);
      return;
    }
    setView(workspaces.length > 0 || taskAccounts.length > 0 ? "overview" : "picker");
    setFocusCategory(null);
    setOpenRowMenu(null);
    setConfirmDisconnectId(null);
    setError(null);

    let cancelled = false;
    let unlisten = () => {};
    void listenSsoReady((payload) => {
      if (!payload.workspaceId) {
        setSsoWaiting(false);
        setSsoReady({ teamName: payload.teamName, userName: payload.userName });
        if (!nameRef.current.trim()) setName(payload.teamName);
      }
    }).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    });
    return () => {
      cancelled = true;
      unlisten();
    };
  }, [open, workspaces.length, taskAccounts.length]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      if (openRowMenu) {
        setOpenRowMenu(null);
        setConfirmDisconnectId(null);
      } else if (view === "setup") {
        setView("picker");
        setError(null);
      } else if (view === "picker" && hasConnections) {
        setView("overview");
        setFocusCategory(null);
        setError(null);
      } else {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, view, hasConnections, openRowMenu, onClose]);

  if (!open) return null;

  const resetForm = () => {
    setName("");
    setBaseUrl("");
    setApiToken("");
    setTodoistToken("");
    setLocalPath("");
    setSsoWaiting(false);
    setSsoReady(null);
    setError(null);
  };

  const openPicker = (category: ConnectorCategory | null = null) => {
    setFocusCategory(category);
    setOpenRowMenu(null);
    setConfirmDisconnectId(null);
    setError(null);
    setView("picker");
  };

  const openSetup = (id: ConnectorId) => {
    resetForm();
    setConnector(id);
    if (id === "outline") setOutlineAuth("sso");
    setView("setup");
  };

  const handleBack = () => {
    setError(null);
    if (view === "setup") {
      setView("picker");
    } else if (view === "picker" && hasConnections) {
      setFocusCategory(null);
      setView("overview");
    }
  };

  const handleBrowseFolder = async () => {
    const picked = await pickLocalFolder();
    if (picked) {
      setLocalPath(picked);
      if (!name.trim()) {
        const parts = picked.split(/[\\/]/).filter(Boolean);
        setName(parts[parts.length - 1] || "Notes");
      }
    }
  };

  const handleStartSso = async () => {
    setError(null);
    if (!baseUrl.trim()) {
      setError("Enter your Outline server URL first (e.g. https://wiki.example.com).");
      return;
    }
    try {
      setSsoWaiting(true);
      await api.startOutlineSsoLogin(baseUrl.trim(), null);
      if (!isTauri) {
        setSsoWaiting(false);
        setSsoReady({ teamName: "Demo Team", userName: "Demo User" });
        if (!name.trim()) setName("Demo Team");
      }
    } catch (e) {
      setSsoWaiting(false);
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const handleCheckSsoNow = async () => {
    setError(null);
    try {
      const payload = await api.completeOutlineSsoLogin(baseUrl.trim(), null);
      setSsoWaiting(false);
      setSsoReady({ teamName: payload.teamName, userName: payload.userName });
      if (!name.trim()) setName(payload.teamName);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (connector === "todoist") {
        if (!todoistToken.trim()) {
          throw new Error("Enter your Todoist API token.");
        }
        const acc = await api.connectTodoistAccount(
          todoistToken.trim(),
          name.trim() || "Todoist",
        );
        onTodoistConnected(acc);
        resetForm();
        onClose();
        return;
      }
      let ws: Workspace;
      if (connector === "local") {
        if (!localPath.trim()) {
          throw new Error("Choose a local folder for your Markdown notes.");
        }
        ws = await api.addLocalWorkspace(name.trim() || "Personal", localPath.trim());
      } else if (outlineAuth === "token") {
        if (!baseUrl.trim() || !apiToken.trim()) {
          throw new Error("Server URL and API token are both required.");
        }
        ws = await api.addOutlineApiWorkspace(
          name.trim(),
          baseUrl.trim(),
          apiToken.trim(),
        );
      } else {
        if (!ssoReady) {
          throw new Error("Sign in to Outline in your browser first.");
        }
        ws = await api.addOutlineSsoWorkspace(name.trim(), baseUrl.trim());
      }
      onWorkspaceAdded(ws);
      resetForm();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const labelStyle: React.CSSProperties = {
    color: "var(--text-muted)",
  };

  const inputStyle: React.CSSProperties = {
    background: "var(--bg-sidebar)",
    border: "1px solid var(--border-subtle)",
    color: "var(--text-primary)",
  };

  const segStyle = (active: boolean): React.CSSProperties => ({
    background: active ? "var(--bg-editor)" : "transparent",
    color: active ? "var(--text-primary)" : "var(--text-muted)",
    boxShadow: active ? "var(--shadow-card)" : "none",
  });

  const activeDef = CONNECTOR_CATALOG.find((c) => c.id === connector) ?? CONNECTOR_CATALOG[0];
  const noteConnectors = CONNECTOR_CATALOG.filter((c) => c.category === "notes");
  const taskConnectors = CONNECTOR_CATALOG.filter((c) => c.category === "tasks");

  const connectDisabled =
    busy ||
    (connector === "outline" && outlineAuth === "sso" && !ssoReady) ||
    (connector === "outline" && outlineAuth === "token" && (!baseUrl.trim() || !apiToken.trim())) ||
    (connector === "local" && !localPath.trim()) ||
    (connector === "todoist" && !todoistToken.trim());

  const connectLabel = (() => {
    if (busy) return "Connecting…";
    if (connector === "outline") {
      if (outlineAuth === "sso" && ssoReady?.teamName) {
        return `Connect ${ssoReady.teamName}`;
      }
      return "Connect Outline";
    }
    if (connector === "local") return "Connect Folder";
    return "Connect Todoist";
  })();

  const titleNode = (() => {
    if (view === "overview") return "Connections";
    if (view === "picker") return "Add Connection";
    return (
      <span className="inline-flex items-center gap-2">
        <ConnectorIcon id={activeDef.id} size={16} />
        <span>Connect {activeDef.name}</span>
      </span>
    );
  })();

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: "rgba(18, 16, 14, 0.42)", backdropFilter: "blur(3px)" }}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={view === "overview" ? "Connections" : view === "picker" ? "Add Connection" : `Connect ${activeDef.name}`}
        onClick={(e) => {
          e.stopPropagation();
          if (openRowMenu) {
            setOpenRowMenu(null);
            setConfirmDisconnectId(null);
          }
        }}
        className="w-full max-w-[520px] max-h-[86vh] overflow-y-auto rounded-2xl p-6"
        style={{
          background: "var(--bg-elevated)",
          boxShadow: "var(--shadow-pop)",
          border: "1px solid var(--border-subtle)",
        }}
      >
        {/* Header */}
        <div className="flex items-center justify-between mb-5">
          <div className="flex items-center gap-2 min-w-0">
            {(view === "setup" || (view === "picker" && hasConnections)) && (
              <button
                type="button"
                onClick={handleBack}
                className="icon-btn -ml-1.5"
                aria-label="Back"
                title="Back (Esc)"
              >
                <ArrowLeft size={15} />
              </button>
            )}
            <h2
              className="text-[16px] font-semibold tracking-tight truncate"
              style={{ color: "var(--text-primary)" }}
            >
              {titleNode}
            </h2>
          </div>
          <button type="button" onClick={onClose} className="icon-btn" aria-label="Close">
            <X size={16} />
          </button>
        </div>

        {/* Step 1: Overview */}
        {view === "overview" && (
          <div className="space-y-5">
            {/* NOTES group */}
            <section>
              <div className="flex items-center justify-between mb-2 px-0.5">
                <span className="text-[10.5px] font-semibold uppercase tracking-wider" style={labelStyle}>
                  Notes
                </span>
                <button
                  type="button"
                  onClick={() => openPicker("notes")}
                  className="inline-flex items-center gap-1 text-[11.5px] font-medium hover:underline"
                  style={{ color: "var(--accent)" }}
                >
                  <Plus size={12} /> Add
                </button>
              </div>
              {workspaces.length === 0 ? (
                <button
                  type="button"
                  onClick={() => openPicker("notes")}
                  className="w-full rounded-xl px-3.5 py-3 text-left text-[12.5px] hover:bg-[var(--bg-hover)]"
                  style={{
                    background: "var(--bg-sidebar)",
                    border: "1px dashed var(--border-strong)",
                    color: "var(--text-muted)",
                  }}
                >
                  No notes workspaces connected yet. Click to connect Outline or a Local Folder.
                </button>
              ) : (
                <div
                  className="rounded-xl overflow-visible"
                  style={{
                    background: "var(--bg-sidebar)",
                    border: "1px solid var(--border-subtle)",
                  }}
                >
                  {workspaces.map((ws, idx) => {
                    const isOutline = ws.kind === "outline";
                    const isSso = isOutline && ws.authMode === "session_cookies";
                    const isExpired = Boolean(expiredWorkspaceIds?.has(ws.id));
                    const menuKey = `ws:${ws.id}`;
                    const menuOpen = openRowMenu === menuKey;
                    const confirming = confirmDisconnectId === menuKey;
                    const subtitle = isOutline
                      ? `Outline · ${isSso ? "Browser SSO" : "API Token"}${ws.baseUrl ? ` · ${ws.baseUrl}` : ""}`
                      : `Local Folder${ws.localPath ? ` · ${ws.localPath}` : ""}`;

                    return (
                      <div
                        key={ws.id}
                        className="relative flex items-center gap-3 px-3.5 py-2.5"
                        style={{
                          borderTop: idx > 0 ? "1px solid var(--border-subtle)" : "none",
                        }}
                      >
                        <span style={{ color: "var(--text-secondary)" }}>
                          <ConnectorIcon id={isOutline ? "outline" : "local"} size={16} />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="truncate text-[13px] font-medium"
                              style={{ color: "var(--text-primary)" }}
                            >
                              {ws.name}
                            </span>
                            {isExpired && (
                              <button
                                type="button"
                                onClick={() => onReauthWorkspace(ws)}
                                className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium"
                                style={{
                                  background: "var(--callout-warn-bg)",
                                  color: "var(--warn-text)",
                                }}
                              >
                                <AlertTriangle size={10} />
                                Session expired · Sign in
                              </button>
                            )}
                          </div>
                          <div className="truncate text-[11px]" style={{ color: "var(--text-muted)" }}>
                            {subtitle}
                          </div>
                        </div>

                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => onSyncWorkspace(ws.id)}
                            className="icon-btn"
                            title="Sync now"
                            aria-label={`Sync ${ws.name}`}
                          >
                            <RefreshCw size={13} />
                          </button>
                          <div className="relative" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              onClick={(e) => toggleRowMenu(menuKey, e.currentTarget)}
                              className="icon-btn"
                              aria-label={`More actions for ${ws.name}`}
                              title="More actions"
                            >
                              <MoreHorizontal size={14} />
                            </button>
                            {menuOpen && (
                              <div
                                className="fixed z-[80] w-[184px] overflow-y-auto rounded-xl p-1"
                                style={{
                                  left: rowMenuPos.left,
                                  top: rowMenuPos.top,
                                  maxHeight: rowMenuPos.maxHeight,
                                  background: "var(--bg-elevated)",
                                  boxShadow: "var(--shadow-menu)",
                                  border: "1px solid var(--border-strong)",
                                }}
                              >
                                {isSso && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setOpenRowMenu(null);
                                      onReauthWorkspace(ws);
                                    }}
                                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] hover:bg-[var(--bg-hover)]"
                                    style={{ color: "var(--text-primary)" }}
                                  >
                                    <ShieldCheck size={13} style={{ color: "var(--text-muted)" }} />
                                    Refresh SSO sign-in
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (!confirming) {
                                      setConfirmDisconnectId(menuKey);
                                      return;
                                    }
                                    setOpenRowMenu(null);
                                    setConfirmDisconnectId(null);
                                    onDeleteWorkspace(ws.id);
                                  }}
                                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] hover:bg-[var(--danger-bg)]"
                                  style={{ color: "var(--danger-text)" }}
                                >
                                  <Trash2 size={13} />
                                  {confirming ? "Confirm disconnect" : "Disconnect"}
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* TASKS group */}
            <section>
              <div className="flex items-center justify-between mb-2 px-0.5">
                <span className="text-[10.5px] font-semibold uppercase tracking-wider" style={labelStyle}>
                  Tasks
                </span>
                <button
                  type="button"
                  onClick={() => openPicker("tasks")}
                  className="inline-flex items-center gap-1 text-[11.5px] font-medium hover:underline"
                  style={{ color: "var(--accent)" }}
                >
                  <Plus size={12} /> Add
                </button>
              </div>
              {taskAccounts.length === 0 ? (
                <button
                  type="button"
                  onClick={() => openSetup("todoist")}
                  className="w-full rounded-xl px-3.5 py-3 text-left text-[12.5px] hover:bg-[var(--bg-hover)]"
                  style={{
                    background: "var(--bg-sidebar)",
                    border: "1px dashed var(--border-strong)",
                    color: "var(--text-muted)",
                  }}
                >
                  Connect Todoist for Today sheets and two-way note checkboxes.
                </button>
              ) : (
                <div
                  className="rounded-xl overflow-visible"
                  style={{
                    background: "var(--bg-sidebar)",
                    border: "1px solid var(--border-subtle)",
                  }}
                >
                  {taskAccounts.map((acc, idx) => {
                    const menuKey = `ta:${acc.id}`;
                    const menuOpen = openRowMenu === menuKey;
                    const confirming = confirmDisconnectId === menuKey;
                    return (
                      <div
                        key={acc.id}
                        className="relative flex items-center gap-3 px-3.5 py-2.5"
                        style={{
                          borderTop: idx > 0 ? "1px solid var(--border-subtle)" : "none",
                        }}
                      >
                        <ConnectorIcon id="todoist" size={16} />
                        <div className="min-w-0 flex-1">
                          <div
                            className="truncate text-[13px] font-medium"
                            style={{ color: "var(--text-primary)" }}
                          >
                            {acc.name}
                          </div>
                          <div className="truncate text-[11px]" style={{ color: "var(--text-muted)" }}>
                            Todoist{acc.remoteUserName ? ` · ${acc.remoteUserName}` : ""}
                          </div>
                        </div>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => onSyncTaskAccount(acc.id)}
                            className="icon-btn"
                            title="Sync Todoist"
                            aria-label={`Sync ${acc.name}`}
                          >
                            <RefreshCw size={13} />
                          </button>
                          <div className="relative" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              onClick={(e) => toggleRowMenu(menuKey, e.currentTarget)}
                              className="icon-btn"
                              aria-label={`More actions for ${acc.name}`}
                              title="More actions"
                            >
                              <MoreHorizontal size={14} />
                            </button>
                            {menuOpen && (
                              <div
                                className="fixed z-[80] w-[184px] overflow-y-auto rounded-xl p-1"
                                style={{
                                  left: rowMenuPos.left,
                                  top: rowMenuPos.top,
                                  maxHeight: rowMenuPos.maxHeight,
                                  background: "var(--bg-elevated)",
                                  boxShadow: "var(--shadow-menu)",
                                  border: "1px solid var(--border-strong)",
                                }}
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (!confirming) {
                                      setConfirmDisconnectId(menuKey);
                                      return;
                                    }
                                    setOpenRowMenu(null);
                                    setConfirmDisconnectId(null);
                                    onDeleteTaskAccount(acc.id);
                                  }}
                                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] hover:bg-[var(--danger-bg)]"
                                  style={{ color: "var(--danger-text)" }}
                                >
                                  <Trash2 size={13} />
                                  {confirming ? "Confirm disconnect" : "Disconnect"}
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <button
              type="button"
              onClick={() => openPicker(null)}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl py-2.5 text-[12.5px] font-medium transition-colors hover:bg-[var(--bg-hover)]"
              style={{
                border: "1px solid var(--border-subtle)",
                color: "var(--text-secondary)",
              }}
            >
              <Plus size={14} />
              Add a Notes or Tasks connector…
            </button>
          </div>
        )}

        {/* Step 2: Connector Directory */}
        {view === "picker" && (
          <div className="space-y-5">
            <section style={{ opacity: focusCategory === "tasks" ? 0.68 : 1 }}>
              <div className="mb-2 text-[10.5px] font-semibold uppercase tracking-wider" style={labelStyle}>
                Notes
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {noteConnectors.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => openSetup(item.id)}
                    className="flex flex-col items-start gap-2 rounded-xl p-3.5 text-left transition-colors hover:bg-[var(--bg-hover)]"
                    style={{
                      background: "var(--bg-sidebar)",
                      border:
                        focusCategory === "notes"
                          ? "1px solid var(--border-strong)"
                          : "1px solid var(--border-subtle)",
                    }}
                  >
                    <div className="flex items-center gap-2" style={{ color: "var(--text-primary)" }}>
                      <ConnectorIcon id={item.id} size={17} />
                      <span className="text-[13.5px] font-semibold">{item.name}</span>
                    </div>
                    <p className="text-[11.5px] leading-snug" style={{ color: "var(--text-muted)" }}>
                      {item.tagline}
                    </p>
                  </button>
                ))}
              </div>
            </section>

            <section style={{ opacity: focusCategory === "notes" ? 0.68 : 1 }}>
              <div className="mb-2 text-[10.5px] font-semibold uppercase tracking-wider" style={labelStyle}>
                Tasks
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {taskConnectors.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => openSetup(item.id)}
                    className="flex flex-col items-start gap-2 rounded-xl p-3.5 text-left transition-colors hover:bg-[var(--bg-hover)]"
                    style={{
                      background: "var(--bg-sidebar)",
                      border:
                        focusCategory === "tasks"
                          ? "1px solid var(--border-strong)"
                          : "1px solid var(--border-subtle)",
                    }}
                  >
                    <div className="flex items-center gap-2" style={{ color: "var(--text-primary)" }}>
                      <ConnectorIcon id={item.id} size={17} />
                      <span className="text-[13.5px] font-semibold">{item.name}</span>
                    </div>
                    <p className="text-[11.5px] leading-snug" style={{ color: "var(--text-muted)" }}>
                      {item.tagline}
                    </p>
                  </button>
                ))}
              </div>
            </section>

            <div
              className="pt-3.5 text-[11px] leading-relaxed"
              style={{ borderTop: "1px solid var(--border-subtle)", color: "var(--text-muted)" }}
            >
              <span className="font-semibold uppercase tracking-wider mr-2 text-[10px]">
                Coming soon
              </span>
              <button
                type="button"
                onClick={() => void openExternalUrl(CONNECTOR_DISCUSSIONS_URL)}
                className="hover:underline text-left"
                style={{ color: "var(--text-muted)" }}
              >
                {UPCOMING_CONNECTORS.map((c) => c.name).join(" · ")}
              </button>
            </div>
          </div>
        )}

        {/* Step 3: Focused Provider Setup */}
        {view === "setup" && (
          <form onSubmit={handleSubmit} className="space-y-4">
            {connector === "outline" && (
              <>
                <div>
                  <label
                    htmlFor="outline-url"
                    className="mb-1.5 block text-[10.5px] font-semibold uppercase tracking-wider"
                    style={labelStyle}
                  >
                    Outline Server URL
                  </label>
                  <input
                    id="outline-url"
                    value={baseUrl}
                    onChange={(e) => {
                      setBaseUrl(e.target.value);
                      setSsoReady(null);
                    }}
                    placeholder="https://wiki.example.com"
                    className="w-full rounded-lg px-3 py-2 text-[13px] outline-none"
                    style={inputStyle}
                    autoFocus
                  />
                </div>

                <div>
                  <div
                    className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider"
                    style={labelStyle}
                  >
                    Sign-in method
                  </div>
                  <div
                    className="grid grid-cols-2 gap-1 rounded-xl p-1 text-[12px] font-medium"
                    style={{ background: "var(--bg-sidebar)" }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setOutlineAuth("sso");
                        setError(null);
                      }}
                      className="flex items-center justify-center gap-1.5 rounded-lg py-1.5 transition-all"
                      style={segStyle(outlineAuth === "sso")}
                    >
                      <ShieldCheck size={13} /> Browser SSO
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setOutlineAuth("token");
                        setError(null);
                      }}
                      className="flex items-center justify-center gap-1.5 rounded-lg py-1.5 transition-all"
                      style={segStyle(outlineAuth === "token")}
                    >
                      <KeyRound size={13} /> API Token
                    </button>
                  </div>
                </div>

                {outlineAuth === "sso" ? (
                  <div
                    className="rounded-xl p-3.5 text-[12px] leading-relaxed"
                    style={{
                      background: "var(--bg-sidebar)",
                      border: "1px solid var(--border-subtle)",
                      color: "var(--text-secondary)",
                    }}
                  >
                    Sign in to your Outline server in a browser window. Supports Google, Okta, Authentik, Cloud IAP, and Cloudflare Access.
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      {ssoReady ? (
                        <span
                          className="inline-flex items-center gap-1.5 font-medium"
                          style={{ color: "var(--accent)" }}
                        >
                          <CheckCircle2 size={14} /> Signed in as {ssoReady.userName} ({ssoReady.teamName})
                        </span>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleStartSso()}
                            className="rounded-lg px-3 py-1.5 text-[12px] font-medium"
                            style={{
                              background: "var(--bg-editor)",
                              border: "1px solid var(--border-strong)",
                              color: "var(--text-primary)",
                            }}
                          >
                            {ssoWaiting ? "Re-open Sign-In Window" : "Sign in to Outline"}
                          </button>
                          {ssoWaiting && (
                            <button
                              type="button"
                              onClick={() => void handleCheckSsoNow()}
                              className="rounded-lg px-2.5 py-1.5 text-[12px] font-medium"
                              style={{ color: "var(--accent)" }}
                            >
                              I finished signing in
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                ) : (
                  <div>
                    <label
                      htmlFor="outline-token"
                      className="mb-1.5 block text-[10.5px] font-semibold uppercase tracking-wider"
                      style={labelStyle}
                    >
                      Outline API Token
                    </label>
                    <input
                      id="outline-token"
                      type="password"
                      value={apiToken}
                      onChange={(e) => setApiToken(e.target.value)}
                      placeholder="ol_api_…"
                      className="w-full rounded-lg px-3 py-2 text-[13px] font-mono outline-none"
                      style={inputStyle}
                    />
                    <p className="mt-1.5 text-[11px]" style={{ color: "var(--text-muted)" }}>
                      Stored securely in your OS keyring (Windows Credential Manager / macOS Keychain).
                    </p>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="outline-name"
                    className="mb-1.5 block text-[10.5px] font-semibold uppercase tracking-wider"
                    style={labelStyle}
                  >
                    Display name <span className="font-normal normal-case">(optional)</span>
                  </label>
                  <input
                    id="outline-name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={
                      outlineAuth === "sso"
                        ? "Auto-detected after sign-in"
                        : "e.g. Team Wiki"
                    }
                    className="w-full rounded-lg px-3 py-2 text-[13px] outline-none"
                    style={inputStyle}
                  />
                </div>
              </>
            )}

            {connector === "local" && (
              <>
                <div>
                  <label
                    htmlFor="local-folder-path"
                    className="mb-1.5 block text-[10.5px] font-semibold uppercase tracking-wider"
                    style={labelStyle}
                  >
                    Folder Path
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      id="local-folder-path"
                      value={localPath}
                      onChange={(e) => setLocalPath(e.target.value)}
                      placeholder="C:\Users\you\Documents\Notes"
                      className="flex-1 rounded-lg px-3 py-2 text-[13px] outline-none"
                      style={inputStyle}
                      autoFocus
                    />
                    {isTauri && (
                      <button
                        type="button"
                        onClick={() => void handleBrowseFolder()}
                        className="rounded-lg px-3 py-2 text-[12.5px] font-medium"
                        style={{
                          background: "var(--bg-sidebar)",
                          border: "1px solid var(--border-strong)",
                          color: "var(--text-primary)",
                        }}
                      >
                        Browse…
                      </button>
                    )}
                  </div>
                  <p className="mt-1.5 text-[11px]" style={{ color: "var(--text-muted)" }}>
                    Plain Markdown files stay yours — works smoothly with iCloud, Dropbox, OneDrive, or Git.
                  </p>
                </div>

                <div>
                  <label
                    htmlFor="local-name"
                    className="mb-1.5 block text-[10.5px] font-semibold uppercase tracking-wider"
                    style={labelStyle}
                  >
                    Display name <span className="font-normal normal-case">(optional)</span>
                  </label>
                  <input
                    id="local-name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Auto-filled from folder name"
                    className="w-full rounded-lg px-3 py-2 text-[13px] outline-none"
                    style={inputStyle}
                  />
                </div>
              </>
            )}

            {connector === "todoist" && (
              <>
                <div>
                  <label
                    htmlFor="todoist-token"
                    className="mb-1.5 block text-[10.5px] font-semibold uppercase tracking-wider"
                    style={labelStyle}
                  >
                    Todoist API Token
                  </label>
                  <input
                    id="todoist-token"
                    type="password"
                    value={todoistToken}
                    onChange={(e) => setTodoistToken(e.target.value)}
                    placeholder="Paste your Todoist API token"
                    className="w-full rounded-lg px-3 py-2 text-[13px] font-mono outline-none"
                    style={inputStyle}
                    autoFocus
                  />
                  <p className="mt-1.5 text-[11px] leading-relaxed" style={{ color: "var(--text-muted)" }}>
                    Find it in{" "}
                    <button
                      type="button"
                      onClick={() =>
                        void openExternalUrl(
                          "https://app.todoist.com/app/settings/integrations/developer",
                        )
                      }
                      className="underline hover:opacity-80"
                      style={{ color: "var(--accent)" }}
                    >
                      Todoist Settings → Integrations → Developer
                    </button>
                    . Stored safely in your OS keyring.
                  </p>
                </div>

                <div>
                  <label
                    htmlFor="todoist-name"
                    className="mb-1.5 block text-[10.5px] font-semibold uppercase tracking-wider"
                    style={labelStyle}
                  >
                    Display name <span className="font-normal normal-case">(optional)</span>
                  </label>
                  <input
                    id="todoist-name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Todoist"
                    className="w-full rounded-lg px-3 py-2 text-[13px] outline-none"
                    style={inputStyle}
                  />
                </div>
              </>
            )}

            {error && (
              <div
                className="rounded-lg px-3 py-2 text-[12px]"
                style={{
                  background: "var(--danger-bg)",
                  border: "1px solid var(--danger-border)",
                  color: "var(--danger-text)",
                }}
              >
                {error}
              </div>
            )}

            <div className="pt-1 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={handleBack}
                className="rounded-lg px-3 py-1.5 text-[12.5px] font-medium"
                style={{ color: "var(--text-secondary)" }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={connectDisabled}
                className="rounded-lg px-4 py-1.5 text-[12.5px] font-semibold disabled:opacity-45"
                style={{ background: "var(--accent)", color: "var(--accent-text)" }}
              >
                {connectLabel}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};

export const ConnectionsModal = AddWorkspaceModal;
