export const silent = { silent: true, origin: 'import' };
// Accessible names stay available without browser hover hints. Icon changes
// can recreate Tæt titles, so clear them whenever the label is refreshed.
export const setLabel = (control, name) => {
  control.element?.setAttribute('aria-label', name);
  control.element?.removeAttribute('title');
  const focus = control.getFocusElement();
  focus?.setAttribute('aria-label', name);
  focus?.removeAttribute('title');
};
