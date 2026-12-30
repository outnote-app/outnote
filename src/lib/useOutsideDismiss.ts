import { useEffect, useRef, type RefObject } from "react";

interface UseOutsideDismissOptions {
  /** Optional CSS selector ignored on left-button mousedown (e.g., an external toggle button). */
  ignoreSelector?: string;
}

/**
 * Dismisses lightweight popovers on outside click, outside right-click, or Escape
 * without rendering an invisible full-screen overlay that would swallow right-clicks
 * intended for elements underneath.
 */
export function useOutsideDismiss(
  ref: RefObject<HTMLElement | null>,
  active: boolean,
  onDismiss: () => void,
  options?: UseOutsideDismissOptions,
): void {
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;
  const ignoreSelector = options?.ignoreSelector;

  useEffect(() => {
    if (!active) return;

    const isInside = (target: EventTarget | null) =>
      Boolean(ref.current && target instanceof Node && ref.current.contains(target));

    const onMouseDown = (e: MouseEvent) => {
      if (isInside(e.target)) return;
      if (
        e.button === 0 &&
        ignoreSelector &&
        e.target instanceof Element &&
        e.target.closest(ignoreSelector)
      ) {
        return;
      }
      onDismissRef.current();
    };

    const onContextMenu = (e: MouseEvent) => {
      if (isInside(e.target)) return;
      onDismissRef.current();
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onDismissRef.current();
      }
    };

    window.addEventListener("mousedown", onMouseDown, true);
    window.addEventListener("contextmenu", onContextMenu, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onMouseDown, true);
      window.removeEventListener("contextmenu", onContextMenu, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [ref, active, ignoreSelector]);
}
