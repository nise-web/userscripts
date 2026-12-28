# userscripts

Personal Tampermonkey userscripts. 配布物・ソース・テストをこのリポジトリで一元管理する。

## スクリプト一覧

| スクリプト | 説明 | インストール |
|---|---|---|
| Danbooru LoRA素材ピッカー | Danbooruを徘徊しながら素材候補をフォルダ別に拾い、重複・差分を間引いてJSONで書き出す | [danbooru-picker.user.js](https://raw.githubusercontent.com/nise-web/userscripts/main/danbooru-picker.user.js) |
| シャロコマンド補完 | muse.ai の入力欄でシャロコマンド `[/command;]` を Tab 補完する | [sharo-command-complete.user.js](https://raw.githubusercontent.com/nise-web/userscripts/main/sharo-command-complete.user.js) |
| KHInsider Bulk Album DL | KHInsiderのアルバムページに「Download All (MP3)」ボタンを追加し、全曲を一括ダウンロードする | [khinsider-bulk.user.js](https://raw.githubusercontent.com/nise-web/userscripts/main/khinsider-bulk.user.js) |

インストールは raw URL を開いて Tampermonkey / Violentmonkey のインストール画面で確定するだけ。以降は `@updateURL` で自動更新される。

## 構成

```
danbooru-picker.user.js         配布物（直下固定。@updateURL 維持のため移動しない）
sharo-command-complete.user.js  配布物（直下固定。同上。build.mjs の生成物）
khinsider-bulk.user.js          配布物（直下固定。同上）
danbooru-picker/                後段Python（分類・データセット化）とテスト
khinsider-bulk/                 KHInsider一括DLのCLI版（Python）とREADME
sharo-command-complete/         src/core.js（正本）・build.mjs・テスト・デモ・Chrome拡張版
scripts/check.sh                ビルド＋全テスト＋構文確認を一発で回す
local/                          個人データ・レビュー記録（公開対象外、.gitignore）
```

詳細は各フォルダの README を参照。

## 更新手順

1. 編集する（ピッカーとKHInsiderは直下の `*.user.js`、補完は `sharo-command-complete/src/core.js`）
2. バージョンを上げる（ピッカーとKHInsiderは `@version`、補完は `sharo-command-complete/build.mjs` の `VERSION`）。上げ忘れると自動更新が届かない
3. `sh scripts/check.sh` を通す（補完の再ビルド、全テスト、Python構文確認）
4. push する。既存インストールへは `@updateURL` 経由で自動更新される
