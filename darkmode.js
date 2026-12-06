/** 独立ダークモード。サイトの色を読み取り、必要な要素にだけCSS用の属性を付与する。 */
function initNicovideoDarkMode() {
    'use strict';
    const root = document.documentElement;
    const SURFACE = 'data-nvm-dark-surface';
    const TEXT = 'data-nvm-dark-text';
    const BORDER = 'data-nvm-dark-border';
    const READING = 'data-nvm-dark-reading';
    const SKIP = 'script, style, link, meta, noscript, template, svg, img, picture, video, audio, canvas, iframe, object, embed, [data-nvm-dark-ignore]';
    const CONTROL = 'button, input:not([type="image"]), select, textarea, [role="button"], [role="combobox"]';
    const SELECTED = '.SubMenuLink-link_active, [aria-selected="true"], [aria-current="page"], [aria-pressed="true"]';
    const context = new WeakMap();
    const pending = new Set();
    let timer = null;
    const colorCache = new Map();
    let colorCanvas;

    function parseColor(value) {
        value = value.trim();
        if (/^#[0-9a-f]{6}$/i.test(value)) {
            return [1, 3, 5].map(i => parseInt(value.slice(i, i + 2), 16)).concat(1);
        }
        const m = value.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/);
        if (m) return [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4]];
        // oklch(), color(srgb ...) などブラウザが解釈できる色にも対応する。
        if (!value || !CSS.supports('color', value)) return null;
        if (colorCache.has(value)) return colorCache.get(value);
        colorCanvas ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true });
        if (!colorCanvas) return null;
        colorCanvas.clearRect(0, 0, 1, 1);
        colorCanvas.fillStyle = value;
        colorCanvas.fillRect(0, 0, 1, 1);
        const [r, g, b, a] = colorCanvas.getImageData(0, 0, 1, 1).data;
        const color = [r, g, b, a / 255];
        if (colorCache.size >= 512) colorCache.clear();
        colorCache.set(value, color);
        return color;
    }
    const neutral = c => c && Math.max(...c.slice(0, 3)) - Math.min(...c.slice(0, 3)) <= 26;
    function luminance(c) {
        const rgb = c.slice(0, 3).map(v => {
            const s = v / 255;
            return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
    }
    function composite(fg, bg) {
        if (!fg || !bg) return null;
        return fg.slice(0, 3).map((v, i) => v * fg[3] + bg[i] * (1 - fg[3])).concat(1);
    }
    function contrast(fg, bg) {
        const a = luminance(composite(fg, bg)), b = luminance(bg);
        return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    }
    const sameColor = (a, b) => a && b && a.every((v, i) => v === b[i]);

    root.setAttribute('data-nvm-dark', '');
    root.setAttribute('data-nvm-dark-status', 'initializing');
    const palette = {};
    const css = getComputedStyle(root);
    for (const name of ['bg', 'panel', 'control', 'selected', 'text', 'muted', 'link', 'dark-text', 'border']) {
        palette[name] = parseColor(css.getPropertyValue('--nvm-' + name));
    }
    // CSS未読込などの異常時には、サイトの色に介入しない。
    if (Object.values(palette).some(color => !color)) {
        root.removeAttribute('data-nvm-dark');
        root.setAttribute('data-nvm-dark-status', 'css-missing');
        console.warn('[Nicovideo_mod] darkmode.css の配色定義を読み込めませんでした。');
        return null;
    }

    function updateMarker(element, name, value) {
        if (element.getAttribute(name) === value) return;
        if (value === null) element.removeAttribute(name);
        else element.setAttribute(name, value);
    }

    function scan(start, changes) {
        const elements = [];
        const stack = [start];
        while (stack.length) {
            const element = stack.pop();
            if (element.matches(SKIP) || element === document.head) continue;
            elements.push(element);
            for (let child = element.lastElementChild; child; child = child.previousElementSibling) stack.push(child);
        }
        for (const element of elements) {
            const inherited = context.get(element.parentElement);
            const style = getComputedStyle(element);
            const own = parseColor(style.backgroundColor);
            const fg = parseColor(style.color);
            let background = inherited ? inherited.background : palette.bg;
            let surface = null;
            let text = null;
            const borders = [];
            // 画像やグラデーションは反転せず、背景上のコントラストを推測しない。
            const image = style.backgroundImage !== 'none';
            if (image) background = null;
            else if (own && own[3] > 0) background = own[3] >= 0.99 ? own : composite(own, background);
            const isBody = element === document.body;
            if (element === root) background = palette.bg;
            else if (!image && own && own[3] >= 0.85 && neutral(own) && luminance(own) >= 0.18) {
                surface = isBody || element.matches('.BaseLayout') ? 'base' :
                    element.matches(SELECTED) ? 'selected' : element.matches(CONTROL) ? 'control' : 'panel';
                background = palette[surface === 'base' ? 'bg' : surface];
            }
            let predicted = fg;
            if (inherited && sameColor(fg, inherited.originalText)) predicted = inherited.textColor || fg;
            if (background && fg && fg[3] > 0 && element !== root &&
                (contrast(fg, background) < 4.5 || (predicted && contrast(predicted, background) < 4.5))) {
                const isLink = element.matches('a[href], [role="link"]') || (fg[2] > fg[0] + 30);
                const options = isLink ? ['link', 'normal', 'dark'] :
                    neutral(fg) && luminance(fg) > 0.07 ? ['muted', 'normal', 'dark'] : ['normal', 'dark'];
                const colors = { normal: palette.text, muted: palette.muted, link: palette.link, dark: palette['dark-text'] };
                text = options.find(name => contrast(colors[name], background) >= 4.5) ||
                    options.reduce((a, b) => contrast(colors[a], background) >= contrast(colors[b], background) ? a : b);
                predicted = colors[text];
            }
            if (element === root && fg && contrast(fg, palette.bg) < 4.5) {
                text = 'normal'; predicted = palette.text;
            }
            if (background && luminance(background) < 0.12 && !image) {
                for (const side of ['Top', 'Right', 'Bottom', 'Left']) {
                    if (!(parseFloat(style['border' + side + 'Width']) > 0)) continue;
                    const color = parseColor(style['border' + side + 'Color']);
                    if (neutral(color) &&
                        color[3] >= 0.85 && luminance(color) >= 0.35) borders.push(side);
                }
            }
            context.set(element, { background, originalText: fg, textColor: predicted });
            const border = borders.length ? borders.join(' ') : null;
            if (element.getAttribute(SURFACE) !== surface || element.getAttribute(TEXT) !== text ||
                element.getAttribute(BORDER) !== border) changes.push({ element, surface, text, border });
        }
    }

    function applyColors(roots) {
        const changes = [];
        // 対象範囲で補正 CSS だけを一時停止し、全範囲を読み取ってから差分を書き込む。
        for (const element of roots) element.setAttribute(READING, '');
        try {
            for (const element of roots) scan(element, changes);
            for (const { element, surface, text, border } of changes) {
                updateMarker(element, SURFACE, surface);
                updateMarker(element, TEXT, text);
                updateMarker(element, BORDER, border);
            }
        } finally {
            for (const element of roots) element.removeAttribute(READING);
        }
    }

    function flush() {
        timer = null;
        const batch = new Set();
        for (let element of pending) {
            if (!element.isConnected || element.closest(SKIP)) continue;
            while (element !== root && !context.has(element.parentElement)) element = element.parentElement || root;
            batch.add(element);
        }
        pending.clear();
        if (batch.has(root)) { applyColors([root]); return; }
        // 親子が両方変更されていれば親だけを走査する。
        const roots = [...batch].filter(element => {
            for (let parent = element.parentElement; parent; parent = parent.parentElement) {
                if (batch.has(parent)) return false;
            }
            return true;
        });
        applyColors(roots);
    }

    function enqueue(element) {
        if (!(element instanceof Element) || element.closest(SKIP) || element === document.head || pending.has(root)) return;
        if (element === root) pending.clear();
        pending.add(element);
        // 連続したDOM更新でも一定間隔で実行する（デバウンスによる無限延期を防ぐ）。
        if (timer === null) timer = setTimeout(flush, 180);
    }
    function isStylesheet(element) {
        return element instanceof Element && element.matches('style, link[rel~="stylesheet"]');
    }
    const styleTextObserver = new MutationObserver(() => enqueue(root));
    function observeStyleText() {
        styleTextObserver.disconnect();
        for (const sheet of document.querySelectorAll('style')) {
            styleTextObserver.observe(sheet, { characterData: true, subtree: true });
        }
    }
    const observer = new MutationObserver(records => {
        let styleNodesChanged = false;
        for (const record of records) {
            if (record.type === 'attributes' && record.oldValue === record.target.getAttribute(record.attributeName)) continue;
            if (isStylesheet(record.target) || record.target.parentElement?.matches('style') ||
                (record.type === 'attributes' && record.target.matches('link') && record.attributeName === 'rel' &&
                    record.oldValue?.split(/\s+/).includes('stylesheet'))) { enqueue(root); continue; }
            if (record.type === 'attributes') { enqueue(record.target); continue; }
            // 動画の再生時刻など、テキストだけの更新では全体を走査しない。
            const nodes = [...record.addedNodes, ...record.removedNodes];
            if (nodes.some(node => isStylesheet(node) || (node instanceof Element && node.querySelector('style, link[rel~="stylesheet"]')))) {
                styleNodesChanged = true;
                enqueue(root);
            } else if (nodes.some(node => node instanceof Element)) {
                enqueue(record.target);
            }
        }
        if (styleNodesChanged) observeStyleText();
    });
    observer.observe(root, {
        subtree: true, childList: true, attributes: true, attributeOldValue: true,
        attributeFilter: ['class', 'style', 'hidden', 'aria-selected', 'aria-current', 'aria-pressed', 'data-theme', 'data-color-mode', 'media', 'disabled', 'href', 'rel']
    });
    observeStyleText();
    document.addEventListener('load', event => {
        if (isStylesheet(event.target)) enqueue(root);
    }, true);
    // ビューポートによってCSSが変わる場合にも再判定する。
    window.addEventListener('resize', () => enqueue(root), { passive: true });
    document.addEventListener('fullscreenchange', () => enqueue(root));
    for (const query of ['(prefers-color-scheme: dark)', '(forced-colors: active)', '(prefers-contrast: more)', '(prefers-reduced-motion: reduce)']) {
        matchMedia(query).addEventListener('change', () => enqueue(root));
    }
    document.addEventListener('nvm-dark-stylesheet-change', () => enqueue(root));
    document.dispatchEvent(new Event('nvm-dark-observe-stylesheets'));
    applyColors([root]);
    // CSSOM の insertRule 等は MutationObserver で捕捉できない場合がある。
    // 遅延描画の多いプロフィール画面と子フレームに限って追加確認する。
    if (window !== window.top || /^\/(my|user)(?:\/|$)/.test(location.pathname)) {
        for (const ms of [750, 2500, 6000]) setTimeout(() => enqueue(root), ms);
    }
    root.setAttribute('data-nvm-dark-status', 'author-css');
    // 通常のcontent script CSSに加えて、サイトの!importantに勝てるUSER CSSを適用。
    // 失敗時も通常のCSSで動作を継続する。
    Promise.resolve().then(async () => {
        const runtime = globalThis.chrome?.runtime;
        if (!runtime?.sendMessage) return;
        const result = await runtime.sendMessage({ type: 'nvm-dark-css' });
        if (!result?.ok) throw new Error(result?.error || 'CSS injection failed');
        root.setAttribute('data-nvm-dark-status', 'user-css');
        enqueue(root);
    }).catch(error => {
        root.setAttribute('data-nvm-dark-status', 'author-css-fallback');
        console.warn('[Nicovideo_mod] USER CSS:', error.message);
    });
}
