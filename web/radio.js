import { CommandRegistry, Panel, ReadonlyText } from './vendor/taet-ui.js';
import { createPlayerStrip } from './player-strip.js';
import { createSettingsPanel } from './settings-panel.js';
import { createEqualizerPanel } from './equalizer-panel.js';
import { bindKeyboard } from './keyboard.js';
import { createWindowLayout, bindWindowDrag } from './window-layout.js';
import { registerRadioIcons } from './icons.js';
/** One owner, one bridge, persistent live controls. No audio or persistence in JS. */
export function createRadioUI(host, bridge) {
  registerRadioIcons();

  let snapshot = null,
    compact = false,
    panel = null,
    lastPanel = null,
    destroyed = false;
  let errorText = '',
    presetSignature = '',
    actionId = 0;
  const cleanup = [];
  const isDestroyed = () => destroyed;
  const getSnapshot = () => snapshot;
  const owner = new Panel(host, { name: 'radioOwner', css: 'radio-owner', padding: 0 });
  const commands = new CommandRegistry();
  const report = (error) => {
    if (!destroyed) {
      errorText = String(error?.message || error);
      renderStatus();
    }
  };

  async function run(action) {
    const id = ++actionId;
    try {
      const next = await bridge.dispatch(action);
      if (destroyed) return null;
      // An event or a newer reply may have already advanced the view. Acknowledge
      // the exact save even then, without allowing an older error to take over.
      const clear = id === actionId && Boolean(errorText);
      if (clear) errorText = '';
      applySnapshot(next);
      if (clear) renderStatus();
      return next;
    } catch (error) {
      if (id === actionId) report(error);
      return null;
    }
  }
  const player = createPlayerStrip({
    owner,
    run,
    report,
    bridge,
    commands,
    getSnapshot,
    toggleCompact: () => setCompact(!compact),
    showPanel,
  });
  const { strip, spectrum } = player;
  const settings = createSettingsPanel(owner, run, isDestroyed);
  const eq = createEqualizerPanel(owner, run, cleanup, isDestroyed);
  const requestWindowLayout = createWindowLayout({ owner, strip, bridge, isDestroyed, report });
  const status = new ReadonlyText({
    name: 'status',
    text: '',
    className: 'radio-status',
    role: 'status',
  });
  owner.add(status);
  settings.panel.hide();
  eq.panel.hide();
  status.element.setAttribute('aria-live', 'polite');
  status.element.setAttribute('aria-atomic', 'true');
  function renderStatus() {
    const message = errorText || snapshot?.error || '';
    status.setText(message);

    player.renderStatus(snapshot, message);
    return requestWindowLayout(compact);
  }
  function isSettingsVisible() {
    return !compact && panel === 'settings';
  }
  function renderLayout() {
    owner.element.classList.toggle('compact', compact);
    owner.element.dataset.panel = panel || '';
    const settingsVisible = isSettingsVisible(),
      eqVisible = !compact && panel === 'eq';

    settingsVisible ? settings.panel.show() : settings.panel.hide();
    eqVisible ? eq.panel.show() : eq.panel.hide();
    player.renderLayout(compact, settingsVisible, eqVisible);
    if (eqVisible) eq.updateEqGrid();
    return renderStatus();
  }
  function setCompact(value) {
    compact = value;
    if (compact) player.focusWhenCollapsing(host);
    return renderLayout();
  }
  function showPanel(next) {
    compact = false;
    panel = panel === next ? null : next;
    if (panel) lastPanel = panel;
    if (panel === 'settings' && snapshot) settings.browseBank(snapshot.activeBank);

    return renderLayout();
  }

  function applySnapshot(next) {
    if (destroyed || !next || (snapshot && next.revision <= snapshot.revision)) return;
    const previous = snapshot;
    snapshot = next;
    owner.element.dataset.mode = next.mode;
    player.render(next, previous);
    const signature = JSON.stringify(next.eqPresets.map((p) => p.name));
    const presetsChanged = signature !== presetSignature;
    presetSignature = signature;
    eq.render(next, presetsChanged);
    settings.render(next, presetsChanged);
    if (
      !previous ||
      previous.status !== next.status ||
      previous.requestedPlaying !== next.requestedPlaying ||
      previous.error !== next.error ||
      previous.mode !== next.mode ||
      previous.displayTitle !== next.displayTitle ||
      previous.fullTitle !== next.fullTitle
    )
      renderStatus();
  }
  cleanup.push(
    bindKeyboard({ getSnapshot, settings, isSettingsVisible, bridge, run, report }),
    bindWindowDrag(strip, bridge, report),
  );
  // Subscribe before requesting the snapshot; revision/generation reject stale delivery.
  const listen = (method, fn) =>
    Promise.resolve()
      .then(() => method.call(bridge, fn))
      .then((off) => {
        if (destroyed) off?.();
        else cleanup.push(off);
      });
  const stateSubscription = listen(bridge.subscribeState, applySnapshot);
  const spectrumSubscription = listen(bridge.subscribeSpectrum, (event) => {
    if (destroyed || !snapshot || event.generation !== snapshot.generation) return;
    if (!event.powered || !snapshot.requestedPlaying || snapshot.status !== 'playing')
      spectrum.clear();
    else spectrum.setLevels(event.levels);
  });
  const assertAlive = () => {
    if (destroyed) throw new Error('Radio UI was destroyed during startup');
  };
  const ready = Promise.all([stateSubscription, spectrumSubscription])
    .then(() => {
      assertAlive();
      return bridge.getSnapshot();
    })
    .then((next) => {
      assertAlive();
      if (!next) throw new Error('Initial radio snapshot is missing');
      applySnapshot(next);
    })
    .then(async () => {
      await document.fonts.load('12px "Noto Sans"', 'Æ Strøm Жж');
      await document.fonts.ready;
      assertAlive();

      await renderLayout();
      assertAlive();
    })
    .catch((error) => {
      destroy();
      throw error;
    });
  function destroy() {
    if (destroyed) return;
    destroyed = true;
    cleanup.splice(0).forEach((fn) => fn?.());
    commands.destroy();
    owner.destroy();
  }
  return {
    ready,
    getState: () => ({
      snapshot,
      compact,
      panel,
      lastPanel,
      browsedBank: settings.bank,
      drafts: settings.getDrafts(),
    }),
    setCompact,
    showPanel,
    destroy,
  };
}
