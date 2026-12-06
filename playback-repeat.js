/** 標準の動画プレーヤー設定と連動するリピート再生ボタン。 */
function initNicovideoPlaybackRepeat(helpers) {
    'use strict';

    const { isCurrentPage, runCleanup, isVisible, canClick } = helpers;
    const panelSelector = '[data-nvpc-scope="watch-floating-panel"][data-nvpc-part="floating"][aria-label="動画プレーヤー設定"]';
    const gearSelector = 'button[data-watch-floating-panel="trigger"][aria-label="設定"]';
    const closeSelector = 'button[data-nvpc-scope="watch-floating-panel"][data-nvpc-part="close"]';
    const menuMask = 'data-nvm-repeat-menu';
    const commentSelector = 'button[aria-label="コメントを表示する"], button[aria-label="コメントを非表示にする"]';
    const compactRow = 'data-nvm-repeat-compact';
    const overlayMarker = 'data-nvm-repeat-overlay';
    const html = document.documentElement;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'nvm-repeat-button';
    button.setAttribute('aria-label', 'リピート再生');
    button.setAttribute('data-nvm-dark-ignore', '');

    const ns = 'http://www.w3.org/2000/svg';
    const icon = document.createElementNS(ns, 'svg');
    icon.setAttribute('viewBox', '0 0 24 24');
    icon.setAttribute('aria-hidden', 'true');
    const arrows = document.createElementNS(ns, 'path');
    arrows.setAttribute('d', 'M17 2l4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3');
    icon.append(arrows);
    button.append(icon);

    let player = null;
    let row = null;
    let observedChildren = [];
    let panel = null;
    let state = null;
    let initialized = false;
    let operation = null;
    let operationTimer = null;
    let layoutFrame = null;
    const events = new AbortController();
    const panelObserver = new MutationObserver(refreshPanel);
    const resizeObserver = new ResizeObserver(scheduleLayout);

    function syncButton(value) {
        state = value;
        if (state === null) button.removeAttribute('aria-pressed');
        else if (button.getAttribute('aria-pressed') !== String(state)) button.setAttribute('aria-pressed', String(state));
        const label = 'リピート再生: ' + (state === null ? '確認中' : state ? 'ON' : 'OFF');
        if (button.title !== label) button.title = label;
    }
    syncButton(null);

    function getChoices() {
        if (!panel || panel.hidden || panel.dataset.status !== 'open') return null;
        for (const group of panel.querySelectorAll('[role="radiogroup"][data-scope="segment-group"]')) {
            const heading = group.previousElementSibling;
            if (heading?.textContent.trim() !== 'リピート再生') continue;
            const on = group.querySelector('label > input[type="radio"][value="ON"]');
            const off = group.querySelector('label > input[type="radio"][value="OFF"]');
            if (on && off && on.checked !== off.checked) return { on, off };
        }
        return null;
    }

    function observePanel() {
        const next = document.querySelector(panelSelector);
        if (next === panel) return;
        panelObserver.disconnect();
        panel = next;
        if (panel) panelObserver.observe(panel, {
            childList: true, subtree: true, attributes: true,
            attributeFilter: ['checked', 'data-state', 'data-status', 'hidden']
        });
    }

    function finishOperation() {
        if (operationTimer !== null) clearTimeout(operationTimer);
        operationTimer = null;
        if (operation?.owned) html.removeAttribute(menuMask);
        const notifyIdle = operation?.onIdle;
        operation = null;
        button.disabled = false;
        notifyIdle?.();
    }

    function closeOwnedPanel() {
        if (!operation?.owned) { finishOperation(); return; }
        operation.phase = 'closing';
        panel?.querySelector(closeSelector)?.click();
    }

    function refreshPanel() {
        if (!player || !isCurrentPage()) return;
        observePanel();
        if (operation?.phase === 'closing') {
            if (!panel || panel.hidden || panel.dataset.status === 'initial') finishOperation();
            return;
        }
        if (operation?.phase === 'waiting-for-close') {
            if (!panel || panel.hidden || panel.dataset.status === 'initial') openOwnedPanel();
            return;
        }
        const choices = getChoices();
        if (!choices) return;
        syncButton(choices.on.checked);
        if (!operation) return;
        if (operation.phase === 'applying') {
            if (state === operation.desired) closeOwnedPanel();
            return;
        }
        if (!operation.toggle) { closeOwnedPanel(); return; }
        const input = state ? choices.off : choices.on;
        const label = input.parentElement;
        if (input.disabled || label.matches('[data-disabled]:not([data-disabled="false"]), [aria-disabled="true"]')) {
            closeOwnedPanel();
            return;
        }
        operation.phase = 'applying';
        operation.desired = !state;
        label.click();
        // checked プロパティだけが更新される実装にも対応する。
        queueMicrotask(refreshPanel);
    }

    function openOwnedPanel() {
        if (!canClick(operation.gear)) { finishOperation(); return; }
        operation.owned = true;
        operation.phase = 'reading';
        // 挿入される最初のフレームから設定パネルを隠す。
        html.setAttribute(menuMask, '');
        operation.gear.click();
        refreshPanel();
    }

    function start(toggle) {
        if (!player || !isCurrentPage() || operation || helpers.isSpeedBusy()) return false;
        const gear = player.container.querySelector(gearSelector);
        if (!canClick(gear)) return false;
        observePanel();
        operation = { toggle, gear, owned: false, phase: 'reading', desired: null };
        button.disabled = true;
        operationTimer = setTimeout(() => {
            if (operation?.owned && operation.phase !== 'closing') closeOwnedPanel();
            finishOperation();
        }, 8000);
        if (panel && !panel.hidden && panel.dataset.status === 'open') {
            if (panel.closest('[data-nvm-speed-mask-parked]')) {
                operation.owned = true;
                html.setAttribute(menuMask, '');
            }
            refreshPanel();
        } else if (panel && panel.dataset.status === 'close') {
            operation.phase = 'waiting-for-close';
        } else openOwnedPanel();
        return true;
    }

    function onNativeChange(event) {
        if (event.target instanceof HTMLInputElement && event.target.closest(panelSelector)) {
            queueMicrotask(refreshPanel);
        }
    }
    document.addEventListener('change', onNativeChange, { signal: events.signal });

    // 隠したパネルが開いている間にユーザーが歯車を押した場合は、そのパネルを手動操作に引き渡す。
    document.addEventListener('click', event => {
        if (!event.isTrusted || !operation?.owned || !operation.gear.contains(event.target)) return;
        if (operation.phase === 'closing') return;
        if (panel?.dataset.status === 'open') {
            event.preventDefault();
            event.stopImmediatePropagation();
        }
        finishOperation();
    }, { capture: true, signal: events.signal });

    button.addEventListener('click', async event => {
        event.preventDefault();
        event.stopPropagation();
        const speedPending = helpers.waitForSpeed();
        if (speedPending) {
            const container = player?.container;
            button.disabled = true;
            await speedPending;
            if (!isCurrentPage() || player?.container !== container) return;
            button.disabled = false;
        }
        start(true);
    }, { signal: events.signal });
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'dblclick', 'keydown', 'keyup']) {
        button.addEventListener(type, event => event.stopPropagation(), { signal: events.signal });
    }

    function scheduleLayout() {
        if (layoutFrame !== null) return;
        layoutFrame = requestAnimationFrame(() => {
            layoutFrame = null;
            if (!row || !button.isConnected) return;
            const scrollLeft = row.scrollLeft;
            row.removeAttribute(compactRow);

            const bounds = row.getBoundingClientRect();
            const overlays = [];
            const flow = [];
            for (const child of observedChildren) {
                const style = getComputedStyle(child);
                const rect = child.getBoundingClientRect();
                const overlay = style.position === 'absolute' && child.querySelector('button') !== null;
                child.toggleAttribute(overlayMarker, overlay);
                if (!rect.width || !rect.height || style.visibility === 'hidden') continue;
                if (overlay) overlays.push(rect);
                else if (style.position !== 'absolute' && Number(style.flexGrow) === 0) flow.push(rect);
            }
            // 狭い列では中央の操作群も横並びに加え、収まらない分を横にスクロールできるようにする。
            const compact = flow.some(rect => rect.right > bounds.right + 1 || overlays.some(overlay =>
                rect.left < overlay.right && overlay.left < rect.right &&
                rect.top < overlay.bottom && overlay.top < rect.bottom));
            if (compact) {
                row.setAttribute(compactRow, '');
                row.scrollLeft = scrollLeft;
            }
        });
    }

    function clearPlacement() {
        resizeObserver.disconnect();
        row?.removeAttribute(compactRow);
        for (const child of observedChildren) child.removeAttribute(overlayMarker);
        observedChildren = [];
        row = null;
        button.remove();
    }

    function place() {
        const comment = [...player.container.querySelectorAll(commentSelector)].find(isVisible);
        if (!comment) {
            if (row) clearPlacement();
            return;
        }

        if (row !== comment.parentElement) {
            clearPlacement();
            row = comment.parentElement;
        }
        if (comment.previousElementSibling !== button) comment.before(button);

        const children = [...row.children];
        if (children.length === observedChildren.length &&
            children.every((child, index) => child === observedChildren[index])) return;
        resizeObserver.disconnect();
        for (const child of observedChildren) child.removeAttribute(overlayMarker);
        observedChildren = children;
        resizeObserver.observe(row);
        for (const child of children) resizeObserver.observe(child);
        scheduleLayout();
    }

    function resetPlayer() {
        finishOperation();
        panelObserver.disconnect();
        panel = null;
        if (layoutFrame !== null) cancelAnimationFrame(layoutFrame);
        layoutFrame = null;
        clearPlacement();
        initialized = false;
        syncButton(null);
    }

    return {
        whenIdle: () => operation ? new Promise(resolve => { operation.onIdle = resolve; }) : null,
        update(next) {
            if (next?.container !== player?.container) resetPlayer();
            player = next;
            if (!player) return;
            place();
            if (!button.isConnected) return;
            refreshPanel();
            // 準備中のプレイヤーは歯車を描画していても設定パネルを開くのが遅れる。
            if (!initialized && (state !== null || player.video.readyState >= 1)) {
                initialized = state !== null || start(false);
            }
        },
        dispose() {
            player = null;
            runCleanup(() => events.abort(), resetPlayer);
        }
    };
}
