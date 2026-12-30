import React, { useMemo, useState } from "react";
import { Copy, Globe, Trash2, UserPlus, Users, X } from "lucide-react";
import type {
  OutlineCollaborator,
  OutlineShare,
  WorkspaceGroup,
  WorkspaceUser,
} from "../lib/types";

interface ShareModalProps {
  open: boolean;
  onClose: () => void;
  noteTitle: string;
  share: OutlineShare | null;
  collaborators: OutlineCollaborator[];
  users: WorkspaceUser[];
  groups: WorkspaceGroup[];
  onTogglePublic: (published: boolean, includeChildren: boolean) => Promise<void>;
  onRevokeShare: (shareId: string) => Promise<void>;
  onAddCollaborator: (
    kind: "user" | "group",
    targetId: string,
    permission: "read" | "read_write",
  ) => Promise<void>;
  onRemoveCollaborator: (kind: "user" | "group", targetId: string) => Promise<void>;
  onNotify: (msg: string) => void;
}

export const ShareModal: React.FC<ShareModalProps> = ({
  open,
  onClose,
  noteTitle,
  share,
  collaborators,
  users,
  groups,
  onTogglePublic,
  onRevokeShare,
  onAddCollaborator,
  onRemoveCollaborator,
  onNotify,
}) => {
  const [search, setSearch] = useState("");
  const [permission, setPermission] = useState<"read" | "read_write">("read_write");

  const candidates = useMemo(() => {
    const existing = new Set(collaborators.map((c) => `${c.kind}:${c.targetId}`));
    const q = search.trim().toLowerCase();
    const out: Array<{ kind: "user" | "group"; id: string; label: string; sub?: string }> = [];
    for (const u of users) {
      if (existing.has(`user:${u.remoteId}`)) continue;
      if (q && !u.name.toLowerCase().includes(q) && !(u.email?.toLowerCase().includes(q) ?? false)) {
        continue;
      }
      out.push({ kind: "user", id: u.remoteId, label: u.name, sub: u.email ?? undefined });
    }
    for (const g of groups) {
      if (existing.has(`group:${g.remoteId}`)) continue;
      if (q && !g.name.toLowerCase().includes(q)) continue;
      out.push({ kind: "group", id: g.remoteId, label: g.name, sub: `${g.memberCount} members` });
    }
    return out.slice(0, 6);
  }, [collaborators, users, groups, search]);

  if (!open) return null;

  const isPublic = Boolean(share?.published);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: "rgba(18, 16, 14, 0.42)", backdropFilter: "blur(3px)" }}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="Share Note"
        className="w-full max-w-[460px] overflow-hidden rounded-2xl"
        style={{
          background: "var(--bg-elevated)",
          boxShadow: "var(--shadow-pop)",
          border: "1px solid var(--border-subtle)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center justify-between px-5 py-3.5"
          style={{ borderBottom: "1px solid var(--border-subtle)" }}
        >
          <div className="min-w-0">
            <h2 className="truncate text-[14.5px] font-semibold" style={{ color: "var(--text-primary)" }}>
              Share “{noteTitle || "Untitled"}”
            </h2>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close share dialog">
            <X size={15} />
          </button>
        </div>

        <div className="space-y-4 p-5">
          {/* Public Link Toggle */}
          <div
            className="rounded-xl p-3.5 space-y-2.5"
            style={{ background: "var(--bg-sidebar)", border: "1px solid var(--border-subtle)" }}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Globe size={15} style={{ color: isPublic ? "var(--accent)" : "var(--text-muted)" }} />
                <div>
                  <div className="text-[12.5px] font-semibold" style={{ color: "var(--text-primary)" }}>
                    Public read-only link
                  </div>
                  <div className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                    Anyone with the link can view
                  </div>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={isPublic}
                onClick={() =>
                  void onTogglePublic(!isPublic, share?.includeChildDocuments ?? false)
                }
                className="relative h-5 w-9 shrink-0 rounded-full transition-colors"
                style={{ background: isPublic ? "var(--accent)" : "var(--border-strong)" }}
              >
                <span
                  className="absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all"
                  style={{ left: isPublic ? 18 : 2 }}
                />
              </button>
            </div>

            {share && isPublic && (
              <>
                <div className="flex items-center gap-1.5">
                  <input
                    readOnly
                    value={share.url}
                    className="flex-1 rounded-lg px-2.5 py-1.5 text-[11.5px] font-mono outline-none"
                    style={{
                      background: "var(--bg-editor)",
                      border: "1px solid var(--border-subtle)",
                      color: "var(--text-secondary)",
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(share.url);
                      onNotify("Share link copied");
                    }}
                    className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11.5px] font-semibold"
                    style={{ background: "var(--accent)", color: "var(--accent-text)" }}
                  >
                    <Copy size={12} /> Copy
                  </button>
                </div>
                <div className="flex items-center justify-between text-[11px]">
                  <label className="flex items-center gap-1.5 cursor-pointer" style={{ color: "var(--text-secondary)" }}>
                    <input
                      type="checkbox"
                      checked={share.includeChildDocuments}
                      onChange={(e) => void onTogglePublic(true, e.target.checked)}
                      className="accent-[#d44d49]"
                    />
                    Include nested sub-notes
                  </label>
                  <button
                    type="button"
                    onClick={() => void onRevokeShare(share.id)}
                    className="hover:underline"
                    style={{ color: "var(--danger-text)" }}
                  >
                    Revoke
                  </button>
                </div>
              </>
            )}
          </div>

          {/* Collaborators */}
          <div className="space-y-2.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: "var(--text-muted)" }}>
              People &amp; Groups
            </div>

            <div className="flex items-center gap-1.5">
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Add person or group…"
                className="flex-1 rounded-lg px-3 py-1.5 text-[12.5px] outline-none"
                style={{
                  background: "var(--bg-editor)",
                  border: "1px solid var(--border-strong)",
                  color: "var(--text-primary)",
                }}
              />
              <select
                value={permission}
                onChange={(e) => setPermission(e.target.value as "read" | "read_write")}
                className="rounded-lg px-2 py-1.5 text-[12px] outline-none"
                style={{
                  background: "var(--bg-sidebar)",
                  border: "1px solid var(--border-subtle)",
                  color: "var(--text-primary)",
                }}
              >
                <option value="read_write">Can edit</option>
                <option value="read">Can view</option>
              </select>
            </div>

            {search.trim() && candidates.length > 0 && (
              <div
                className="rounded-xl p-1 space-y-0.5"
                style={{ background: "var(--bg-sidebar)", border: "1px solid var(--border-subtle)" }}
              >
                {candidates.map((c) => (
                  <button
                    key={`${c.kind}:${c.id}`}
                    type="button"
                    onClick={() => {
                      void onAddCollaborator(c.kind, c.id, permission);
                      setSearch("");
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] hover:bg-[var(--bg-hover)]"
                  >
                    {c.kind === "group" ? (
                      <Users size={13} style={{ color: "var(--text-muted)" }} />
                    ) : (
                      <UserPlus size={13} style={{ color: "var(--text-muted)" }} />
                    )}
                    <span className="flex-1 truncate font-medium" style={{ color: "var(--text-primary)" }}>
                      {c.label}
                    </span>
                    {c.sub && (
                      <span className="truncate text-[11px]" style={{ color: "var(--text-muted)" }}>
                        {c.sub}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}

            <div className="max-h-[160px] overflow-y-auto space-y-1">
              {collaborators.length === 0 ? (
                <div className="py-3 text-center text-[12px]" style={{ color: "var(--text-muted)" }}>
                  No direct collaborators yet.
                </div>
              ) : (
                collaborators.map((c) => (
                  <div
                    key={c.membershipId}
                    className="flex items-center gap-2.5 rounded-lg px-2.5 py-1.5"
                    style={{ background: "var(--bg-sidebar)" }}
                  >
                    {c.kind === "group" ? (
                      <Users size={13} style={{ color: "var(--text-muted)" }} />
                    ) : (
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ background: c.color || "var(--accent)" }}
                      />
                    )}
                    <span className="flex-1 truncate text-[12.5px] font-medium" style={{ color: "var(--text-primary)" }}>
                      {c.name}
                    </span>
                    <span className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                      {c.permission === "read_write" ? "Can edit" : "Can view"}
                    </span>
                    <button
                      type="button"
                      onClick={() => void onRemoveCollaborator(c.kind, c.targetId)}
                      className="rounded p-1 opacity-60 hover:bg-[var(--danger-bg)] hover:opacity-100"
                      style={{ color: "var(--text-muted)" }}
                      aria-label={`Remove ${c.name}`}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
