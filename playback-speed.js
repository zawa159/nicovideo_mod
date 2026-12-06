/** 再生ボタンを起点に、操作バーの横並びの列と挿入位置を取得する。 */
function findNicovideoPlayerControlPlacement({ container, slider }, { isVisible, canClick }) {
    const controls = 'button, [role="button"]';
    const label = element => (element.getAttribute('aria-label') || element.getAttribute('title') || element.textContent || '').trim();
    const isNative = element => !element.closest('.nvm-speed-buttons, .nvm-repeat-button');
    const playing = /^(?:動画を)?(?:再生|一時停止|停止)(?:する|ボタン)?$|^(?:play|pause)(?: video)?$/i;
    const settings = /^(?:プレイヤー|動画)?\s*設定(?:を(?:開く|閉じる|開閉する)|メニュー)?$|^(?:player )?settings(?: menu)?$/i;
    const buttons = root => [...root.querySelectorAll(controls)].filter(isNative);

    function horizontal(row) {
        const style = getComputedStyle(row);
        return /^(?:inline-)?flex$/.test(style.display) && style.flexDirection === 'row' &&
            !row.closest(controls);
    }

    for (const play of buttons(container).filter(element => playing.test(label(element)) && isVisible(element))) {
        // 再生ボタンのある横並びの操作列に挿入。動画中央の再生ボタンは対象外。
        for (let anchor = play, row = play.parentElement; row && row !== container; anchor = row, row = row.parentElement) {
            if (!horizontal(row)) continue;
            if (buttons(row).some(element => !anchor.contains(element) && isVisible(element)) ||
                (row.contains(slider) && !anchor.contains(slider))) return { row, anchor };
        }
    }

    // 再生ボタンのラベルが異なる場合は音量／設定を含む操作列の左端。
    for (let row = slider.parentElement; row && row !== container; row = row.parentElement) {
        if (!horizontal(row)) continue;
        const candidates = buttons(row);
        if (candidates.filter(isVisible).length >= 2 &&
            candidates.some(element => settings.test(label(element)) && canClick(element))) return { row, anchor: null };
    }
    return null;
}

/** 動画の標準再生速度メニューを操作するショートカットボタン。 */
let nvmSpeedMaskCssPromise;
function initNicovideoPlaybackSpeed(config, helpers) {
    'use strict';
    const { isVisible, canClick, isCurrentPage, runCleanup } = helpers;
    const rates = NVM_SPEED_SETTINGS.rates;
    let visibleRates = NVM_SPEED_SETTINGS.defaults;
    const group = document.createElement('div');
    group.className = 'nvm-speed-buttons';
    group.setAttribute('data-nvm-dark-ignore', '');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', '倍速ショートカット');
    const buttons = new Map();
    const PANEL = '[data-nvpc-scope="watch-floating-panel"][data-nvpc-part="floating"]';
    const RATE = /再生速度|playback (?:speed|rate)/i;
    const SETTINGS = /^(?:プレイヤー|動画)?\s*設定(?:を(?:開く|閉じる|開閉する)|メニュー)?$|^(?:player )?settings(?: menu)?$/i;
    const CONTROLS = 'button, [role="button"]';
    let player = null, video = null, disposed = false, busy = false, generation = 0;
    let feedbackTimer = null;
    let onIdle = null;
    let activeMenuMask = null;
    // 操作完了後も退場中のメニューだけを隠す。次の操作を待たせない。
    let parkedMenuMask = null;
    const LIST = '[role="listbox"], [data-scope="select"][data-part="content"]';
    const MASK = 'data-nvm-speed-auto-menu';
    const TARGET_MASK = 'data-nvm-speed-mask-target';
    function prepareMaskCss() {
        if (!nvmSpeedMaskCssPromise) {
            nvmSpeedMaskCssPromise = Promise.resolve().then(() => chrome.runtime.sendMessage({ type: 'nvm-speed-mask-css' })).then(result => {
                if (!result?.ok) throw new Error(result?.error || 'CSS injection failed');
                return true;
            }).catch(error => {
                console.warn('[Nicovideo_mod] speed mask USER CSS:', error.message);
                nvmSpeedMaskCssPromise = null;
                return false;
            });
        }
        return nvmSpeedMaskCssPromise;
    }
    // 事前に USER CSS を挿入してクリック時の描画に間に合わせる。
    prepareMaskCss();
    const label = el => (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || '').trim();
    const native = el => !el.closest('.nvm-speed-buttons, .nvm-repeat-button');
    const find = (root, selector, test = () => true) => [...root.querySelectorAll(selector)].find(el => native(el) && test(el));
    const settingsButton = root => find(root, 'button[data-watch-floating-panel="trigger"]', el => SETTINGS.test(label(el)) && canClick(el)) || find(root, CONTROLS, el => SETTINGS.test(label(el)) && canClick(el));
    function visiblePanel() {
        return [...document.querySelectorAll(PANEL)].find(el => isVisible(el) && find(el, CONTROLS + ', select, [role="combobox"]', el => RATE.test(label(el)))) || null;
    }
    // aria-expanded があれば、閉じるアニメーション中の DOM より優先する。
    function expandedState(el) {
        if (!el?.isConnected) return null;
        const aria = el.getAttribute('aria-expanded');
        if (aria === 'true' || aria === 'false') return aria === 'true';
        const state = el.getAttribute('data-state');
        if (state === 'open' || state === 'closed') return state === 'open';
        return null;
    }
    function rateTrigger(root) {
        return find(root, CONTROLS + ', [role="combobox"]', el => RATE.test(label(el)) && canClick(el));
    }
    function parseRate(value) {
        const m = String(value || '').trim().replace(/\s+/g, '').match(/^(?:[x×])?(\d+(?:\.\d+)?)(?:[x×]|倍速|倍)?$/i);
        return m ? Number(m[1]) : NaN;
    }
    function optionRate(el) {
        for (const value of [el.getAttribute('data-value'), el.getAttribute('value'), el.getAttribute('aria-label'), el.textContent]) {
            const rate = parseRate(value);
            if (Number.isFinite(rate)) return rate;
        }
        return NaN;
    }
    function allowed(el) {
        return canClick(el) && !el.closest('[data-disabled]:not([data-disabled="false"]), [aria-disabled="true"], [disabled]');
    }
    function setStatus(status, message = '') {
        group.dataset.status = status;
        group.title = message;
        for (const [rate, button] of buttons) button.title = message || `${rate}倍速`;
        if (feedbackTimer !== null) clearTimeout(feedbackTimer);
        if (message && !disposed) {
            feedbackTimer = setTimeout(() => { group.title = ''; group.dataset.status = 'ready'; for (const [rate, button] of buttons) button.title = `${rate}倍速`; }, 3500);
        }
    }
    function sync() {
        for (const [rate, button] of buttons) {
            const value = String(!!video && Math.abs(video.playbackRate - rate) < 0.001);
            if (button.getAttribute('aria-pressed') !== value) button.setAttribute('aria-pressed', value);
            if (button.disabled !== busy) button.disabled = busy;
        }
    }
    for (const rate of rates) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = `${rate}x`;
        button.title = `${rate}倍速`;
        button.setAttribute('aria-label', `${rate}倍速`);
        button.setAttribute('aria-pressed', 'false');
        button.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); changeRate(rate); });
        // プレイヤー側のクリック／キーショートカットへの伝播を抑制する。
        for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'dblclick', 'keydown', 'keyup']) {
            button.addEventListener(type, event => event.stopPropagation());
        }
        group.append(button);
        buttons.set(rate, button);
    }
    function setVisibleRates(nextRates) {
        if (disposed) return;
        visibleRates = nextRates;
        for (const [rate, button] of buttons) {
            button.hidden = !visibleRates.includes(rate);
        }
        if (player) update(player);
    }
    // 初期表示と設定変更の両方に同じ処理を使う。
    setVisibleRates(visibleRates);
    const unsubscribeSettings = NVM_SPEED_SETTINGS.subscribe(setVisibleRates, error => {
        console.warn('[Nicovideo_mod] speed settings:', error);
    });
    function update(next) {
        if (disposed) return;
        if (next?.video !== video || next?.container !== player?.container) {
            generation++;
            activeMenuMask?.release();
            parkedMenuMask?.release();
            finishSleep?.();
            video?.removeEventListener('ratechange', sync);
            video?.removeEventListener('loadedmetadata', sync);
            video = next?.video || null;
            player = next;
            video?.addEventListener('ratechange', sync);
            video?.addEventListener('loadedmetadata', sync);
            sync();
        } else { player = next; }
        if (!player || !video || !visibleRates.length) { group.remove(); return; }
        if (group.isConnected && player.container.contains(group) && isVisible(group)) { sync(); return; }
        const placement = findNicovideoPlayerControlPlacement(player, helpers);
        if (!placement) return;
        const { row, anchor } = placement;
        if (group.parentElement !== row || (anchor && anchor.nextElementSibling !== group)) {
            if (anchor) anchor.after(group); else row.prepend(group);
        }
        sync();
    }
    let finishSleep = null;
    const sleep = ms => new Promise(resolve => {
        const timer = setTimeout(finish, ms);
        function finish() {
            finishSleep = null;
            resolve();
        }
        finishSleep = () => {
            clearTimeout(timer);
            finish();
        };
    });
    async function waitFor(fn, valid, timeout = 650) {
        const until = performance.now() + timeout;
        do {
            if (!valid()) return null;
            const result = fn();
            if (result) return result;
            await sleep(40);
        } while (performance.now() < until);
        return null;
    }
    // 自動操作で新たに開いたメニューだけを透明にする。
    // 既知のパネルに加え、速度設定項目から新規ポップアップの外枠まで追跡する。
    function startMenuMask(root, settings, hideSettings) {
        const html = document.documentElement;
        const previousLists = new Set([...document.querySelectorAll(LIST)].filter(isVisible));
        const previousControls = [...document.querySelectorAll(CONTROLS + ', select, [role="combobox"], [role="slider"], input, a[href]')].filter(isVisible);
        const marked = new Set();
        const panels = new Set(), lists = new Set();
        let trigger = null, released = false, frame = 0, parked = false, poll = 0;
        let manualGear = null;
        function safe(el) {
            return el && el !== document.body && el !== html && el !== root &&
                !el.contains(root) && !el.contains(group) && !el.contains(video) &&
                !(settings && el.contains(settings));
        }
        function mark(el) {
            if (!safe(el) || marked.has(el)) return;
            el.setAttribute(TARGET_MASK, '');
            marked.add(el);
        }
        function markLayer(el, isList = false) {
            if (!el || (isList && previousLists.has(el))) return;
            if (isList) lists.add(el);
            let outer = null;
            // 既に表示されていた操作部品を含む祖先まで広げない。
            for (let node = el; safe(node); node = node.parentElement) {
                if (previousControls.some(old => node.contains(old))) break;
                outer = node;
            }
            if (outer) mark(outer);
            else if (isList) mark(el);
        }
        function refresh() {
            if (released || parked) return;
            if (hideSettings) {
                for (const panel of document.querySelectorAll(PANEL)) {
                    if (isVisible(panel)) { panels.add(panel); markLayer(panel); }
                }
                // クラス名が変わっても、出現した再生速度項目から外枠を特定する。
                for (const el of document.querySelectorAll(CONTROLS + ', select, [role="combobox"]')) {
                    if (!previousControls.includes(el) && native(el) && RATE.test(label(el)) && isVisible(el)) { panels.add(el); markLayer(el); }
                }
            }
            if (!trigger) return;
            const linked = trigger.getAttribute('aria-controls');
            if (linked) markLayer(document.getElementById(linked), true);
            // 関連 ID がないポータルも数値の選択肢がある場合だけ対象にする。
            const candidates = [...document.querySelectorAll(LIST)].filter(list =>
                !previousLists.has(list) && isVisible(list) &&
                [...list.querySelectorAll('[role="option"], [data-part="item"], [role="menuitemradio"]')]
                    .some(option => Number.isFinite(optionRate(option))));
            if (candidates.length === 1) markLayer(candidates[0], true);
        }
        // 外枠は描画保護だけに使う。開閉確認は実際のパネル／速度リストで行う。
        const present = el => isVisible(el) && !el.closest('[hidden]');
        const livePanels = () => [...panels].filter(present);
        const liveLists = () => [...lists].filter(present);
        function tick() {
            frame = 0;
            if (parked) {
                if (!livePanels().length && !liveLists().length) mask.release();
            } else refresh();
        }
        function onMenuMutation(records) {
            // ポータルが後から挿入された場合も最初の描画より前にマークする。
            if (!parked && !released && records.some(record => record.type === 'childList' &&
                [...record.addedNodes].some(node => node.nodeType === 1 &&
                    (node.matches(PANEL + ', ' + LIST) || node.querySelector(PANEL + ', ' + LIST))))) refresh();
            if (!frame && !released) frame = requestAnimationFrame(tick);
        }
        const observer = new MutationObserver(onMenuMutation);
        const attributes = ['aria-controls', 'aria-expanded', 'aria-hidden', 'data-state', 'data-status', 'hidden', 'class', 'style'];

        function observeOpening() {
            observer.observe(html, { childList: true, subtree: true, attributes: true, attributeFilter: attributes });
        }

        function stopObserving() {
            observer.disconnect();
            if (frame) cancelAnimationFrame(frame);
            frame = 0;
            if (poll) clearInterval(poll);
            poll = 0;
        }

        function observeClosing(elements) {
            stopObserving();
            const ancestors = new Set();
            for (const target of elements) {
                for (let node = target; node && !ancestors.has(node); node = node.parentElement) ancestors.add(node);
            }
            // 各パネルと祖先の表示変更・切断だけを追う。祖先の別枝は監視しない。
            for (const node of ancestors) {
                observer.observe(node, { childList: true, attributes: true, attributeFilter: attributes });
            }
        }
        function onManualGear(event) {
            if (!parked || !event.isTrusted || !manualGear || !manualGear.contains(event.target)) return;
            // 閉じ損ねたパネルは手動クリック時にそのまま表示する。
            // 開いている歯車をもう一度押して逆に閉じないようにする。
            const alreadyOpen = expandedState(manualGear) !== false && livePanels().length > 0;
            mask.release();
            if (alreadyOpen) { event.preventDefault(); event.stopImmediatePropagation(); }
        }
        html.setAttribute(MASK, hideSettings ? 'settings' : 'list');
        observeOpening();
        const mask = {
            track(next) { trigger = next; refresh(); },
            settingsVisible() { refresh(); return livePanels().length > 0; },
            listVisible() { refresh(); return liveLists().length > 0; },
            details() {
                return { panels: livePanels().length, lists: liveLists().length,
                    masked: [...marked].filter(present).length };
            },
            closed() {
                refresh();
                return !livePanels().length && !liveLists().length;
            },
            // 非同期の退場を待つために busy を維持しない。実体が消えるまでは
            // 対象だけ透明かつクリック透過にし、手動の歯車操作はいつでも復帰可能。
            park(gear) {
                refresh();
                if (mask.closed()) { mask.release(); return; }
                const pending = [...livePanels(), ...liveLists()];
                for (const el of pending) mark(el);
                for (const el of [...marked]) {
                    if (!pending.some(node => el.contains(node))) {
                        el.removeAttribute(TARGET_MASK); marked.delete(el);
                    } else el.setAttribute('data-nvm-speed-mask-parked', '');
                }
                parked = true;
                manualGear = gear;
                html.removeAttribute(MASK);
                parkedMenuMask = mask;
                if (activeMenuMask === mask) activeMenuMask = null;
                document.addEventListener('click', onManualGear, true);
                observeClosing(pending);
                // CSSだけで退場する場合にも対応。閉じ損ねたときは保護を維持して監視を終える。
                const until = performance.now() + 2000;
                poll = setInterval(() => {
                    if (!livePanels().length && !liveLists().length) mask.release();
                    else if (performance.now() >= until) stopObserving();
                }, 100);
            },
            resume() {
                if (!parked || released) return false;
                parked = false;
                stopObserving();
                observeOpening();
                document.removeEventListener('click', onManualGear, true);
                for (const el of marked) el.removeAttribute('data-nvm-speed-mask-parked');
                html.setAttribute(MASK, hideSettings ? 'settings' : 'list');
                parkedMenuMask = null;
                activeMenuMask = mask;
                return true;
            },
            release() {
                if (released) return;
                released = true;
                stopObserving();
                document.removeEventListener('click', onManualGear, true);
                html.removeAttribute(MASK);
                for (const el of marked) {
                    el.removeAttribute(TARGET_MASK);
                    el.removeAttribute('data-nvm-speed-mask-parked');
                }
                if (activeMenuMask === mask) activeMenuMask = null;
                if (parkedMenuMask === mask) parkedMenuMask = null;
            }
        };
        activeMenuMask = mask;
        return mask;
    }
    async function changeRate(rate) {
        if (busy || disposed || !video || !player || !isCurrentPage()) return;
        if (Math.abs(video.playbackRate - rate) < 0.001) { sync(); return; }
        busy = true; sync();
        const token = generation, target = video, root = player.container;
        const valid = () => !disposed && token === generation && isCurrentPage() && target.isConnected;
        let settings = null, openedSettings = false, openedTrigger = null, mask = null;
        const started = performance.now(), trace = [];
        const record = (step) => trace.push({ step, ms: Math.round(performance.now() - started),
            gear: expandedState(settings), speed: expandedState(openedTrigger), ...(mask?.details() || {}) });
        let result = 'failed', message = '標準の再生速度メニューを操作できませんでした。';
        try {
            const repeatPending = helpers.waitForRepeat();
            if (repeatPending) await repeatPending;
            if (!valid()) return;
            await prepareMaskCss();
            if (!valid()) return;
            // 直前の自動操作で閉じ損ねたパネルは再利用する。退場中なら一旦閉鎖を待つ。
            if (parkedMenuMask) {
                const old = parkedMenuMask;
                const gear = settingsButton(root);
                if (expandedState(gear) === false) {
                    await waitFor(() => old.closed(), valid, 240);
                }
                if (!valid()) return;
                if (old.closed()) old.release();
                else if (old.resume()) {
                    mask = old;
                    settings = gear;
                    openedSettings = true;
                }
            }
            let panel = visiblePanel();
            let trigger = panel ? rateTrigger(panel) : rateTrigger(root);
            if (!trigger && !panel) {
                settings = settingsButton(root);
                if (!settings) return;
                // 開く前に指定することで最初のフレームから非表示にする。
                if (!mask) mask = startMenuMask(root, settings, true);
                openedSettings = true;
                settings.click();
                record('open-settings');
                panel = await waitFor(() => visiblePanel() || (rateTrigger(root) ? root : null), valid);
                if (!panel) return;
                trigger = rateTrigger(panel);
            }
            if (!valid()) return;
            // 通常の select が実際に表示されている場合だけ標準の change を送る。
            const select = find(panel || root, 'select', el => isVisible(el) && (RATE.test(label(el)) || el === trigger) && !el.disabled);
            if (select) {
                const opt = [...select.options].find(el => optionRate(el) === rate && !el.disabled && !el.closest('optgroup[disabled]'));
                if (!opt) { result = 'unavailable'; message = 'この速度は標準メニューで選択できません。'; return; }
                select.value = opt.value;
                select.dispatchEvent(new Event('input', { bubbles: true }));
                select.dispatchEvent(new Event('change', { bubbles: true }));
            } else {
                if (!trigger) return;
                const scope = trigger.closest('[data-scope="select"]');
                const getOptions = () => {
                    const linked = trigger.getAttribute('aria-controls');
                    const list = linked && document.getElementById(linked);
                    const local = [list, scope, panel].filter(Boolean);
                    const candidates = local.flatMap(el => [...el.querySelectorAll('[role="option"], [data-scope="select"][data-part="item"], [role="menuitemradio"]')]);
                    // Ark UI 等のポータル表示に対応。速度の数値を持つ表示中の選択肢に限定。
                    if (!candidates.some(el => isVisible(el) && Number.isFinite(optionRate(el)))) {
                        const lists = [...document.querySelectorAll('[role="listbox"], [data-scope="select"][data-part="content"]')].filter(isVisible);
                        if (lists.length === 1) candidates.push(...lists[0].querySelectorAll('[role="option"], [data-part="item"]'));
                    }
                    const visible = [...new Set(candidates)].filter(el => isVisible(el) && Number.isFinite(optionRate(el)));
                    return visible.length ? visible : null;
                };
                let options = getOptions();
                if (!options) {
                    if (!mask) mask = startMenuMask(root, settings, false);
                    mask.track(trigger);
                    trigger.click(); openedTrigger = trigger;
                    mask.track(trigger);
                    record('open-speed');
                    options = await waitFor(getOptions, valid);
                }
                if (!options || !valid()) return;
                const opt = options.find(el => optionRate(el) === rate && allowed(el));
                if (!opt) { result = 'unavailable'; message = 'この速度は標準メニューで選択できません。'; return; }
                opt.click();
                record('select-rate');
            }
            const applied = await waitFor(() => Math.abs(target.playbackRate - rate) < 0.001, valid, 900);
            if (applied) { result = 'ready'; message = ''; }
            else message = '標準メニューを操作しましたが、再生速度の変更を確認できませんでした。';
        } catch (error) {
            console.warn('[Nicovideo_mod] playback speed:', error);
        } finally {
            try {
                // 自分で開いたパネルだけ閉じる。ページ切替後には旧DOMを操作しない。
                if (valid()) {
                    const listOpen = () => expandedState(openedTrigger) ?? !!mask?.listVisible();
                    const settingsOpen = () => expandedState(settings) ?? !!mask?.settingsVisible();
                    record('before-close');
                    // 選択による自動閉鎖を React 等が反映できるよう、一度だけ短く譲る。
                    if (mask && ((openedSettings && settingsOpen()) || (openedTrigger && listOpen()))) {
                        await sleep(40);
                    }
                    if (valid() && openedTrigger && listOpen() && canClick(openedTrigger)) {
                        openedTrigger.click();
                        record('close-speed');
                    }
                    if (valid() && openedSettings && settingsOpen() && canClick(settings)) {
                        settings.click();
                        record('close-settings');
                    }
                    // 閉じる操作を連打しない。クリックだけでは outside-dismiss が
                    // 発火しない実装に対して、動画を対象にしないイベントを送る。
                    const needsDismiss = () => (openedSettings && settingsOpen()) || (openedTrigger && listOpen());
                    if (mask && valid() && needsDismiss()) {
                        await sleep(40);
                        if (valid() && needsDismiss()) {
                            const rect = group.getBoundingClientRect();
                            const point = { bubbles: true, composed: true, cancelable: true, button: 0,
                                clientX: rect.x + rect.width / 2, clientY: rect.y + rect.height / 2 };
                            // group 自体はプレイヤー内。body を対象とし、再生／停止を誤操作しない。
                            const outside = document.body;
                            outside.dispatchEvent(new PointerEvent('pointerdown', { ...point, pointerId: 1, pointerType: 'mouse', isPrimary: true, buttons: 1 }));
                            outside.dispatchEvent(new MouseEvent('mousedown', { ...point, buttons: 1 }));
                            outside.dispatchEvent(new PointerEvent('pointerup', { ...point, pointerId: 1, pointerType: 'mouse', isPrimary: true, buttons: 0 }));
                            outside.dispatchEvent(new MouseEvent('mouseup', point));
                            outside.dispatchEvent(new MouseEvent('click', point));
                            record('outside-dismiss');
                        }
                    }
                    // 退場完了待ちで操作ボタンを無効にしない。残っていても表示を戻さない。
                    if (mask && valid() && !mask.closed()) {
                        record('close-pending');
                        mask.park(settings || settingsButton(root));
                    }
                    if (valid()) {
                        record('finish');
                        document.documentElement.dataset.nvmSpeedDebug = JSON.stringify({ rate, result, trace });
                        if (trace.some(x => x.step === 'close-pending')) {
                            console.debug('[Nicovideo_mod] 標準メニューの退場を監視中', trace);
                        }
                        setStatus(result, message);
                        if (message) console.info('[Nicovideo_mod] ' + message, rate);
                    }
                }
            } catch (error) {
                console.warn('[Nicovideo_mod] playback speed cleanup:', error);
            } finally {
                if (mask && parkedMenuMask !== mask) mask.release();
                busy = false;
                const notifyIdle = onIdle;
                onIdle = null;
                notifyIdle?.();
                if (!disposed) sync();
            }
        }
    }
    return { update,
        isBusy: () => busy,
        whenIdle: () => busy ? new Promise(resolve => { onIdle = resolve; }) : null,
        dispose() {
        if (disposed) return;
        disposed = true;
        generation++;
        runCleanup(
            () => activeMenuMask?.release(),
            () => parkedMenuMask?.release(),
            () => unsubscribeSettings(),
            () => finishSleep?.(),
            () => clearTimeout(feedbackTimer),
            () => video?.removeEventListener('ratechange', sync),
            () => video?.removeEventListener('loadedmetadata', sync),
            () => group.remove()
        );
    } };
}
