# シャロコマンド補完

muse.ai の入力欄で、シャロコマンド `[/command;]` を Tab 補完する。
コマンドの正本は `~/AGENTS.md` の「シャロコマンド」節で、候補一覧は `src/core.js` の `COMMANDS` に複製してある。コマンドを増減したら両方直す。

## 使い方

- `[/st` + `Tab` → `[/status;]`。そのまま `Enter` で送信
- `[/s` + `Tab` 連打 → status / schedule / seal / show-config を循環プレビュー。`Shift+Tab` で逆順、`Esc` で `[/s` に戻る、`Enter` でその候補を送信
- `[/` と打つと候補一覧が出る。`↑` `↓`・クリックでも選べる。候補表示中の `Enter` は確定（送信はもう一度 `Enter`）
- `[` だけ打って `Tab` → `[/` ＋候補一覧
- `[/keep+` → 持続モード対象（brief / detail / verify / options / obey / temp）の候補
- `[/brief` + `Tab` → `[/brief;]` でカーソルは `;` の前。`+verify` と続けると `[/brief+verify;]` になる
- 発動するのは入力欄全体がコマンド形式のときだけ（単体送信の仕様に合わせた）。通常文の途中では Tab のフォーカス移動を邪魔しない
- IME 変換中の Tab / Enter は横取りしない

## 試す（インストール前）

`demo.html` をブラウザで開くと、textarea 版と contenteditable 版の入力欄で同じ補完コードを試せる。

## 入れ方 A: ユーザースクリプト（Tampermonkey）

インストールは raw URL を1回開いて Tampermonkey のインストール画面で確定するだけ。以降は `@updateURL` で自動更新される（更新時は `src/core.js` を編集し、`build.mjs` の `VERSION` を上げてビルドしてからpushすること）。
https://raw.githubusercontent.com/nise-web/userscripts/main/sharo-command-complete.user.js

## 入れ方 B: Chrome 拡張（パッケージ化されていない拡張機能）

1. `node sharo-command-complete/build.mjs` で `extension/` を生成する（アイコンPNGも生成される）
2. `chrome://extensions` を開き、右上の「デベロッパー モード」を ON
3. 「パッケージ化されていない拡張機能を読み込む」で `sharo-command-complete/extension/` フォルダを選ぶ

権限は `https://muse.ai/*` だけ。更新はビルドし直して拡張機能ページで再読み込みする手作業になる。

## 制限・未検証

- Web 版（muse.ai）だけ。Windows / Mac / モバイルアプリの入力欄には効かない。そちらでも使いたくなったら Espanso / AutoHotkey 等のテキスト展開が別解になる
- Muse の入力欄が textarea でも contenteditable でも動くよう両対応にしてあるが、実物での確認はまだ。特に contenteditable 側は、補完後のカーソル位置（`;` の前）がフレームワークの再描画でずれないか要確認
- 候補は前方一致のみ。`[/config` は config に、`[/show` は show-config に当たる

## 開発

- 編集は `src/core.js` だけ。`node sharo-command-complete/build.mjs` でユーザースクリプト版（リポジトリ直下）・拡張版・デモを再生成する（バージョンは `build.mjs` の `VERSION`）
- `node sharo-command-complete/test/logic.test.cjs` で候補・完成形判定・補完文字列のテスト、`node sharo-command-complete/test/dom.test.cjs` でキー操作・contenteditable のDOM回帰テスト。まとめて確認するなら `sh scripts/check.sh`
