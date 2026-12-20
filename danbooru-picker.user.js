// ==UserScript==
// @name         Danbooru LoRA素材ピッカー
// @namespace    sharo-lora-picker
// @version      0.4.1
// @description  Danbooruを徘徊しながら素材候補をフォルダ別にワンクリックで拾い、一覧で重複・差分を間引いて却下し、JSONで書き出す
// @match        https://danbooru.donmai.us/*
// @updateURL    https://raw.githubusercontent.com/TerunaKisamami/userscripts/main/danbooru-picker.user.js
// @downloadURL  https://raw.githubusercontent.com/TerunaKisamami/userscripts/main/danbooru-picker.user.js
// @grant        none
// @noframes
// @run-at       document-idle
// ==/UserScript==

(() => {
  "use strict";

  const KEY_V1 = "sharo-lora-picker:candidates:v1";
  const KEY = "sharo-lora-picker:candidates:v2";
  const KEY_BACKUP = "sharo-lora-picker:candidates:v2:corrupt-backup";
  const DEFAULT_FOLDER = "デフォルト";
  const RESERVED_KEYS = new Set(["__proto__", "prototype", "constructor"]);
  const hasOwn = (obj, key) => obj != null && Object.prototype.hasOwnProperty.call(obj, key);
  const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  const isValidPostId = (id) => {
    const s = String(id);
    if (!/^\d+$/.test(s)) return false;
    const n = Number(s);
    return Number.isSafeInteger(n) && n > 0;
  };
  const isSafeFolderName = (name) => {
    if (typeof name !== "string") return false;
    const trimmed = name.trim();
    return trimmed.length > 0 && !RESERVED_KEYS.has(trimmed);
  };
  const sanitizeThumbUrl = (url) => {
    if (typeof url !== "string") return "";
    const trimmed = url.trim();
    if (/^https?:\/\//i.test(trimmed) || /^\/(?!\/)/.test(trimmed)) return trimmed;
    return "";
  };
  const sanitizeFilenameSegment = (name) => {
    const cleaned = String(name || "")
      .replace(/[\\/:*?"<>|\x00-\x1f]/g, "_")
      .replace(/^\.+|\.+$/g, "_")
      .trim();
    return cleaned || "folder";
  };

  const sanitizeFolderEntries = (rawFolder) => {
    const clean = {};
    if (!isPlainObject(rawFolder)) return clean;
    for (const key of Object.keys(rawFolder)) {
      if (!isValidPostId(key)) continue;
      const val = rawFolder[key];
      if (!isPlainObject(val)) continue;
      clean[key] = { ...val };
    }
    return clean;
  };

  const createEmptyStore = () => ({
    current: DEFAULT_FOLDER,
    folders: { [DEFAULT_FOLDER]: {} },
  });

  const normalizeV2Store = (raw) => {
    if (!isPlainObject(raw) || !isPlainObject(raw.folders)) return null;
    const folders = {};
    for (const name of Object.keys(raw.folders)) {
      if (!isSafeFolderName(name)) continue;
      const val = raw.folders[name];
      if (!isPlainObject(val)) continue;
      folders[name] = sanitizeFolderEntries(val);
    }
    const names = Object.keys(folders);
    if (!names.length) folders[DEFAULT_FOLDER] = {};
    const current = (typeof raw.current === "string" && hasOwn(folders, raw.current))
      ? raw.current
      : Object.keys(folders)[0];
    return { current, folders };
  };

  // store = { current: フォルダ名, folders: { フォルダ名: { postId: {tags, thumb, picked_at} } } }
  const loadStore = (storage) => {
    let rawV2 = null;
    try { rawV2 = storage.getItem(KEY); } catch {
      return { store: createEmptyStore(), migrated: false, corruptedRaw: null, storageError: true };
    }
    if (rawV2 !== null) {
      try {
        const parsed = JSON.parse(rawV2);
        const normalized = normalizeV2Store(parsed);
        if (normalized) {
          return { store: normalized, migrated: false, corruptedRaw: null, storageError: false };
        }
      } catch { /* fallthrough to corrupt handling */ }
      return { store: createEmptyStore(), migrated: false, corruptedRaw: rawV2, storageError: false };
    }

    // v1（フォルダなし）からの移行
    let rawV1 = null;
    try { rawV1 = storage.getItem(KEY_V1); } catch { rawV1 = null; }
    if (rawV1 !== null) {
      try {
        const parsedV1 = JSON.parse(rawV1);
        if (isPlainObject(parsedV1)) {
          return {
            store: { current: DEFAULT_FOLDER, folders: { [DEFAULT_FOLDER]: sanitizeFolderEntries(parsedV1) } },
            migrated: true,
            corruptedRaw: null,
            storageError: false,
          };
        }
      } catch { /* fallthrough */ }
      return { store: createEmptyStore(), migrated: false, corruptedRaw: rawV1, storageError: false };
    }

    return { store: createEmptyStore(), migrated: false, corruptedRaw: null, storageError: false };
  };

  const saveStore = (storage, data) => {
    try {
      storage.setItem(KEY, JSON.stringify(data));
      return { ok: true, error: null };
    } catch (err) {
      return { ok: false, error: err };
    }
  };

  const buildExportPayload = (folderName, picked, nowIso = new Date().toISOString()) => {
    const safePicked = isPlainObject(picked) ? picked : {};
    const ids = Object.keys(safePicked)
      .filter(isValidPostId)
      .map(Number)
      .sort((a, b) => a - b);
    return {
      exported_at: nowIso,
      folder: folderName,
      count: ids.length,
      ids,
      posts: ids.map((id) => ({ id, ...safePicked[String(id)] })),
    };
  };

  const popcount = (n) => { n = n >>> 0; let c = 0; while (n) { n &= n - 1; c++; } return c; };
  const hashDist = (a, b) => popcount(a[0] ^ b[0]) + popcount(a[1] ^ b[1]);

  const pixelsOfEntry = (e) => ((e && e.image_width) || 0) * ((e && e.image_height) || 0);

  const compareKeepPriority = (aEntry, bEntry) =>
    pixelsOfEntry(bEntry) - pixelsOfEntry(aEntry) ||
    ((bEntry && bEntry.file_size) || 0) - ((aEntry && aEntry.file_size) || 0) ||
    String((aEntry && aEntry.picked_at) || "").localeCompare(String((bEntry && bEntry.picked_at) || ""));

  const areAspectRatiosCompatible = (e1, e2, maxRatio = 1.5) => {
    if (!e1 || !e2) return true;
    const w1 = Number(e1.image_width), h1 = Number(e1.image_height);
    const w2 = Number(e2.image_width), h2 = Number(e2.image_height);
    if (!(w1 > 0 && h1 > 0 && w2 > 0 && h2 > 0)) return true;
    const r1 = w1 / h1;
    const r2 = w2 / h2;
    return Math.max(r1 / r2, r2 / r1) <= maxRatio;
  };

  const buildDedupGroups = (ids, getEntry, hashes, isAlive, options = {}) => {
    const maxHashDist = options.maxHashDist ?? 6;
    const maxAspectRatio = options.maxAspectRatio ?? 1.5;
    const parent = new Map(ids.map((id) => [id, id]));
    const find = (x) => {
      let r = x;
      while (parent.get(r) !== r) r = parent.get(r);
      while (parent.get(x) !== r) { const next = parent.get(x); parent.set(x, r); x = next; }
      return r;
    };
    const union = (a, b) => {
      const ra = find(a), rb = find(b);
      if (ra !== rb) parent.set(ra, rb);
    };

    const byMd5 = new Map();
    const byParent = new Map();
    for (const id of ids) {
      const entry = getEntry(id);
      const md5 = entry && entry.md5;
      if (md5) {
        if (byMd5.has(md5)) union(byMd5.get(md5), id);
        else byMd5.set(md5, id);
      }
      const pid = entry && entry.parent_id != null ? String(entry.parent_id) : "";
      if (pid && isValidPostId(pid)) {
        if (parent.has(pid)) union(id, pid);
        if (byParent.has(pid)) union(byParent.get(pid), id);
        else byParent.set(pid, id);
      }
    }

    for (let i = 0; i < ids.length; i++) {
      const idA = ids[i];
      const a = hashes[idA];
      if (!a) continue;
      const entryA = getEntry(idA);
      for (let j = i + 1; j < ids.length; j++) {
        const idB = ids[j];
        const b = hashes[idB];
        if (!b) continue;
        if (hashDist(a, b) <= maxHashDist && areAspectRatiosCompatible(entryA, getEntry(idB), maxAspectRatio)) {
          union(idA, idB);
        }
      }
    }

    const buckets = new Map();
    for (const id of ids) {
      const root = find(id);
      if (!buckets.has(root)) buckets.set(root, []);
      buckets.get(root).push(id);
    }
    const groupList = [...buckets.values()].filter((g) => g.length >= 2);
    const groupOf = Object.create(null);
    groupList.forEach((members, gi) => {
      const alive = members.filter((id) => isAlive(id));
      const pool = alive.length ? alive : members;
      const keep = [...pool].sort((a, b) => compareKeepPriority(getEntry(a), getEntry(b)))[0];
      for (const id of members) groupOf[id] = { group: gi, keep: id === keep };
    });
    return { groupList, groupOf };
  };

  const selectThinTargets = (groupList, groupOf, isAlive, getEntry) =>
    groupList.flatMap((members) => {
      const alive = members.filter((id) => isAlive(id));
      if (alive.length <= 1) return [];
      const keep = alive.find((id) => groupOf[id] && groupOf[id].keep) ||
        [...alive].sort((a, b) => compareKeepPriority(getEntry(a), getEntry(b)))[0];
      return alive.filter((id) => id !== keep);
    });

  const pureApi = {
    KEY_V1,
    KEY,
    KEY_BACKUP,
    DEFAULT_FOLDER,
    isValidPostId,
    isSafeFolderName,
    sanitizeThumbUrl,
    sanitizeFilenameSegment,
    normalizeV2Store,
    loadStore,
    saveStore,
    buildExportPayload,
    popcount,
    hashDist,
    compareKeepPriority,
    areAspectRatiosCompatible,
    buildDedupGroups,
    selectThinTargets,
  };
  if (typeof module !== "undefined" && module.exports) {
    module.exports = pureApi;
    return;
  }
  if (typeof document === "undefined") return;

  // ---- ブラウザ側ガード ----
  if (window.__slpInstalled) return;
  if (!document.head || !document.body) return;
  if (document.contentType && !document.contentType.includes("html")) return;
  window.__slpInstalled = true;

  const backupCorruptRaw = (raw) => {
    if (raw == null) return;
    try {
      if (!localStorage.getItem(KEY_BACKUP)) {
        localStorage.setItem(KEY_BACKUP, raw);
      }
    } catch { /* quota or storage blocked */ }
  };

  const init = loadStore(localStorage);
  let store = init.store;
  let corruptPending = init.corruptedRaw !== null;
  if (corruptPending) {
    backupCorruptRaw(init.corruptedRaw);
    console.warn("[Danbooru LoRA素材ピッカー] 保存データの読み込みに失敗したため自動上書きを停止しました。バックアップキー:", KEY_BACKUP);
  } else if (init.migrated) {
    // v1 -> v2 の正常移行のみ初回確定する
    saveStore(localStorage, store);
  }

  const cur = () => {
    if (!hasOwn(store.folders, store.current)) {
      const first = Object.keys(store.folders)[0] || DEFAULT_FOLDER;
      if (!hasOwn(store.folders, first)) store.folders[first] = {};
      store.current = first;
    }
    return store.folders[store.current];
  };
  const folderOf = (id) =>
    Object.keys(store.folders).find((name) => hasOwn(store.folders[name], id)) || null;

  // 他タブの変更を上書きしないよう、保存前に最新 localStorage を読み直して差分適用する
  const mutateStore = (mutator, { preferredFolder = store.current, silent = false } = {}) => {
    let confirmedOverwrite = false;
    if (corruptPending) {
      if (silent) return false;
      const ok = confirm(
        "保存データが破損して読み込めなかったため、自動上書きを止めています（元データは localStorage にバックアップ退避済み）。\n現在の状態で新しく上書き保存して続行しますか？"
      );
      if (!ok) return false;
      confirmedOverwrite = true;
    }
    let working;
    if (confirmedOverwrite) {
      working = JSON.parse(JSON.stringify(store));
    } else {
      const latest = loadStore(localStorage);
      if (latest.storageError) {
        if (!silent) alert("ブラウザの保存領域（localStorage）にアクセスできないため保存できませんでした。");
        return false;
      }
      if (latest.corruptedRaw !== null) {
        backupCorruptRaw(latest.corruptedRaw);
        corruptPending = true;
        if (!silent) alert("保存データが破損しているため保存を中止しました。");
        return false;
      }
      working = latest.store;
    }
    if (preferredFolder && hasOwn(working.folders, preferredFolder)) {
      working.current = preferredFolder;
    }
    const result = mutator(working);
    if (result === false) return false;
    const saved = saveStore(localStorage, working);
    if (!saved.ok) {
      if (!silent) {
        alert("ブラウザの保存容量（localStorage）が上限に達したか書き込みに失敗したため、保存できませんでした。\n不要なフォルダをJSON書き出し後に消去してください。");
      }
      return false;
    }
    corruptPending = false;
    store = working;
    return true;
  };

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
    #slp-panel .slp-warn { color: #ff9f6b; font-weight: bold; }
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
    <span class="slp-warn" style="display:none">保存データ破損（退避済）</span>
    <button id="slp-list" type="button">一覧・却下</button>
    <button id="slp-export" type="button">JSON書き出し</button>
    <button id="slp-clear" type="button">全消去</button>
  `;
  document.body.appendChild(panel);
  const countEl = panel.querySelector(".slp-count");
  const folderSel = panel.querySelector("#slp-folder");
  const warnEl = panel.querySelector(".slp-warn");

  const refreshPanel = () => {
    folderSel.textContent = "";
    for (const name of Object.keys(store.folders)) {
      const opt = document.createElement("option");
      opt.value = name;
      opt.textContent = `${name} (${Object.keys(store.folders[name]).length})`;
      opt.selected = name === store.current;
      folderSel.appendChild(opt);
    }
    countEl.textContent = Object.keys(cur()).length;
    warnEl.style.display = corruptPending ? "" : "none";
  };

  folderSel.addEventListener("change", () => {
    const next = folderSel.value;
    mutateStore((s) => {
      if (!hasOwn(s.folders, next)) return false;
      s.current = next;
    }, { preferredFolder: next });
    refreshPanel();
    decorateAll();
    refreshPostBtn();
  });

  panel.querySelector("#slp-folder-new").addEventListener("click", () => {
    const name = prompt("新しいフォルダ名（絵師名など）");
    if (!name || !name.trim()) return;
    const trimmed = name.trim();
    if (!isSafeFolderName(trimmed)) {
      alert(`フォルダ名「${trimmed}」は使用できません`);
      return;
    }
    mutateStore((s) => {
      if (!hasOwn(s.folders, trimmed)) s.folders[trimmed] = {};
      s.current = trimmed;
    }, { preferredFolder: trimmed });
    refreshPanel();
    decorateAll();
    refreshPostBtn();
  });

  panel.querySelector("#slp-export").addEventListener("click", () => {
    const latest = loadStore(localStorage);
    if (!latest.storageError && latest.corruptedRaw === null) {
      const currentName = hasOwn(latest.store.folders, store.current) ? store.current : latest.store.current;
      store = latest.store;
      store.current = currentName;
      refreshPanel();
    }
    const payload = buildExportPayload(store.current, cur());
    if (!payload.count) { alert(`フォルダ「${store.current}」に候補がまだない`); return; }
    const blob = new Blob([JSON.stringify(payload, null, 1)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "");
    const safeFolder = sanitizeFilenameSegment(store.current);
    a.href = url;
    a.download = `danbooru-candidates-${safeFolder}-${stamp}.json`;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  });

  panel.querySelector("#slp-clear").addEventListener("click", () => {
    const targetFolder = store.current;
    const n = Object.keys(cur()).length;
    if (!confirm(`フォルダ「${targetFolder}」の候補 ${n} 件を全部消す？`)) return;
    mutateStore((s) => {
      if (!hasOwn(s.folders, targetFolder)) return false;
      s.folders[targetFolder] = {};
      s.current = targetFolder;
    }, { preferredFolder: targetFolder });
    refreshPanel();
    decorateAll();
    refreshPostBtn();
  });

  const toggle = (rawId, tags, thumb) => {
    const id = String(rawId);
    if (!isValidPostId(id)) return false;
    const targetFolder = store.current;
    const safeThumb = sanitizeThumbUrl(thumb);
    const ok = mutateStore((s) => {
      if (!hasOwn(s.folders, targetFolder)) s.folders[targetFolder] = {};
      s.current = targetFolder;
      const picked = s.folders[targetFolder];
      if (hasOwn(picked, id)) delete picked[id];
      else picked[id] = {
        tags: tags || "",
        thumb: safeThumb,
        picked_at: new Date().toISOString(),
      };
    }, { preferredFolder: targetFolder });
    refreshPanel();
    return ok;
  };

  // ---- 一覧ページ：サムネイルに＋ボタン ----
  const decorate = (article) => {
    if (article.dataset.slpDone && article.querySelector(".slp-btn")) return;
    const id = article.dataset.id;
    if (!id || !isValidPostId(id)) return;
    article.dataset.slpDone = "1";
    const host = article.querySelector("a.post-preview-link") || article;
    host.classList.add("slp-wrap");

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "slp-btn";
    const sync = () => {
      const inCur = hasOwn(cur(), id);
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
      if (a._slpSync && a.querySelector(".slp-btn")) a._slpSync();
      else decorate(a);
    });
  };

  // ---- 個別投稿ページ：浮動ボタン＋Pキー ----
  let postBtn = null;
  const postMatch = location.pathname.match(/^\/posts\/(\d+)\/?$/);
  const refreshPostBtn = () => {
    if (!postBtn || !postMatch) return;
    const inCur = hasOwn(cur(), postMatch[1]);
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
    const postThumb = () => {
      const el = document.querySelector("#image");
      if (!el) return "";
      if (el.tagName === "IMG") return el.currentSrc || el.src || "";
      if (el.tagName === "VIDEO") return el.poster || "";
      return "";
    };
    const postTags = () =>
      document.querySelector("#image-container, .image-container")?.dataset?.tags || "";
    postBtn.addEventListener("click", () => {
      toggle(postMatch[1], postTags(), postThumb());
      refreshPostBtn();
    });
    document.body.appendChild(postBtn);
    refreshPostBtn();
    document.addEventListener("keydown", (e) => {
      if (e.repeat || e.isComposing || e.keyCode === 229) return;
      if (e.key.toLowerCase() !== "p" || e.metaKey || e.ctrlKey || e.altKey) return;
      if (document.querySelector("#slp-overlay")) return;
      const t = e.target;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" ||
                t.tagName === "SELECT" || t.isContentEditable)) return;
      toggle(postMatch[1], postTags(), postThumb());
      refreshPostBtn();
    });
  }

  // セッション内 dHash キャッシュ（localStorage を圧迫せず再検出を高速化）
  const dhashCache = new Map();
  let activeOverlayClose = null;

  // ---- 一覧・却下オーバーレイ ----
  const openList = async () => {
    if (activeOverlayClose) activeOverlayClose();
    // 開く前に他タブの最新状態を反映
    const latest = loadStore(localStorage);
    if (!latest.storageError && latest.corruptedRaw === null) {
      const keepCurrent = hasOwn(latest.store.folders, store.current) ? store.current : latest.store.current;
      store = latest.store;
      store.current = keepCurrent;
      refreshPanel();
    }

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
    const dedupBtn = overlay.querySelector(".slp-dedup");
    const thinBtn = overlay.querySelector(".slp-thin");
    const dedupStatus = overlay.querySelector(".slp-dedup-status");
    let removed = Object.create(null); // この画面で却下した分（戻す用）。フォルダ切替でリセット
    let renderToken = 0;

    // 重複・差分グループ（検出後に id -> {group, keep} を入れる）。フォルダ切替でリセット
    let groupOf = null;
    let groupList = [];

    const close = () => {
      renderToken++;
      overlay.remove();
      document.removeEventListener("keydown", onKey);
      if (activeOverlayClose === close) activeOverlayClose = null;
      refreshPanel();
      decorateAll();
      refreshPostBtn();
    };
    activeOverlayClose = close;
    const onKey = (e) => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    overlay.querySelector(".slp-close").addEventListener("click", close);

    const syncThinButton = () => {
      if (!groupList.length || !groupOf) {
        thinBtn.disabled = true;
        return;
      }
      const targets = selectThinTargets(groupList, groupOf, (id) => hasOwn(cur(), id), entryOf);
      thinBtn.disabled = targets.length === 0;
    };

    overlay.querySelector(".slp-rename").addEventListener("click", () => {
      const oldName = store.current;
      const name = prompt("新しいフォルダ名", oldName);
      if (!name || !name.trim() || name.trim() === oldName) return;
      const trimmed = name.trim();
      if (!isSafeFolderName(trimmed)) {
        alert(`フォルダ名「${trimmed}」は使用できません`);
        return;
      }
      if (hasOwn(store.folders, trimmed)) { alert(`「${trimmed}」は既にある`); return; }
      const ok = mutateStore((s) => {
        if (!hasOwn(s.folders, oldName)) return false;
        if (hasOwn(s.folders, trimmed)) { alert(`「${trimmed}」は既にある`); return false; }
        s.folders[trimmed] = s.folders[oldName];
        delete s.folders[oldName];
        s.current = trimmed;
      }, { preferredFolder: oldName });
      if (ok) render();
    });

    overlay.querySelector(".slp-delete").addEventListener("click", () => {
      const targetFolder = store.current;
      const names = Object.keys(store.folders);
      if (names.length <= 1) { alert("最後のフォルダは消せない"); return; }
      const n = Object.keys(cur()).length;
      if (!confirm(`フォルダ「${targetFolder}」（候補 ${n} 件）を削除する？`)) return;
      const ok = mutateStore((s) => {
        if (Object.keys(s.folders).length <= 1) { alert("最後のフォルダは消せない"); return false; }
        if (!hasOwn(s.folders, targetFolder)) return false;
        delete s.folders[targetFolder];
        s.current = Object.keys(s.folders)[0];
      }, { preferredFolder: targetFolder });
      if (ok) render();
    });

    const entryOf = (id) => (hasOwn(cur(), id) ? cur()[id] : removed[id]);

    const applyPostMetaToEntry = (entry, post) => {
      if (!entry || !post) return;
      const previewUrl = sanitizeThumbUrl(post.preview_file_url || "");
      if (previewUrl) {
        if (!entry.thumb) entry.thumb = previewUrl;
        if (previewUrl !== entry.thumb) entry.preview = previewUrl;
        else delete entry.preview;
      }
      if (post.md5) entry.md5 = post.md5;
      entry.parent_id = post.parent_id || null;
      if (post.image_width) entry.image_width = post.image_width;
      if (post.image_height) entry.image_height = post.image_height;
      if (post.file_size) entry.file_size = post.file_size;
    };

    const fetchPostsChunk = async (chunk) => {
      const res = await fetch(`/posts.json?tags=id:${chunk.join(",")}&limit=200`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!Array.isArray(data)) throw new Error("unexpected API response");
      return data;
    };

    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

    const render = async () => {
      const myToken = ++renderToken;
      const targetFolder = store.current;
      removed = Object.create(null);
      groupOf = null;
      groupList = [];
      dedupBtn.disabled = false;
      thinBtn.disabled = true;
      dedupStatus.textContent = "";
      tabsEl.textContent = "";
      for (const name of Object.keys(store.folders)) {
        const tab = document.createElement("button");
        tab.type = "button";
        tab.className = "slp-tab" + (name === targetFolder ? " slp-active" : "");
        tab.textContent = `${name} (${Object.keys(store.folders[name]).length})`;
        tab.addEventListener("click", () => {
          mutateStore((s) => {
            if (!hasOwn(s.folders, name)) return false;
            s.current = name;
          }, { preferredFolder: name });
          render();
        });
        tabsEl.appendChild(tab);
      }

      const picked = cur();
      const ids = Object.keys(picked).filter(isValidPostId).sort((a, b) =>
        String(picked[b].picked_at || "").localeCompare(String(picked[a].picked_at || "")) ||
        Number(b) - Number(a));
      grid.textContent = "";
      if (!ids.length) {
        const p = document.createElement("p");
        p.style.color = "#999";
        p.textContent = "このフォルダには候補がない";
        grid.appendChild(p);
      }
      const syncHead = () => {
        remainEl.textContent = ids.filter((id) => hasOwn(cur(), id)).length;
        refreshPanel();
        syncThinButton();
      };
      const cards = Object.create(null);
      overlay._slpCards = cards;
      overlay._slpIds = ids;
      overlay._slpRemoved = () => removed;
      overlay._slpSyncHead = syncHead;

      const frag = document.createDocumentFragment();
      for (const id of ids) {
        const card = document.createElement("div");
        card.className = "slp-card";

        const img = document.createElement("img");
        img.loading = "lazy";
        img.alt = "";
        const safeThumb = sanitizeThumbUrl(picked[id].thumb || "");
        if (safeThumb) img.src = safeThumb;

        const meta = document.createElement("div");
        meta.className = "slp-meta";
        const link = document.createElement("a");
        link.href = `/posts/${id}`;
        link.target = "_blank";
        link.rel = "noopener";
        link.textContent = `#${id}`;
        const groupInfo = document.createElement("span");
        groupInfo.className = "slp-group-info";
        meta.append(link, groupInfo);

        const btn = document.createElement("button");
        btn.type = "button";
        btn.textContent = "却下";

        card.append(img, meta, btn);
        card.addEventListener("click", (e) => {
          if (e.target.tagName === "A") return;
          const currentlyAlive = hasOwn(cur(), id);
          if (currentlyAlive) {
            const snapshot = cur()[id];
            const ok = mutateStore((s) => {
              if (!hasOwn(s.folders, targetFolder)) return false;
              delete s.folders[targetFolder][id];
              s.current = targetFolder;
            }, { preferredFolder: targetFolder });
            if (!ok) return;
            removed[id] = snapshot;
          } else if (removed[id]) {
            const restoreEntry = removed[id];
            const ok = mutateStore((s) => {
              if (!hasOwn(s.folders, targetFolder)) return false;
              s.folders[targetFolder][id] = restoreEntry;
              s.current = targetFolder;
            }, { preferredFolder: targetFolder });
            if (!ok) return;
            delete removed[id];
          } else {
            return;
          }
          const rejected = !hasOwn(cur(), id);
          card.classList.toggle("slp-rejected", rejected);
          btn.textContent = rejected ? "戻す" : "却下";
          syncHead();
        });
        frag.appendChild(card);
        cards[id] = card;
      }
      grid.appendChild(frag);
      syncHead();

      // サムネイル未保存の分はAPIで補う
      const missing = ids.filter((id) => !cur()[id]?.thumb && !removed[id]?.thumb);
      for (let i = 0; i < missing.length; i += 100) {
        if (myToken !== renderToken || !overlay.isConnected || store.current !== targetFolder) return;
        const chunk = missing.slice(i, i + 100);
        try {
          const posts = await fetchPostsChunk(chunk);
          if (myToken !== renderToken || !overlay.isConnected || store.current !== targetFolder) return;
          const updates = new Map();
          for (const post of posts) {
            const pid = String(post.id);
            const entry = hasOwn(cur(), pid) ? cur()[pid] : removed[pid];
            if (entry && post.preview_file_url) {
              applyPostMetaToEntry(entry, post);
              updates.set(pid, post);
              const img = cards[pid]?.querySelector("img");
              const safeUrl = sanitizeThumbUrl(post.preview_file_url);
              if (img && safeUrl) img.src = safeUrl;
            }
          }
          if (updates.size) {
            mutateStore((s) => {
              if (!hasOwn(s.folders, targetFolder)) return false;
              for (const [pid, post] of updates) {
                if (hasOwn(s.folders[targetFolder], pid)) {
                  applyPostMetaToEntry(s.folders[targetFolder][pid], post);
                }
              }
            }, { preferredFolder: targetFolder, silent: true });
          }
          if (i + 100 < missing.length) await sleep(250);
        } catch { /* 補えなくても一覧自体は使える */ }
      }
    };

    // ---- 重複・差分の検出と間引き ----
    // 判定は3系統: 同一md5（完全な同一画像）/ 親子・兄弟関係（Danbooru上の差分）/
    // dHash距離<=6（見た目がほぼ同じ。harukix全88件で校正済み:
    // 親子差分9/12組が距離3以下、無関係ペアの最小は9だった）
    const GROUP_COLORS = ["#e0a83c", "#4cc3ff", "#ff7eb6", "#9be15d", "#c792ff",
                          "#ff8a5c", "#5ce0c8", "#f5e663", "#7ea8ff", "#ff6b6b"];

    const fetchMeta = async (ids, targetFolder, myToken) => {
      const need = ids.filter((id) => {
        const e = entryOf(id);
        return e && (!e.md5 || (!e.preview && !e.thumb));
      });
      const fetchedPosts = new Map();
      for (let i = 0; i < need.length; i += 100) {
        if (myToken !== renderToken || !overlay.isConnected || store.current !== targetFolder) return false;
        const chunk = need.slice(i, i + 100);
        const posts = await fetchPostsChunk(chunk);
        if (myToken !== renderToken || !overlay.isConnected || store.current !== targetFolder) return false;
        for (const post of posts) {
          const pid = String(post.id);
          const entry = entryOf(pid);
          if (!entry) continue;
          applyPostMetaToEntry(entry, post);
          fetchedPosts.set(pid, post);
        }
        if (i + 100 < need.length) await sleep(250);
      }
      if (fetchedPosts.size) {
        mutateStore((s) => {
          if (!hasOwn(s.folders, targetFolder)) return false;
          for (const [pid, post] of fetchedPosts) {
            if (hasOwn(s.folders[targetFolder], pid)) {
              applyPostMetaToEntry(s.folders[targetFolder][pid], post);
            }
          }
        }, { preferredFolder: targetFolder, silent: true });
      }
      return true;
    };

    const dhash = (rawUrl) => new Promise((resolve) => {
      const url = sanitizeThumbUrl(rawUrl);
      if (!url) return resolve(null);
      if (dhashCache.has(url)) return resolve(dhashCache.get(url));
      const img = new Image();
      img.crossOrigin = "anonymous"; // cdn.donmai.us は ACAO:* なのでcanvasが汚れない
      let settled = false;
      const finish = (val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        img.onload = null;
        img.onerror = null;
        if (val) dhashCache.set(url, val);
        resolve(val);
      };
      const timer = setTimeout(() => {
        img.src = "";
        finish(null);
      }, 20000);
      img.onload = () => {
        if (!(img.naturalWidth > 0 && img.naturalHeight > 0)) return finish(null);
        try {
          const c = document.createElement("canvas");
          c.width = 9; c.height = 8;
          const ctx = c.getContext("2d", { willReadFrequently: true });
          ctx.drawImage(img, 0, 0, 9, 8);
          const px = ctx.getImageData(0, 0, 9, 8).data;
          const gray = new Float32Array(72);
          let minG = 255, maxG = 0;
          for (let i = 0; i < 72; i++) {
            const g = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
            gray[i] = g;
            if (g < minG) minG = g;
            if (g > maxG) maxG = g;
          }
          // 単色・空画像は全ビット0になり無関係同士を誤結合するため除外
          if (maxG - minG < 1) return finish(null);
          let hi = 0, lo = 0, bit = 0;
          for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++, bit++) {
            if (gray[y * 9 + x] > gray[y * 9 + x + 1]) {
              if (bit < 32) hi |= (1 << bit); else lo |= (1 << (bit - 32));
            }
          }
          finish([hi, lo]);
        } catch { finish(null); }
      };
      img.onerror = () => finish(null);
      img.src = url;
    });

    dedupBtn.addEventListener("click", async () => {
      if (dedupBtn.disabled) return;
      const myToken = renderToken;
      const targetFolder = store.current;
      const ids = (overlay._slpIds || []).filter((id) => entryOf(id));
      if (ids.length < 2) { dedupStatus.textContent = "候補が2件未満"; return; }
      dedupBtn.disabled = true;
      thinBtn.disabled = true;
      dedupStatus.textContent = "メタデータ取得中…";
      try {
        const ok = await fetchMeta(ids, targetFolder, myToken);
        if (!ok) return;
      } catch {
        if (myToken === renderToken && overlay.isConnected && store.current === targetFolder) {
          dedupStatus.textContent = "API取得に失敗";
          dedupBtn.disabled = false;
        }
        return;
      }
      if (myToken !== renderToken || !overlay.isConnected || store.current !== targetFolder) return;
      dedupStatus.textContent = `画像を照合中… (0/${ids.length})`;
      const hashes = Object.create(null);
      let hashFail = 0;
      let doneCount = 0;
      const queue = [...ids];
      await Promise.all(Array.from({ length: 6 }, async () => {
        while (queue.length) {
          if (myToken !== renderToken || !overlay.isConnected || store.current !== targetFolder) return;
          const id = queue.shift();
          const e = entryOf(id);
          hashes[id] = await dhash(e ? (e.preview || e.thumb) : "");
          if (!hashes[id]) hashFail++;
          doneCount++;
          if (doneCount % 20 === 0 || doneCount === ids.length) {
            if (myToken === renderToken && overlay.isConnected && store.current === targetFolder) {
              dedupStatus.textContent = `画像を照合中… (${doneCount}/${ids.length})`;
            }
          }
        }
      }));
      if (myToken !== renderToken || !overlay.isConnected || store.current !== targetFolder) return;

      const result = buildDedupGroups(ids, entryOf, hashes, (id) => hasOwn(cur(), id));
      groupList = result.groupList;
      groupOf = result.groupOf;

      // 表示: グループを前に寄せて隣り合わせにし、色とバッジを付ける
      const cards = overlay._slpCards;
      const ordered = [
        ...groupList.flatMap((members) =>
          [...members].sort((a, b) => compareKeepPriority(entryOf(a), entryOf(b)))),
        ...ids.filter((id) => !groupOf[id]),
      ];
      const frag = document.createDocumentFragment();
      for (const id of ordered) if (cards[id]) frag.appendChild(cards[id]);
      grid.appendChild(frag);
      for (const id of ids) {
        const card = cards[id];
        if (!card) continue;
        const info = card.querySelector(".slp-group-info");
        const g = groupOf[id];
        card.classList.toggle("slp-group", !!g);
        info.textContent = "";
        if (g) {
          card.style.setProperty("--slp-gc", GROUP_COLORS[g.group % GROUP_COLORS.length]);
          const badge = document.createElement("span");
          badge.className = "slp-badge";
          badge.textContent = `差分${g.group + 1}・${groupList[g.group].length}枚`;
          info.appendChild(badge);
          if (g.keep) {
            const keepSpan = document.createElement("span");
            keepSpan.className = "slp-keep";
            keepSpan.textContent = "残す候補";
            info.appendChild(keepSpan);
          }
        } else {
          card.style.removeProperty("--slp-gc");
        }
      }
      const thinTargets = selectThinTargets(groupList, groupOf, (id) => hasOwn(cur(), id), entryOf);
      thinBtn.disabled = thinTargets.length === 0;
      dedupBtn.disabled = false;
      dedupStatus.textContent = groupList.length
        ? `グループ${groupList.length}件、間引き対象${thinTargets.length}枚` +
          (hashFail ? `（画像照合できなかった分${hashFail}件）` : "")
        : "重複・差分は見つからなかった" + (hashFail ? `（照合失敗${hashFail}件）` : "");
    });

    thinBtn.addEventListener("click", () => {
      if (!groupList.length || !groupOf) return;
      const targetFolder = store.current;
      const targets = selectThinTargets(groupList, groupOf, (id) => hasOwn(cur(), id), entryOf);
      if (!targets.length) {
        thinBtn.disabled = true;
        return;
      }
      if (!confirm(`${targets.length}枚を却下して各グループ1枚だけ残す？（カードをクリックすれば戻せる）`)) return;
      const snapshots = new Map();
      for (const id of targets) snapshots.set(id, cur()[id]);
      const ok = mutateStore((s) => {
        if (!hasOwn(s.folders, targetFolder)) return false;
        for (const id of targets) delete s.folders[targetFolder][id];
        s.current = targetFolder;
      }, { preferredFolder: targetFolder });
      if (!ok) return;
      const curRemoved = overlay._slpRemoved();
      for (const id of targets) {
        curRemoved[id] = snapshots.get(id);
        const card = overlay._slpCards[id];
        if (card) {
          card.classList.add("slp-rejected");
          card.querySelector("button").textContent = "戻す";
        }
      }
      thinBtn.disabled = true;
      dedupStatus.textContent = `${targets.length}枚を間引いた（戻すならカードをクリック）`;
      overlay._slpSyncHead();
    });

    render();
  };
  panel.querySelector("#slp-list").addEventListener("click", openList);

  // 他タブでの保存を検知して表示を同期する
  window.addEventListener("storage", (e) => {
    if (e.key !== KEY) return;
    const latest = loadStore(localStorage);
    if (latest.storageError || latest.corruptedRaw !== null) return;
    const keepCurrent = hasOwn(latest.store.folders, store.current) ? store.current : latest.store.current;
    store = latest.store;
    store.current = keepCurrent;
    corruptPending = false;
    refreshPanel();
    decorateAll();
    refreshPostBtn();
  });

  refreshPanel();
  decorateAll();
  // 後から増えたサムネイルやSPA差し替えにも付ける（件数が同じでも未処理があれば検出）
  let timer = null;
  new MutationObserver(() => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      if (document.querySelector("article.post-preview:not([data-slp-done])")) {
        decorateAll();
      }
    }, 800);
  }).observe(document.body, { childList: true, subtree: true });
})();
