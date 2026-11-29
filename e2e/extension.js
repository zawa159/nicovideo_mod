const path = require('node:path');
const { chromium } = require('@playwright/test');

const extensionPath = path.resolve(__dirname, '..');

function launchExtension(profilePath, headless) {
  return chromium.launchPersistentContext(profilePath, {
    channel: 'chromium',
    headless,
    viewport: null,
    args: [
      `--disable-extensions-except=${extensionPath}`,
      `--load-extension=${extensionPath}`,
    ],
  });
}

async function getExtensionWorker(context) {
  const isExtensionWorker = worker => worker.url().startsWith('chrome-extension://') &&
    worker.url().endsWith('/background.js');
  return context.serviceWorkers().find(isExtensionWorker) ??
    await context.waitForEvent('serviceworker', { predicate: isExtensionWorker, timeout: 10_000 });
}

function popupUrl(worker) {
  return new URL('popup.html', worker.url()).href;
}

module.exports = { launchExtension, getExtensionWorker, popupUrl };
