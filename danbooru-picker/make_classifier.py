#!/usr/bin/env python3
"""候補JSON（danbooru-pickerの書き出し）から採用/不採用の分類HTMLを作る。

usage: make_classifier.py <candidates.json> [-o classifier.html]
- Danbooru APIで各投稿のプレビュー・rating・タグを取得してHTMLに埋め込む
- ブラウザで開いて A=採用 / X=不採用 / U=未定、J/K・矢印で移動
- 「採用JSON書き出し」で build_dataset.py に渡すファイルが落ちる
"""
import argparse, hashlib, json, pathlib, time, urllib.request

UA = {"User-Agent": "sharo-lora-dataset/1.0 (personal use)"}

TEMPLATE = r"""<!DOCTYPE html>
<html lang="ja"><head><meta charset="utf-8">
<title>素材分類</title>
<style>
  body { background:#16161a; color:#eee; font-family:sans-serif; margin:0; padding:64px 12px 12px; }
  #bar { position:fixed; top:0; left:0; right:0; background:rgba(20,20,24,.95);
         padding:10px 14px; display:flex; gap:10px; align-items:center; z-index:10;
         border-bottom:1px solid #333; flex-wrap:wrap; }
  #bar button { background:#333; color:#eee; border:1px solid #555; border-radius:6px;
                padding:5px 12px; cursor:pointer; }
  #bar button.on { background:#2e5e8e; }
  .adopt { color:#7ee2a8; font-weight:bold; } .reject { color:#f08a8a; font-weight:bold; }
  #grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(240px,1fr)); gap:12px; }
  .card { background:#222228; border:3px solid transparent; border-radius:10px;
          overflow:hidden; cursor:pointer; }
  .card.focus { border-color:#6ab0f5; }
  .card[data-state="adopt"] { border-color:#2e9e5b; }
  .card[data-state="reject"] { border-color:#8e2e2e; opacity:.45; }
  .card img { width:100%; height:300px; object-fit:contain; background:#111; display:block; }
  .meta { padding:6px 10px; font-size:12px; color:#bbb; }
  .meta a { color:#8ec5f5; }
  .btns { display:flex; gap:6px; padding:0 10px 10px; }
  .btns button { flex:1; padding:6px 0; border-radius:6px; border:1px solid #555;
                 background:#333; color:#eee; cursor:pointer; }
  .btns .ba:hover { background:#2e9e5b; } .btns .br:hover { background:#8e2e2e; }
  kbd { background:#333; border:1px solid #555; border-radius:4px; padding:0 5px; }
</style></head><body>
<div id="bar">
  <span id="counts"></span>
  <span>
    <button data-filter="all" class="on">全部</button>
    <button data-filter="undecided">未定</button>
    <button data-filter="adopt">採用</button>
    <button data-filter="reject">不採用</button>
  </span>
  <button id="export">採用JSON書き出し</button>
  <span style="color:#999"><kbd>A</kbd>採用 <kbd>X</kbd>不採用 <kbd>U</kbd>未定
    <kbd>J</kbd>/<kbd>K</kbd>移動（判定で自動で次へ）</span>
</div>
<div id="grid"></div>
<script>
const POSTS = __POSTS__;
const KEY = "__KEY__";
let state = JSON.parse(localStorage.getItem(KEY) || "{}");
let filter = "all", focusIdx = 0;
const grid = document.getElementById("grid");

const cards = POSTS.map((p, i) => {
  const d = document.createElement("div");
  d.className = "card"; d.dataset.idx = i;
  d.innerHTML = `
    <img loading="lazy" src="${p.preview}" alt="">
    <div class="meta">
      <a href="https://danbooru.donmai.us/posts/${p.id}" target="_blank">#${p.id}</a>
      rating:${p.rating} ${p.width}x${p.height} .${p.ext}
      ${p.deleted ? '<span class="reject">削除/凍結</span>' : ""}
      ${!p.has_file ? '<span class="reject">file_urlなし</span>' : ""}
      <br>${p.artist || ""} ${p.character ? "/ " + p.character : ""}
    </div>
    <div class="btns">
      <button class="ba">採用 (A)</button>
      <button class="br">不採用 (X)</button>
    </div>`;
  d.addEventListener("click", () => setFocus(i));
  d.querySelector(".ba").addEventListener("click", (e) => { e.stopPropagation(); decide(i, "adopt"); });
  d.querySelector(".br").addEventListener("click", (e) => { e.stopPropagation(); decide(i, "reject"); });
  grid.appendChild(d);
  return d;
});

function visibleIdx() {
  return POSTS.map((p, i) => i).filter((i) => {
    const s = state[POSTS[i].id] || "undecided";
    return filter === "all" || s === filter;
  });
}
function render() {
  const vis = new Set(visibleIdx());
  cards.forEach((c, i) => {
    c.style.display = vis.has(i) ? "" : "none";
    c.dataset.state = state[POSTS[i].id] || "";
    c.classList.toggle("focus", i === focusIdx);
  });
  const n = (s) => POSTS.filter((p) => (state[p.id] || "undecided") === s).length;
  document.getElementById("counts").innerHTML =
    `全${POSTS.length} <span class="adopt">採用 ${n("adopt")}</span> ` +
    `<span class="reject">不採用 ${n("reject")}</span> 未定 ${n("undecided")}`;
}
function setFocus(i) {
  focusIdx = i; render();
  cards[i].scrollIntoView({ block: "nearest", behavior: "smooth" });
}
function move(dir) {
  const vis = visibleIdx();
  const pos = vis.indexOf(focusIdx);
  const next = vis[Math.min(vis.length - 1, Math.max(0, pos + dir))];
  if (next !== undefined) setFocus(next);
}
function decide(i, s) {
  if (s === "undecided") delete state[POSTS[i].id];
  else state[POSTS[i].id] = s;
  localStorage.setItem(KEY, JSON.stringify(state));
  focusIdx = i; render(); move(1);
}
document.addEventListener("keydown", (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k === "a") decide(focusIdx, "adopt");
  else if (k === "x") decide(focusIdx, "reject");
  else if (k === "u") decide(focusIdx, "undecided");
  else if (k === "j" || k === "arrowright" || k === "arrowdown") { e.preventDefault(); move(1); }
  else if (k === "k" || k === "arrowleft" || k === "arrowup") { e.preventDefault(); move(-1); }
});
document.querySelectorAll("[data-filter]").forEach((b) => {
  b.addEventListener("click", () => {
    filter = b.dataset.filter;
    document.querySelectorAll("[data-filter]").forEach((x) => x.classList.toggle("on", x === b));
    const vis = visibleIdx();
    if (vis.length && !vis.includes(focusIdx)) focusIdx = vis[0];
    render();
  });
});
document.getElementById("export").addEventListener("click", () => {
  const adopted = POSTS.filter((p) => state[p.id] === "adopt");
  if (!adopted.length) { alert("採用がまだない"); return; }
  const payload = { exported_at: new Date().toISOString(), count: adopted.length,
                    ids: adopted.map((p) => p.id), posts: adopted };
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 1)], { type: "application/json" }));
  a.download = "danbooru-adopted.json"; a.click(); URL.revokeObjectURL(a.href);
});
render();
</script></body></html>
"""

def get_json(url):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=30) as f:
        return json.load(f)

ap = argparse.ArgumentParser()
ap.add_argument("candidates")
ap.add_argument("-o", "--out", default="classifier.html")
args = ap.parse_args()

data = json.loads(pathlib.Path(args.candidates).read_text())
ids = data["ids"] if isinstance(data, dict) else data
print(f"candidates: {len(ids)}")

posts = []
for i, pid in enumerate(ids, 1):
    try:
        p = get_json(f"https://danbooru.donmai.us/posts/{pid}.json")
    except Exception as e:
        print(f"  skip {pid}: {e}")
        continue
    posts.append({
        "id": p["id"],
        "rating": p.get("rating", "?"),
        "ext": p.get("file_ext", ""),
        "width": p.get("image_width"), "height": p.get("image_height"),
        "preview": p.get("large_file_url") or p.get("preview_file_url") or "",
        "artist": p.get("tag_string_artist", ""),
        "character": p.get("tag_string_character", ""),
        "deleted": bool(p.get("is_deleted") or p.get("is_banned")),
        "has_file": bool(p.get("file_url")),
    })
    if i % 20 == 0:
        print(f"  {i}/{len(ids)}")
    time.sleep(0.3)

key = "slp-classify:" + hashlib.sha1(",".join(map(str, ids)).encode()).hexdigest()[:12]
html = TEMPLATE.replace("__POSTS__", json.dumps(posts, ensure_ascii=False)).replace("__KEY__", key)
pathlib.Path(args.out).write_text(html)
print(f"wrote {args.out} ({len(posts)} posts)")
