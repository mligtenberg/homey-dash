/**
 * Keeps the page from zooming where touch-action and the viewport don't: Safari's own pinch gesture, and a trackpad
 * pinch or Ctrl and the wheel, which arrive as a wheel event with Ctrl held.
 */
export function preventZoom() {
  const prevent = (e: Event) => e.preventDefault();
  document.addEventListener('gesturestart', prevent, { passive: false });
  document.addEventListener('wheel', (e) => e.ctrlKey && prevent(e), { passive: false });
}
