const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { COMMANDS, COMBINABLE, candidatesFor, isExactCommand, parseComposer, commonPrefix, buildCompletion } = require("../src/core.js");

// 正本（~/AGENTS.md）の21コマンド・保護6件・持続対象6件との一致確認
const EXPECTED_PROTECTED = ["config", "show-config", "add-command", "change-command", "remove-command", "forget"];
const EXPECTED_CONVENIENCE = [
  "status", "options", "verify", "brief", "detail", "schedule", "help",
  "obey", "remember", "temp", "overnight", "seal", "handoff", "keep", "end",
];
assert.strictEqual(COMMANDS.length, 21);
assert.deepStrictEqual(
  new Set(COMMANDS.map((c) => c.name)),
  new Set([...EXPECTED_PROTECTED, ...EXPECTED_CONVENIENCE])
);
assert.deepStrictEqual(
  new Set(COMMANDS.filter((c) => c.group === "保護").map((c) => c.name)),
  new Set(EXPECTED_PROTECTED)
);
assert.deepStrictEqual(
  new Set(COMBINABLE),
  new Set(["brief", "detail", "verify", "options", "obey", "temp"])
);

// 候補の絞り込みと優先順
assert.deepStrictEqual(candidatesFor(["s"]), ["status", "schedule", "seal", "show-config"]);
assert.deepStrictEqual(candidatesFor(["st"]), ["status"]);
assert.deepStrictEqual(candidatesFor(["o"]), ["options", "obey", "overnight"]);
assert.deepStrictEqual(candidatesFor(["xyz"]), []);
assert.strictEqual(candidatesFor([""]).length, 21);

// keep / 組み合わせ
assert.deepStrictEqual(candidatesFor(["keep", ""]), ["brief", "detail", "verify", "options", "obey", "temp"]);
assert.deepStrictEqual(candidatesFor(["keep", "b"]), ["brief"]);
assert.deepStrictEqual(candidatesFor(["brief", "v"]), ["verify"]);
assert.deepStrictEqual(candidatesFor(["brief", "d"]), []); // brief+detail は候補に出さない
assert.deepStrictEqual(candidatesFor(["keep", "brief", ""]), ["verify", "options", "obey", "temp"]);
assert.deepStrictEqual(candidatesFor(["config", ""]), []); // 保護系は組み合わせ不可
assert.deepStrictEqual(candidatesFor(["status", ""]), []);

// 完成形の判定
assert.strictEqual(isExactCommand("status"), true);
assert.strictEqual(isExactCommand("keep"), false);
assert.strictEqual(isExactCommand("keep+brief"), true);
assert.strictEqual(isExactCommand("brief+verify"), true);
assert.strictEqual(isExactCommand("config+brief"), false);
assert.strictEqual(isExactCommand("unknown"), false);

// 入力欄全体がコマンド形式のときだけ対象
assert.strictEqual(parseComposer("こんにちは [/st", 9), null);
assert.strictEqual(parseComposer("[/st ってなに？", 4), null);
assert.deepStrictEqual(parseComposer("[/st", 4).candidates, ["status"]);
assert.strictEqual(parseComposer(" [/st", 5).bracketStart, 1);
assert.strictEqual(parseComposer("[/status;]", 8).exact, true);
assert.strictEqual(parseComposer("[/keep;]", 6).exact, false);
assert.deepStrictEqual(parseComposer("[/keep+", 7).candidates,
  ["brief", "detail", "verify", "options", "obey", "temp"]);
assert.strictEqual(parseComposer("[/brief+verify;]", 14).exact, true); // カーソルが ; の前
assert.strictEqual(parseComposer("[/st", 1), null); // カーソルが [/ の中
assert.strictEqual(parseComposer("[/status;]", 10), null); // カーソルが ] の後

// 補完文字列とカーソル位置
let built = buildCompletion(parseComposer("[/st", 4), "status");
assert.strictEqual(built.text, "[/status;]");
assert.strictEqual(built.cursor, built.text.length);

built = buildCompletion(parseComposer("[/br", 4), "brief");
assert.strictEqual(built.text, "[/brief;]");
assert.strictEqual(built.text[built.cursor], ";"); // +verify と続けられる位置

built = buildCompletion(parseComposer("[/ke", 4), "keep");
assert.strictEqual(built.text, "[/keep+");
assert.strictEqual(built.reopen, true);

built = buildCompletion(parseComposer("[/keep+br", 9), "brief");
assert.strictEqual(built.text, "[/keep+brief;]");
assert.strictEqual(built.text[built.cursor], ";");

built = buildCompletion(parseComposer("[/brief+v", 9), "verify");
assert.strictEqual(built.text, "[/brief+verify;]");

assert.strictEqual(commonPrefix(["schedule", "seal"]), "s");
assert.strictEqual(commonPrefix(["show-config", "showcase"]), "show");

// 回帰テスト: カーソル位置・書式制約・エッジケース
assert.strictEqual(parseComposer("[/brief+v;]", 4), null); // 前半セグメント内にカーソルがあるときは誤置換しない
assert.strictEqual(parseComposer("[/brief+v", 4), null);
assert.deepStrictEqual(parseComposer("[/brief+;]", 8).candidates, ["verify", "options", "obey", "temp"]);
assert.strictEqual(parseComposer("[/brief+;]", 8).hasSuffix, true);
assert.strictEqual(parseComposer("[/Status", 8), null); // 大文字は対象外
assert.strictEqual(parseComposer("［／st", 4), null); // 全角は対象外
assert.strictEqual(parseComposer("```\n[/st\n```", 8), null); // コードブロック内は対象外
assert.strictEqual(parseComposer("[/s\nt", 5), null); // 途中改行は対象外
assert.deepStrictEqual(parseComposer("\n[/st\n", 5).candidates, ["status"]); // 前後改行は許容
assert.strictEqual(parseComposer("[/brief++", 9), null); // 空セグメントは対象外
assert.strictEqual(buildCompletion(parseComposer("[/st", 4), "status").reopen, false);
assert.strictEqual(buildCompletion(parseComposer("[/ke", 4), "keep").reopen, true);

// 生成物（userscript / extension）が src/core.js と同期していることを確認
const root = path.resolve(__dirname, "..");
const coreSrc = fs.readFileSync(path.join(root, "src/core.js"), "utf8");
const userJs = fs.readFileSync(path.join(root, "..", "sharo-command-complete.user.js"), "utf8");
const extJs = fs.readFileSync(path.join(root, "extension/content.js"), "utf8");
const manifest = JSON.parse(fs.readFileSync(path.join(root, "extension/manifest.json"), "utf8"));
assert.ok(userJs.endsWith(coreSrc), "userscript should match src/core.js");
assert.ok(extJs.endsWith(coreSrc), "extension/content.js should match src/core.js");
assert.ok(userJs.includes(`@version      ${manifest.version}`), "userscript @version should match manifest.json");

console.log("all tests passed");
