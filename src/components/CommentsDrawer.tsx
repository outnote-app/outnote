import React, { useMemo, useState } from "react";
import { Check, MessageSquare, RotateCcw, Send, Trash2, X } from "lucide-react";
import type { OutlineComment, WorkspaceUser } from "../lib/types";

interface CommentsDrawerProps {
  open: boolean;
  onClose: () => void;
  comments: OutlineComment[];
  loading: boolean;
  users: WorkspaceUser[];
  currentUserId: string | null;
  onCreateComment: (text: string, parentCommentId: string | null) => Promise<void>;
  onResolveComment: (commentId: string, resolved: boolean) => Promise<void>;
  onDeleteComment: (commentId: string) => Promise<void>;
  onToggleReaction: (commentId: string, emoji: string, add: boolean) => Promise<void>;
}

const QUICK_REACTIONS = ["👍", "❤️", "🎉", "👀"];

function formatAgo(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const mins = Math.floor((Date.now() - date.getTime()) / 60_000);
  if (mins < 1) return "now";
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  return `${Math.floor(hrs / 24)}d`;
}

export const CommentsDrawer: React.FC<CommentsDrawerProps> = ({
  open,
  onClose,
  comments,
  loading,
  users,
  currentUserId,
  onCreateComment,
  onResolveComment,
  onDeleteComment,
  onToggleReaction,
}) => {
  const [filter, setFilter] = useState<"open" | "resolved">("open");
  const [draft, setDraft] = useState("");
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const threads = useMemo(() => {
    const roots = comments.filter((c) => !c.parentCommentId);
    const filtered = roots.filter((r) =>
      filter === "open" ? !r.resolvedAt : Boolean(r.resolvedAt),
    );
    return filtered.map((root) => ({
      root,
      replies: comments.filter((c) => c.parentCommentId === root.id),
    }));
  }, [comments, filter]);

  const mentionHints = useMemo(() => {
    const m = /@([a-zA-Z0-9]*)$/.exec(draft);
    if (!m) return [];
    const q = m[1].toLowerCase();
    return users
      .filter((u) => !q || u.name.toLowerCase().includes(q))
      .slice(0, 4);
  }, [draft, users]);

  if (!open) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true);
    try {
      await onCreateComment(trimmed, replyTo);
      setDraft("");
      setReplyTo(null);
    } finally {
      setSubmitting(false);
    }
  };

  const insertMention = (name: string) => {
    setDraft((prev) => prev.replace(/@([a-zA-Z0-9]*)$/, `@${name} `));
  };

  const renderCommentBody = (c: OutlineComment, isReply = false) => {
    const initials = c.createdByName
      .split(/\s+/)
      .slice(0, 2)
      .map((s) => s[0]?.toUpperCase() ?? "")
      .join("");
    return (
      <div key={c.id} className={isReply ? "mt-2 pl-3 border-l-2" : ""} style={isReply ? { borderColor: "var(--border-subtle)" } : undefined}>
        <div className="flex items-center gap-1.5">
          <span
            className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[9.5px] font-semibold text-white"
            style={{ background: c.createdByColor || "var(--accent)" }}
          >
            {initials || "?"}
          </span>
          <span className="truncate text-[12px] font-semibold" style={{ color: "var(--text-primary)" }}>
            {c.createdByName}
          </span>
          <span className="ml-auto text-[10.5px] tabular-nums" style={{ color: "var(--text-muted)" }}>
            {formatAgo(c.createdAt)}
          </span>
        </div>

        {c.anchorText && (
          <div
            className="mt-1.5 rounded px-2 py-0.5 text-[11px] italic line-clamp-1"
            style={{ background: "var(--bg-hover)", color: "var(--text-secondary)" }}
          >
            “{c.anchorText}”
          </div>
        )}

        <p className="mt-1 text-[12.5px] leading-relaxed whitespace-pre-wrap" style={{ color: "var(--text-secondary)" }}>
          {c.text}
        </p>

        <div className="mt-1.5 flex flex-wrap items-center gap-1">
          {c.reactions.map((r) => {
            const mine = currentUserId ? r.userIds.includes(currentUserId) : false;
            return (
              <button
                key={r.emoji}
                type="button"
                onClick={() => void onToggleReaction(c.id, r.emoji, !mine)}
                className="inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[11px] tabular-nums"
                style={{
                  background: mine ? "var(--bg-active)" : "var(--bg-hover)",
                  color: mine ? "var(--accent)" : "var(--text-secondary)",
                }}
              >
                <span>{r.emoji}</span>
                <span>{r.userIds.length}</span>
              </button>
            );
          })}
          <div className="ml-auto flex items-center gap-0.5">
            {QUICK_REACTIONS.slice(0, 2).map((emoji) => (
              <button
                key={emoji}
                type="button"
                title={`React ${emoji}`}
                onClick={() => {
                  const existing = c.reactions.find((r) => r.emoji === emoji);
                  const mine = currentUserId ? existing?.userIds.includes(currentUserId) ?? false : false;
                  void onToggleReaction(c.id, emoji, !mine);
                }}
                className="rounded px-1 py-0.5 text-[11px] opacity-60 hover:bg-[var(--bg-hover)] hover:opacity-100"
              >
                {emoji}
              </button>
            ))}
            <button
              type="button"
              onClick={() => void onDeleteComment(c.id)}
              title="Delete comment"
              className="rounded p-1 opacity-55 hover:bg-[var(--danger-bg)] hover:opacity-100"
              style={{ color: "var(--text-muted)" }}
            >
              <Trash2 size={11.5} />
            </button>
          </div>
        </div>
      </div>
    );
  };

  return (
    <aside
      aria-label="Comments"
      className="flex h-full w-[312px] shrink-0 flex-col"
      style={{
        background: "var(--bg-list)",
        borderLeft: "1px solid var(--border-subtle)",
      }}
    >
      <div
        className="flex items-center justify-between px-4 py-3"
        style={{ borderBottom: "1px solid var(--border-subtle)" }}
      >
        <div className="flex items-center gap-2">
          <MessageSquare size={14} style={{ color: "var(--text-muted)" }} />
          <span className="text-[13px] font-semibold" style={{ color: "var(--text-primary)" }}>
            Comments
          </span>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close comments">
          <X size={15} />
        </button>
      </div>

      <div className="flex items-center gap-1 px-3 py-2" style={{ borderBottom: "1px solid var(--border-subtle)" }}>
        {(["open", "resolved"] as const).map((tab) => {
          const active = filter === tab;
          return (
            <button
              key={tab}
              type="button"
              onClick={() => setFilter(tab)}
              className="rounded-lg px-2.5 py-1 text-[11.5px] font-medium capitalize transition-colors"
              style={{
                background: active ? "var(--bg-active)" : "transparent",
                color: active ? "var(--accent)" : "var(--text-muted)",
              }}
            >
              {tab}
            </button>
          );
        })}
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
        {loading ? (
          <div className="py-8 text-center text-[12px]" style={{ color: "var(--text-muted)" }}>
            Loading comments…
          </div>
        ) : threads.length === 0 ? (
          <div className="py-8 text-center text-[12px]" style={{ color: "var(--text-muted)" }}>
            {filter === "open" ? "No open comments yet." : "No resolved threads."}
          </div>
        ) : (
          threads.map(({ root, replies }) => (
            <div
              key={root.id}
              className="rounded-xl p-3"
              style={{
                background: "var(--bg-elevated)",
                border: "1px solid var(--border-subtle)",
              }}
            >
              {renderCommentBody(root)}
              {replies.map((r) => renderCommentBody(r, true))}
              <div
                className="mt-2.5 flex items-center justify-between pt-2 text-[11px]"
                style={{ borderTop: "1px solid var(--border-subtle)" }}
              >
                <button
                  type="button"
                  onClick={() => setReplyTo(root.id)}
                  className="font-medium hover:underline"
                  style={{ color: "var(--text-secondary)" }}
                >
                  Reply
                </button>
                <button
                  type="button"
                  onClick={() => void onResolveComment(root.id, !root.resolvedAt)}
                  className="inline-flex items-center gap-1 font-medium hover:underline"
                  style={{ color: root.resolvedAt ? "var(--text-muted)" : "var(--accent)" }}
                >
                  {root.resolvedAt ? <RotateCcw size={11} /> : <Check size={11} />}
                  <span>{root.resolvedAt ? "Reopen" : "Resolve"}</span>
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      <form
        onSubmit={(e) => void submit(e)}
        className="relative p-3"
        style={{ borderTop: "1px solid var(--border-subtle)" }}
      >
        {mentionHints.length > 0 && (
          <div
            className="mb-1.5 rounded-lg p-1"
            style={{
              background: "var(--bg-elevated)",
              border: "1px solid var(--border-subtle)",
              boxShadow: "var(--shadow-card)",
            }}
          >
            {mentionHints.map((u) => (
              <button
                key={u.remoteId}
                type="button"
                onClick={() => insertMention(u.name)}
                className="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-[12px] hover:bg-[var(--bg-hover)]"
                style={{ color: "var(--text-primary)" }}
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ background: u.color || "var(--accent)" }}
                />
                <span className="truncate">{u.name}</span>
              </button>
            ))}
          </div>
        )}
        {replyTo && (
          <div className="mb-1 flex items-center justify-between text-[11px]" style={{ color: "var(--text-muted)" }}>
            <span>Replying to thread</span>
            <button type="button" onClick={() => setReplyTo(null)} className="hover:underline">
              Cancel
            </button>
          </div>
        )}
        <div
          className="flex items-end gap-1.5 rounded-xl px-2.5 py-2"
          style={{
            background: "var(--bg-editor)",
            border: "1px solid var(--border-strong)",
          }}
        >
          <textarea
            rows={2}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                void submit(e);
              }
            }}
            placeholder={replyTo ? "Write a reply…" : "Leave a comment… (@ to mention)"}
            className="flex-1 resize-none bg-transparent text-[12.5px] outline-none"
            style={{ color: "var(--text-primary)" }}
          />
          <button
            type="submit"
            disabled={!draft.trim() || submitting}
            aria-label="Post comment"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg disabled:opacity-35"
            style={{ background: "var(--accent)", color: "var(--accent-text)" }}
          >
            <Send size={13} />
          </button>
        </div>
      </form>
    </aside>
  );
};
