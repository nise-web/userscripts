// ==UserScript==
// @name         Danbooru LoRA素材ピッカー
// @namespace    sharo-lora-picker
// @version      0.4.0
// @description  Danbooruを徘徊しながら素材候補をフォルダ別にワンクリックで拾い、一覧で重複・差分を間引いて却下し、JSONで書き出す
// @match        https://danbooru.donmai.us/*
// @updateURL    https://raw.githubusercontent.com/TerunaKisamami/userscripts/main/danbooru-picker.user.js
// @downloadURL  https://raw.githubusercontent.com/TerunaKisamami/userscripts/main/danbooru-picker.user.js
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(() => {
  "use strict";

  const KEY_V1 = "sharo-lora-picker:candidates:v1";
  const KEY = "sharo-lora-picker:candidates:v2";
  const DEFAULT_FOLDER = "デフォルト";

  // store = { current: フォルダ名, folders: { フォルダ名: { postId: {tags, thumb, picked_at} } } }
  const load = () => {
    try {
      const v2 = JSON.parse(localStorage.getItem(KEY));
      if (v2 && v2.folders) return v2;
    } catch { /* fallthrough */ }
    // v1（フォルダなし）からの移行
    let old = {};
    try { old = JSON.parse(localStorage.getItem(KEY_V1)) || {}; } catch { old = {}; }
    return { current: DEFAULT_FOLDER, folders: { [DEFAULT_FOLDER]: old } };
  };
  let store = load();
  if (!store.folders[store.current]) store.current = Object.keys(store.folders)[0] || DEFAULT_FOLDER;
  if (!store.folders[store.current]) store.folders[store.current] = {};
  const save = () => localStorage.setItem(KEY, JSON.stringify(store));
  save(); // 移行結果を確定させる
  const cur = () => store.folders[store.current];
  const folderOf = (id) =>
    Object.keys(store.folders).find((name) => store.folders[name][id]) || null;

  const style = document.createElement("style");
  style.textContent = `
    .slp-btn {
      position: absolute; top: 4px; right: 4px; z-index: 50;
      width: 30px; height: 30px; border-radius: 50%;
      border: 2px solid rgba(255,255,255,.9);
      background: rgba(0,0,0,.55); color: #fff;
      font-size: 18px; line-height: 1; cursor: pointer;
      display: flex; align-items: center; justify-content: center;
      padding: 0; user-select: none;
    }
    .slp-btn:hover { background: rgba(0,0,0,.85); }
    .slp-btn.slp-on { background: #2e9e5b; }
    .slp-btn.slp-other { background: #b07d2b; font-size: 14px; }
    .slp-wrap { position: relative; display: inline-block; }
    article.slp-picked img { outline: 3px solid #2e9e5b; outline-offset: -3px; }
    article.slp-other-folder img { outline: 3px solid #b07d2b; outline-offset: -3px; }
    #slp-panel {
      position: fixed; right: 14px; bottom: 14px; z-index: 9999;
      background: rgba(20,20,24,.92); color: #eee;
      border: 1px solid #444; border-radius: 10px;
      padding: 10px 12px; font-size: 13px;
      display: flex; gap: 8px; align-items: center; flex-wrap: wrap;
      max-width: 92vw; box-shadow: 0 4px 16px rgba(0,0,0,.4);
    }
    #slp-panel button, #slp-panel select {
      background: #333; color: #eee; border: 1px solid #555;
      border-radius: 6px; padding: 4px 10px; cursor: pointer; font-size: 13px;
    }
    #slp-panel button:hover { background: #444; }
    #slp-panel .slp-count { font-weight: bold; color: #7ee2a8; }
    #slp-post-btn {
      position: fixed; right: 14px; bottom: 64px; z-index: 9999;
      padding: 8px 16px; border-radius: 999px; cursor: pointer;
      border: 2px solid rgba(255,255,255,.9);
      background: rgba(0,0,0,.65); color: #fff; font-size: 14px;
    }
    #slp-post-btn.slp-on { background: #2e9e5b; }
    #slp-overlay {
      position: fixed; inset: 0; z-index: 10000; overflow-y: auto;
      background: rgba(12,12,16,.96); color: #eee; padding: 18px;
    }
    #slp-overlay .slp-head {
      display: flex; gap: 10px; align-items: center; flex-wrap: wrap;
      margin-bottom: 14px; font-size: 15px;
      position: sticky; top: -18px; padding: 14px 0 10px;
      background: rgba(12,12,16,.96); z-index: 1;
    }
    #slp-overlay .slp-head button, #slp-overlay .slp-head select {
      background: #333; color: #eee; border: 1px solid #555;
      border-radius: 6px; padding: 5px 12px; cursor: pointer; font-size: 14px;
    }
    #slp-overlay .slp-tab.slp-active { background: #2e5e8e; }
    #slp-grid {
      display: grid; gap: 12px;
      grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
    }
    .slp-card {
      background: #222228; border: 3px solid #2e9e5b; border-radius: 10px;
      overflow: hidden; cursor: pointer;
    }
    .slp-card img {
      width: 100%; height: 220px; object-fit: contain;
      background: #111; display: block;
    }
    .slp-card .slp-meta { padding: 6px 10px; font-size: 12px; color: #bbb; }
    .slp-card .slp-meta a { color: #8ec5f5; }
    .slp-card button {
      width: calc(100% - 16px); margin: 0 8px 10px; padding: 7px 0;
      border-radius: 6px; border: 1px solid #555; cursor: pointer;
      background: #333; color: #eee; font-size: 14px;
    }
    .slp-card button:hover { background: #8e2e2e; }
    .slp-card.slp-group { border-color: var(--slp-gc, #e0a83c); }
    .slp-card .slp-badge {
      display: inline-block; margin-left: 6px; padding: 1px 7px;
      border-radius: 999px; font-size: 11px; color: #111;
      background: var(--slp-gc, #e0a83c); font-weight: bold;
    }
    .slp-card .slp-keep { color: #7ee2a8; font-weight: bold; margin-left: 6px; }
    .slp-card.slp-rejected { border-color: #8e2e2e; opacity: .45; }
    .slp-card.slp-rejected button:hover { background: #2e9e5b; }
  `;
  document.head.appendChild(style);

  // ---- パネル ----
  const panel = document.createElement("div");
  panel.id = "slp-panel";
  panel.innerHTML = `
    <select id="slp-folder" title="保存先フォルダ"></select>
    <button id="slp-folder-new" type="button" title="フォルダを新規作成">＋フォルダ</button>
    <span>候補 <span class="slp-count">0</span> 件</span>
    <button id="slp-list" type="button">一覧・却下</button>
    <button id="slp-export" type="button">JSON書き出し</button>
    <button id="slp-clear" type="button">全消去</button>
  `;
  document.body.appendChild(panel);
  const countEl = panel.querySelector(".slp-count");
  const folderSel = panel.querySelector("#slp-folder");

  const refreshPanel = () => {
    folderSel.innerHTML = "";
    for (const name of Object.keys(store.folders)) {
      const opt = document.createElement("option");
      opt.value = name;
      opt.textContent = `${name} (${Object.keys(store.folders[name]).length})`;
      opt.selected = name === store.current;
      folderSel.appendChild(opt);
    }
    countEl.textContent = Object.keys(cur()).length;
  };

  folderSel.addEventListener("change", () => {
    store.current = folderSel.value;
    save();
    refreshPanel();
    decorateAll();
    refreshPostBtn();
  });

  panel.querySelector("#slp-folder-new").addEventListener("click", () => {
    const name = prompt("新しいフォルダ名（絵師名など）");
    if (!name || !name.trim()) return;
    const trimmed = name.trim();
    if (!store.folders[trimmed]) store.folders[trimmed] = {};
    store.current = trimmed;
    save();
    refreshPanel();
    decorateAll();
    refreshPostBtn();
  });

  panel.querySelector("#slp-export").addEventListener("click", () => {
    const picked = cur();
    const ids = Object.keys(picked).map(Number).sort((a, b) => a - b);
    if (!ids.length) { alert(`フォルダ「${store.current}」に候補がまだない`); return; }
    const payload = {
      exported_at: new Date().toISOString(),
      folder: store.current,
      count: ids.length,
      ids,
      posts: ids.map((id) => ({ id, ...picked[id] })),
    };
    const blob = new Blob([JSON.stringify(payload, null, 1)], { type: "application/json" });
    const a = document.createElement("a");
    const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "");
    const safeFolder = store.current.replace(/[\\/:*?"<>|]/g, "_");
    a.href = URL.createObjectURL(blob);
    a.download = `danbooru-candidates-${safeFolder}-${stamp}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  });

  panel.querySelector("#slp-clear").addEventListener("click", () => {
    const n = Object.keys(cur()).length;
    if (!confirm(`フォルダ「${store.current}」の候補 ${n} 件を全部消す？`)) return;
    store.folders[store.current] = {};
    save();
    refreshPanel();
    decorateAll();
    refreshPostBtn();
  });

  const toggle = (id, tags, thumb) => {
    const picked = cur();
    if (picked[id]) delete picked[id];
    else picked[id] = { tags: tags || "", thumb: thumb || "",
                        picked_at: new Date().toISOString() };
    save();
    refreshPanel();
  };

  // ---- 一覧ページ：サムネイルに＋ボタン ----
  const decorate = (article) => {
    if (article.dataset.slpDone) return;
    const id = article.dataset.id;
    if (!id) return;
    article.dataset.slpDone = "1";
    const host = article.querySelector("a.post-preview-link") || article;
    host.classList.add("slp-wrap");

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "slp-btn";
    const sync = () => {
      const inCur = !!cur()[id];
      const other = inCur ? null : folderOf(id);
      const label = inCur ? "✓" : other ? "✓" : "+";
      if (btn.textContent !== label) btn.textContent = label;
      btn.classList.toggle("slp-on", inCur);
      btn.classList.toggle("slp-other", !!other);
      btn.title = inCur
        ? `「${store.current}」に入ってる（クリックで解除）`
        : other
          ? `「${other}」に入ってる（クリックで「${store.current}」にも追加）`
          : `素材候補に追加（保存先: ${store.current}）`;
      article.classList.toggle("slp-picked", inCur);
      article.classList.toggle("slp-other-folder", !!other);
    };
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const img = article.querySelector("img");
      toggle(id, article.dataset.tags || "", img ? (img.currentSrc || img.src) : "");
      sync();
    });
    host.appendChild(btn);
    sync();
    article._slpSync = sync;
  };

  const decorateAll = () => {
    document.querySelectorAll("article.post-preview").forEach((a) => {
      if (a._slpSync) a._slpSync();
      else decorate(a);
    });
  };

  // ---- 個別投稿ページ：浮動ボタン＋Pキー ----
  let postBtn = null;
  const postMatch = location.pathname.match(/^\/posts\/(\d+)$/);
  const refreshPostBtn = () => {
    if (!postBtn || !postMatch) return;
    const inCur = !!cur()[postMatch[1]];
    const other = inCur ? null : folderOf(postMatch[1]);
    postBtn.textContent = inCur
      ? `✓ 「${store.current}」入り（Pで解除）`
      : other
        ? `✓ 「${other}」入り（Pで「${store.current}」にも追加）`
        : `＋ 「${store.current}」に追加（P）`;
    postBtn.classList.toggle("slp-on", inCur);
  };
  if (postMatch) {
    postBtn = document.createElement("button");
    postBtn.id = "slp-post-btn";
    postBtn.type = "button";
    const postThumb = () => document.querySelector("#image")?.src || "";
    postBtn.addEventListener("click", () => {
      toggle(postMatch[1], "", postThumb());
      refreshPostBtn();
    });
    document.body.appendChild(postBtn);
    refreshPostBtn();
    document.addEventListener("keydown", (e) => {
      if (e.key.toLowerCase() !== "p" || e.metaKey || e.ctrlKey || e.altKey) return;
      if (document.querySelector("#slp-overlay")) return;
      const t = e.target;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" ||
                t.tagName === "SELECT" || t.isContentEditable)) return;
      toggle(postMatch[1], "", postThumb());
      refreshPostBtn();
    });
  }

  // ---- 一覧・却下オーバーレイ ----
  const openList = async () => {
    document.querySelector("#slp-overlay")?.remove();
    const overlay = document.createElement("div");
    overlay.id = "slp-overlay";
    overlay.innerHTML = `
      <div class="slp-head">
        <strong>候補一覧</strong>
        <span class="slp-tabs"></span>
        <span>残り <span class="slp-remain"></span> 件</span>
        <span style="color:#999">カードか「却下」をクリックで却下、もう一度で戻す</span>
        <button type="button" class="slp-dedup">重複・差分を検出</button>
        <button type="button" class="slp-thin" disabled>各グループ1枚残して間引く</button>
        <span class="slp-dedup-status" style="color:#e0c98a"></span>
        <button type="button" class="slp-rename">フォルダ名変更</button>
        <button type="button" class="slp-delete">フォルダ削除</button>
        <button type="button" class="slp-close">閉じる（Esc）</button>
      </div>
      <div id="slp-grid"></div>`;
    document.body.appendChild(overlay);
    const grid = overlay.querySelector("#slp-grid");
    const tabsEl = overlay.querySelector(".slp-tabs");
    const remainEl = overlay.querySelector(".slp-remain");
    let removed = {}; // この画面で却下した分（戻す用）。フォルダ切替でリセット

    const close = () => {
      overlay.remove();
      document.removeEventListener("keydown", onKey);
      refreshPanel();
      decorateAll();
      refreshPostBtn();
    };
    const onKey = (e) => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    overlay.querySelector(".slp-close").addEventListener("click", close);

    overlay.querySelector(".slp-rename").addEventListener("click", () => {
      const name = prompt("新しいフォルダ名", store.current);
      if (!name || !name.trim() || name.trim() === store.current) return;
      const trimmed = name.trim();
      if (store.folders[trimmed]) { alert(`「${trimmed}」は既にある`); return; }
      store.folders[trimmed] = store.folders[store.current];
      delete store.folders[store.current];
      store.current = trimmed;
      save();
      render();
    });

    overlay.querySelector(".slp-delete").addEventListener("click", () => {
      const names = Object.keys(store.folders);
      if (names.length <= 1) { alert("最後のフォルダは消せない"); return; }
      const n = Object.keys(cur()).length;
      if (!confirm(`フォルダ「${store.current}」（候補 ${n} 件）を削除する？`)) return;
      delete store.folders[store.current];
      store.current = Object.keys(store.folders)[0];
      save();
      render();
    });

    // 重複・差分グループ（検出後に id -> {group, keep} を入れる）。フォルダ切替でリセット
    let groupOf = null;
    let groupList = [];

    const render = async () => {
      removed = {};
      groupOf = null;
      groupList = [];
      overlay.querySelector(".slp-thin").disabled = true;
      overlay.querySelector(".slp-dedup-status").textContent = "";
      tabsEl.innerHTML = "";
      for (const name of Object.keys(store.folders)) {
        const tab = document.createElement("button");
        tab.type = "button";
        tab.className = "slp-tab" + (name === store.current ? " slp-active" : "");
        tab.textContent = `${name} (${Object.keys(store.folders[name]).length})`;
        tab.addEventListener("click", () => {
          store.current = name;
          save();
          render();
        });
        tabsEl.appendChild(tab);
      }

      const picked = cur();
      const ids = Object.keys(picked).sort((a, b) =>
        (picked[b].picked_at || "").localeCompare(picked[a].picked_at || "") ||
        Number(b) - Number(a));
      grid.innerHTML = ids.length
        ? ""
        : `<p style="color:#999">このフォルダには候補がない</p>`;
      const syncHead = () => {
        remainEl.textContent = ids.filter((id) => cur()[id]).length;
        refreshPanel();
      };
      const cards = {};
      overlay._slpCards = cards;
      overlay._slpIds = ids;
      overlay._slpRemoved = () => removed;
      overlay._slpSyncHead = syncHead;
      for (const id of ids) {
        const card = document.createElement("div");
        card.className = "slp-card";
        card.innerHTML = `
          <img loading="lazy" alt="" src="${picked[id].thumb || ""}">
          <div class="slp-meta">
            <a href="/posts/${id}" target="_blank" rel="noopener">#${id}</a><span class="slp-group-info"></span>
          </div>
          <button type="button">却下</button>`;
        const btn = card.querySelector("button");
        card.addEventListener("click", (e) => {
          if (e.target.tagName === "A") return;
          const folder = cur();
          if (folder[id]) { removed[id] = folder[id]; delete folder[id]; }
          else if (removed[id]) { folder[id] = removed[id]; delete removed[id]; }
          save();
          const rejected = !folder[id];
          card.classList.toggle("slp-rejected", rejected);
          btn.textContent = rejected ? "戻す" : "却下";
          syncHead();
        });
        grid.appendChild(card);
        cards[id] = card;
      }
      syncHead();

      // サムネイル未保存の分はAPIで補う
      const missing = ids.filter((id) => !cur()[id]?.thumb && !removed[id]?.thumb);
      for (let i = 0; i < missing.length; i += 100) {
        const chunk = missing.slice(i, i + 100);
        try {
          const res = await fetch(`/posts.json?tags=id:${chunk.join(",")}&limit=200`);
          for (const post of await res.json()) {
            const entry = cur()[post.id] || removed[post.id];
            if (entry && post.preview_file_url) {
              entry.thumb = post.preview_file_url;
              entry.md5 = post.md5 || entry.md5;
              entry.parent_id = post.parent_id || null;
              entry.image_width = post.image_width;
              entry.image_height = post.image_height;
              entry.file_size = post.file_size;
              const img = cards[post.id]?.querySelector("img");
              if (img) img.src = post.preview_file_url;
            }
          }
          save();
        } catch { /* 補えなくても一覧自体は使える */ }
      }
    };

    // ---- 重複・差分の検出と間引き ----
    // 判定は3系統: 同一md5（完全な同一画像）/ 親子関係（Danbooru上の差分）/
    // dHash距離<=6（見た目がほぼ同じ。harukix全88件で校正済み:
    // 親子差分9/12組が距離3以下、無関係ペアの最小は9だった）
    const GROUP_COLORS = ["#e0a83c", "#4cc3ff", "#ff7eb6", "#9be15d", "#c792ff",
                          "#ff8a5c", "#5ce0c8", "#f5e663", "#7ea8ff", "#ff6b6b"];
    const entryOf = (id) => cur()[id] || overlay._slpRemoved()[id];
    const pixelsOf = (id) => {
      const e = entryOf(id) || {};
      return (e.image_width || 0) * (e.image_height || 0);
    };

    const fetchMeta = async (ids) => {
      const need = ids.filter((id) => entryOf(id) && (!entryOf(id).md5 || !entryOf(id).preview));
      for (let i = 0; i < need.length; i += 100) {
        const chunk = need.slice(i, i + 100);
        const res = await fetch(`/posts.json?tags=id:${chunk.join(",")}&limit=200`);
        for (const post of await res.json()) {
          const entry = entryOf(String(post.id));
          if (!entry) continue;
          entry.md5 = post.md5 || entry.md5;
          entry.parent_id = post.parent_id || null;
          entry.image_width = post.image_width;
          entry.image_height = post.image_height;
          entry.file_size = post.file_size;
          if (!entry.thumb && post.preview_file_url) entry.thumb = post.preview_file_url;
          entry.preview = post.preview_file_url || entry.preview;
        }
      }
      // md5取得済みでもpreview URLが無い分はサムネイルで代用する
      for (const id of ids) {
        const e = entryOf(id);
        if (e && !e.preview) e.preview = e.thumb;
      }
      save();
    };

    const dhash = (url) => new Promise((resolve) => {
      if (!url) return resolve(null);
      const img = new Image();
      img.crossOrigin = "anonymous"; // cdn.donmai.us は ACAO:* なのでcanvasが汚れない
      const timer = setTimeout(() => resolve(null), 20000);
      img.onload = () => {
        clearTimeout(timer);
        try {
          const c = document.createElement("canvas");
          c.width = 9; c.height = 8;
          const ctx = c.getContext("2d", { willReadFrequently: true });
          ctx.drawImage(img, 0, 0, 9, 8);
          const px = ctx.getImageData(0, 0, 9, 8).data;
          const gray = [];
          for (let i = 0; i < 72; i++) {
            gray.push(0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2]);
          }
          let hi = 0, lo = 0, bit = 0;
          for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++, bit++) {
            if (gray[y * 9 + x] > gray[y * 9 + x + 1]) {
              if (bit < 32) hi |= (1 << bit); else lo |= (1 << (bit - 32));
            }
          }
          resolve([hi, lo]);
        } catch { resolve(null); }
      };
      img.onerror = () => { clearTimeout(timer); resolve(null); };
      img.src = url;
    });
    const popcount = (n) => { n = n >>> 0; let c = 0; while (n) { n &= n - 1; c++; } return c; };
    const hashDist = (a, b) => popcount(a[0] ^ b[0]) + popcount(a[1] ^ b[1]);

    overlay.querySelector(".slp-dedup").addEventListener("click", async () => {
      const status = overlay.querySelector(".slp-dedup-status");
      const thinBtn = overlay.querySelector(".slp-thin");
      const ids = (overlay._slpIds || []).filter((id) => entryOf(id));
      if (ids.length < 2) { status.textContent = "候補が2件未満"; return; }
      status.textContent = "メタデータ取得中…";
      try { await fetchMeta(ids); } catch { status.textContent = "API取得に失敗"; return; }
      status.textContent = "画像を照合中…";
      const hashes = {};
      let hashFail = 0;
      const queue = [...ids];
      await Promise.all(Array.from({ length: 6 }, async () => {
        while (queue.length) {
          const id = queue.shift();
          hashes[id] = await dhash(entryOf(id)?.preview);
          if (!hashes[id]) hashFail++;
        }
      }));

      // union-find で3系統の判定を束ねる
      const parent = Object.fromEntries(ids.map((id) => [id, id]));
      const find = (x) => (parent[x] === x ? x : (parent[x] = find(parent[x])));
      const union = (a, b) => { a = find(a); b = find(b); if (a !== b) parent[a] = b; };
      const byMd5 = {};
      for (const id of ids) {
        const md5 = entryOf(id)?.md5;
        if (md5) { if (byMd5[md5]) union(byMd5[md5], id); else byMd5[md5] = id; }
        const pid = entryOf(id)?.parent_id;
        if (pid && parent[String(pid)]) union(id, String(pid));
      }
      for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
        const a = hashes[ids[i]], b = hashes[ids[j]];
        if (a && b && hashDist(a, b) <= 6) union(ids[i], ids[j]);
      }
      const buckets = {};
      for (const id of ids) (buckets[find(id)] ||= []).push(id);
      groupList = Object.values(buckets).filter((g) => g.length >= 2);
      // 各グループの「残す候補」= 現在残っている中で解像度最大（同点はファイルサイズ→拾った順）
      groupOf = {};
      groupList.forEach((members, gi) => {
        const alive = members.filter((id) => cur()[id]);
        const pool = alive.length ? alive : members;
        const keep = [...pool].sort((a, b) =>
          pixelsOf(b) - pixelsOf(a) ||
          (entryOf(b)?.file_size || 0) - (entryOf(a)?.file_size || 0) ||
          (entryOf(a)?.picked_at || "").localeCompare(entryOf(b)?.picked_at || ""))[0];
        for (const id of members) groupOf[id] = { group: gi, keep: id === keep };
      });

      // 表示: グループを前に寄せて隣り合わせにし、色とバッジを付ける
      const cards = overlay._slpCards;
      const ordered = [
        ...groupList.flatMap((members) =>
          [...members].sort((a, b) => pixelsOf(b) - pixelsOf(a))),
        ...ids.filter((id) => !groupOf[id]),
      ];
      for (const id of ordered) if (cards[id]) grid.appendChild(cards[id]);
      for (const id of ids) {
        const card = cards[id];
        if (!card) continue;
        const info = card.querySelector(".slp-group-info");
        const g = groupOf[id];
        card.classList.toggle("slp-group", !!g);
        if (g) {
          card.style.setProperty("--slp-gc", GROUP_COLORS[g.group % GROUP_COLORS.length]);
          info.innerHTML =
            `<span class="slp-badge">差分${g.group + 1}・${groupList[g.group].length}枚</span>` +
            (g.keep ? `<span class="slp-keep">残す候補</span>` : "");
        } else {
          card.style.removeProperty("--slp-gc");
          info.innerHTML = "";
        }
      }
      const thinCount = groupList.reduce((n, members) =>
        n + members.filter((id) => cur()[id] && !groupOf[id].keep).length, 0);
      thinBtn.disabled = thinCount === 0;
      status.textContent = groupList.length
        ? `グループ${groupList.length}件、間引き対象${thinCount}枚` +
          (hashFail ? `（画像照合できなかった分${hashFail}件）` : "")
        : "重複・差分は見つからなかった" + (hashFail ? `（照合失敗${hashFail}件）` : "");
    });

    overlay.querySelector(".slp-thin").addEventListener("click", () => {
      if (!groupList.length) return;
      const targets = groupList.flatMap((members) => {
        // 残す候補が手動で却下されていたら、残っている中で解像度最大を残す
        const alive = members.filter((id) => cur()[id]);
        if (alive.length <= 1) return [];
        const keep = alive.find((id) => groupOf[id].keep) ||
          [...alive].sort((a, b) => pixelsOf(b) - pixelsOf(a))[0];
        return alive.filter((id) => id !== keep);
      });
      if (!targets.length) return;
      if (!confirm(`${targets.length}枚を却下して各グループ1枚だけ残す？（カードをクリックすれば戻せる）`)) return;
      const removed = overlay._slpRemoved();
      for (const id of targets) {
        removed[id] = cur()[id];
        delete cur()[id];
        const card = overlay._slpCards[id];
        if (card) {
          card.classList.add("slp-rejected");
          card.querySelector("button").textContent = "戻す";
        }
      }
      save();
      overlay.querySelector(".slp-thin").disabled = true;
      overlay.querySelector(".slp-dedup-status").textContent =
        `${targets.length}枚を間引いた（戻すならカードをクリック）`;
      overlay._slpSyncHead();
    });

    render();
  };
  panel.querySelector("#slp-list").addEventListener("click", openList);

  refreshPanel();
  decorateAll();
  // 後から増えたサムネイルにも付ける。ただし画像の遅延読み込み等で
  // DOM変更が大量に起きるため、件数が変わったときだけ・間引いて処理する
  let knownCount = document.querySelectorAll("article.post-preview").length;
  let timer = null;
  new MutationObserver(() => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      const n = document.querySelectorAll("article.post-preview").length;
      if (n !== knownCount) { knownCount = n; decorateAll(); }
    }, 800);
  }).observe(document.body, { childList: true, subtree: true });
})();
