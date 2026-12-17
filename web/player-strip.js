import { IconButton, Panel, ScrollingLabel, TrackBar } from './vendor/taet-ui.js';
import { setLabel, silent } from './control-utils.js';
import { ChannelIndicator } from './channel-indicator.js';
import { SpectrumAnalyzer } from './extensions/SpectrumAnalyzer.js';
const IDLE_TITLE = '-= Æ Strøm =-';

export function createPlayerStrip({
  owner,
  run,
  report,
  bridge,
  commands,
  getSnapshot,
  toggleCompact,
  showPanel,
}) {
  const strip = new Panel({ name: 'strip', css: 'player-strip', padding: 0 });
  owner.add(strip);
  const addIconButton = (name, icon, label, click, pressed = null) => {
    const button = new IconButton({ name, icon: `radio-${icon}`, pressed, onClick: click });
    strip.add(button);
    setLabel(button, label);
    button.element.dataset.control = name;
    return button;
  };
  const command = (id, fn) => {
    commands.register(id, { run: fn });
    return () => commands.execute(id);
  };
  const chevron = addIconButton('collapse', 'collapse', 'Collapse player', toggleCompact);
  const play = addIconButton(
    'play',
    'play',
    'Play',
    command(
      'play',
      () => getSnapshot() && run({ type: 'setPlaying', playing: !getSnapshot().requestedPlaying }),
    ),
    false,
  );
  const display = new Panel({ name: 'display', css: 'radio-display', padding: 0 });
  strip.add(display);
  const spectrum = new SpectrumAnalyzer({
    name: 'spectrum',
    bands: 5,
    width: 42,
    height: 24,
    background: '#003D66',
    idleColor: '#323940',
    baselineColor: '#61a77e',
    activeColors: ['#74b88b', '#b9c762', '#da8664'],
    peakColor: '#d7e3b1',
  });
  display.add(spectrum);
  spectrum.element.classList.add('radio-spectrum');
  spectrum.element.dataset.dragSurface = 'true';
  const ticker = new ScrollingLabel({
    name: 'ticker',
    text: IDLE_TITLE,
    speed: 28,
    startDelay: 1200,
    className: 'radio-ticker',
  });
  display.add(ticker);
  const indicator = new ChannelIndicator({ name: 'channel' });
  display.add(indicator);
  const mute = addIconButton(
    'mute',
    'speaker',
    'Mute',
    command('mute', () => getSnapshot() && run({ type: 'setMuted', muted: !getSnapshot().muted })),
    false,
  );
  const volume = new TrackBar({
    name: 'volume',
    thumbShape: 'grip',
    min: 0,
    max: 100,
    step: 1,
    smallChange: 5,
    largeChange: 10,
    value: 80,
    showValue: false,
    onChange: (e) => run({ type: 'setVolume', volume: e.newValue }),
  });
  strip.add(volume);
  setLabel(volume, 'Volume');
  volume.element.classList.add('radio-volume');
  const settingsButton = addIconButton(
    'settings',
    'settings',
    'Station settings',
    () => showPanel('settings'),
    false,
  );
  const eqButton = addIconButton('equalizer', 'music', 'Equalizer', () => showPanel('eq'), false);
  addIconButton('close', 'close', 'Close player', () =>
    Promise.resolve(bridge.shutdown()).catch(report),
  );

  function render(next, previous) {
    if (previous?.requestedPlaying !== next.requestedPlaying) {
      play.setIcon(next.requestedPlaying ? 'radio-stop' : 'radio-play');
      setLabel(play, next.requestedPlaying ? 'Stop' : 'Play');

      play.setPressed(next.requestedPlaying);
    }
    if (previous?.muted !== next.muted) {
      mute.setPressed(next.muted);
      mute.setIcon(next.muted ? 'radio-muted' : 'radio-speaker');
      setLabel(mute, next.muted ? 'Unmute' : 'Mute');
    }
    if (previous?.volume !== next.volume) volume.value.set(next.volume, silent);
    if (
      !previous ||
      previous.activeBank !== next.activeBank ||
      previous.activeSlot !== next.activeSlot
    )
      indicator.setChannel(next.activeBank, next.activeSlot, Boolean(previous));
    if (!next.requestedPlaying || next.status !== 'playing') spectrum.clear();
  }
  function renderStatus(snapshot, message) {
    const fullTitle = snapshot?.fullTitle || 'Æ Strøm';
    const idle =
      !message && (!snapshot || (snapshot.status === 'stopped' && !snapshot.requestedPlaying));
    const title = idle
      ? IDLE_TITLE
      : String(message || snapshot?.displayTitle || fullTitle).slice(0, 240);
    ticker.element.classList.toggle('radio-ticker--idle', idle);
    ticker.setPaused(idle);
    ticker.setText(title);
    // ScrollingLabel.setText recreates its native title on every update.
    ticker.element.removeAttribute('title');
    ticker.element.setAttribute(
      'aria-label',
      `${message ? 'Error: ' : ''}${snapshot?.mode === 'fake' ? 'Synthetic preview. No audio. ' : ''}${title}`,
    );
    for (const control of [chevron, play]) {
      control.element.setAttribute('aria-description', message);
    }
  }
  function renderLayout(compact, settingsVisible, eqVisible) {
    for (const child of strip.items) {
      if ([chevron, play, display].includes(child)) continue;
      compact ? child.hide() : child.show();
    }
    for (const child of [ticker, indicator]) compact ? child.hide() : child.show();
    chevron.setIcon(compact ? 'radio-expand' : 'radio-collapse');
    setLabel(chevron, compact ? 'Expand player' : 'Collapse player');
    chevron.element.setAttribute('aria-expanded', String(!compact));
    settingsButton.setPressed(settingsVisible);
    eqButton.setPressed(eqVisible);
    settingsButton.element.setAttribute('aria-expanded', String(settingsVisible));
    eqButton.element.setAttribute('aria-expanded', String(eqVisible));
  }
  function focusWhenCollapsing(host) {
    if (
      host.contains(document.activeElement) &&
      ![chevron.getFocusElement(), play.getFocusElement()].includes(document.activeElement)
    )
      chevron.focus();
  }
  return { strip, spectrum, render, renderStatus, renderLayout, focusWhenCollapsing };
}
