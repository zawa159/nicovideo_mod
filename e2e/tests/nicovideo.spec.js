const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { expect, test: base } = require('@playwright/test');
const { getExtensionWorker, launchExtension, popupUrl } = require('../extension');

const origin = 'https://www.nicovideo.jp';
const watchUrl = origin + '/watch/e2e-fixture';
const secondWatchUrl = origin + '/watch/e2e-next';
const repeatUrl = origin + '/watch/e2e-repeat';
const timelineUrl = origin + '/my';
const cleanupUrl = origin + '/e2e-cleanup';
const cleanupRepeatUrl = origin + '/e2e-cleanup-repeat';
const darkUrl = origin + '/user/e2e-dark';
const liveUrl = 'https://live.nicovideo.jp/watch/e2e-dark';
const fixtures = new Map([
  [watchUrl, 'watch.html'],
  [repeatUrl, 'watch-repeat.html'],
  [timelineUrl, 'timeline.html'],
  [cleanupUrl, 'watch.html'],
  [cleanupRepeatUrl, 'watch-repeat.html'],
  [darkUrl, 'darkmode.html'],
  [liveUrl, 'darkmode-live.html'],
]);

const test = base.extend({
  extension: async ({}, use, testInfo) => {
    const profile = await mkdtemp(path.join(tmpdir(), 'nicovideo-e2e-'));
    const logs = [];
    let context;
    try {
      context = await launchExtension(profile, true);
      context.on('console', message => logs.push(`[${message.type()}] ${message.text()}`));
      context.on('weberror', error => logs.push(error.error().stack));
      await context.route(/^https?:\/\//, route => {
        const fixture = fixtures.get(route.request().url());
        if (!fixture) return route.abort();
        return route.fulfill({
          path: path.join(__dirname, 'fixtures', fixture),
          contentType: 'text/html; charset=utf-8',
        });
      });
      const worker = await getExtensionWorker(context);
      await use({ context, worker });
    } finally {
      try {
        if (testInfo.status !== testInfo.expectedStatus && logs.length) {
          await testInfo.attach('browser-log', {
            body: logs.join('\n'),
            contentType: 'text/plain; charset=utf-8',
          });
        }
      } finally {
        try {
          await context?.close();
        } finally {
          await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
        }
      }
    }
  },
});

test('拡張機能が読み込まれ、倍速設定の初期値が表示される', async ({ extension }) => {
  const { context, worker } = extension;
  const manifest = await worker.evaluate(() => chrome.runtime.getManifest());
  expect(manifest.name).toBe('Nicovideo_mod');
  expect(manifest.action.default_popup).toBe('popup.html');

  const popup = await context.newPage();
  await popup.goto(popupUrl(worker));
  await expect(popup.getByRole('checkbox', { name: '1x', exact: true })).toBeEnabled();
  await expect(popup.getByRole('checkbox', { name: '1x', exact: true })).toBeChecked();
  await expect(popup.getByRole('checkbox', { name: '1.25x' })).toBeChecked();
  await expect(popup.getByRole('checkbox', { name: '1.5x' })).not.toBeChecked();
  await expect(popup.getByRole('checkbox', { name: '2x', exact: true })).not.toBeChecked();
});

test('ポップアップの表示設定が保存され、開いている動画ページにも反映される', async ({ extension }) => {
  const { context, worker } = extension;
  const page = await context.newPage();
  await page.goto(watchUrl);
  const group = page.getByRole('group', { name: '倍速ショートカット' });
  await expect(group.getByRole('button')).toHaveText(['1x', '1.25x']);

  const popup = await context.newPage();
  await popup.goto(popupUrl(worker));
  await popup.getByRole('button', { name: 'すべて表示' }).click();
  await expect(group.getByRole('button')).toHaveText(['1x', '1.25x', '1.5x', '2x']);
  await popup.reload();
  await expect(popup.getByRole('checkbox', { name: '2x', exact: true })).toBeChecked();
  await popup.getByRole('button', { name: '一般会員向け' }).click();
  await expect(group.getByRole('button')).toHaveText(['1x', '1.25x']);
  await popup.getByRole('checkbox', { name: '1x', exact: true }).uncheck();
  await popup.getByRole('checkbox', { name: '1.25x' }).uncheck();
  await expect(page.locator('.nvm-speed-buttons')).toHaveCount(0);
  await popup.reload();
  await expect(popup.getByRole('checkbox', { name: '1.25x' })).toBeEnabled();
  await expect(popup.getByRole('checkbox', { checked: true })).toHaveCount(0);
});

test('倍速ショートカットは標準メニューで選べる速度だけ変更する', async ({ extension }) => {
  const { context } = extension;
  const page = await context.newPage();
  await page.goto(watchUrl);
  const group = page.getByRole('group', { name: '倍速ショートカット' });
  const allowed = group.getByRole('button', { name: '1.25倍速' });
  await allowed.click();
  await expect(allowed).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('video')).toHaveJSProperty('playbackRate', 1.25);
  const nativeSelect = page.locator('#panel select');
  await expect(nativeSelect).toHaveAttribute('data-last-change', '1.25');
  await expect(page.locator('#settings')).toHaveAttribute('aria-expanded', 'false');
  await expect(group).toHaveAttribute('data-status', 'ready');

  const popup = await context.newPage();
  await popup.goto(popupUrl(extension.worker));
  await popup.getByRole('button', { name: 'すべて表示' }).click();
  await page.bringToFront();
  await group.getByRole('button', { name: '2倍速' }).click();
  await expect(group).toHaveAttribute('data-status', 'unavailable');
  await expect(page.locator('video')).toHaveJSProperty('playbackRate', 1.25);
  await expect(nativeSelect).toHaveAttribute('data-last-change', '1.25');
  await expect(page.locator('#settings')).toHaveAttribute('aria-expanded', 'false');
});

test('動画上のホイールが音量キーを送り、閉じたコメント欄が初期展開される', async ({ extension }) => {
  const page = await extension.context.newPage();
  await page.goto(watchUrl);
  await expect(page.getByRole('group', { name: '倍速ショートカット' })).toBeVisible();
  await expect(page.locator('#comments')).toHaveAttribute('aria-expanded', 'false');
  await page.locator('video').hover();
  await page.mouse.wheel(0, -100);
  await expect(page.getByRole('slider', { name: 'volume' })).toHaveAttribute('data-last-key', 'ArrowUp');
  await expect(page.locator('#comment-list')).toBeVisible({ timeout: 10_000 });
});

test('ニコレポにダークモードを適用し、ページ末尾付近で先読みする', async ({ extension }) => {
  const page = await extension.context.newPage();
  await page.goto(timelineUrl);
  await expect(page.locator('html')).toHaveAttribute('data-nvm-dark-status', 'user-css');
  const main = page.getByRole('main');
  await expect(main).toHaveAttribute('data-nvm-dark-surface', /.+/);
  await expect(main).not.toHaveCSS('background-color', 'rgb(255, 255, 255)');

  const more = page.getByRole('button', { name: 'さらに表示' });
  await expect(more).toHaveAttribute('data-loads', '0');
  await more.scrollIntoViewIfNeeded();
  await expect(more).toHaveAttribute('data-loads', '1');
});

test('標準の速度メニューで変更した速度をショートカットに反映する', async ({ extension }) => {
  const page = await extension.context.newPage();
  await page.goto(watchUrl);
  const group = page.getByRole('group', { name: '倍速ショートカット' });
  const normal = group.getByRole('button', { name: '1倍速', exact: true });
  const faster = group.getByRole('button', { name: '1.25倍速' });
  await expect(normal).toHaveAttribute('aria-pressed', 'true');

  const settings = page.getByRole('button', { name: '設定', exact: true });
  await settings.click();
  await page.getByRole('combobox', { name: '再生速度' }).selectOption('1.25');
  await expect(page.locator('video')).toHaveJSProperty('playbackRate', 1.25);
  await expect(normal).toHaveAttribute('aria-pressed', 'false');
  await expect(faster).toHaveAttribute('aria-pressed', 'true');
  await expect(settings).toHaveAttribute('aria-expanded', 'true');
});

test('SPAで動画ページを離れると倍速ボタンを外し、戻ると一組だけ表示する', async ({ extension }) => {
  const page = await extension.context.newPage();
  await page.goto(watchUrl);
  const group = page.getByRole('group', { name: '倍速ショートカット' });
  await expect(group).toHaveCount(1);

  await page.evaluate(() => history.pushState(null, '', '/'));
  await expect(group).toHaveCount(0);

  await page.evaluate(() => history.back());
  await expect(page).toHaveURL(watchUrl);
  await expect(group).toHaveCount(1);
  await expect(group.getByRole('button')).toHaveText(['1x', '1.25x']);

  const previousGroup = await group.elementHandle();
  await spaNavigate(page, secondWatchUrl);
  await expect.poll(() => previousGroup.evaluate(element => element.isConnected)).toBe(false);
  await expect(group).toHaveCount(1);
  await expect(group.getByRole('button', { name: '1.25倍速' })).toBeEnabled();
});

function spaNavigate(page, url) {
  return page.evaluate(url => {
    history.pushState(null, '', url);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, url);
}

async function openContentWorld(page, url, onException) {
  const session = await page.context().newCDPSession(page);
  let world;
  session.on('Runtime.executionContextCreated', ({ context }) => {
    if (context.name === 'Nicovideo_mod') world = context.id;
  });
  session.on('Runtime.exceptionThrown', ({ exceptionDetails }) => {
    if (exceptionDetails.executionContextId === world) {
      onException?.(exceptionDetails.exception?.description ?? exceptionDetails.text);
    }
  });
  await session.send('Runtime.enable');
  await page.goto(url);
  await expect(page.locator('html')).toHaveAttribute('data-nvm-dark-status', 'user-css');
  expect(world).toBeDefined();
  return async callback => {
    const { result, exceptionDetails } = await session.send('Runtime.evaluate', {
      contextId: world,
      expression: '(' + callback.toString() + ')()',
      returnByValue: true,
      awaitPromise: true,
    });
    if (exceptionDetails) throw new Error(result.description);
    return result.value;
  };
}

test('設定リスナー解除の失敗後も動画のリスナーとタイマーを破棄する', async ({ extension }) => {
  const page = await extension.context.newPage();
  const errors = [];
  const uncaught = [];
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  const inContentWorld = await openContentWorld(page, cleanupUrl, error => uncaught.push(error));
  await inContentWorld(() => {
    const listeners = new Set();
    const timers = new Map();
    const observers = new Set();
    const watchObservers = new WeakSet();
    const NativeObserver = MutationObserver;
    globalThis.MutationObserver = class extends NativeObserver {
      constructor(callback) {
        super(callback);
        if (['onWatchMutations', 'onControlChanges', 'onMenuMutation'].includes(callback.name)) watchObservers.add(this);
      }
      observe(...args) {
        if (watchObservers.has(this)) observers.add(this);
        return super.observe(...args);
      }
      disconnect() {
        observers.delete(this);
        super.disconnect();
      }
    };
    const add = EventTarget.prototype.addEventListener;
    const remove = EventTarget.prototype.removeEventListener;
    EventTarget.prototype.addEventListener = function (type, listener, options) {
      if (['onWheel', 'onManualCommentClick', 'sync'].includes(listener?.name)) {
        listeners.add(type + ':' + listener.name);
      }
      return add.call(this, type, listener, options);
    };
    EventTarget.prototype.removeEventListener = function (type, listener, options) {
      listeners.delete(type + ':' + listener?.name);
      return remove.call(this, type, listener, options);
    };
    const startTimeout = setTimeout;
    const startInterval = setInterval;
    globalThis.setTimeout = (callback, ms) => {
      // メニューが閉じるまでの待機中に遷移させ、タイマーの取消を確認する。
      const speedWait = ms === 40;
      const id = startTimeout(() => {
        timers.delete(id);
        callback();
      }, speedWait ? 5000 : ms);
      if (speedWait || ['refresh', 'scheduleRefresh', 'retry'].includes(callback.name)) timers.set(id, ms);
      return id;
    };
    globalThis.setInterval = (callback, ms) => {
      const id = startInterval(callback, ms);
      if (callback.name === 'scheduleRefresh') timers.set(id, ms);
      return id;
    };
    const stopTimeout = clearTimeout;
    const stopInterval = clearInterval;
    globalThis.clearTimeout = id => { timers.delete(id); stopTimeout(id); };
    globalThis.clearInterval = id => { timers.delete(id); stopInterval(id); };
    globalThis.watchResources = () => ({
      listeners: [...listeners].sort(),
      timers: [...timers.values()].sort((a, b) => a - b),
      observers: observers.size,
    });
    chrome.storage.onChanged.removeListener = () => { throw new Error('unexpected removal failure'); };
  });
  await spaNavigate(page, watchUrl);
  const group = page.locator('.nvm-speed-buttons');
  await expect(group).toHaveCount(1);
  const resources = () => inContentWorld(() => globalThis.watchResources());
  await group.getByRole('button', { name: '1.25倍速' }).click();
  await expect.poll(async () => (await resources()).timers).toContain(40);
  await expect(page.locator('html')).toHaveAttribute('data-nvm-speed-auto-menu', 'settings');
  const before = await resources();
  expect(before.listeners).toEqual(['click:onManualCommentClick', 'loadedmetadata:sync', 'ratechange:sync', 'wheel:onWheel']);
  expect(before.timers).toEqual(expect.arrayContaining([40, 5000]));
  expect(before.timers).not.toContain(1000);
  expect(before.observers).toBe(3);

  await spaNavigate(page, cleanupUrl);
  await expect(group).toHaveCount(0);
  await expect(page.locator('html[data-nvm-speed-auto-menu], [data-nvm-speed-mask-target]')).toHaveCount(0);
  await expect.poll(resources).toEqual({ listeners: [], timers: [], observers: 0 });
  await spaNavigate(page, cleanupUrl);
  await expect.poll(() => errors.filter(error => error.includes('unexpected removal failure'))).toHaveLength(1);
  expect(uncaught).toEqual([]);
  await spaNavigate(page, secondWatchUrl);
  await expect(group).toHaveCount(1);
});

test('Chromiumで拡張機能を再読み込みした後も旧動画ページを破棄できる', async ({ extension }) => {
  const { context, worker } = extension;
  const page = await context.newPage();
  const errors = [];
  const inContentWorld = await openContentWorld(page, watchUrl, error => errors.push(error));
  const group = page.locator('.nvm-speed-buttons');
  await expect(group).toHaveCount(1);
  expect(await inContentWorld(() => Boolean(chrome.runtime?.id))).toBe(true);
  const extensionsPage = await context.newPage();
  await extensionsPage.goto('chrome://extensions/');
  const developerMode = extensionsPage.locator('extensions-toolbar #devMode');
  if (await developerMode.getAttribute('aria-checked') !== 'true') await developerMode.click();
  await expect(developerMode).toHaveAttribute('aria-checked', 'true');
  const reloaded = context.waitForEvent('serviceworker', { predicate: candidate => candidate.url() === worker.url() });
  await worker.evaluate(() => { setTimeout(() => chrome.runtime.reload(), 100); });
  await expect.poll(() => inContentWorld(() => Boolean(chrome.runtime?.id))).toBe(false);
  await reloaded;
  await spaNavigate(page, cleanupUrl);
  await expect(group).toHaveCount(0);
  expect(errors).toEqual([]);

  await page.goto(watchUrl);
  await expect(group).toHaveCount(1);
  await expect(group.getByRole('button', { name: '1.25倍速' })).toBeEnabled();
});

test('リピートの初期ONとワンクリックによるON/OFFを反映し、設定を描画しない', async ({ extension }) => {
  const page = await extension.context.newPage();
  await page.addInitScript(() => {
    window.repeatPanelFrames = { rendered: 0, visible: 0 };
    function measure() {
      const panel = document.getElementById('panel');
      if (panel?.getClientRects().length) {
        const style = getComputedStyle(panel);
        window.repeatPanelFrames.rendered++;
        if (style.visibility === 'visible' && Number(style.opacity) > 0) window.repeatPanelFrames.visible++;
      }
      requestAnimationFrame(measure);
    }
    requestAnimationFrame(measure);
  });
  await page.goto(repeatUrl);
  const button = page.getByRole('button', { name: 'リピート再生', exact: true });
  await expect(button).toBeEnabled();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await expect(button).toHaveAttribute('title', 'リピート再生: ON');
  await expect(page.locator('.nvm-repeat-button + #comment-visibility')).toHaveCount(1);
  const on = page.locator('input[name="repeat"][value="ON"]');
  const other = page.locator('input[name="next"][value="OFF"]');
  for (const value of [false, true]) {
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', String(value));
    await expect(button).toHaveAttribute('title', 'リピート再生: ' + (value ? 'ON' : 'OFF'));
    await expect(on).toHaveJSProperty('checked', value);
    await expect(other).toHaveJSProperty('checked', true);
    await expect(button).toBeEnabled();
    await expect(page.locator('#panel')).toBeHidden();
  }
  const frames = await page.evaluate(() => window.repeatPanelFrames);
  expect(frames.rendered).toBeGreaterThan(0);
  expect(frames.visible).toBe(0);
});

test('標準メニューの操作でリピート表示が変わり、手動で開いた設定は表示される', async ({ extension }) => {
  const page = await extension.context.newPage();
  await page.goto(repeatUrl);
  const button = page.getByRole('button', { name: 'リピート再生', exact: true });
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await expect(button).toBeEnabled();
  await page.getByRole('button', { name: '設定', exact: true }).click();
  const panel = page.locator('#panel');
  await expect(panel).toBeVisible();
  const repeat = panel.getByRole('radiogroup', { name: 'リピート再生' });
  await repeat.locator('label').filter({ hasText: 'OFF' }).click();
  await expect(button).toHaveAttribute('aria-pressed', 'false');
  await repeat.locator('label').filter({ hasText: 'ON' }).click();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await expect(panel).toHaveAttribute('data-status', 'open');
});

test('標準リピートONでは動画の終了後に先頭へ戻り、OFFでは終了する', async ({ extension }) => {
  const page = await extension.context.newPage();
  await page.goto(repeatUrl);
  const button = page.getByRole('button', { name: 'リピート再生', exact: true });
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await expect(button).toBeEnabled();
  const video = page.locator('video');
  async function playNearEnd() {
    await video.evaluate(async element => {
      delete element.dataset.ended;
      element.currentTime = element.duration - 0.12;
      await element.play();
    });
  }
  await playNearEnd();
  await expect(video).toHaveAttribute('data-ended', 'repeat');
  await expect.poll(() => video.evaluate(element => element.currentTime)).toBeLessThan(1);
  await expect(video).toHaveJSProperty('ended', false);
  await video.evaluate(element => element.pause());
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'false');
  await expect(button).toBeEnabled();
  await playNearEnd();
  await expect(video).toHaveAttribute('data-ended', 'stop');
  await expect(video).toHaveJSProperty('ended', true);
});

test('動画間遷移で旧リピートの操作を破棄し、新しいページで一つだけ表示する', async ({ extension }) => {
  const page = await extension.context.newPage();
  await page.goto(repeatUrl);
  const button = page.locator('.nvm-repeat-button');
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await expect(button).toBeEnabled();
  const old = await button.elementHandle();
  await page.evaluate(() => document.querySelector('.nvm-repeat-button').click());
  await expect(page.locator('html')).toHaveAttribute('data-nvm-repeat-menu', '');
  await spaNavigate(page, origin + '/watch/e2e-repeat-next');
  await expect.poll(() => old.evaluate(element => element.isConnected)).toBe(false);
  await expect(button).toHaveCount(1);
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('html[data-nvm-repeat-menu]')).toHaveCount(0);
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'false');
  await expect(button).toBeEnabled();
  await spaNavigate(page, cleanupUrl);
  await expect(button).toHaveCount(0);
  await expect(page.locator('html[data-nvm-repeat-menu], [data-nvm-repeat-compact], [data-nvm-repeat-overlay]')).toHaveCount(0);
});

test('通常・狭幅・全画面でリピートはコメント表示切替の左隣に並ぶ', async ({ extension }) => {
  const page = await extension.context.newPage();
  await page.setViewportSize({ width: 1200, height: 840 });
  await page.goto(repeatUrl);
  const button = page.locator('.nvm-repeat-button');
  const comment = page.locator('#comment-visibility');
  const row = page.locator('#controls');

  async function expectPlacement() {
    await expect(page.locator('.nvm-repeat-button + #comment-visibility')).toHaveCount(1);
    await comment.scrollIntoViewIfNeeded();
    const [repeatBox, commentBox] = await Promise.all([button.boundingBox(), comment.boundingBox()]);
    expect(commentBox.x - (repeatBox.x + repeatBox.width)).toBe(8);
    expect(repeatBox.y + repeatBox.height / 2).toBeCloseTo(commentBox.y + commentBox.height / 2);
    const overlaps = await button.evaluate(element => {
      const rect = element.getBoundingClientRect();
      return [...element.parentElement.querySelectorAll('button, input')].some(control => {
        if (control === element || !control.getClientRects().length) return false;
        const other = control.getBoundingClientRect();
        return other.left < rect.right && rect.left < other.right &&
          other.top < rect.bottom && rect.top < other.bottom;
      });
    });
    expect(overlaps).toBe(false);
  }

  await expect(button).toBeEnabled();
  await expect(button).toHaveCSS('height', '24px');
  await expectPlacement();
  await comment.click();
  await expect(comment).toHaveAttribute('aria-label', 'コメントを表示する');
  await expectPlacement();

  await page.setViewportSize({ width: 480, height: 760 });
  await expect(row).toHaveAttribute('data-nvm-repeat-compact', '');
  await expectPlacement();
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'false');

  await page.setViewportSize({ width: 1200, height: 840 });
  await expect(row).not.toHaveAttribute('data-nvm-repeat-compact', '');
  await page.getByRole('button', { name: '全画面' }).click();
  await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement))).toBe(true);
  await expectPlacement();
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(() => document.exitFullscreen());
  await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true);
  await expectPlacement();
});

test('コメント表示切替のある操作バーが再生成されてもリピートを一つだけ挿入する', async ({ extension }) => {
  const page = await extension.context.newPage();
  await page.goto(repeatUrl);
  const button = page.locator('.nvm-repeat-button');
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await expect(button).toBeEnabled();

  await page.locator('#controls').evaluate(row => {
    const replacement = row.cloneNode(false);
    for (const child of [...row.children]) {
      if (child.matches('.nvm-speed-buttons, .nvm-repeat-button')) continue;
      replacement.append(child.id === 'comment-visibility' ? child.cloneNode(true) : child);
    }
    row.replaceWith(replacement);
  });
  await expect(page.locator('.nvm-repeat-button + #comment-visibility')).toHaveCount(1);
  await expect(button).toHaveCount(1);
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'false');
});

test('倍速とリピートを続けて押しても、どちらの標準設定操作も完了する', async ({ extension }) => {
  const page = await extension.context.newPage();
  await page.goto(repeatUrl);
  const repeat = page.locator('.nvm-repeat-button');
  const video = page.locator('video');
  await expect(repeat).toHaveAttribute('aria-pressed', 'true');
  await expect(repeat).toBeEnabled();
  await page.evaluate(() => {
    document.querySelector('.nvm-repeat-button').click();
    document.querySelector('.nvm-speed-buttons [aria-label="1.25倍速"]').click();
  });
  await expect(repeat).toHaveAttribute('aria-pressed', 'false');
  await expect(video).toHaveJSProperty('playbackRate', 1.25);
  await expect(page.locator('#panel')).toBeHidden();

  await page.evaluate(() => {
    document.querySelector('.nvm-speed-buttons [aria-label="1倍速"]').click();
    document.querySelector('.nvm-repeat-button').click();
  });
  await expect(video).toHaveJSProperty('playbackRate', 1);
  await expect(repeat).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#panel')).toBeHidden();
});

test('リピート操作後も倍速ボタン、ホイール音量とコメントの自動展開が動作する', async ({ extension }) => {
  const page = await extension.context.newPage();
  await page.goto(repeatUrl);
  const repeat = page.locator('.nvm-repeat-button');
  await expect(repeat).toHaveAttribute('aria-pressed', 'true');
  await expect(repeat).toBeEnabled();
  await repeat.click();
  await expect(repeat).toHaveAttribute('aria-pressed', 'false');
  await expect(repeat).toBeEnabled();
  const faster = page.getByRole('button', { name: '1.25倍速' });
  await faster.click();
  await expect(faster).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('video')).toHaveJSProperty('playbackRate', 1.25);
  await expect(repeat).toHaveAttribute('aria-pressed', 'false');
  await page.locator('video').hover();
  await page.mouse.wheel(0, -100);
  await expect(page.getByRole('slider', { name: 'volume' })).toHaveAttribute('data-last-key', 'ArrowUp');
  await expect(page.locator('#comment-list')).toBeVisible({ timeout: 10000 });
});

test('ダークモードは更新された範囲だけを書き換え、スタイルシートと幅の変化にも追従する', async ({ extension }) => {
  const page = await extension.context.newPage();
  await page.setViewportSize({ width: 900, height: 720 });
  await page.goto(darkUrl);
  const dynamic = page.locator('#dynamic');
  const stable = page.locator('#stable');
  const responsive = page.locator('#responsive');
  await expect(dynamic).toHaveCSS('background-color', 'rgb(48, 48, 48)');
  await expect(stable).toHaveAttribute('data-nvm-dark-surface', 'panel');
  await page.evaluate(() => {
    window.stableMarkerWrites = 0;
    const observer = new MutationObserver(records => { window.stableMarkerWrites += records.length; });
    observer.observe(document.querySelector('#stable'), {
      subtree: true, attributes: true,
      attributeFilter: ['data-nvm-dark-surface', 'data-nvm-dark-text', 'data-nvm-dark-border'],
    });
    const item = document.createElement('span');
    item.id = 'added';
    item.style.backgroundColor = 'white';
    document.querySelector('#dynamic').append(item);
    history.pushState({}, '', '/user/e2e-dark-next');
    dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect(page.locator('#added')).toHaveAttribute('data-nvm-dark-surface', 'panel');
  await page.evaluate(() => {
    const sheet = document.querySelector('#site-style').sheet;
    sheet.insertRule('#dynamic { background: #184099; }', sheet.cssRules.length);
  });
  await expect(dynamic).toHaveCSS('background-color', 'rgb(24, 64, 153)');
  await page.evaluate(() => {
    const sheet = document.querySelector('#site-style').sheet;
    sheet.deleteRule(sheet.cssRules.length - 1);
  });
  await expect(dynamic).toHaveCSS('background-color', 'rgb(48, 48, 48)');
  await page.evaluate(() => {
    const text = document.querySelector('#site-style').firstChild;
    text.data += '\n#dynamic { background: #184099; }';
  });
  await expect(dynamic).toHaveCSS('background-color', 'rgb(24, 64, 153)');
  await page.setViewportSize({ width: 540, height: 720 });
  await expect(responsive).toHaveCSS('background-color', 'rgb(24, 64, 153)');
  await page.setViewportSize({ width: 900, height: 720 });
  await expect(responsive).toHaveCSS('background-color', 'rgb(48, 48, 48)');
  expect(await page.evaluate(() => window.stableMarkerWrites)).toBe(0);
  await expect(page.locator('[data-nvm-dark-reading]')).toHaveCount(0);
});

test('許可されたライブ iframe にダークモードを適用し、ライブサイト直開きは従来の配色を維持する', async ({ extension }) => {
  const page = await extension.context.newPage();
  await page.goto(darkUrl);
  const frame = page.frameLocator('iframe');
  await expect(frame.locator('html')).toHaveAttribute('data-nvm-dark-status', 'user-css');
  await expect(frame.locator('#live-color')).toHaveCSS('background-color', 'rgb(48, 48, 48)');
  await page.goto(liveUrl);
  await expect(page.locator('html[data-nvm-dark]')).toHaveCount(0);
  await expect(page.locator('#live-color')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
});

test('遅延生成されたプレイヤーを検出し、静止時は探索せず、再生成と離脱に追従する', async ({ extension }) => {
  const page = await extension.context.newPage();
  const inWorld = await openContentWorld(page, cleanupRepeatUrl);
  await inWorld(() => {
    const query = Document.prototype.querySelectorAll;
    window.videoLookups = 0;
    Document.prototype.querySelectorAll = function (selector) {
      if (selector === 'video') window.videoLookups++;
      return query.call(this, selector);
    };
  });
  await page.evaluate(() => {
    window.parkedPlayer = document.querySelector('main');
    window.parkedPlayer.remove();
  });
  await spaNavigate(page, repeatUrl);
  const lookups = () => inWorld(() => window.videoLookups);
  await expect.poll(lookups).toBeGreaterThan(0);
  await expect(page.locator('.nvm-speed-buttons, .nvm-repeat-button')).toHaveCount(0);
  await page.evaluate(() => document.body.prepend(window.parkedPlayer));
  const repeat = page.locator('.nvm-repeat-button');
  await expect(repeat).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#comments')).toHaveAttribute('aria-expanded', 'true', { timeout: 10_000 });
  const ready = await lookups();
  await page.evaluate(() => {
    document.body.append(document.createElement('aside'));
  });
  await page.waitForTimeout(2200);
  expect(await lookups()).toBe(ready);

  await page.evaluate(() => {
    const slider = document.querySelector('[aria-label="volume"]');
    const next = slider.cloneNode();
    next.addEventListener('keydown', event => { next.dataset.lastKey = event.key; });
    slider.replaceWith(next);
    const player = document.querySelector('main');
    const replacement = player.cloneNode(false);
    replacement.append(...player.childNodes);
    player.replaceWith(replacement);
  });
  await expect.poll(lookups).toBeGreaterThan(ready);
  await page.locator('video').dispatchEvent('wheel', { deltaY: -10, bubbles: true, cancelable: true });
  await expect(page.locator('[aria-label="volume"]')).toHaveAttribute('data-last-key', 'ArrowUp');
  await expect(page.locator('.nvm-repeat-button + #comment-visibility')).toHaveCount(1);

  await spaNavigate(page, cleanupRepeatUrl);
  await expect(repeat).toHaveCount(0);
  const after = await lookups();
  await page.evaluate(() => document.querySelector('video').remove());
  await page.waitForTimeout(1100);
  expect(await lookups()).toBe(after);
});

test('倍速メニューの閉鎖失敗時は監視範囲を絞り、時間切れ後も開いたままのパネルを保護する', async ({ extension }) => {
  const page = await extension.context.newPage();
  const inWorld = await openContentWorld(page, cleanupRepeatUrl);
  await inWorld(() => {
    const NativeObserver = MutationObserver;
    const states = new Map();
    const watched = new WeakSet();
    globalThis.MutationObserver = class extends NativeObserver {
      constructor(callback) {
        super(callback);
        if (callback.name === 'onMenuMutation') watched.add(this);
      }
      observe(target, options) {
        if (watched.has(this)) {
          const state = states.get(this) || { broad: false, count: 0 };
          state.broad ||= target === document.documentElement && options.subtree;
          state.count++;
          states.set(this, state);
        }
        return super.observe(target, options);
      }
      disconnect() {
        states.delete(this);
        return super.disconnect();
      }
    };
    window.menuObservers = () => [...states.values()];
  });
  await spaNavigate(page, repeatUrl);
  await expect(page.locator('.nvm-repeat-button')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.nvm-repeat-button')).toBeEnabled();
  await page.evaluate(() => {
    document.querySelector('#settings').addEventListener('click', event => {
      if (document.querySelector('#panel').dataset.status === 'open') event.stopImmediatePropagation();
    }, true);
  });
  const resources = () => inWorld(() => window.menuObservers());
  await page.getByRole('button', { name: '1.25倍速' }).click();
  const panel = page.locator('#panel');
  const parked = page.locator('[data-nvm-speed-mask-parked]').first();
  await expect(parked).toBeAttached();
  await expect.poll(resources).toEqual([{ broad: false, count: expect.any(Number) }]);
  await expect(parked).toHaveCSS('opacity', '0');
  await expect.poll(resources).toEqual([]);
  await expect(parked).toHaveCSS('opacity', '0');

  await page.locator('#settings').click();
  await expect(parked).toHaveCount(0);
  await expect(panel).toHaveCSS('opacity', '1');
  expect(await resources()).toEqual([]);
  await spaNavigate(page, cleanupRepeatUrl);
  await expect(page.locator('.nvm-speed-buttons')).toHaveCount(0);
});

test('拡張機能の無効化と有効化をページの再読み込みに反映する', async ({ extension }) => {
  const { context, worker } = extension;
  const page = await context.newPage();
  await page.goto(repeatUrl);
  await expect(page.locator('html')).toHaveAttribute('data-nvm-dark-status', 'user-css');
  const extensions = await context.newPage();
  await extensions.goto('chrome://extensions/');
  await extensions.bringToFront();
  const id = new URL(worker.url()).host;
  const toggle = extensions.locator('extensions-item#' + id).locator('#enableToggle');
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await toggle.press('Space');
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await page.reload();
  await expect(page.locator('html[data-nvm-dark]')).toHaveCount(0);
  await expect(page.locator('.nvm-speed-buttons, .nvm-repeat-button')).toHaveCount(0);
  await extensions.bringToFront();
  await toggle.press('Space');
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-nvm-dark-status', 'user-css');
  await expect(page.locator('.nvm-speed-buttons')).toHaveCount(1);
});
