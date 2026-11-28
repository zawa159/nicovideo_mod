// 親ページと許可されたニコニコの埋め込み文書にだけ CSS を適用する。
function isAllowedSender(sender) {
    if (!Number.isInteger(sender.tab?.id) || !sender.url) return false;
    try {
        const frame = new URL(sender.url);
        if (frame.protocol !== 'https:') return false;
        const isMainHost = frame.hostname === 'www.nicovideo.jp';
        if (sender.frameId === 0) return isMainHost;
        const top = new URL(sender.tab.url);
        if (top.origin !== 'https://www.nicovideo.jp' || !/^\/(my|user)(?:\/|$)/.test(top.pathname)) return false;
        return isMainHost || /(^|\.)live\.nicovideo\.jp$/.test(frame.hostname) ||
            /(^|\.)creator-support\.nicovideo\.jp$/.test(frame.hostname);
    } catch { return false; }
}
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!['nvm-dark-css', 'nvm-dark-frame-check', 'nvm-speed-mask-css'].includes(message?.type)) return;
    if (!isAllowedSender(sender)) {
        sendResponse({ ok: false, error: '対象外のページ' });
        return;
    }
    if (message.type === 'nvm-dark-frame-check') {
        sendResponse({ ok: true });
        return;
    }
    if (message.type === 'nvm-speed-mask-css' && sender.frameId !== 0) {
        sendResponse({ ok: false, error: '対象外のフレーム' });
        return;
    }
    const target = sender.documentId
        ? { tabId: sender.tab.id, documentIds: [sender.documentId] }
        : { tabId: sender.tab.id, frameIds: [sender.frameId] };
    chrome.scripting.insertCSS({ target, files: [message.type === 'nvm-speed-mask-css' ? 'speed-menu-mask.css' : 'darkmode.css'], origin: 'USER' })
        .then(() => sendResponse({ ok: true }))
        .catch(error => sendResponse({ ok: false, error: error.message }));
    return true;
});
