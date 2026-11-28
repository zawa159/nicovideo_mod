/** 倍速ボタンの表示設定。ポップアップと動画ページで共有する。 */
const NVM_SPEED_SETTINGS = (() => {
    'use strict';
    const key = 'playbackVisibleRates';
    const rates = Object.freeze([1, 1.25, 1.5, 2]);
    const defaults = Object.freeze([1, 1.25]);
    // 未設定・不正な値は初期設定に戻す。空配列は全非表示として保持する。
    const normalize = value => rates.filter(rate => (Array.isArray(value) ? value : defaults).includes(rate));
    async function save(value) {
        await chrome.storage.local.set({ [key]: normalize(value) });
    }
    function subscribe(onChange, onError = console.warn) {
        let active = true;
        let revision = 0;
        function changed(changes, area) {
            if (!active || area !== 'local' || !Object.hasOwn(changes, key)) return;
            revision++;
            onChange(normalize(changes[key].newValue));
        }
        chrome.storage.onChanged.addListener(changed);
        // 読み込み中に変更された場合は、より新しい変更通知を優先する。
        chrome.storage.local.get(key).then(result => {
            if (active && revision === 0) onChange(normalize(result[key]));
        }).catch(error => { if (active && revision === 0) onError(error); });
        return () => {
            active = false;
            chrome.storage.onChanged.removeListener(changed);
        };
    }
    return Object.freeze({ rates, defaults, save, subscribe });
})();
