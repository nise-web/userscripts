#!/bin/sh
# 全スクリプトのビルド・テスト・構文確認をまとめて回す。push 前に必ず通す。
set -eu
cd "$(dirname "$0")/.."

node sharo-command-complete/build.mjs

node --check danbooru-picker.user.js
node --check sharo-command-complete.user.js
node --check khinsider-bulk.user.js
node --check sharo-command-complete/src/core.js
node --check sharo-command-complete/extension/content.js

node danbooru-picker/test_picker.cjs
node sharo-command-complete/test/logic.test.cjs
node sharo-command-complete/test/dom.test.cjs

for f in danbooru-picker/make_classifier.py danbooru-picker/build_dataset.py khinsider-bulk/khinsider_bulk.py; do
  python3 -c 'import sys; compile(open(sys.argv[1], encoding="utf-8").read(), sys.argv[1], "exec")' "$f"
done

# @updateURL が直下配布物を指していること（移動・改名で自動更新を切らないための番人）
grep -q '^// @updateURL    https://raw.githubusercontent.com/nise-web/userscripts/main/danbooru-picker.user.js$' danbooru-picker.user.js
grep -q '^// @updateURL    https://raw.githubusercontent.com/nise-web/userscripts/main/sharo-command-complete.user.js$' sharo-command-complete.user.js
grep -q '^// @updateURL    https://raw.githubusercontent.com/nise-web/userscripts/main/khinsider-bulk.user.js$' khinsider-bulk.user.js

grep -H '^// @version' danbooru-picker.user.js sharo-command-complete.user.js khinsider-bulk.user.js
echo "check OK"
