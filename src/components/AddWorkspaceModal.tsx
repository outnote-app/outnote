import React, { useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  Folder,
  FolderOpen,
  Globe,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { api, isTauri, listenSsoReady, pickLocalFolder } from "../lib/api";
import type { Workspace } from "../lib/types";

interface AddWorkspaceModalProps {
  open: boolean;
  onClose: () => void;
  workspaces: Workspace[];
  onWorkspaceAdded: (ws: Workspace) => void;
  onDeleteWorkspace: (wsId: string) => void;
  onSyncWorkspace: (wsId: string) => void;
  onReauthWorkspace: (ws: Workspace) => void;
}

type Mode = "outline-sso" | "outline-token" | "local";

export const AddWorkspaceModal: React.FC<AddWorkspaceModalProps> = ({
  open,
  onClose,
  workspaces,
  onWorkspaceAdded,
  onDeleteWorkspace,
  onSyncWorkspace,
  onReauthWorkspace,
}) => {
  const [mode, setMode] = useState<Mode>("outline-sso");
  const [name, setName] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiToken, setApiToken] = useState("");
  const [localPath, setLocalPath] = useState("");
  const [ssoWaiting, setSsoWaiting] = useState(false);
  const [ssoReady, setSsoReady] = useState<{ teamName: string; userName: string } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nameRef = useRef(name);
  nameRef.current = name;

  useEffect(() => {
    if (!open) {
      setError(null);
      setSsoWaiting(false);
      setSsoReady(null);
      return;
    }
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
  }, [open]);

  if (!open) return null;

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
      let ws: Workspace;
      if (mode === "local") {
        if (!localPath.trim()) throw new Error("Choose a local folder for your Markdown notes.");
        ws = await api.addLocalWorkspace(name.trim() || "Personal", localPath.trim());
      } else if (mode === "outline-token") {
        if (!baseUrl.trim() || !apiToken.trim()) {
          throw new Error("Server URL and API token are both required.");
        }
        ws = await api.addOutlineApiWorkspace(name.trim(), baseUrl.trim(), apiToken.trim());
      } else {
        if (!ssoReady) {
          throw new Error("Complete browser SSO sign-in first.");
        }
        ws = await api.addOutlineSsoWorkspace(name.trim(), baseUrl.trim());
      }
      onWorkspaceAdded(ws);
      setName("");
      setBaseUrl("");
      setApiToken("");
      setLocalPath("");
      setSsoReady(null);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const tabStyle = (active: boolean): React.CSSProperties => ({
    background: active ? "var(--bg-editor)" : "transparent",
    color: active ? "var(--text-primary)" : "var(--text-muted)",
    boxShadow: active ? "var(--shadow-card)" : "none",
  });

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: "rgba(18, 16, 14, 0.42)", backdropFilter: "blur(3px)" }}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[520px] max-h-[86vh] overflow-y-auto rounded-2xl p-6"
        style={{
          background: "var(--bg-elevated)",
          boxShadow: "var(--shadow-pop)",
          border: "1px solid var(--border-subtle)",
        }}
      >
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-[16px] font-semibold tracking-tight" style={{ color: "var(--text-primary)" }}>
            Workspaces
          </h2>
          <button type="button" onClick={onClose} className="icon-btn" aria-label="Close">
            <X size={16} />
          </button>
        </div>

        {/* Connected Workspaces */}
        {workspaces.length > 0 && (
          <div className="mb-5 space-y-1.5">
            {workspaces.map((ws) => (
              <div
                key={ws.id}
                className="flex items-center gap-2.5 rounded-xl px-3 py-2"
                style={{
                  background: "var(--bg-sidebar)",
                  border: "1px solid var(--border-subtle)",
                }}
              >
                <span style={{ color: "var(--text-muted)" }}>
                  {ws.kind === "outline" ? <Globe size={14} /> : <Folder size={14} />}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-medium" style={{ color: "var(--text-primary)" }}>
                    {ws.name}
                  </div>
                  <div className="truncate text-[11px]" style={{ color: "var(--text-muted)" }}>
                    {ws.kind === "outline"
                      ? `${ws.baseUrl} · ${ws.authMode === "session_cookies" ? "Browser SSO" : "API Token"}`
                      : ws.localPath}
                  </div>
                </div>
                {ws.kind === "outline" && ws.authMode === "session_cookies" && (
                  <button
                    type="button"
                    onClick={() => onReauthWorkspace(ws)}
                    className="icon-btn"
                    title="Refresh SSO sign-in"
                  >
                    <ShieldCheck size={14} />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onSyncWorkspace(ws.id)}
                  className="icon-btn"
                  title="Sync now"
                >
                  <RefreshCw size={13} />
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteWorkspace(ws.id)}
                  className="icon-btn"
                  title="Remove workspace"
                  style={{ color: "var(--danger-text)" }}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Connect a new workspace */}
        <form onSubmit={handleSubmit}>
          <div
            className="mb-3 pt-4 text-[10.5px] font-semibold uppercase tracking-wider"
            style={{
              color: "var(--text-muted)",
              borderTop: workspaces.length > 0 ? "1px solid var(--border-subtle)" : "none",
            }}
          >
            Connect another workspace
          </div>

          <div
            className="grid grid-cols-3 gap-1 rounded-xl p-1 mb-4 text-[12px] font-medium"
            style={{ background: "var(--bg-sidebar)" }}
          >
            <button
              type="button"
              onClick={() => setMode("outline-sso")}
              className="flex items-center justify-center gap-1.5 rounded-lg py-1.5 transition-all"
              style={tabStyle(mode === "outline-sso")}
            >
              <ShieldCheck size={13} /> Outline SSO
            </button>
            <button
              type="button"
              onClick={() => setMode("outline-token")}
              className="flex items-center justify-center gap-1.5 rounded-lg py-1.5 transition-all"
              style={tabStyle(mode === "outline-token")}
            >
              <KeyRound size={13} /> API Token
            </button>
            <button
              type="button"
              onClick={() => setMode("local")}
              className="flex items-center justify-center gap-1.5 rounded-lg py-1.5 transition-all"
              style={tabStyle(mode === "local")}
            >
              <FolderOpen size={13} /> Local Folder
            </button>
          </div>

          <div className="space-y-3">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={mode === "local" ? "Workspace name (e.g. Personal)" : "Workspace name (optional)"}
              className="w-full rounded-lg px-3 py-2 text-[13px] outline-none"
              style={{
                background: "var(--bg-sidebar)",
                border: "1px solid var(--border-subtle)",
                color: "var(--text-primary)",
              }}
            />

            {mode !== "local" && (
              <input
                value={baseUrl}
                onChange={(e) => {
                  setBaseUrl(e.target.value);
                  setSsoReady(null);
                }}
                placeholder="https://wiki.example.com"
                className="w-full rounded-lg px-3 py-2 text-[13px] outline-none"
                style={{
                  background: "var(--bg-sidebar)",
                  border: "1px solid var(--border-subtle)",
                  color: "var(--text-primary)",
                }}
              />
            )}

            {mode === "outline-sso" && (
              <div
                className="rounded-xl p-3 text-[12px] leading-relaxed"
                style={{
                  background: "var(--bg-sidebar)",
                  border: "1px solid var(--border-subtle)",
                  color: "var(--text-secondary)",
                }}
              >
                Works seamlessly behind Google Cloud IAP, Cloudflare Access, Authentik, Okta, or any OIDC proxy.
                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  {ssoReady ? (
                    <span className="inline-flex items-center gap-1.5 font-medium" style={{ color: "var(--accent)" }}>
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
                        {ssoWaiting ? "Re-open Sign-In Window" : "Sign in with Browser"}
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
            )}

            {mode === "outline-token" && (
              <div>
                <input
                  type="password"
                  value={apiToken}
                  onChange={(e) => setApiToken(e.target.value)}
                  placeholder="Outline API token (ol_api_…)"
                  className="w-full rounded-lg px-3 py-2 text-[13px] font-mono outline-none"
                  style={{
                    background: "var(--bg-sidebar)",
                    border: "1px solid var(--border-subtle)",
                    color: "var(--text-primary)",
                  }}
                />
                <p className="mt-1 text-[11px]" style={{ color: "var(--text-muted)" }}>
                  Stored in Windows Credential Manager / macOS Keychain.
                </p>
              </div>
            )}

            {mode === "local" && (
              <div className="flex items-center gap-2">
                <input
                  value={localPath}
                  onChange={(e) => setLocalPath(e.target.value)}
                  placeholder="C:\Users\you\Documents\Notes"
                  className="flex-1 rounded-lg px-3 py-2 text-[13px] outline-none"
                  style={{
                    background: "var(--bg-sidebar)",
                    border: "1px solid var(--border-subtle)",
                    color: "var(--text-primary)",
                  }}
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
            )}
          </div>

          {error && (
            <div
              className="mt-3 rounded-lg px-3 py-2 text-[12px]"
              style={{
                background: "var(--danger-bg)",
                border: "1px solid var(--danger-border)",
                color: "var(--danger-text)",
              }}
            >
              {error}
            </div>
          )}

          <div className="mt-5 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg px-3 py-1.5 text-[12.5px] font-medium"
              style={{ color: "var(--text-secondary)" }}
            >
              Close
            </button>
            <button
              type="submit"
              disabled={busy}
              className="rounded-lg px-4 py-1.5 text-[12.5px] font-semibold disabled:opacity-50"
              style={{ background: "var(--accent)", color: "var(--accent-text)" }}
            >
              {busy ? "Connecting…" : "Connect"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
