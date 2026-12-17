/** The only UI module that knows the native IPC transport. */
export function createTauriBridge(tauri = window.__TAURI__) {
  document.documentElement.classList.add('native-window');
  const invoke = tauri.core.invoke;
  const subscribe = (name, fn) => tauri.event.listen(name, (e) => fn(e.payload));
  // Successful commands have one native delivery (the reply). Forward it to
  // subscribers too, including callers outside the UI such as the smoke probe.
  const listeners = new Set();
  return {
    getSnapshot: () => invoke('get_snapshot'),
    uiReady: (info) => invoke('ui_ready', { info }),
    async dispatch(action) {
      const next = await invoke('dispatch_action', { action });
      for (const fn of listeners) fn(next);
      return next;
    },
    async subscribeState(fn) {
      const off = await subscribe('radio-state', fn);
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
        off();
      };
    },
    subscribeSpectrum: (fn) => subscribe('spectrum', fn),
    prepareWindowLayout: (layout) =>
      invoke('set_window_layout', { layout: { ...layout, prepare: true } }),
    setWindowLayout: (layout, placement) =>
      invoke('set_window_layout', {
        layout: { ...layout, ...(placement && { panelsAbove: placement.panelsAbove }) },
      }),
    startDrag: () => invoke('start_drag'),
    copyTitle: () => invoke('copy_title'),
    shutdown: () => invoke('shutdown'),
  };
}
