const isEditor = (target) =>
  target instanceof Element &&
  !!target.closest(
    'input,textarea,select,[contenteditable="true"],[role="combobox"],[role="slider"],[role="listbox"]',
  );

export function bindKeyboard({ getSnapshot, settings, isSettingsVisible, bridge, run, report }) {
  function keyboard(event) {
    const snapshot = getSnapshot();
    if (event.defaultPrevented || event.isComposing || event.repeat || isEditor(event.target))
      return;
    if (
      event.ctrlKey &&
      !event.altKey &&
      !event.metaKey &&
      !event.shiftKey &&
      event.code === 'KeyC'
    ) {
      event.preventDefault();
      Promise.resolve(bridge.copyTitle()).catch(report);
      return;
    }
    if (!snapshot || event.ctrlKey || event.altKey || event.metaKey) return;
    let action;
    if (/^Key[A-Z]$/.test(event.code) && !event.shiftKey) {
      const bank = event.code.charCodeAt(3) - 65;
      settings.browseBank(bank);
      action = { type: 'selectStation', bank, slot: snapshot.activeSlot };
    } else if (/^(Digit|Numpad)[0-9]$/.test(event.code) && !event.shiftKey) {
      const bank = isSettingsVisible() ? settings.bank : snapshot.activeBank;
      action = { type: 'selectStation', bank, slot: (Number(event.code.slice(-1)) + 9) % 10 };
    } else if (event.code === 'NumpadAdd' || event.key === '+')
      action = { type: 'setVolume', volume: Math.min(100, snapshot.volume + 5) };
    else if (event.code === 'NumpadSubtract' || event.key === '-')
      action = { type: 'setVolume', volume: Math.max(0, snapshot.volume - 5) };
    else if (event.code === 'NumpadMultiply' || event.key === '*')
      action = { type: 'setMuted', muted: !snapshot.muted };
    if (action) {
      event.preventDefault();
      run(action);
    }
  }

  document.addEventListener('keydown', keyboard);
  return () => document.removeEventListener('keydown', keyboard);
}
