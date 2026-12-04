# nicovideo_mod 固有の開発ルール

作業前に [AddonPrograms の共通ルール](../AGENTS.md) を確認し、このファイルと併せて適用する。

Git 運用は [共通ルールの Git と作業報告](../AGENTS.md#git-と作業報告) に従う。dev で自動テストと `TASKS.md` の更新を行い、コミットと origin/dev への push は個別承認なしで実施できる。正式版として利用する main/master への反映には、ユーザーによる実機確認と明示承認が必要。

- プロジェクトのルートから `npm.cmd --prefix e2e test` で自動テストを実行する。
- 自動テストは Playwright 付属の Chromium に実際の拡張機能を読み込ませ、ニコニコのページだけを模擬する。ログイン、会員種別による制限、実サイトの DOM やコメント同期は preview で確認する。
- 手動確認には `npm.cmd --prefix e2e run preview` を使う。詳細は [e2e/README.md](e2e/README.md) に従う。
- 配布用 ZIP から `e2e/` を除外する。依存関係、テスト結果、レポート、専用ブラウザプロファイルは Git の対象外とする。
