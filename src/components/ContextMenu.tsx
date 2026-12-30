import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronRight } from "lucide-react";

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

export interface ContextMenuSubmenuItem {
  id: string;
  label: string;
  dotColor?: string;
  checked?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}

export interface ContextMenuSubmenu {
  kind: "submenu";
  id: string;
  label: string;
  icon?: React.ReactNode;
  disabled?: boolean;
  items: ContextMenuSubmenuItem[];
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
  | ContextMenuSubmenu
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
  const itemRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const submenuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 });
  const [focusIdx, setFocusIdx] = useState<number>(-1);
  const [openSubmenuId, setOpenSubmenuId] = useState<string | null>(null);
  const [submenuPos, setSubmenuPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 });

  const enabledIndices = useMemo(() => {
    if (!menu) return [] as number[];
    const list: number[] = [];
    menu.entries.forEach((entry, i) => {
      if ((entry.kind === "item" || entry.kind === "submenu") && !entry.disabled) list.push(i);
    });
    return list;
  }, [menu]);

  const openSubmenuEntry = useMemo(() => {
    if (!menu || !openSubmenuId) return null;
    const found = menu.entries.find(
      (entry) => entry.kind === "submenu" && entry.id === openSubmenuId,
    );
    return found && found.kind === "submenu" ? found : null;
  }, [menu, openSubmenuId]);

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
    setOpenSubmenuId(null);
  }, [menu]);

  useLayoutEffect(() => {
    if (!openSubmenuId || !openSubmenuEntry) return;
    const triggerEl = itemRefs.current[openSubmenuId];
    if (!triggerEl) return;
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 820;
    const triggerRect = triggerEl.getBoundingClientRect();
    const subRect = submenuRef.current?.getBoundingClientRect();
    const sw = subRect?.width || 200;
    const sh = subRect?.height || Math.min(280, Math.max(44, openSubmenuEntry.items.length * 32 + 12));
    const margin = 8;
    const flipLeft = triggerRect.right + sw > vw - margin;
    const left = flipLeft
      ? Math.max(margin, triggerRect.left - sw + 2)
      : Math.min(triggerRect.right - 2, vw - sw - margin);
    const top = Math.max(margin, Math.min(triggerRect.top - 6, vh - sh - margin));
    setSubmenuPos({ left, top });
  }, [openSubmenuId, openSubmenuEntry, pos]);

  useEffect(() => {
    if (!menu) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (ref.current && ref.current.contains(target)) return;
      if (submenuRef.current && submenuRef.current.contains(target)) return;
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
        const nextIdx = enabledIndices[next];
        setFocusIdx(nextIdx);
        const entry = menu.entries[nextIdx];
        if (!entry || entry.kind !== "submenu" || entry.id !== openSubmenuId) {
          setOpenSubmenuId(null);
        }
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        const curr = enabledIndices.indexOf(focusIdx);
        const next = curr <= 0 ? enabledIndices.length - 1 : curr - 1;
        const nextIdx = enabledIndices[next];
        setFocusIdx(nextIdx);
        const entry = menu.entries[nextIdx];
        if (!entry || entry.kind !== "submenu" || entry.id !== openSubmenuId) {
          setOpenSubmenuId(null);
        }
      } else if (e.key === "ArrowRight" && focusIdx >= 0) {
        const entry = menu.entries[focusIdx];
        if (entry && entry.kind === "submenu" && !entry.disabled) {
          e.preventDefault();
          setOpenSubmenuId(entry.id);
        }
      } else if (e.key === "ArrowLeft" && openSubmenuId) {
        e.preventDefault();
        setOpenSubmenuId(null);
      } else if (e.key === "Enter" && focusIdx >= 0) {
        const entry = menu.entries[focusIdx];
        if (!entry || (entry.kind !== "submenu" && entry.kind !== "item") || entry.disabled) {
          return;
        }
        e.preventDefault();
        if (entry.kind === "submenu") {
          setOpenSubmenuId(entry.id);
        } else {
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
  }, [menu, onClose, enabledIndices, focusIdx, openSubmenuId]);

  if (!menu) return null;

  return (
    <>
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

          if (entry.kind === "submenu") {
            const isOpen = openSubmenuId === entry.id;
            const isFocused = idx === focusIdx || isOpen;
            return (
              <button
                key={entry.id}
                ref={(el) => {
                  itemRefs.current[entry.id] = el;
                }}
                type="button"
                role="menuitem"
                aria-haspopup="menu"
                aria-expanded={isOpen}
                disabled={entry.disabled}
                onMouseEnter={() => {
                  if (entry.disabled) return;
                  setFocusIdx(idx);
                  setOpenSubmenuId(entry.id);
                }}
                onClick={() => {
                  if (entry.disabled) return;
                  setFocusIdx(idx);
                  setOpenSubmenuId((curr) => (curr === entry.id ? null : entry.id));
                }}
                className={`flex w-full items-center justify-between gap-4 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] transition-colors ${
                  entry.disabled ? "cursor-default opacity-40" : "hover:bg-[var(--bg-hover)]"
                }`}
                style={{
                  background: isFocused && !entry.disabled ? "var(--bg-hover)" : undefined,
                  color: "var(--text-primary)",
                }}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  {entry.icon && (
                    <span className="shrink-0 opacity-75" style={{ color: "var(--text-muted)" }}>
                      {entry.icon}
                    </span>
                  )}
                  <span className="truncate font-[460]">{entry.label}</span>
                </span>
                <ChevronRight
                  size={12}
                  className="shrink-0 opacity-55"
                  style={{ color: "var(--text-muted)" }}
                />
              </button>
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
                setOpenSubmenuId(null);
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

      {openSubmenuEntry && (
        <div
          ref={submenuRef}
          role="menu"
          aria-label={openSubmenuEntry.label}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          className="outnote-context-menu fixed z-[91] min-w-[188px] max-w-[260px] select-none rounded-xl p-1.5"
          style={{
            left: submenuPos.left,
            top: submenuPos.top,
            background: "var(--bg-elevated)",
            border: "1px solid var(--border-strong)",
            boxShadow: "var(--shadow-menu)",
          }}
        >
          {openSubmenuEntry.items.map((item) => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onClick={() => {
                if (item.disabled) return;
                onClose();
                item.onSelect();
              }}
              className={`flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] transition-colors ${
                item.disabled ? "cursor-default opacity-45" : "hover:bg-[var(--bg-hover)]"
              }`}
              style={{ color: "var(--text-primary)" }}
            >
              <span className="flex min-w-0 items-center gap-2">
                {item.dotColor && (
                  <span
                    aria-hidden="true"
                    className="h-2 w-2 shrink-0 rounded-[2px]"
                    style={{ background: item.dotColor }}
                  />
                )}
                <span className="truncate font-[460]">{item.label}</span>
              </span>
              {item.checked && (
                <Check size={12} className="shrink-0" style={{ color: "var(--accent)" }} />
              )}
            </button>
          ))}
        </div>
      )}
    </>
  );
};
