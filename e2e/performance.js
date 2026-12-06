const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { setTimeout: wait } = require('node:timers/promises');
const { chromium } = require('@playwright/test');

const site = 'https://www.nicovideo.jp';
const interval = 4200;
const tabCount = 4;
const measurementAttribute = 'data-nvm-measurement';

function installCounters() {
    const counters = {
        queries: 0, computedStyles: 0, scans: 0, elements: 0, playerSearches: 0, markerWrites: 0,
        observerStarts: 0, observerCallbacks: 0, timerStarts: 0, timerCallbacks: 0,
    };
    globalThis.nvmCounters = counters;
    const observers = new Set();
    const timers = new Set();
    const computed = window.getComputedStyle;
    window.getComputedStyle = (...args) => {
        counters.computedStyles++;
        return computed.apply(window, args);
    };
    for (const prototype of [Document.prototype, Element.prototype]) {
        for (const method of ['querySelector', 'querySelectorAll']) {
            const original = prototype[method];
            prototype[method] = function (...args) {
                counters.queries++;
                return original.apply(this, args);
            };
        }
    }
    for (const method of ['setAttribute', 'removeAttribute']) {
        const original = Element.prototype[method];
        Element.prototype[method] = function (name, ...args) {
            if (/^data-nvm-dark-(surface|text|border)$/.test(name)) counters.markerWrites++;
            return original.call(this, name, ...args);
        };
    }
    for (const name of ['MutationObserver', 'ResizeObserver']) {
        window[name] = class extends window[name] {
            constructor(callback) {
                super((...args) => {
                    counters.observerCallbacks++;
                    callback(...args);
                });
            }
            observe(...args) {
                counters.observerStarts++;
                observers.add(this);
                return super.observe(...args);
            }
            disconnect() {
                observers.delete(this);
                return super.disconnect();
            }
        };
    }
    for (const [start, clear, recurring] of [['setTimeout', 'clearTimeout', false], ['setInterval', 'clearInterval', true]]) {
        const original = window[start];
        const cancel = window[clear];
        window[start] = (callback, delay, ...args) => {
            const id = original.call(window, (...values) => {
                if (!recurring) timers.delete(id);
                counters.timerCallbacks++;
                callback(...values);
            }, delay, ...args);
            counters.timerStarts++;
            timers.add(id);
            return id;
        };
        window[clear] = id => {
            timers.delete(id);
            return cancel.call(window, id);
        };
    }
    document.addEventListener('nvm-measurement', () => {
        document.documentElement.setAttribute('data-nvm-measurement', JSON.stringify({
            ...counters, activeObservers: observers.size, activeTimers: timers.size,
        }));
    });
}

async function createInstrumentedExtension(source, target, darkMode) {
    await fs.mkdir(target);
    const manifest = JSON.parse(await fs.readFile(path.join(source, 'manifest.json'), 'utf8'));
    const files = new Set([
        ...manifest.content_scripts.flatMap(entry => [...(entry.js || []), ...(entry.css || [])]),
        manifest.background.service_worker, manifest.action.default_popup, 'popup.js', 'popup.css',
        ...Object.values(manifest.icons || {}), ...Object.values(manifest.action.default_icon || {}),
    ]);
    for (const file of files) {
        const destination = path.join(target, file);
        await fs.mkdir(path.dirname(destination), { recursive: true });
        await fs.copyFile(path.join(source, file), destination);
    }
    for (const [file, points] of [
        ['darkmode.js', [[/function scan\([^)]*\) \{/, 'scans'], [/for \(const element of elements\) \{/, 'elements']]],
        ['content.js', [[/function findPlayer\([^)]*\) \{/, 'playerSearches']]],
    ]) {
        const destination = path.join(target, file);
        let code = await fs.readFile(destination, 'utf8');
        if (!darkMode && file === 'content.js') {
            assert.match(code, /darkMode: true/);
            code = code.replace('darkMode: true', 'darkMode: false');
        }
        for (const [pattern, counter] of points) {
            assert.match(code, pattern, file);
            code = code.replace(pattern, match => match + ' nvmCounters.' + counter + '++;');
        }
        await fs.writeFile(destination, code);
    }
    const fixtureScript = '(' + installCounters.toString() + ')();';
    await fs.writeFile(path.join(target, 'measurement.js'), fixtureScript);
    manifest.content_scripts[0].js.unshift('measurement.js');
    await fs.writeFile(path.join(target, 'manifest.json'), JSON.stringify(manifest));
}

function fixture(body, delayPlayer) {
    const staticNodes = '<article class="sample"><b>title</b><span>text</span></article>'.repeat(120);
    const changeable = '<div id="changing"><article class="sample"><b>title</b><span>text</span></article></div>';
    return body.replace('function closeSettings() {', 'function closeSettings() { if (window.keepMenuOpen) return;')
        .replace('</html>', '<style>.sample { background: white; color: #202020; border: 1px solid #999; }</style>' +
            '<aside id="static" hidden>' + staticNodes + '</aside>' + changeable +
            (delayPlayer ? '<script>{ const player = document.querySelector("main"); const next = player.nextSibling; player.remove(); setTimeout(() => document.body.insertBefore(player, next), 350); }</script>' : '') +
            '</html>');
}

async function counters(page) {
    return page.evaluate(attribute => {
        document.dispatchEvent(new Event('nvm-measurement'));
        const value = document.documentElement.getAttribute(attribute);
        document.documentElement.removeAttribute(attribute);
        if (!value) throw new Error('Missing extension counters');
        return JSON.parse(value);
    }, measurementAttribute);
}

function delta(before, after) {
    return Object.fromEntries(Object.keys(after).map(key => [key,
        key.startsWith('active') ? after[key] : after[key] - (before[key] || 0)]));
}

function sum(samples) {
    return Object.fromEntries(Object.keys(samples[0]).map(key => [
        key, samples.reduce((total, sample) => total + sample[key], 0),
    ]));
}

async function browserMetrics(cdp) {
    const { metrics } = await cdp.send('Performance.getMetrics');
    const values = Object.fromEntries(metrics.map(({ name, value }) => [name, value]));
    return {
        taskMs: 1000 * values.TaskDuration,
        scriptMs: 1000 * values.ScriptDuration,
        heapKiB: values.JSHeapUsedSize / 1024,
        styleRecalculations: values.RecalcStyleCount,
        layouts: values.LayoutCount,
    };
}

async function runScenario(context, body, darkMode) {
    await context.route(/^https?:\/\//, route => {
        const url = new URL(route.request().url());
        if (url.origin !== site || !url.pathname.startsWith('/watch/perf-') || !route.request().isNavigationRequest()) return route.abort();
        return route.fulfill({ contentType: 'text/html; charset=utf-8', body: fixture(body, url.pathname.endsWith('tab-0')) });
    });
    const pages = Array.from({ length: tabCount }, (_, i) => i === 0 ? context.pages()[0] : null);
    for (let i = 1; i < tabCount; i++) pages[i] = await context.newPage();
    const page = pages[0];
    const cdp = await context.newCDPSession(page);
    await cdp.send('Performance.enable');
    const start = await browserMetrics(cdp);
    await Promise.all(pages.map(async (tab, index) => {
        await tab.setViewportSize({ width: 1200, height: 840 });
        await tab.goto(site + '/watch/perf-tab-' + index);
        await tab.locator('.nvm-repeat-button[aria-pressed]:enabled').waitFor();
        await tab.locator('#comments[aria-expanded="true"]').waitFor();
    }));
    assert.equal(await page.locator('html[data-nvm-dark]').count(), darkMode ? 1 : 0);
    await page.bringToFront();
    const ready = await Promise.all(pages.map(counters));
    const idleStart = await browserMetrics(cdp);
    await wait(interval);
    const idleEnd = await browserMetrics(cdp);
    const afterIdle = await Promise.all(pages.map(counters));
    const sampledResponse = await page.evaluate(async () => {
        const results = {};
        const measure = async (key, button, done) => {
            const t0 = performance.now();
            await new Promise((resolve, reject) => {
                const timeout = setTimeout(() => reject(new Error(key + ' timed out')), 8000);
                const check = () => {
                    if (done()) { clearTimeout(timeout); resolve(); }
                    else requestAnimationFrame(check);
                };
                button.click();
                requestAnimationFrame(check);
            });
            results[key] = performance.now() - t0;
        };
        const repeat = document.querySelector('.nvm-repeat-button');
        await measure('repeatMs', repeat, () => repeat.getAttribute('aria-pressed') === 'false' && !repeat.disabled);
        const video = document.querySelector('video');
        await measure('speedMs', document.querySelector('.nvm-speed-buttons button[aria-label="1.25倍速"]'),
            () => video.playbackRate === 1.25);
        const slider = document.querySelector('[aria-label=volume]');
        const t0 = performance.now();
        video.dispatchEvent(new WheelEvent('wheel', { deltaY: -10, bubbles: true, cancelable: true }));
        if (slider.dataset.lastKey !== 'ArrowUp') throw new Error('Wheel did not reach slider');
        results.wheelMs = performance.now() - t0;
        return results;
    });
    await page.locator('html:not([data-nvm-speed-auto-menu])').waitFor({ state: 'attached' });
    await page.locator('#settings').click();
    await page.locator('#panel[data-status=open]').waitFor();
    await page.locator('#panel [data-nvpc-part=close]').click();
    await page.locator('#panel[data-status=initial]').waitFor({ state: 'attached' });
    await page.evaluate(() => { window.keepMenuOpen = true; });
    await page.locator('.nvm-speed-buttons button[aria-label="1倍速"]').click();
    await page.locator('[data-nvm-speed-mask-parked]').first().waitFor({ state: 'attached', timeout: 12000 });
    await wait(2200);
    const parkedStart = await counters(page);
    await page.evaluate(() => {
        for (const el of document.querySelectorAll('#static article')) el.classList.add('unrelated');
    });
    await wait(350);
    const parked = delta(parkedStart, await counters(page));
    await page.locator('#settings').click();
    await page.locator('[data-nvm-speed-mask-parked]').first().waitFor({ state: 'detached' });
    await page.evaluate(() => { window.keepMenuOpen = false; });
    const visiblePanel = page.locator('#panel[data-status=open]');
    if (await visiblePanel.count()) await visiblePanel.locator('[data-nvpc-part=close]').click();
    await page.locator('#panel[data-status=initial]').waitFor({ state: 'attached' });
    await page.setViewportSize({ width: 480, height: 780 });
    await page.locator('[data-nvm-repeat-compact]').waitFor({ state: 'attached' });
    await page.setViewportSize({ width: 1200, height: 840 });
    await page.locator('[data-nvm-repeat-compact]').waitFor({ state: 'detached' });
    await page.locator('#fullscreen').click();
    await page.waitForFunction(() => Boolean(document.fullscreenElement));
    await page.evaluate(() => document.exitFullscreen());
    await page.evaluate(() => {
        const old = document.querySelector('#controls');
        const next = old.cloneNode(false);
        for (const child of [...old.children]) {
            if (!child.matches('.nvm-repeat-button,.nvm-speed-buttons')) next.append(child);
        }
        old.replaceWith(next);
    });
    await page.locator('.nvm-repeat-button + #comment-visibility').waitFor();
    await page.evaluate(() => {
        const sheet = document.createElement('style');
        sheet.textContent = '#changing .sample, #static .sample { background: #184099; }';
        document.head.append(sheet);
    });
    await page.waitForFunction(() => getComputedStyle(document.querySelector('#changing article')).backgroundColor === 'rgb(24, 64, 153)');
    const styled = await page.locator('#changing article').evaluate(element => getComputedStyle(element).backgroundColor);
    assert.equal(styled, 'rgb(24, 64, 153)');
    const spaStart = await counters(page);
    const spaCPU = await browserMetrics(cdp);
    for (let i = 0; i < 12; i++) {
        await page.evaluate(index => {
            history.pushState({}, '', '/watch/perf-spa-' + index);
            document.querySelector('#changing article').replaceWith(document.querySelector('#changing article').cloneNode(true));
            window.dispatchEvent(new PopStateEvent('popstate'));
        }, i);
        await wait(235);
    }
    const afterSpa = await browserMetrics(cdp);
    const spa = delta(spaStart, await counters(page));
    await page.evaluate(() => {
        history.pushState({}, '', '/perf-leave');
        window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await page.locator('.nvm-repeat-button, .nvm-speed-buttons').first().waitFor({state:'detached'});
    await wait(400);
    const settled = await browserMetrics(cdp);
    return {
        ready: sum(ready), idle: sum(afterIdle.map((sample, i) => delta(ready[i], sample))),
        initialBrowser: { ...delta(start, idleStart), heapKiB: idleStart.heapKiB },
        idleBrowser: { ...delta(idleStart, idleEnd), heapKiB: idleEnd.heapKiB },
        spa, spaBrowser: { ...delta(spaCPU, afterSpa), heapKiB: afterSpa.heapKiB },
        parked, final: await counters(page), finalHeapKiB: settled.heapKiB, response: sampledResponse,
    };
}

async function main() {
    const source = path.resolve(process.argv[2] || path.join(__dirname, '..'));
    const runs = Number(process.argv[3] || 3);
    const darkMode = process.argv[4] !== '--dark-off';
    assert(Number.isInteger(runs) && runs > 0);
    const body = await fs.readFile(path.join(__dirname, 'tests/fixtures/watch-repeat.html'), 'utf8');
    const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'nvm-benchmark-'));
    const extension = path.join(temp, 'extension');
    try {
        await createInstrumentedExtension(source, extension, darkMode);
        const samples = [];
        for (let run = 0; run < runs; run++) {
            const context = await chromium.launchPersistentContext(path.join(temp, 'profile-' + run), {
                channel: 'chromium', headless: true, viewport: null,
                args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension],
            });
            try {
                samples.push(await runScenario(context, body, darkMode));
                process.stderr.write('Completed sample ' + (run + 1) + '/' + runs + '\n');
            } finally { await context.close(); }
        }
        console.log(JSON.stringify({ browser: chromium.name(), darkMode, tabCount, idleMs: interval, samples }, null, 2));
    } finally { await fs.rm(temp, { recursive: true, force: true, maxRetries: 5 }); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
