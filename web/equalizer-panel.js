import {
  Button,
  Form,
  Panel,
  ReadonlyText,
  SelectInput,
  TextInput,
  TrackBar,
} from './vendor/taet-ui.js';
import { silent, setLabel } from './control-utils.js';

export function createEqualizerPanel(owner, run, cleanup, isDestroyed) {
  let snapshot = null,
    eqLoading = false;
  const bandControls = [];
  const eqPanel = new Panel({ name: 'eqPanel', css: 'eq-panel', padding: 8 });
  owner.add(eqPanel);
  const preset = new SelectInput({
    name: 'preset',
    valueField: 'name',
    textField: 'name',
    value: 'Flat',
    onChange: (e) => run({ type: 'selectEqPreset', name: String(e.newValue) }),
  });
  const presetName = new TextInput({
    name: 'presetName',
    value: '',
    placeholder: 'Custom preset name',
    spellcheck: false,
    autocomplete: 'off',
  });
  const savePreset = new Button({
    name: 'savePreset',
    text: 'Save',
    onClick: () => run({ type: 'saveEqPreset', name: presetName.value.get().trim() }),
  });
  const deletePreset = new Button({
    name: 'deletePreset',
    text: 'Delete',
    onClick: () => snapshot && run({ type: 'deleteEqPreset', name: snapshot.eq.name }),
  });
  const eqTools = new Form({ name: 'eqTools', css: 'eq-tools' }).row(
    preset,
    presetName,
    savePreset,
    deletePreset,
  );
  eqPanel.add(eqTools);
  setLabel(preset, 'Equalizer preset');
  setLabel(presetName, 'Custom preset name');
  const eqSliders = new Panel({ name: 'eqSliders', css: 'eq-sliders', padding: 0 });
  eqPanel.add(eqSliders);
  const eqGrid = new Panel({ name: 'eqGrid', css: 'eq-grid', padding: 0 });
  eqSliders.add(eqGrid);
  eqGrid.element.setAttribute('aria-hidden', 'true');
  const eqGridLines = [15, 10, 5, 0, -5, -10, -15].map((db) => {
    const major = db === 15 || db === 0 || db === -15;
    const line = new Panel({
      name: `eqGridLine${db}`,
      css: `eq-grid-line${major ? ' eq-grid-line--major' : ''}`,
      padding: 0,
    });
    eqGrid.add(line);
    line.element.dataset.eqDb = String(db);
    line.add(
      new ReadonlyText({
        name: `eqScaleLabel${db}`,
        text: `${db > 0 ? '+' : ''}${db}${major ? ' dB' : ''}`,
        className: 'eq-grid-label',
      }),
    );
    return { db, line };
  });
  const frequencies = ['Preamp', '32', '64', '125', '250', '500', '1K', '2K', '4K', '8K', '16KHz'];
  for (let i = 0; i < 11; i++) {
    const slider = new TrackBar({
      name: `eqBand${i}`,
      label: frequencies[i],
      labelPosition: 'top',
      min: -15,
      max: 15,
      step: 1,
      value: 0,
      orientation: 'vertical',
      invert: false,
      scale: 'none',
      showTickLabels: false,
      thumbShape: 'grip',
      showValue: false,
      valuePosition: 'top',
      valueFormatter: (value) => `${value > 0 ? '+' : ''}${value} dB`,
      onChange: () => {
        if (!eqLoading)
          run({
            type: 'setEq',
            preamp: bandControls[0].value.get(),
            bands: bandControls.slice(1).map((c) => c.value.get()),
          });
      },
    });
    eqSliders.add(slider);
    setLabel(slider, i ? `${frequencies[i].replace('Hz', '')} Hz gain` : 'Preamp gain');
    bandControls.push(slider);
  }
  // One set of document listeners covers all eleven controls.
  let dragging = null;
  function endDrag() {
    if (dragging) delete dragging.dataset.dragging;
    dragging = null;
  }
  function beginDrag(event) {
    const slider = bandControls.find((control) => control.getFocusElement() === event.target);
    if (!slider) return;
    endDrag();
    dragging = slider.element;
    dragging.dataset.dragging = 'true';
  }
  eqSliders.element.addEventListener('pointerdown', beginDrag, true);
  document.addEventListener('pointerup', endDrag);
  document.addEventListener('pointercancel', endDrag);
  window.addEventListener('blur', endDrag);
  cleanup.push(
    () => eqSliders.element.removeEventListener('pointerdown', beginDrag, true),
    () => document.removeEventListener('pointerup', endDrag),
    () => document.removeEventListener('pointercancel', endDrag),
    () => window.removeEventListener('blur', endDrag),
  );
  // The native range thumb travels inside the input by half its actual CSS
  // grip height and the explicit track border at either end.
  function updateEqGrid() {
    if (isDestroyed() || eqPanel.element.hidden) return;
    const inputs = bandControls.map((control) => control.getFocusElement());
    const rects = inputs.map((input) => input.getBoundingClientRect()),
      bounds = eqSliders.element.getBoundingClientRect();
    if (!rects[0].height) return;
    const centerX = (rect) => rect.x + rect.width / 2;
    const startX = centerX(rects[0]),
      endX = centerX(rects[10]);
    const halfThumb =
      parseFloat(getComputedStyle(bandControls[0].element).getPropertyValue('--dui-thumb-height')) /
      2;
    const inset =
      halfThumb +
      parseFloat(getComputedStyle(eqSliders.element).getPropertyValue('--radio-eq-track-border'));
    for (const { db, line } of eqGridLines) {
      const y =
        rects[0].top - bounds.top + inset + ((15 - db) / 30) * (rects[0].height - 2 * inset);
      line.element.style.left = `${startX - bounds.left}px`;
      line.element.style.width = `${endX - startX}px`;
      line.element.style.top = `${y}px`;
      line.items[0].element.style.left = `${(centerX(rects[1]) - startX) / 2}px`;
    }
  }
  const eqResize = new ResizeObserver(updateEqGrid);
  eqResize.observe(eqSliders.element);
  window.addEventListener('resize', updateEqGrid);
  cleanup.push(
    () => eqResize.disconnect(),
    () => window.removeEventListener('resize', updateEqGrid),
  );

  function render(next, presetsChanged) {
    const previous = snapshot?.eq;
    snapshot = next;
    if (
      !presetsChanged &&
      previous &&
      previous.name === next.eq.name &&
      previous.canDelete === next.eq.canDelete &&
      previous.preamp === next.eq.preamp &&
      previous.bands.every((db, i) => db === next.eq.bands[i])
    )
      return;
    if (presetsChanged) preset.data.parse(next.eqPresets);
    preset.value.set(next.eq.name, silent);
    eqLoading = true;
    bandControls.forEach((control, i) =>
      control.value.set(i ? next.eq.bands[i - 1] : next.eq.preamp, silent),
    );
    eqLoading = false;
    next.eq.canDelete ? deletePreset.enable() : deletePreset.disable();
  }
  return { panel: eqPanel, render, updateEqGrid };
}
