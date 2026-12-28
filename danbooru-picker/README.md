# Danbooru LoRA素材ピッカー

徘徊しながら候補を拾い、後で一括分類して学習データセットにする3点セット。

## 1. 拾う（ブラウザ）
- Tampermonkey / Violentmonkey で
  https://raw.githubusercontent.com/nise-web/userscripts/main/danbooru-picker.user.js
  を開いてインストール。以降は @updateURL で自動更新される
  （更新はリポジトリ直下の `../danbooru-picker.user.js` を編集し、@versionを上げて
  `sh ../scripts/check.sh` を通してからpushすること）
- Danbooru の一覧ページで各サムネイル右上の `+` をクリック＝候補入り（緑枠＋✓）
- 個別投稿ページでは右下ボタン、または `P` キー
- 候補はブラウザ内に保持されるので、ページをまたいで溜められる
- 右下パネルの「一覧・却下」で保存済みを一覧表示し、カードクリックで却下／戻すができる（0.2.0〜）
- 重複・差分検出＆間引き（0.4.0〜）: 一覧画面の「重複・差分を検出」で同一md5・親子／兄弟関係・見た目（dHash）の近い候補をグループ化し、「各グループ1枚残して間引く」で解像度最大を残して一括却下できる
- フォルダ機能（0.3.0〜）: パネルで保存先フォルダを切り替え、「＋フォルダ」で新規作成。
  一覧画面のタブでフォルダ切替、名前変更・削除もそこから。書き出し・全消去は現在のフォルダ分のみ。
  旧バージョンで拾った分は「デフォルト」フォルダへ自動移行される
- 右下パネルの「JSON書き出し」で `danbooru-candidates-*.json` を保存し、シャロに渡す

## 2. 分類する
```
python3 danbooru-picker/make_classifier.py danbooru-candidates-*.json -o classifier.html
```
- `classifier.html` をブラウザで開く。`A`=採用 / `X`=不採用 / `U`=未定、
  判定すると自動で次へ。`J`/`K`・矢印で移動、クリックでも可
- 状態はブラウザに保存されるので中断・再開できる
- 「採用JSON書き出し」で `danbooru-adopted.json` を保存

## 3. データセット化
```
python3 danbooru-picker/build_dataset.py danbooru-adopted.json --trigger "<名前> style" --out ~/lora-train/<名前>
```
- 原寸 `raw/`、jpg＋キャプション（Danbooruタグ）`img/`、
  学習用 `train/10_<名前>/`、`manifest.json`
- 削除・凍結・動画・file_urlなしはスキップ報告。rating:e は既定で除外
  （入れるなら `--include-explicit`）

その後は既存の学習レシピ（dim 32 / alpha 16 / 10エポック / 1024px）にそのまま乗る。

## 開発

- 本体はリポジトリ直下の `../danbooru-picker.user.js`（@updateURL 維持のため直下固定）。このフォルダは後段Pythonとテスト置き場
- `node danbooru-picker/test_picker.cjs` で純粋ロジックの回帰テスト。まとめて確認するなら `sh scripts/check.sh`
- 候補JSON・分類HTMLなどの個人データは `local/`（公開対象外）に置く
