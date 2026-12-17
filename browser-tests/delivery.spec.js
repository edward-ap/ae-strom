import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__RADIO_UI_READY__ === true);
});

test('same revision cannot overwrite the event and reply-only delivery works', async ({ page }) => {
  const actual = await page.evaluate(async () => {
    const { bridge, ui } = window.radioPreview;
    const dispatch = bridge.dispatch;
    bridge.dispatch = async (action) => ({ ...(await dispatch(action)), activeBank: 25 });
    document.querySelector('[data-control="play"]').click();
    await new Promise(requestAnimationFrame);
    const bank = ui.getState().snapshot.activeBank;
    bridge.dispatch = async () => ({
      ...ui.getState().snapshot,
      revision: ui.getState().snapshot.revision + 1,
      muted: true,
    });
    document.querySelector('[data-control="mute"]').click();
    await new Promise(requestAnimationFrame);
    return { bank, muted: ui.getState().snapshot.muted };
  });
  expect(actual).toEqual({ bank: 0, muted: true });
});

test('late rejection never replaces a newer successful action', async ({ page }) => {
  await page.evaluate(async () => {
    const { bridge } = window.radioPreview;
    const dispatch = bridge.dispatch;
    let fail;
    bridge.dispatch = () =>
      new Promise((_, reject) => {
        fail = reject;
      });
    document.querySelector('[data-control="mute"]').click();
    bridge.dispatch = dispatch;
    document.querySelector('[data-control="play"]').click();
    await new Promise(requestAnimationFrame);
    fail(new Error('Stale error'));
    await new Promise(requestAnimationFrame);
  });
  await expect(page.locator('.radio-status')).toHaveText('');
  await expect(page.locator('[data-control="play"]')).toHaveAttribute('aria-pressed', 'true');
});

test('native bridge forwards replies and unsolicited updates until disposal', async ({ page }) => {
  const revisions = await page.evaluate(async () => {
    const { createTauriBridge } = await import('/bridge.js');
    const updates = [];
    let notify;
    const bridge = createTauriBridge({
      core: { invoke: async () => ({ revision: 10 }) },
      event: {
        listen: async (name, fn) => {
          notify = fn;
          return () => {
            notify = null;
          };
        },
      },
    });
    const off = await bridge.subscribeState((s) => updates.push(s.revision));
    await bridge.dispatch({ type: 'setMuted', muted: true });
    notify({ payload: { revision: 11 } });
    off();
    await bridge.dispatch({ type: 'setMuted', muted: false });
    return updates;
  });
  expect(revisions).toEqual([10, 11]);
});
