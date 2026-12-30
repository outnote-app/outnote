import { useLayoutEffect, useState, type RefObject } from "react";

export interface AnchorRectLike {
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
  height: number;
}

export interface AnchoredPositionOptions {
  align?: "start" | "end";
  gap?: number;
  margin?: number;
  preferredWidth: number;
  preferredHeight: number;
  measuredWidth?: number;
  measuredHeight?: number;
  viewportWidth: number;
  viewportHeight: number;
}

export interface AnchoredPosition {
  left: number;
  top: number;
  maxHeight: number;
}

/**
 * Computes viewport-safe `position: fixed` coordinates for an anchored popover or menu.
 * Guarantees the surface never clips past the left/right edges (even inside narrow sidebars)
 * or past the bottom edge (flipping upward or capping `maxHeight` with scroll).
 */
export function computeAnchoredPosition(
  anchor: AnchorRectLike,
  opts: AnchoredPositionOptions,
): AnchoredPosition {
  const margin = opts.margin ?? 8;
  const gap = opts.gap ?? 6;
  const align = opts.align ?? "end";
  const w =
    opts.measuredWidth && opts.measuredWidth > 0
      ? opts.measuredWidth
      : opts.preferredWidth;
  const h =
    opts.measuredHeight && opts.measuredHeight > 0
      ? opts.measuredHeight
      : opts.preferredHeight;

  const rawLeft = align === "start" ? anchor.left : anchor.right - w;
  const maxLeft = Math.max(margin, opts.viewportWidth - w - margin);
  const left = Math.max(margin, Math.min(rawLeft, maxLeft));

  const belowTop = anchor.bottom + gap;
  const fitsBelow = belowTop + h <= opts.viewportHeight - margin;
  const aboveTop = anchor.top - gap - h;
  const fitsAbove = aboveTop >= margin;

  let top: number;
  let maxHeight: number;
  if (fitsBelow) {
    top = belowTop;
    maxHeight = Math.max(140, opts.viewportHeight - top - margin);
  } else if (fitsAbove) {
    top = aboveTop;
    maxHeight = Math.max(140, anchor.top - gap - margin);
  } else {
    top = Math.max(margin, Math.min(belowTop, opts.viewportHeight - h - margin));
    maxHeight = Math.max(140, opts.viewportHeight - margin * 2);
  }

  return { left, top, maxHeight };
}

export interface UseAnchoredPopoverOptions {
  open: boolean;
  anchorRef: RefObject<HTMLElement | null>;
  popoverRef: RefObject<HTMLElement | null>;
  align?: "start" | "end";
  gap?: number;
  margin?: number;
  preferredWidth: number;
  preferredHeight: number;
}

export function useAnchoredPopover(opts: UseAnchoredPopoverOptions): AnchoredPosition {
  const {
    open,
    anchorRef,
    popoverRef,
    align = "end",
    gap = 6,
    margin = 8,
    preferredWidth,
    preferredHeight,
  } = opts;

  const [pos, setPos] = useState<AnchoredPosition>({
    left: margin,
    top: margin,
    maxHeight: 420,
  });

  useLayoutEffect(() => {
    if (!open) return;
    const update = () => {
      const anchorEl = anchorRef.current;
      if (!anchorEl) return;
      const anchorRect = anchorEl.getBoundingClientRect();
      const popRect = popoverRef.current?.getBoundingClientRect();
      setPos(
        computeAnchoredPosition(anchorRect, {
          align,
          gap,
          margin,
          preferredWidth,
          preferredHeight,
          measuredWidth: popRect?.width,
          measuredHeight: popRect?.height,
          viewportWidth: window.innerWidth || 1280,
          viewportHeight: window.innerHeight || 820,
        }),
      );
    };

    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open, anchorRef, popoverRef, align, gap, margin, preferredWidth, preferredHeight]);

  return pos;
}
