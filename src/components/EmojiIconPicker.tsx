import React, { useEffect, useRef, useState } from "react";
import { Search, Trash2, X } from "lucide-react";
import { extractDisplayEmoji, filterEmojiIconGroups } from "../lib/emojiIcons";
import { useOutsideDismiss } from "../lib/useOutsideDismiss";
import { useAnchoredPopover } from "../lib/useAnchoredPopover";

interface EmojiIconPickerProps {
  open: boolean;
  anchorRef?: React.RefObject<HTMLElement | null>;
  currentIcon: string | null;
  onSelect: (emoji: string | null) => void;
  onClose: () => void;
}

export const EmojiIconPicker: React.FC<EmojiIconPickerProps> = ({
  open,
  anchorRef,
  currentIcon,
  onSelect,
  onClose,
}) => {
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const fallbackAnchorRef = useRef<HTMLElement | null>(null);
  if (!anchorRef && popoverRef.current?.parentElement) {
    fallbackAnchorRef.current = popoverRef.current.parentElement;
  }

  useOutsideDismiss(popoverRef, open, onClose, {
    ignoreSelector: "[data-emoji-picker-trigger]",
  });
  const pos = useAnchoredPopover({
    open,
    anchorRef: anchorRef ?? fallbackAnchorRef,
    popoverRef,
    align: "start",
    gap: 6,
    preferredWidth: 286,
    preferredHeight: 310,
  });

  useEffect(() => {
    if (!open) {
      setQuery("");
      return;
    }
    const timer = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, [open]);

  if (!open) return null;

  const groups = filterEmojiIconGroups(query);
  const customEmoji = extractDisplayEmoji(query);

  return (
    <div
      ref={popoverRef}
      role="dialog"
      aria-label="Note icon"
      className="fixed z-[80] w-[286px] max-w-[calc(100vw-16px)] overflow-y-auto rounded-xl p-2"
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
          className="mb-2 flex items-center gap-1.5 rounded-lg px-2 py-1.5"
          style={{
            background: "var(--bg-chrome)",
            border: "1px solid var(--border-subtle)",
          }}
        >
          <Search size={12} style={{ color: "var(--text-muted)" }} />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                if (customEmoji) {
                  onSelect(customEmoji);
                  onClose();
                } else if (groups[0]?.items[0]) {
                  onSelect(groups[0].items[0].emoji);
                  onClose();
                }
              }
            }}
            placeholder="Search or paste emoji…"
            className="w-full bg-transparent text-[12px] outline-none"
            style={{ color: "var(--text-primary)" }}
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear emoji search"
              style={{ color: "var(--text-muted)" }}
            >
              <X size={12} />
            </button>
          )}
        </div>

        <div className="max-h-[228px] space-y-2.5 overflow-y-auto pr-0.5">
          {customEmoji && groups.length === 0 && (
            <button
              type="button"
              onClick={() => {
                onSelect(customEmoji);
                onClose();
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-[12.5px] transition-colors hover:bg-[var(--bg-hover)]"
              style={{ color: "var(--text-primary)" }}
            >
              <span className="text-[18px] leading-none">{customEmoji}</span>
              <span>Use “{customEmoji}”</span>
            </button>
          )}

          {groups.map((group) => (
            <div key={group.id}>
              <div
                className="mb-1 px-1 text-[10px] font-semibold uppercase tracking-[0.06em]"
                style={{ color: "var(--text-muted)" }}
              >
                {group.label}
              </div>
              <div className="grid grid-cols-8 gap-0.5">
                {group.items.map((item) => {
                  const active = currentIcon === item.emoji;
                  return (
                    <button
                      key={`${group.id}-${item.emoji}`}
                      type="button"
                      title={item.name}
                      aria-label={item.name}
                      onClick={() => {
                        onSelect(item.emoji);
                        onClose();
                      }}
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-[17px] leading-none transition-colors hover:bg-[var(--bg-hover)]"
                      style={{
                        background: active ? "var(--bg-active)" : undefined,
                      }}
                    >
                      {item.emoji}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}

          {groups.length === 0 && !customEmoji && (
            <div className="py-5 text-center text-[12px]" style={{ color: "var(--text-muted)" }}>
              No matching emoji — paste any emoji above.
            </div>
          )}
        </div>

        {currentIcon && (
          <div
            className="mt-2 flex items-center justify-end pt-1.5"
            style={{ borderTop: "1px solid var(--border-subtle)" }}
          >
            <button
              type="button"
              onClick={() => {
                onSelect(null);
                onClose();
              }}
              className="flex items-center gap-1 rounded-lg px-2 py-1 text-[11.5px] font-medium transition-colors hover:bg-[var(--bg-hover)]"
              style={{ color: "var(--text-muted)" }}
            >
              <Trash2 size={11.5} />
              Remove icon
            </button>
          </div>
        )}
      </div>
  );
};
