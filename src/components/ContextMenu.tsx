import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

export interface ContextMenuAction {
  kind: "item";
  id: string;
  label: string;
  icon?: React.ReactNode;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}

export interface ContextMenuDivider {
  kind: "divider";
  id: string;
}

export interface ContextMenuFormatButton {
  id: string;
  label: string;
  title: string;
  active?: boolean;
  onSelect: () => void;
}

export interface ContextMenuFormatStrip {
  kind: "format-strip";
  id: string;
  buttons: ContextMenuFormatButton[];
}

export type ContextMenuEntry =
  | ContextMenuAction
  | ContextMenuDivider
  | ContextMenuFormatStrip;

export interface ContextMenuState {
  x: number;
  y: number;
  entries: ContextMenuEntry[];
}

interface ContextMenuProps {
  menu: ContextMenuState | null;
  onClose: () => void;
}

export const ContextMenu: React.FC<ContextMenuProps> = ({ menu, onClose }) => {
  const ref = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 });
  const [focusIdx, setFocusIdx] = useState<number>(-1);

  const enabledIndices = useMemo(() => {
    if (!menu) return [] as number[];
    const list: number[] = [];
    menu.entries.forEach((entry, i) => {
      if (entry.kind === "item" && !entry.disabled) list.push(i);
    });
    return list;
  }, [menu]);

  useLayoutEffect(() => {
    if (!menu) return;
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 820;
    const rect = ref.current?.getBoundingClientRect();
    const mw = rect?.width || 224;
    const mh = rect?.height || 260;
    const margin = 8;
    const left = Math.max(margin, Math.min(menu.x, vw - mw - margin));
    const top = Math.max(margin, Math.min(menu.y, vh - mh - margin));
    setPos({ left, top });
    setFocusIdx(-1);
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const onPointerDown = (e: MouseEvent) => {
      if (ref.current && ref.current.contains(e.target as Node)) return;
      onClose();
    };
    const onBlur = () => onClose();
    const onScroll = () => onClose();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (enabledIndices.length === 0) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        const curr = enabledIndices.indexOf(focusIdx);
        const next = curr < 0 ? 0 : (curr + 1) % enabledIndices.length;
        setFocusIdx(enabledIndices[next]);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        const curr = enabledIndices.indexOf(focusIdx);
        const next = curr <= 0 ? enabledIndices.length - 1 : curr - 1;
        setFocusIdx(enabledIndices[next]);
      } else if (e.key === "Enter" && focusIdx >= 0) {
        const entry = menu.entries[focusIdx];
        if (entry && entry.kind === "item" && !entry.disabled) {
          e.preventDefault();
          onClose();
          entry.onSelect();
        }
      }
    };

    window.addEventListener("mousedown", onPointerDown, true);
    window.addEventListener("blur", onBlur);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("mousedown", onPointerDown, true);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [menu, onClose, enabledIndices, focusIdx]);

  if (!menu) return null;

  return (
    <div
      ref={ref}
      role="menu"
      aria-label="Context menu"
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      className="outnote-context-menu fixed z-[90] min-w-[214px] max-w-[280px] select-none rounded-xl p-1.5"
      style={{
        left: pos.left,
        top: pos.top,
        background: "var(--bg-elevated)",
        border: "1px solid var(--border-strong)",
        boxShadow: "var(--shadow-menu)",
      }}
    >
      {menu.entries.map((entry, idx) => {
        if (entry.kind === "divider") {
          return (
            <div
              key={entry.id}
              role="separator"
              className="mx-1.5 my-1.5"
              style={{ borderTop: "1px solid var(--border-subtle)" }}
            />
          );
        }

        if (entry.kind === "format-strip") {
          return (
            <div key={entry.id} className="flex items-center justify-between gap-1 px-0.5 py-0.5">
              {entry.buttons.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  title={b.title}
                  onClick={() => {
                    onClose();
                    b.onSelect();
                  }}
                  className="flex h-7 flex-1 items-center justify-center rounded-lg text-[12px] font-semibold transition-colors hover:bg-[var(--bg-hover)]"
                  style={{
                    background: b.active ? "var(--bg-active)" : undefined,
                    color: b.active ? "var(--accent)" : "var(--text-primary)",
                  }}
                >
                  {b.label}
                </button>
              ))}
            </div>
          );
        }

        const isFocused = idx === focusIdx;
        return (
          <button
            key={entry.id}
            type="button"
            role="menuitem"
            disabled={entry.disabled}
            onMouseEnter={() => {
              if (!entry.disabled) setFocusIdx(idx);
            }}
            onClick={() => {
              if (entry.disabled) return;
              onClose();
              entry.onSelect();
            }}
            className={`flex w-full items-center justify-between gap-4 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] transition-colors ${
              entry.disabled
                ? "cursor-default opacity-40"
                : entry.danger
                  ? "hover:bg-[var(--danger-bg)]"
                  : "hover:bg-[var(--bg-hover)]"
            }`}
            style={{
              background:
                isFocused && !entry.disabled
                  ? entry.danger
                    ? "var(--danger-bg)"
                    : "var(--bg-hover)"
                  : undefined,
              color: entry.danger ? "var(--danger-text)" : "var(--text-primary)",
            }}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              {entry.icon && (
                <span
                  className="shrink-0 opacity-75"
                  style={{ color: entry.danger ? "var(--danger-text)" : "var(--text-muted)" }}
                >
                  {entry.icon}
                </span>
              )}
              <span className="truncate font-[460]">{entry.label}</span>
            </span>
            {entry.shortcut && (
              <span
                className="shrink-0 text-[11px] tabular-nums"
                style={{ color: "var(--text-muted)" }}
              >
                {entry.shortcut}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
};
