import React, { useRef } from "react";
import { CheckCheck } from "lucide-react";
import { useAnchoredPopover } from "../lib/useAnchoredPopover";
import type { OutlineNotification } from "../lib/types";

interface NotificationsPopoverProps {
  open: boolean;
  onClose: () => void;
  anchorRef?: React.RefObject<HTMLElement | null>;
  notifications: OutlineNotification[];
  unseen: number;
  loading: boolean;
  onMarkAllRead: () => void;
  onSelectNotification: (n: OutlineNotification) => void;
}

function eventLabel(event: string): string {
  if (event.includes("mention")) return "mentioned you in";
  if (event.includes("comment")) return "commented on";
  if (event.includes("reply")) return "replied in";
  if (event.includes("publish")) return "published";
  if (event.includes("invite") || event.includes("add_user")) return "shared";
  return "updated";
}

function relativeTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const mins = Math.floor((Date.now() - date.getTime()) / 60_000);
  if (mins < 1) return "now";
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  return `${Math.floor(hrs / 24)}d`;
}

export const NotificationsPopover: React.FC<NotificationsPopoverProps> = ({
  open,
  onClose,
  anchorRef,
  notifications,
  unseen,
  loading,
  onMarkAllRead,
  onSelectNotification,
}) => {
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const fallbackAnchorRef = useRef<HTMLElement | null>(null);
  if (!anchorRef && popoverRef.current?.parentElement) {
    fallbackAnchorRef.current = popoverRef.current.parentElement;
  }
  const pos = useAnchoredPopover({
    open,
    anchorRef: anchorRef ?? fallbackAnchorRef,
    popoverRef,
    align: "end",
    gap: 8,
    preferredWidth: 330,
    preferredHeight: 380,
  });

  if (!open) return null;

  return (
    <div
      ref={popoverRef}
      role="dialog"
      aria-label="Notifications"
      className="fixed z-[80] w-[330px] max-w-[calc(100vw-16px)] overflow-y-auto rounded-2xl"
      style={{
        left: pos.left,
        top: pos.top,
        maxHeight: pos.maxHeight,
        background: "var(--bg-elevated)",
        boxShadow: "var(--shadow-menu)",
        border: "1px solid var(--border-strong)",
      }}
    >
        <div
          className="flex items-center justify-between px-3.5 py-2.5"
          style={{ borderBottom: "1px solid var(--border-subtle)" }}
        >
          <span className="text-[12.5px] font-semibold" style={{ color: "var(--text-primary)" }}>
            Notifications {unseen > 0 ? `(${unseen})` : ""}
          </span>
          {unseen > 0 && (
            <button
              type="button"
              onClick={onMarkAllRead}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium hover:bg-[var(--bg-hover)]"
              style={{ color: "var(--accent)" }}
            >
              <CheckCheck size={12} />
              Mark all read
            </button>
          )}
        </div>

        <div className="max-h-[340px] overflow-y-auto p-1.5">
          {loading ? (
            <div className="py-6 text-center text-[12px]" style={{ color: "var(--text-muted)" }}>
              Loading…
            </div>
          ) : notifications.length === 0 ? (
            <div className="py-6 text-center text-[12px]" style={{ color: "var(--text-muted)" }}>
              All caught up.
            </div>
          ) : (
            notifications.map((n) => {
              const unread = !n.viewedAt;
              const initials = (n.actorName || "?")
                .split(/\s+/)
                .slice(0, 2)
                .map((p) => p[0]?.toUpperCase() ?? "")
                .join("");
              return (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => {
                    onSelectNotification(n);
                    onClose();
                  }}
                  className="flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)]"
                >
                  <span
                    className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold text-white"
                    style={{ background: n.actorColor || "var(--accent)" }}
                  >
                    {initials}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-[12px] leading-snug" style={{ color: "var(--text-secondary)" }}>
                      <strong style={{ color: "var(--text-primary)" }}>
                        {n.actorName || "Someone"}
                      </strong>{" "}
                      {eventLabel(n.event)}{" "}
                      <strong style={{ color: "var(--text-primary)" }}>
                        {n.documentTitle || n.groupName || "a note"}
                      </strong>
                    </div>
                    {n.commentText && (
                      <div className="mt-0.5 line-clamp-1 text-[11px]" style={{ color: "var(--text-muted)" }}>
                        {n.commentText}
                      </div>
                    )}
                    <div className="mt-0.5 text-[10.5px] tabular-nums" style={{ color: "var(--text-muted)" }}>
                      {relativeTime(n.createdAt)}
                    </div>
                  </div>
                  {unread && (
                    <span
                      className="mt-2 h-2 w-2 shrink-0 rounded-full"
                      style={{ background: "var(--accent)" }}
                    />
                  )}
                </button>
              );
            })
          )}
      </div>
    </div>
  );
};
