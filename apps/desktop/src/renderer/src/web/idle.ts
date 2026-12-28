// Safari has no idle callbacks (the window uses them for work that can wait, after the first paint): a short timer
// stands in
if (typeof window.requestIdleCallback !== 'function') {
  window.requestIdleCallback = (cb, opts) => {
    const start = Date.now();
    return window.setTimeout(() => cb({ didTimeout: false, timeRemaining: () => Math.max(0, 50 - (Date.now() - start)) }), Math.min(opts?.timeout ?? 300, 300));
  };
  window.cancelIdleCallback = (id) => window.clearTimeout(id);
}
