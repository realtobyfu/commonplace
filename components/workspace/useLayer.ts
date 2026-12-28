import { useLayoutEffect, useRef, type RefObject } from "react";
import { wrapFocus } from "@/lib/focusWrap";

/**
 * Keyboard behaviour shared by everything that opens above the workspace, the
 * two sheets and the three drawers. Open layers form one stack with one key
 * listener, so Escape closes only the layer opened last.
 */

interface Layer {
  container: HTMLElement;
  trapTab: boolean;
  close: () => void;
}

const stack: Layer[] = [];

const FOCUSABLE = [
  "a[href]",
  "button:not(:disabled)",
  "input:not(:disabled)",
  "select:not(:disabled)",
  "textarea:not(:disabled)",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

const isVisible = (element: Element) => element.getClientRects().length > 0;

/** Keep Tab inside. The elements are looked up on each press, because content
 *  arrives after a layer has opened. */
function holdTab(event: KeyboardEvent, container: HTMLElement) {
  const elements = [...container.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(isVisible);
  const active = document.activeElement;
  const current = elements.findIndex((element) => element === active);
  // Some browsers let a scrolling area take focus, and know what follows it.
  if (current === -1 && active !== container && container.contains(active)) return;
  const next = wrapFocus(elements.length, current, event.shiftKey);
  if (next === null && elements.length > 0) return;
  event.preventDefault();
  (next === null ? container : elements[next]!).focus();
}

function onKeyDown(event: KeyboardEvent) {
  const top = stack.at(-1);
  // Text input methods use Escape to cancel what is being composed.
  if (!top || event.defaultPrevented || event.isComposing) return;
  if (event.key === "Escape") {
    // A held key must not close the layers beneath as well.
    if (!event.repeat) top.close();
  } else if (event.key === "Tab" && top.trapTab) {
    holdTab(event, top.container);
  }
}

/**
 * Makes the element with the returned ref a layer for as long as it is mounted.
 * It needs tabIndex={-1}: it takes focus when it opens, and gives focus back to
 * the element that had it when it closes.
 */
export function useLayer<T extends HTMLElement>({
  onClose,
  trapTab,
}: {
  onClose: () => void;
  trapTab: boolean;
}): RefObject<T | null> {
  const containerRef = useRef<T>(null);
  const opener = useRef<Element | null>(null);
  // A new function on each render must not reopen or reorder the layer.
  const close = useRef(onClose);
  useLayoutEffect(() => {
    close.current = onClose;
  }, [onClose]);

  // A layout effect, because its cleanup runs while the layer is still in the
  // document, so it can tell whether the layer has focus.
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const layer: Layer = { container, trapTab, close: () => close.current() };
    if (stack.length === 0) window.addEventListener("keydown", onKeyDown);
    stack.push(layer);
    // Strict Mode mounts twice. The second time, focus can already be inside.
    if (!container.contains(document.activeElement)) opener.current = document.activeElement;
    container.focus({ preventScroll: true });

    return () => {
      stack.splice(stack.indexOf(layer), 1);
      if (stack.length === 0) window.removeEventListener("keydown", onKeyDown);
      const active = document.activeElement;
      // A reader who has moved on elsewhere keeps their place.
      if (active && active !== document.body && !container.contains(active)) return;
      const target = opener.current;
      if (target instanceof HTMLElement && target.isConnected && isVisible(target)) {
        target.focus({ preventScroll: true });
      }
    };
  }, [trapTab]);

  return containerRef;
}
