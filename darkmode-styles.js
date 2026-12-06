/** ページ側の CSSOM 操作をダークモードへ通知する。 */
(() => {
    'use strict';
    document.addEventListener('nvm-dark-observe-stylesheets', () => {
        const changed = () => document.dispatchEvent(new Event('nvm-dark-stylesheet-change'));

        function notify(sheet) {
            let top = sheet;
            while (top?.parentStyleSheet) top = top.parentStyleSheet;
            if (top && (top.ownerNode?.getRootNode() === document || document.adoptedStyleSheets.includes(top))) changed();
        }

        function watchMethod(prototype, name, sheet, asynchronous = false) {
            const descriptor = Object.getOwnPropertyDescriptor(prototype, name);
            if (!descriptor?.configurable || typeof descriptor.value !== 'function') return;
            const original = descriptor.value;
            Object.defineProperty(prototype, name, { ...descriptor, value(...args) {
                const result = Reflect.apply(original, this, args);
                if (asynchronous) result.then(() => notify(sheet(this)), () => {});
                else notify(sheet(this));
                return result;
            } });
        }

        function watchSetter(prototype, name, onChange) {
            const descriptor = Object.getOwnPropertyDescriptor(prototype, name);
            if (!descriptor?.configurable || !descriptor.set) return;
            Object.defineProperty(prototype, name, { ...descriptor, set(value) {
                descriptor.set.call(this, value);
                onChange(this);
            } });
        }

        for (const name of ['insertRule', 'deleteRule', 'addRule', 'removeRule', 'replaceSync']) {
            watchMethod(CSSStyleSheet.prototype, name, sheet => sheet);
        }
        watchMethod(CSSStyleSheet.prototype, 'replace', sheet => sheet, true);
        for (const name of ['insertRule', 'deleteRule']) {
            watchMethod(CSSGroupingRule.prototype, name, rule => rule.parentStyleSheet);
        }
        for (const name of ['setProperty', 'removeProperty']) {
            watchMethod(CSSStyleDeclaration.prototype, name, style => style.parentRule?.parentStyleSheet);
        }
        watchSetter(CSSStyleDeclaration.prototype, 'cssText', style => notify(style.parentRule?.parentStyleSheet));
        watchSetter(CSSStyleRule.prototype, 'selectorText', rule => notify(rule.parentStyleSheet));
        watchSetter(StyleSheet.prototype, 'disabled', notify);
        watchSetter(Document.prototype, 'adoptedStyleSheets', node => { if (node === document) changed(); });
    }, { once: true });
})();
