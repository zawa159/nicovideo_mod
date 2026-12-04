# nicovideo_mod 固有の開発ルール

作業前に [AddonPrograms の共通ルール](../AGENTS.md) を確認し、このファイルと併せて適用する。

Git 運用は [共通ルールの Git と作業報告](../AGENTS.md#git-と作業報告) に従う。開発・修正と自動テストの後に `TASKS.md` を更新し、個別承認なしで `dev` へのコミットと `origin/dev` への push まで行う。実機確認は公開後に依頼する。今後の個別指示に明示された push 禁止は優先する。正式版の `main` / `master` への反映はユーザーの実機確認と明示承認の後に行う。

- プロジェクトのルートから `npm.cmd --prefix e2e test` で自動テストを実行する。
- 自動テストは Playwright 付属の Chromium に実際の拡張機能を読み込ませ、ニコニコのページだけを模擬する。ログイン、会員種別による制限、実サイトの DOM やコメント同期は preview で確認する。
- 手動確認には `npm.cmd --prefix e2e run preview` を使う。詳細は [e2e/README.md](e2e/README.md) に従う。
- 配布用 ZIP から `e2e/` を除外する。依存関係、テスト結果、レポート、専用ブラウザプロファイルは Git の対象外とする。
