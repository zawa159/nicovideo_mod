# Nicovideo_mod v1.3.2

独立ダークモード・操作補助。PepperMint+ のダークモードは無効にしてください。

## v1.3.2 の変更
- 最上位の www.nicovideo.jp に加え、マイページ・ユーザーページ内の www.nicovideo.jp、live.nicovideo.jp、creator-support.nicovideo.jp（後者2つのサブドメインを含む）の iframe にダークモードを適用。
- iframe での操作機能は実行しない。生放送・サポートのサイトを直接開いた場合も対象外。
- フレームの CSS を USER origin で挿入できるよう変更。対象ドメインのホスト権限を追加。
- プロフィールページと子フレームで遅延 CSS の再判定を追加。
- ニコレポ先読み・ホイール音量・コメント自動展開のロジックは v1.3.1 のまま。

## 導入
既存の Git フォルダは維持し、ZIP を解凍して全ファイルを上書き。chrome://extensions/ で再読み込みし、追加されたサイトアクセス権限を許可して対象ページを再読み込み。

## 設定
content.js 冒頭の CONFIG にて darkMode / autoLoadTimeline / volumeWheel / autoOpenComments を切り替える。色は darkmode.css の CSS 変数で変更。

## 診断
DevTools Console で `document.documentElement.getAttribute('data-nvm-dark-status')` を確認。user-css は優先 CSS の挿入成功を示す（全要素の配色成功を保証するものではない）。
親ページの iframe 一覧（クエリ文字列を含まない）:

```js
console.table([...document.querySelectorAll('iframe')].map(f => {
    const u = new URL(f.src || 'about:blank', location.href);
    const r = f.getBoundingClientRect();
    return { url: u.origin + u.pathname, width: Math.round(r.width), height: Math.round(r.height) };
}));
```

白い領域の実 DOM が未確認のため、原因が iframe であること、および対応ドメインであることは未確定。対象外ドメイン、Shadow DOM、背景画像、疑似要素等では追加対応が必要な場合がある。
