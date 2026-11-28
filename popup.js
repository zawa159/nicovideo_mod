'use strict';
const settings = NVM_SPEED_SETTINGS;
const fieldset = document.getElementById('speed-settings');
const status = document.getElementById('status');
const options = document.getElementById('rate-options');
const inputs = new Map();
let current = settings.defaults;
let saving = false;
let loaded = false;

for (const rate of settings.rates) {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.addEventListener('change', () => save([...inputs].filter(([, el]) => el.checked).map(([value]) => value)));
    label.append(input, `${rate}x`);
    options.append(label);
    inputs.set(rate, input);
}
function render() {
    for (const [rate, input] of inputs) input.checked = current.includes(rate);
    fieldset.disabled = !loaded || saving;
}
function report(message, error = false) {
    status.textContent = message;
    status.classList.toggle('error', error);
}
async function save(next) {
    if (!loaded || saving) return;
    saving = true;
    fieldset.disabled = true;
    report('保存中…');
    try {
        await settings.save(next);
        // 変更通知で current を更新するが、同じ値の保存でも表示を確定させる。
        current = next;
        report('保存しました');
    } catch (error) {
        report('保存できませんでした。もう一度お試しください。', true);
        console.warn('[Nicovideo_mod] popup:', error);
    } finally {
        saving = false;
        render();
    }
}
document.getElementById('general').addEventListener('click', () => save(settings.defaults));
document.getElementById('all').addEventListener('click', () => save(settings.rates));
const unsubscribe = settings.subscribe(value => {
    current = value;
    if (!loaded) report('設定は自動で保存されます');
    loaded = true;
    render();
}, error => {
    report('設定を読み込めませんでした。開き直してください。', true);
    console.warn('[Nicovideo_mod] popup:', error);
});
window.addEventListener('pagehide', unsubscribe, { once: true });
