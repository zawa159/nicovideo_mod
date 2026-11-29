const path = require('node:path');
const { getExtensionWorker, launchExtension, popupUrl } = require('./extension');

async function preview() {
  const address = process.argv[2];
  const site = address ? new URL(address) : null;
  if (site && (site.protocol !== 'https:' || site.hostname !== 'www.nicovideo.jp')) {
    throw new Error('https://www.nicovideo.jp/ の URL を指定してください。');
  }

  const context = await launchExtension(path.join(__dirname, '.preview-profile'), false);
  const closed = new Promise(resolve => context.once('close', resolve));
  try {
    const worker = await getExtensionWorker(context);
    const popup = context.pages()[0] ?? await context.newPage();
    await popup.goto(popupUrl(worker));
    await popup.locator('#speed-settings:enabled').waitFor({ timeout: 10_000 });
    console.log('Nicovideo_mod の設定画面を開きました。ブラウザを閉じると終了します。');

    if (site) {
      const page = await context.newPage();
      await page.goto(site.href, { waitUntil: 'domcontentloaded' }).catch(error => {
        if (!page.isClosed()) console.warn('指定ページを開けませんでした。', error.message);
      });
    }
    await closed;
  } finally {
    await context.close();
  }
}

preview().catch(error => {
  const handedOff = error.message.includes('Target page, context or browser has been closed') &&
    error.message.includes('process did exit: exitCode=0');
  if (handedOff || /0x20\b|ProcessSingleton|profile.*in use|user data directory.*in use/i.test(error.message)) {
    console.error('preview のプロファイルが使用中の場合は、既存の preview を閉じて再実行してください。');
  }
  console.error(error);
  process.exitCode = 1;
});
