// src/core.js からユーザースクリプト版（リポジトリ直下）・Chrome拡張版・単体デモを生成する。
// 使い方: node build.mjs （バージョンを上げるときは VERSION を編集）
// 配布物は @updateURL 維持のためリポジトリ直下の sharo-command-complete.user.js に出す。
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const VERSION = "0.1.2";
const root = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(root, "..");
const core = readFileSync(join(root, "src/core.js"), "utf8");
if (core.includes("</script>")) throw new Error("core.js must not contain </script>");

const userscript = `// ==UserScript==
// @name         シャロコマンド補完
// @namespace    sharo-command-complete
// @version      ${VERSION}
// @description  muse.ai の入力欄でシャロコマンド [/command;] を Tab 補完する
// @match        https://muse.ai/*
// @updateURL    https://raw.githubusercontent.com/nise-web/userscripts/main/sharo-command-complete.user.js
// @downloadURL  https://raw.githubusercontent.com/nise-web/userscripts/main/sharo-command-complete.user.js
// @grant        none
// @run-at       document-idle
// ==/UserScript==

${core}`;
writeFileSync(join(repoRoot, "sharo-command-complete.user.js"), userscript);

mkdirSync(join(root, "extension"), { recursive: true });
writeFileSync(join(root, "extension/content.js"),
  `// シャロコマンド補完 v${VERSION} — build.mjs が src/core.js から生成。直接編集しない。\n${core}`);
writeFileSync(join(root, "extension/manifest.json"), JSON.stringify({
  manifest_version: 3,
  name: "シャロコマンド補完",
  version: VERSION,
  description: "muse.ai の入力欄でシャロコマンド [/command;] を Tab 補完する",
  host_permissions: ["https://muse.ai/*"],
  content_scripts: [{
    matches: ["https://muse.ai/*"],
    js: ["content.js"],
    run_at: "document_idle",
  }],
  icons: { "128": "icon128.png" },
}, null, 2) + "\n");
// アイコンPNGはバイナリをリポジトリに入れず、ここから生成する（.gitignore 対象）。
writeFileSync(join(root, "extension/icon128.png"), Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAIAAAACACAYAAADDPmHLAAAElklEQVR4nO3c30/VdRzH8dc5h6MgGkoak0yz4Qh/5A9E3CQZrYzih7V+7BhedNHWTXdddNV/4Lrovos2QWbNjSM0qJ1ZY1qIpGmIBZUUJSSpIRMQzjld1BwfUs453/Pjc855vR535z023hvP7/cw+HyPy1d1JAyh5ba9gNilAMgpAHIKgJwCIKcAyCkAcgqAnAIgpwDIKQByCoCcAiCnAMgpAHIKgJwCIKcAyCkAcgqAnAIgpwDIKQByCoCcAiCnAMgpAHIKgJwCIKcAyCkAcgqAnAIgpwDIKQByCoCcAiCnAMgpAHIKgJwCIKcAyCkAcgqAnAIgl2N7gXh81PkOluUvjfh1oVAYTdUfpGCjzJPRAaSTHK8HHx5/C6tWL783++3ncbz35scIp/EH8ustIEH2124xfvgA4G8+m9Y/fEABJITL7UL9od3G7ProBL4O/GBpo+hl3VvA0OVreP/tlpR+z8rqTVj72Cpj1n6sF8FgKKV7OKE7QAI0Nu0xXk/cmsKXHd9b2iY2CiBO2yo2YGNpkTHr/KQPd2fmLG0UGwUQp4OHzat/6s5ddJ24YGcZBxRAHJ54sghbdq03ZoG2i7gzOWNpo9gpgDgcPFxpvJ6dDeKz432WtnFGAThUvL4QFU+XGLPuzn7cHJ+0tJEzCsChhqYKuNyue6/DoTBOtpyzuJEzCsCBwjXLUfVcmTHr+WoQoyM3LW3knAJwoM63GzlejzHzHz1raZv4KIAY5a/IxTMNTxmzS73D+OXHMUsbxUcBxKj2lZ3IzfMas7YMvfoBBRCTpblePP/qTmP208Ao+r/91dJG8VMAMaip34YVBXnGzN+cuVc/oACi5vG4UecrN2Z/DN9Ab/eQpY0SQwFEad+BMqwuesiYnWzpRTiU5ic+IlAAUXC5gIZDFcbsxvXb6P78sqWNEkcBRKF8XwnWbXzYmHW09iE4l/4HPiJRAFFobDKv/smJaQT8Fy1tk1gKIIKyHeuwaWuxMes6cR4z07OWNkosBRDBwn/5zkzPouvT85a2STwFsIgNJWuwvfJxY3aq/RJu/z1lZ6EkUACLaFxw3Cs4F0JHa2Yd+IhEATzAI8UF2FtTasxOfzGA8bEJSxslhwJ4gMY39sA9/8BH+N8//GQbBXAfBYXLsP+Fzcas7/QQRq7+ZWmj5FEA9/Hi6+XwLjEfmsrUAx+RKIAF8vKX4NmXthuzgQsjGOy/Zmmj5FIACxx4ecf/PnOg7WiPpW2STwHM4/V6UPvaLmM2PPgnvuu5amehFFAA81TXbcXKwnxj5m/Ovt/858u6x8NLNq/Fse53jVk0HxHjdrtQ7zOf8R/7/Ra+OZX+z/jHQ3eA/+ytKUXRoyuNWXvrOYQy/MBHJFl3B3DqTOAKzgSu2F4j5XQHIOfyVR3J7nucLEp3AHIKgJwCIKcAyCkAcgqAnAIgpwDIKQByCoCcAiCnAMgpAHIKgJwCIKcAyCkAcgqAnAIgpwDIKQByCoCcAiCnAMgpAHIKgJwCIKcAyCkAcgqAnAIgpwDIKQByCoCcAiCnAMgpAHIKgJwCIKcAyCkAcgqA3D/yTeCIuBcAPQAAAABJRU5ErkJggg==",
  "base64"));

const demo = `<!doctype html>
<html lang="ja"><head><meta charset="utf-8">
<title>シャロコマンド補完 デモ</title>
<style>
  body { font-family: system-ui, sans-serif; max-width: 640px; margin: 40px auto; padding: 0 16px; line-height: 1.7; }
  textarea, [contenteditable] { width: 100%; box-sizing: border-box; padding: 10px; font-size: 15px;
    border: 1px solid #8888; border-radius: 10px; min-height: 52px; }
  code { background: #8882; padding: 1px 5px; border-radius: 5px; }
</style></head><body>
<h1>シャロコマンド補完 デモ</h1>
<p>下の入力欄で試せる。実物（muse.ai）と同じ補完コードが入っている。</p>
<ul>
  <li><code>[/st</code> と打って <code>Tab</code> → <code>[/status;]</code></li>
  <li><code>[/s</code> と打って <code>Tab</code> 連打 → status / schedule / seal / show-config を循環、<code>Esc</code> で戻る</li>
  <li><code>[/keep+</code> → 持続モード対象の候補。 <code>[/brief</code> + <code>Tab</code> の後は <code>+verify</code> と続けられる</li>
  <li><code>[</code> だけ打って <code>Tab</code> → <code>[/</code> ＋候補一覧</li>
  <li>通常文の途中では発動しない（コマンド単体送信の仕様に合わせている）</li>
</ul>
<p>textarea 版</p>
<textarea placeholder="[/st と打って Tab"></textarea>
<p>contenteditable 版（Muse の入力欄がこちら形式でも動く想定）</p>
<div contenteditable="true"></div>
<script>
${core}
</script>
</body></html>
`;
writeFileSync(join(root, "demo.html"), demo);
console.log(`built v${VERSION}: ../sharo-command-complete.user.js, extension/, demo.html`);
