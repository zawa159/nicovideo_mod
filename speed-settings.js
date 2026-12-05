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
    const isContextInvalidated = error => /^Extension context invalidated\.?$/.test(error?.message);

    function subscribe(onChange, onError = console.warn) {
        let active = true;
        let revision = 0;
        function changed(changes, area) {
            if (!active || area !== 'local' || !Object.hasOwn(changes, key)) return;
            revision++;
            onChange(normalize(changes[key].newValue));
        }
        let storage, changeEvent;
        try {
            storage = globalThis.chrome?.storage;
            changeEvent = storage?.onChanged;
            if (!changeEvent) return () => {};
            changeEvent.addListener(changed);
        } catch (error) {
            if (!isContextInvalidated(error)) throw error;
            return () => {};
        }
        // 読み込み中に変更された場合は、より新しい変更通知を優先する。
        async function readInitial() {
            try {
                const result = await storage.local.get(key);
                if (active && revision === 0) onChange(normalize(result[key]));
            } catch (error) {
                if (active && revision === 0 && !isContextInvalidated(error)) onError(error);
            }
        }
        readInitial();
        return () => {
            if (!active) return;
            active = false;
            // 破棄時の名前空間の状態にかかわらず、登録したイベントから解除する。
            try {
                changeEvent.removeListener(changed);
            } catch (error) {
                if (!isContextInvalidated(error)) throw error;
            }
        };
    }
    return Object.freeze({ rates, defaults, save, subscribe });
})();
