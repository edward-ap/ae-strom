// Serialize monitor placement and commit. A queued operation owns its geometry.
export function createWindowLayout({ owner, strip, bridge, isDestroyed, report }) {
  let lastLayout = '',
    layoutPromise = Promise.resolve();
  return function requestWindowLayout(compact) {
    const width = compact ? Math.ceil(strip.element.scrollWidth) : 725;
    const height = Math.ceil(owner.element.getBoundingClientRect().height);
    const key = `${compact}:${width}:${height}`;
    if (key === lastLayout) return layoutPromise;
    lastLayout = key;
    const layout = { compact, width, height };
    layoutPromise = layoutPromise
      .catch(() => {})
      .then(async () => {
        const placement = await bridge.prepareWindowLayout?.(layout);
        if (isDestroyed()) return;
        // Opening upwards starts at a 36px viewport, so installing the bottom
        // anchor cannot move the strip. Keep that anchor through closing until
        // the native viewport is short again.
        if (placement?.panelsAbove) owner.element.classList.add('panels-above');
        return bridge.setWindowLayout(layout, placement);
      })
      .then((result) => {
        if (!isDestroyed())
          owner.element.classList.toggle('panels-above', result?.panelsAbove === true);
        return result;
      });
    // Event handlers report failures; startup still awaits the rejecting promise.
    const pending = layoutPromise;
    pending.catch((error) => {
      // Report before allowing a retry, since reporting also measures the window.
      report(error);
      if (layoutPromise === pending) lastLayout = '';
    });
    return layoutPromise;
  };
}
export function bindWindowDrag(strip, bridge, report) {
  let dragStart = null;
  const interactiveDragTarget =
    'button,input,textarea,select,a,[contenteditable="true"],[role="button"],[role="slider"],[role="combobox"],[role="listbox"],[role="menu"],[role="menuitem"],.radio-volume,[data-no-window-drag]';
  function pointerDown(event) {
    dragStart = null;
    const target = event.target instanceof Element ? event.target : null;
    if (
      event.button !== 0 ||
      event.defaultPrevented ||
      !target ||
      target.closest(interactiveDragTarget)
    )
      return;
    // One listener on the strip: nested ticker/channel content routes once.
    dragStart = { x: event.clientX, y: event.clientY, pointerId: event.pointerId };
  }
  function pointerMove(event) {
    if (!dragStart || event.pointerId !== dragStart.pointerId) return;
    if (event.buttons !== 1) {
      dragStart = null;
      return;
    }
    if (Math.hypot(event.clientX - dragStart.x, event.clientY - dragStart.y) < 4) return;
    dragStart = null;
    event.preventDefault();
    Promise.resolve(bridge.startDrag()).catch(report);
  }
  function pointerUp() {
    dragStart = null;
  }

  const listeners = [
    [strip.element, 'pointerdown', pointerDown],
    [document, 'pointermove', pointerMove],
    [document, 'pointerup', pointerUp],
    [document, 'pointercancel', pointerUp],
    [window, 'blur', pointerUp],
  ];
  for (const [target, event, fn] of listeners) target.addEventListener(event, fn);
  return () => {
    for (const [target, event, fn] of listeners) target.removeEventListener(event, fn);
  };
}
