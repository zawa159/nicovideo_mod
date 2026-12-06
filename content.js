(() => {
    'use strict';

    // 自作ダークモードと操作補助の設定。
    const CONFIG = {
        darkMode: true,
        autoLoadTimeline: true,
        volumeWheel: true,
        playbackSpeedButtons: true,
        playbackRepeatButton: true,
        autoOpenComments: true,
        timelinePreloadPx: 2500,
        timelineCooldownMs: 1000,
        timelineRetryMs: 5000,
        volumeThrottleMs: 40,
        commentDelayMs: 5000,
        domCheckMs: 150,
        navigationCheckMs: 500
    };

    // iframe では操作機能を登録せず、マイページ・ユーザーページ内の
    // 許可されたニコニコ関連文書だけにダークモードを適用する。
    if (window !== window.top) {
        if (!CONFIG.darkMode) return;
        if (location.ancestorOrigins[location.ancestorOrigins.length - 1] !== 'https://www.nicovideo.jp') return;
        Promise.resolve().then(() => globalThis.chrome?.runtime?.sendMessage({ type: 'nvm-dark-frame-check' })).then(result => {
            if (result?.ok) initNicovideoDarkMode();
        }).catch(error => console.warn('[Nicovideo_mod] frame:', error.message));
        return;
    }
    // 生放送サイトやクリエイターサポートを直接開いた場合は対象外。
    if (location.origin !== 'https://www.nicovideo.jp') return;

    const SELECTOR = {
        timelineMore: '.Timeline-more',
        volumeSlider: '[role="slider"][aria-label="volume"]',
        commentToggle: '[aria-label="コメントリスト を開閉する"]',
        // aria-expanded がない場合のみ、旧実装の展開状態判定を使用する。
        commentPanel: '[class~="h_100%"][class~="bg-c_layer"][class~="surfaceHighEm"]' +
            '[class~="bd-t_m"][class~="bd-c_border"][class~="highEm"]' +
            '[class~="d_flex"][class~="flex-d_column"]'
    };

    let currentPageKey = null;
    let disposePage = null;

    function runCleanup(...steps) {
        for (const step of steps) {
            try {
                step();
            } catch (error) {
                console.error('[Nicovideo_mod] ページの後片付けに失敗:', error);
            }
        }
    }

    // 非表示・無効化されたボタンは自動操作しない。
    function isVisible(element) {
        if (!element || !element.isConnected || !element.getClientRects().length) return false;
        const style = getComputedStyle(element);
        return style.visibility !== 'hidden' && style.visibility !== 'collapse';
    }

    function canClick(element) {
        return isVisible(element) && !element.matches(':disabled, [aria-disabled="true"]') &&
            !element.closest('[inert], [aria-hidden="true"], [aria-busy="true"]');
    }

    function getPageType() {
        const path = location.pathname;
        if (/^\/my(?:\/|$)/.test(path)) return 'timeline';
        if (/^\/watch(?:\/|$)/.test(path)) return 'watch';
        return 'other';
    }

    // 検索パラメータやハッシュだけの変化で再初期化しない。
    function getPageKey() {
        return getPageType() + ':' + location.pathname;
    }

    /** ニコレポ：スクロール時に「さらに表示」を先読みする。 */
    function initTimeline() {
        let lastClick = -Infinity;
        let lastButton = null;
        let lastHeight = 0;
        let frame = null;

        function check() {
            frame = null;
            if (getPageType() !== 'timeline') return;
            const root = document.scrollingElement || document.documentElement;
            const remaining = root.scrollHeight - root.scrollTop - root.clientHeight;
            if (remaining > CONFIG.timelinePreloadPx) return;

            const wrapper = Array.from(document.querySelectorAll(SELECTOR.timelineMore))
                .find(isVisible);
            if (!wrapper) return;
            const button = wrapper.matches('button, a, [role="button"]') ? wrapper :
                (wrapper.querySelector('button, a, [role="button"]') || wrapper);
            if (!canClick(button)) return;

            const now = performance.now();
            if (now - lastClick < CONFIG.timelineCooldownMs) return;
            // 同じボタン・高さのままならロード中とみなし、連打しない。
            // 失敗時には次のスクロールで再試行できるようにする。
            if (button === lastButton && root.scrollHeight === lastHeight &&
                now - lastClick < CONFIG.timelineRetryMs) return;

            lastClick = now;
            lastButton = button;
            lastHeight = root.scrollHeight;
            button.click();
        }

        function onScroll() {
            if (frame === null) frame = requestAnimationFrame(check);
        }

        // 画面につき一度だけ登録し、離脱時に解除する。
        window.addEventListener('scroll', onScroll, { passive: true });
        return () => runCleanup(
            () => window.removeEventListener('scroll', onScroll),
            () => { if (frame !== null) cancelAnimationFrame(frame); }
        );
    }

    /** video と音量スライダーの最も近い共通祖先を取得する。 */
    function findPlayer(videos) {
        const sliders = Array.from(document.querySelectorAll(SELECTOR.volumeSlider));
        const visibleVideos = videos.filter(isVisible);
        // 複数の動画が存在する場合は、表示面積の大きい動画を優先する。
        const area = element => {
            const rect = element.getBoundingClientRect();
            return rect.width * rect.height;
        };
        visibleVideos.sort((a, b) => area(b) - area(a));
        for (const video of visibleVideos) {
            for (let container = video.parentElement; container &&
                container !== document.body && container !== document.documentElement;
                container = container.parentElement) {
                const slider = sliders.find(element => container.contains(element));
                if (slider) return { container, slider, video };
            }
        }
        return null;
    }

    // コメント欄など、独自にスクロールする領域の操作は奪わない。
    function isScrollableArea(target, container) {
        for (let node = target; node && node !== container; node = node.parentElement) {
            if (node.scrollHeight > node.clientHeight &&
                /^(auto|scroll|overlay)$/.test(getComputedStyle(node).overflowY)) return true;
        }
        return false;
    }

    /** 動画プレイヤーのホイール操作・コメントリストの初期表示。 */
    function initWatch(pageKey) {
        let player = null;
        const playerHelpers = {
            isVisible, canClick, runCleanup, isCurrentPage: () => getPageKey() === pageKey,
            waitForRepeat: () => repeatButton?.whenIdle(),
            waitForSpeed: () => speedButtons?.whenIdle(),
            isSpeedBusy: () => speedButtons?.isBusy() ?? false
        };
        const speedButtons = CONFIG.playbackSpeedButtons ? initNicovideoPlaybackSpeed(CONFIG, playerHelpers) : null;
        const repeatButton = CONFIG.playbackRepeatButton ? initNicovideoPlaybackRepeat(playerHelpers) : null;
        let lastVolumeChange = -Infinity;
        let commentsHandled = !CONFIG.autoOpenComments;
        let refreshTimer = null;
        let retryTimer = null;
        let searchPending = true;
        const detectPlayer = Boolean(CONFIG.volumeWheel || speedButtons || repeatButton);
        const videoCandidates = new Set();
        const ownButtons = '.nvm-speed-buttons, .nvm-repeat-button';
        const playerSelector = 'video, ' + SELECTOR.volumeSlider;
        const floatingPanel = '[data-nvpc-scope="watch-floating-panel"][data-nvpc-part="floating"]';
        const readyAt = performance.now() + CONFIG.commentDelayMs;

        function onWheel(event) {
            if (getPageKey() !== pageKey || !player || !player.slider.isConnected ||
                event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey ||
                !event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
            const { container, slider } = player;
            const target = event.target;
            if (!(target instanceof Element) || slider.contains(target) ||
                target.closest('input, textarea, select, [contenteditable="true"], [role="slider"]') ||
                isScrollableArea(target, container) || !event.cancelable) return;

            // スライダー自体のホイール操作は従来どおりニコニコ側に任せる。
            event.preventDefault();
            const now = performance.now();
            if (now - lastVolumeChange < CONFIG.volumeThrottleMs) return;
            lastVolumeChange = now;

            // 既存の音量UIや保存処理と同期させるため、元のキー操作方式を維持する。
            slider.focus({ preventScroll: true });
            const up = event.deltaY < 0;
            const key = up ? 'ArrowUp' : 'ArrowDown';
            const keyCode = up ? 38 : 40;
            slider.dispatchEvent(new KeyboardEvent('keydown', {
                key, code: key, keyCode, which: keyCode, bubbles: true, cancelable: true
            }));
        }

        const videoSizeObserver = new ResizeObserver(scheduleSearch);

        function onControlChanges(records) {
            for (const { target } of records) {
                if (target.closest(ownButtons)) continue;
                if (videoCandidates.has(target) || target === player?.slider || target.contains(player?.video)) {
                    scheduleSearch();
                } else scheduleRefresh();
            }
        }
        const controlObserver = new MutationObserver(onControlChanges);

        function observeControls() {
            const geometry = ['class', 'style', 'hidden', 'aria-hidden'];
            controlObserver.disconnect();
            if (player) {
                controlObserver.observe(player.container, { subtree: true, attributes: true,
                    attributeFilter: ['aria-label', 'role', 'hidden', 'aria-hidden', 'aria-disabled', 'aria-busy', 'disabled', 'inert'] });
                for (let ancestor = player.container.parentElement; ancestor; ancestor = ancestor.parentElement) {
                    controlObserver.observe(ancestor, { attributes: true, attributeFilter: geometry });
                }
            }
            for (const video of videoCandidates) {
                controlObserver.observe(video, { attributes: true, attributeFilter: geometry });
            }
        }

        function updatePlayer() {
            if (!detectPlayer) return;
            if (searchPending) {
                searchPending = false;
                const videos = [...document.querySelectorAll('video')];
                const next = findPlayer(videos);
                const containerChanged = player?.container !== next?.container;
                let changed = containerChanged;
                for (const video of videoCandidates) {
                    if (videos.includes(video)) continue;
                    videoCandidates.delete(video);
                    videoSizeObserver.unobserve(video);
                    changed = true;
                }
                for (const video of videos) {
                    if (videoCandidates.has(video)) continue;
                    videoCandidates.add(video);
                    videoSizeObserver.observe(video);
                    changed = true;
                }
                if (!videoCandidates.size) videoSizeObserver.disconnect();
                if (CONFIG.volumeWheel && (containerChanged || player?.slider !== next?.slider)) {
                    player?.container.removeEventListener('wheel', onWheel);
                    next?.container.addEventListener('wheel', onWheel, { passive: false });
                    lastVolumeChange = -Infinity;
                }
                player = next;
                if (changed) observeControls();
            }
            speedButtons?.update(player);
            repeatButton?.update(player);
        }

        function openComments() {
            if (commentsHandled || performance.now() < readyAt) return;
            const button = Array.from(document.querySelectorAll(SELECTOR.commentToggle)).find(canClick);
            if (!button) return;
            const expanded = button.getAttribute('aria-expanded');
            const panelId = button.getAttribute('aria-controls');
            const panel = panelId && document.getElementById(panelId);
            // 意味の明確な属性を優先し、なければ従来のクラス判定を使う。
            const isOpen = expanded === 'true' || (expanded !== 'false' &&
                (panel ? isVisible(panel) :
                    Array.from(document.querySelectorAll(SELECTOR.commentPanel)).some(isVisible)));
            commentsHandled = true;
            if (!isOpen) button.click();
        }

        function onManualCommentClick(event) {
            // 手動操作を優先し、自動展開によって閉じ直されることを防ぐ。
            if (event.isTrusted && event.target instanceof Element &&
                event.target.closest(SELECTOR.commentToggle)) commentsHandled = true;
        }

        function needsRetry() {
            return (detectPlayer && !player) || (!commentsHandled && performance.now() >= readyAt);
        }

        function retry() {
            retryTimer = null;
            if (getPageKey() !== pageKey) return;
            if (detectPlayer && !player) scheduleSearch();
            else {
                openComments();
                updateRetry();
            }
        }

        // CSSだけで表示可能になるケースも、検出を待っている間に限って再試行する。
        function updateRetry() {
            if (!needsRetry()) {
                clearTimeout(retryTimer);
                retryTimer = null;
            } else if (retryTimer === null) retryTimer = setTimeout(retry, 1000);
        }

        function refresh() {
            refreshTimer = null;
            if (getPageKey() !== pageKey) return;
            updatePlayer();
            openComments();
            updateRetry();
        }

        function scheduleRefresh() {
            if (refreshTimer === null) refreshTimer = setTimeout(refresh, CONFIG.domCheckMs);
        }

        function scheduleSearch() {
            if (!detectPlayer) return;
            searchPending = true;
            scheduleRefresh();
        }

        function onWatchMutations(records) {
            for (const record of records) {
                for (const node of record.removedNodes) {
                    if (node instanceof Element && (node.contains(player?.video) || node.contains(player?.slider) ||
                        [...videoCandidates].some(video => node.contains(video)))) scheduleSearch();
                }
                for (const node of [...record.addedNodes, ...record.removedNodes]) {
                    if (!(node instanceof Element) || node.matches(ownButtons)) continue;
                    if (detectPlayer && (node.matches(playerSelector) || (node.firstElementChild && node.querySelector(playerSelector)))) {
                        scheduleSearch();
                    } else if (player?.container.contains(record.target) ||
                        (repeatButton && (node.matches(floatingPanel) || (node.firstElementChild && node.querySelector(floatingPanel)))) ||
                        (!commentsHandled && performance.now() >= readyAt)) scheduleRefresh();
                }
            }
        }

        const events = new AbortController();
        const options = { signal: events.signal };
        const observer = new MutationObserver(onWatchMutations);
        observer.observe(document.documentElement, { childList: true, subtree: true });
        document.addEventListener('click', onManualCommentClick, true);
        window.addEventListener('resize', scheduleSearch, options);
        document.addEventListener('fullscreenchange', scheduleSearch, options);
        document.addEventListener('loadedmetadata', event => {
            if (event.target instanceof HTMLVideoElement) scheduleSearch();
        }, { ...options, capture: true });
        document.addEventListener('load', event => {
            if (event.target instanceof Element && event.target.matches('link[rel~="stylesheet"]')) scheduleSearch();
        }, { ...options, capture: true });
        document.addEventListener('nvm-dark-stylesheet-change', scheduleSearch, options);
        const commentTimer = commentsHandled ? null : setTimeout(scheduleRefresh, CONFIG.commentDelayMs);
        refresh();

        return () => runCleanup(
            () => observer.disconnect(),
            () => controlObserver.disconnect(),
            () => videoSizeObserver.disconnect(),
            () => videoCandidates.clear(),
            () => events.abort(),
            () => speedButtons?.dispose(),
            () => repeatButton?.dispose(),
            () => clearTimeout(refreshTimer),
            () => clearTimeout(commentTimer),
            () => clearTimeout(retryTimer),
            () => player?.container.removeEventListener('wheel', onWheel),
            () => document.removeEventListener('click', onManualCommentClick, true)
        );
    }

    /** ページ内遷移に対応し、旧画面の処理を解除してから初期化する。 */
    function syncPage() {
        const pageKey = getPageKey();
        if (pageKey === currentPageKey) return;
        const previousDispose = disposePage;
        disposePage = null;
        currentPageKey = pageKey;
        previousDispose?.();
        const cleanup = [];
        const type = getPageType();
        if (type === 'timeline' && CONFIG.autoLoadTimeline) cleanup.push(initTimeline());
        if (type === 'watch' && (CONFIG.volumeWheel || CONFIG.autoOpenComments ||
            CONFIG.playbackSpeedButtons || CONFIG.playbackRepeatButton)) {
            cleanup.push(initWatch(pageKey));
        }
        disposePage = () => runCleanup(...cleanup);
    }

    // 配色は全ページ共通。SPA 遷移でも監視を再登録しない。
    try {
        if (CONFIG.darkMode) initNicovideoDarkMode();
    } catch (error) {
        document.documentElement.setAttribute('data-nvm-dark-status', 'error');
        console.error('[Nicovideo_mod] ダークモード初期化失敗:', error);
    }
    const manifest = globalThis.chrome?.runtime?.getManifest?.();
    const version = manifest?.version_name || manifest?.version;
    console.info('[Nicovideo_mod]', version, document.documentElement.getAttribute('data-nvm-dark-status') || 'dark mode off');
    window.addEventListener('popstate', syncPage);
    // pushState / replaceState による遷移も検知する。サイト側のAPIは上書きしない。
    setInterval(syncPage, CONFIG.navigationCheckMs);
    syncPage();
})();
