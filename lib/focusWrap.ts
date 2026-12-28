/**
 * Where Tab goes when it must stay inside a layer. `current` is the place of
 * the focused element among `count` focusable ones, or -1 when none of them has
 * focus. Null leaves the key to the browser, which knows the way in between.
 */
export function wrapFocus(count: number, current: number, backwards: boolean): number | null {
  if (count === 0) return null;
  if (current === -1) return backwards ? count - 1 : 0;
  if (backwards) return current === 0 ? count - 1 : null;
  return current === count - 1 ? 0 : null;
}
