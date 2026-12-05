const { readFileSync } = require('node:fs');
const path = require('node:path');
const { runInNewContext } = require('node:vm');
const { expect, test } = require('@playwright/test');

const source = readFileSync(path.join(__dirname, '../../speed-settings.js'), 'utf8');

function setup() {
  const listeners = new Set();
  const onChanged = {
    addListener(listener) { listeners.add(listener); },
    removeListener(listener) { listeners.delete(listener); },
  };
  let finishRead;
  const read = new Promise(resolve => { finishRead = resolve; });
  const chrome = { storage: { onChanged, local: { get: () => read } } };
  const settings = runInNewContext(source + '\nNVM_SPEED_SETTINGS', { chrome });
  return { settings, chrome, onChanged, listeners, finishRead };
}

test('設定変更を監視し、解除後は遅延した読み込みや通知を無視する', async () => {
  const { settings, listeners, finishRead } = setup();
  const seen = [];
  const dispose = settings.subscribe(rates => seen.push(rates));
  const [listener] = listeners;
  const change = { playbackVisibleRates: { newValue: [1.5] } };
  listener(change, 'sync');
  listener(change, 'local');
  expect(seen).toEqual([[1.5]]);
  dispose();
  expect(listeners.size).toBe(0);
  finishRead({ playbackVisibleRates: [2] });
  await Promise.resolve();
  listener(change, 'local'); // 解除前にキューへ入った通知を模擬する。
  expect(seen).toEqual([[1.5]]);
});

test('storage が消えても登録時のイベントから一度だけ解除する', () => {
  const { settings, chrome, onChanged, listeners } = setup();
  const remove = onChanged.removeListener;
  let calls = 0;
  onChanged.removeListener = listener => {
    calls++;
    remove(listener);
  };
  const dispose = settings.subscribe(() => {});
  chrome.storage = undefined;
  dispose();
  dispose();
  expect(calls).toBe(1);
  expect(listeners.size).toBe(0);
  expect(() => settings.subscribe(() => {})()).not.toThrow();
});

test('無効化例外は処理するが、解除時の予期しない例外は呼び出し元に伝える', () => {
  const { settings, onChanged } = setup();
  let calls = 0;
  onChanged.removeListener = () => {
    calls++;
    throw new Error('Extension context invalidated.');
  };
  const dispose = settings.subscribe(() => {});
  expect(dispose).not.toThrow();
  expect(dispose).not.toThrow();
  expect(calls).toBe(1);

  onChanged.addListener = () => { throw new Error('Extension context invalidated.'); };
  expect(() => settings.subscribe(() => {})()).not.toThrow();

  const other = setup();
  other.onChanged.removeListener = () => { throw new Error('unexpected removal failure'); };
  const disposeOther = other.settings.subscribe(() => {});
  expect(disposeOther).toThrow('unexpected removal failure');
  expect(disposeOther).not.toThrow();
});
