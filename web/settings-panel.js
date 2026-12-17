import { Button, Form, Panel, ReadonlyText, SelectInput, TextInput } from './vendor/taet-ui.js';
import { silent, setLabel } from './control-utils.js';
const letter = (bank) => String.fromCharCode(65 + bank);
const digit = (slot) => String((slot + 1) % 10);

// Browsing is local. Only an explicit station selection changes playback.
export function createSettingsPanel(owner, run, isDestroyed) {
  let snapshot = null,
    browsedBank = 0;
  const drafts = new Map(),
    pendingUrls = new Map(),
    bankButtons = [],
    rows = [];
  const addButton = (parent, name, text, label, click) => {
    const button = new Button({ name, text, onClick: click });
    parent.add(button);
    setLabel(button, label);
    button.element.dataset.control = name;
    return button;
  };
  const settings = new Panel({ name: 'settingsPanel', css: 'settings-panel', padding: 8 });
  owner.add(settings);
  const columns = new Panel({ name: 'stationColumns', css: 'station-columns', padding: 0 });
  settings.add(columns);
  for (let col = 0; col < 2; col++) {
    const column = new Panel({ name: `stationColumn${col}`, css: 'station-column', padding: 0 });
    columns.add(column);
    const header = new Form({
      name: `stationHeader${col}`,
      css: 'station-header',
      labelWidth: 0,
    }).row(
      new ReadonlyText({
        name: `keyLabel${col}`,
        text: 'Key',
        className: 'column-label column-key',
      }),
      new ReadonlyText({
        name: `urlLabel${col}`,
        text: 'Stream URL',
        className: 'column-label column-url',
      }),
      new ReadonlyText({
        name: `eqLabel${col}`,
        text: 'EQ Preset',
        className: 'column-label column-eq',
      }),
    );
    column.add(header);
    for (let row = 0; row < 5; row++) {
      const slot = col * 5 + row;
      const marker = new Button({
        name: `stationMarker${slot}`,
        text: digit(slot),
        onClick: () => run({ type: 'selectStation', bank: browsedBank, slot }),
      });
      const url = new TextInput({
        name: `stationUrl${slot}`,
        label: '',
        value: '',
        inputType: 'text',
        spellcheck: false,
        autocomplete: 'off',
        onChange: (e) => drafts.set(`${browsedBank}:${slot}`, e.newValue),
        onFocus: () => renderStationUrl(rows[slot], true),
        onBlur: () => {
          commitUrl(slot);
          renderStationUrl(rows[slot], false);
        },
        onKeyDown: (e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) commitUrl(slot);
        },
      });
      const eq = new SelectInput({
        name: `stationEq${slot}`,
        valueField: 'name',
        textField: 'name',
        value: '',
        searchable: false,
        popupWidth: 180,
        onChange: (e) =>
          run({ type: 'assignStationEq', bank: browsedBank, slot, name: String(e.newValue ?? '') }),
      });
      const form = new Form({ name: `stationRow${slot}`, css: 'station-row', labelWidth: 0 }).row(
        marker,
        url,
        eq,
      );
      column.add(form);
      setLabel(marker, `Play station ${digit(slot)}`);
      marker.element.setAttribute('role', 'radio');
      setLabel(url, `Station ${digit(slot)} URL`);
      url.getFocusElement().dataset.stationSlot = String(slot);
      setLabel(eq, `Station ${digit(slot)} equalizer`);
      rows.push({ slot, marker, url, eq });
    }
  }
  const banks = new Panel({ name: 'banks', css: 'bank-strip', padding: 0 });
  settings.add(banks);
  for (let bank = 0; bank < 26; bank++)
    bankButtons.push(
      addButton(banks, `bank${bank}`, letter(bank), `Browse bank ${letter(bank)}`, () =>
        browseBank(bank),
      ),
    );
  function browseBank(bank) {
    if (!snapshot) return;
    browsedBank = bank;
    loadBank();
  }
  function loadBank() {
    bankButtons.forEach((button, bank) =>
      button.element.setAttribute('aria-pressed', String(bank === browsedBank)),
    );
    for (const row of rows) {
      const entry = snapshot.stations[browsedBank * 10 + row.slot];
      renderStationUrl(row);
      row.eq.value.set(entry.eq || '', silent);
    }
    renderMarkers();
  }
  function renderMarkers() {
    for (const row of rows)
      row.marker.element.setAttribute(
        'aria-checked',
        String(snapshot.activeBank === browsedBank && snapshot.activeSlot === row.slot),
      );
  }
  function renderStationUrl(row, editing = document.activeElement === row?.url.getFocusElement()) {
    if (!snapshot || isDestroyed() || !row) return;
    const entry = snapshot.stations[browsedBank * 10 + row.slot],
      key = `${browsedBank}:${row.slot}`;
    // Unsaved/rejected input stays visible. A station name describes only the
    // saved URL; swapping presentation never creates an edit or a save.
    const text = drafts.get(key) ?? (editing ? entry.url : entry.name.trim() || entry.url);
    if (row.url.value.get() !== text) {
      const input = row.url.getFocusElement();
      row.url.value.set(text, silent);
      // The newly revealed URL is ready for replacement; assigning value would
      // otherwise leave a collapsed caret at the end of the old display text.
      if (editing) input.select();
    }
  }
  function commitUrl(slot) {
    if (!snapshot || isDestroyed()) return;
    const bank = browsedBank,
      key = `${bank}:${slot}`,
      url = drafts.get(key),
      pending = pendingUrls.get(key);
    if (url === undefined || pending?.url === url) return;
    if (!pending && snapshot.stations[bank * 10 + slot].url === url) {
      drafts.delete(key);
      return;
    }
    const saving = { url };
    pendingUrls.set(key, saving);
    run({ type: 'setStationUrl', bank, slot, url }).then((saved) => {
      if (pendingUrls.get(key) === saving) {
        pendingUrls.delete(key);
        if (saved && drafts.get(key) === url) drafts.delete(key);
      }
      if (
        !isDestroyed() &&
        bank === browsedBank &&
        document.activeElement !== rows[slot].url.getFocusElement()
      )
        renderStationUrl(rows[slot], false);
    });
  }

  function render(next, presetsChanged) {
    const previous = snapshot;
    snapshot = next;
    if (presetsChanged) {
      const options = [{ name: '' }, ...next.eqPresets];
      for (const row of rows) row.eq.data.parse(options);
    }
    if (!previous) return browseBank(next.activeBank);
    if (previous.activeBank !== next.activeBank || previous.activeSlot !== next.activeSlot)
      renderMarkers();
    for (const row of rows) {
      const entry = next.stations[browsedBank * 10 + row.slot];
      if (document.activeElement !== row.url.getFocusElement()) renderStationUrl(row, false);
      if (
        document.activeElement !== row.eq.getFocusElement() &&
        row.eq.value.get() !== (entry.eq || '')
      )
        row.eq.value.set(entry.eq || '', silent);
    }
  }
  return {
    panel: settings,
    browseBank,
    render,
    get bank() {
      return browsedBank;
    },
    getDrafts: () => Object.fromEntries(drafts),
  };
}
