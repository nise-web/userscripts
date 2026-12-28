# KHInsider Bulk Album DL（CLI版）

KHInsiderのアルバムページから全曲（MP3）を一括ダウンロードするCLI。
ブラウザで開いているアルバムを落とすなら、直下の `khinsider-bulk.user.js`（Tampermonkey用）の方が手軽。
こちらは出力フォルダを指定でき、シェルで回して複数アルバムを無人処理する用途向け。

## 依存

- Python 3
- `playwright`（Chromium含む）と `requests`

```sh
pip install playwright requests
playwright install chromium
```

Playwrightはアルバムページ内のpacker JSを解いて曲リストを取り出すために使う
（Cloudflareのチャレンジ通過待ちも兼ねる）。ダウンロード自体は `requests` で行う。

## 使い方

```sh
python3 khinsider_bulk.py <album_url> [output_dir]
```

- `album_url`: `https://downloads.khinsider.com/game-soundtracks/album/...` 形式
- `output_dir`: 省略時はURL末尾のスラッグ名のフォルダを作ってそこへ保存する

既存ファイルの上書き確認はしないので、再実行時は注意。
