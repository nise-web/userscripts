// ==UserScript==
// @name         シャロコマンド補完
// @namespace    sharo-command-complete
// @version      0.1.0
// @description  muse.ai の入力欄でシャロコマンド [/command;] を Tab 補完する
// @match        https://muse.ai/*
// @updateURL    https://raw.githubusercontent.com/TerunaKisamami/userscripts/main/sharo-command-complete.user.js
// @downloadURL  https://raw.githubusercontent.com/TerunaKisamami/userscripts/main/sharo-command-complete.user.js
// @grant        none
// @run-at       document-idle
// ==/UserScript==

// シャロコマンド Tab補完 — core
// muse.ai の入力欄で [/st + Tab -> [/status;] のように補完する。
// ユーザースクリプト版と Chrome拡張版は build.mjs がこのファイルから生成する。
"use strict";

const SharoComplete = (() => {
  // 並び順 = 候補表示・Tab循環の優先順（よく使うものから）。
  // 正本は ~/AGENTS.md の「シャロコマンド」節。コマンドを増減したらここも直す。
  const COMMANDS = [
    { name: "status", desc: "進行中・選択待ち・詰まりをまとめる" },
    { name: "options", desc: "選択肢をおすすめ順・コスト付きで出す" },
    { name: "verify", desc: "公式・実測・推測を分け、実物で確かめる" },
    { name: "brief", desc: "短く答える" },
    { name: "detail", desc: "詳しく答える" },
    { name: "schedule", desc: "カレンダーとTodoistを確認する" },
    { name: "help", desc: "コマンド一覧をすぐ表示（即時）" },
    { name: "obey", desc: "次の指示を最優先で実行する" },
    { name: "remember", desc: "次の内容を長期記憶に残す" },
    { name: "temp", desc: "次の内容はこの会話だけ（記録しない）" },
    { name: "overnight", desc: "次の作業を夜間に自律で進める" },
    { name: "seal", desc: "次の話題を止め、再提案しない" },
    { name: "handoff", desc: "外部AIへ渡せる形に整理する" },
    { name: "keep", desc: "持続モード開始（keep+対象）" },
    { name: "end", desc: "持続モード終了（即時）" },
    { name: "config", desc: "設定・恒常ルールの変更", group: "保護" },
    { name: "show-config", desc: "現在の設定・コマンド一覧を表示", group: "保護" },
    { name: "add-command", desc: "コマンドを追加する", group: "保護" },
    { name: "change-command", desc: "コマンドを変更する", group: "保護" },
    { name: "remove-command", desc: "コマンドを削除する", group: "保護" },
    { name: "forget", desc: "記憶削除の手続きを開始する", group: "保護" },
  ];
  const BY_NAME = new Map(COMMANDS.map((c) => [c.name, c]));
  // keep の対象にでき、+ で組み合わせられる便利系
  const COMBINABLE = ["brief", "detail", "verify", "options", "obey", "temp"];

  const isCombinable = (name) => COMBINABLE.includes(name);

  // parts = 入力済みを + で割ったもの。最後の要素が補完中の断片。
  function candidatesFor(parts) {
    const segment = parts[parts.length - 1];
    let pool;
    if (parts.length === 1) {
      pool = COMMANDS.map((c) => c.name);
    } else {
      const first = parts[0];
      const used = parts.slice(1, -1);
      if (first !== "keep" && !isCombinable(first)) return [];
      const taken = new Set([first, ...used]);
      // brief と detail は同時指定しても後勝ちになるだけなので候補から外す
      if (taken.has("brief")) taken.add("detail");
      if (taken.has("detail")) taken.add("brief");
      pool = COMBINABLE.filter((name) => !taken.has(name));
    }
    return pool.filter((name) => name.startsWith(segment));
  }

  // [/brief+verify;] のような完成形かどうか（keep 単体は未完成）
  function isExactCommand(typed) {
    const parts = typed.split("+");
    if (parts.some((p) => !BY_NAME.has(p))) return false;
    if (parts.length === 1) return parts[0] !== "keep";
    if (parts[0] === "keep") return parts.slice(1).every(isCombinable);
    return parts.every(isCombinable);
  }

  // 入力欄全体がコマンド形式（単体送信の仕様どおり）のときだけ補完対象にする。
  // 通常文の途中の [/...] では発動しないので、Tab のフォーカス移動を邪魔しない。
  function parseComposer(fullText, caret) {
    if (typeof fullText !== "string" || caret == null) return null;
    const m = /^(\s*)\[\/([a-z+-]*)(;])?(\s*)$/.exec(fullText);
    if (!m) return null;
    const leading = m[1];
    const typed = m[2];
    const bracketStart = leading.length;
    const typedStart = bracketStart + 2;
    const typedEnd = typedStart + typed.length;
    if (caret < typedStart || caret > typedEnd) return null;
    const parts = typed.split("+");
    if (parts.slice(0, -1).some((p) => p === "")) return null;
    if (parts.length > 1 && parts[0] === "") return null;
    return {
      leading,
      typed,
      parts,
      segment: parts[parts.length - 1],
      bracketStart,
      typedStart,
      typedEnd,
      hasSuffix: Boolean(m[3]),
      replaceEnd: typedEnd + (m[3] ? 2 : 0),
      exact: Boolean(m[3]) && isExactCommand(typed),
      candidates: candidatesFor(parts),
    };
  }

  function commonPrefix(names) {
    if (!names.length) return "";
    let prefix = names[0];
    for (const name of names.slice(1)) {
      while (!name.startsWith(prefix)) prefix = prefix.slice(0, -1);
    }
    return prefix;
  }

  // 候補を確定したときの置換文字列（[/ から ;] まで）と、置換内でのカーソル位置。
  // 組み合わせ可能なものはカーソルを ; の前に置き、+verify と続けられるようにする。
  function buildCompletion(parse, candidate) {
    const parts = [...parse.parts.slice(0, -1), candidate];
    if (parts.length === 1 && candidate === "keep") {
      const text = "[/keep+";
      return { text, cursor: text.length, reopen: true };
    }
    const text = "[/" + parts.join("+") + ";]";
    const canContinue = parts[0] === "keep" || isCombinable(candidate);
    return { text, cursor: canContinue ? text.length - 2 : text.length, reopen: false };
  }

  const api = { COMMANDS, COMBINABLE, candidatesFor, isExactCommand, parseComposer, commonPrefix, buildCompletion };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof document === "undefined") return api;

  // ---- ここからブラウザ側 ----
  if (window.__sharoCommandCompleteInstalled) return api;
  window.__sharoCommandCompleteInstalled = true;

  const state = {
    open: false,
    editable: null,
    parse: null,
    candidates: [],
    selected: 0,
    // Tab循環でプレビュー挿入中。Esc で originalText に戻す。Enter は送信に通す。
    preview: null,
    suppressedFor: null,
    expectedText: null,
  };

  const style = document.createElement("style");
  style.textContent = `
    #sharo-command-complete {
      position: fixed; z-index: 2147483647; display: none;
      min-width: 280px; max-width: min(440px, 92vw); max-height: 330px; overflow-y: auto;
      padding: 6px; border-radius: 12px; color-scheme: light dark;
      background: Canvas; color: CanvasText;
      border: 1px solid color-mix(in srgb, CanvasText 22%, transparent);
      box-shadow: 0 10px 32px rgb(0 0 0 / 0.28);
      font: 13px/1.45 system-ui, sans-serif;
    }
    #sharo-command-complete .scc-item {
      display: flex; align-items: baseline; gap: 8px;
      padding: 6px 8px; border-radius: 8px; cursor: pointer; white-space: nowrap;
    }
    #sharo-command-complete .scc-item[data-selected="true"] {
      background: color-mix(in srgb, CanvasText 13%, transparent);
    }
    #sharo-command-complete .scc-name { font-family: ui-monospace, monospace; font-weight: 600; }
    #sharo-command-complete .scc-desc {
      opacity: 0.68; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    }
    #sharo-command-complete .scc-group {
      font-size: 11px; padding: 0 5px; border-radius: 6px; flex: none;
      border: 1px solid color-mix(in srgb, CanvasText 35%, transparent); opacity: 0.8;
    }
    #sharo-command-complete .scc-hint {
      padding: 5px 8px 2px; font-size: 11px; opacity: 0.55;
      border-top: 1px solid color-mix(in srgb, CanvasText 14%, transparent); margin-top: 4px;
    }`;
  (document.body || document.documentElement).appendChild(style);

  const popup = document.createElement("div");
  popup.id = "sharo-command-complete";
  popup.setAttribute("role", "listbox");
  (document.body || document.documentElement).appendChild(popup);

  function getEditable(el) {
    if (!el || el.nodeType !== 1) return null;
    if (el.tagName === "TEXTAREA") return el;
    if (el.tagName === "INPUT" && /^(text|search|)$/.test(el.type || "")) return el;
    return el.closest ? el.closest('[contenteditable="true"],[contenteditable=""]') : null;
  }
  const isTextField = (el) => el.tagName === "TEXTAREA" || el.tagName === "INPUT";

  function readComposer(el) {
    if (isTextField(el)) {
      if (el.selectionStart == null || el.selectionStart !== el.selectionEnd) return null;
      return { text: el.value, caret: el.selectionStart };
    }
    const sel = window.getSelection();
    if (!sel || !sel.isCollapsed || !el.contains(sel.anchorNode)) return null;
    const pre = document.createRange();
    pre.selectNodeContents(el);
    pre.setEnd(sel.anchorNode, sel.anchorOffset);
    return { text: el.textContent, caret: pre.toString().length };
  }

  function rangeByOffsets(root, start, end) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let pos = 0;
    let startNode = null, startOffset = 0, endNode = null, endOffset = 0, last = null;
    let node;
    while ((node = walker.nextNode())) {
      last = node;
      const len = node.nodeValue.length;
      if (startNode === null && start <= pos + len) { startNode = node; startOffset = start - pos; }
      if (end <= pos + len) { endNode = node; endOffset = end - pos; break; }
      pos += len;
    }
    const range = document.createRange();
    if (!last) { range.selectNodeContents(root); range.collapse(true); return range; }
    if (startNode === null) { startNode = last; startOffset = last.nodeValue.length; }
    if (endNode === null) { endNode = last; endOffset = last.nodeValue.length; }
    range.setStart(startNode, startOffset);
    range.setEnd(endNode, endOffset);
    return range;
  }

  function setCaret(el, offset) {
    if (isTextField(el)) {
      try { el.setSelectionRange(offset, offset); } catch { /* noop */ }
      return;
    }
    const sel = window.getSelection();
    if (!sel) return;
    const range = rangeByOffsets(el, offset, offset);
    sel.removeAllRanges();
    sel.addRange(range);
  }

  // [start, end) を text に置換し、カーソルを caretOffset に置く。
  // execCommand('insertText') を使うと React / Lexical 等の入力処理にそのまま乗る。
  function replaceRange(el, start, end, text, caretOffset) {
    const before = readComposer(el);
    state.expectedText = before ? before.text.slice(0, start) + text + before.text.slice(end) : null;
    el.focus();
    let ok = false;
    if (isTextField(el)) {
      try { el.setSelectionRange(start, end); } catch { /* noop */ }
      ok = document.execCommand("insertText", false, text);
      if (!ok) {
        el.setRangeText(text, start, end, "end");
        el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
      }
    } else {
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(rangeByOffsets(el, start, end));
      ok = document.execCommand("insertText", false, text);
      if (!ok) {
        const range = rangeByOffsets(el, start, end);
        range.deleteContents();
        range.insertNode(document.createTextNode(text));
        el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
      }
    }
    setCaret(el, caretOffset);
    // フレームワークの再描画でカーソルが末尾へ飛ぶ場合に備えてもう一度置く
    requestAnimationFrame(() => {
      const now = readComposer(el);
      if (now && state.expectedText !== null && now.text === state.expectedText && document.activeElement === el) {
        setCaret(el, caretOffset);
      }
    });
  }

  function hidePopup() {
    state.open = false;
    popup.style.display = "none";
  }

  function positionPopup(el) {
    const rect = el.getBoundingClientRect();
    popup.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - 300)) + "px";
    if (rect.top > 350) {
      popup.style.top = "auto";
      popup.style.bottom = window.innerHeight - rect.top + 8 + "px";
    } else {
      popup.style.bottom = "auto";
      popup.style.top = rect.bottom + 8 + "px";
    }
  }

  function highlightSelected() {
    [...popup.children].forEach((child, i) => {
      if (child.classList.contains("scc-item")) child.dataset.selected = i === state.selected ? "true" : "false";
    });
  }

  function renderPopup() {
    popup.textContent = "";
    state.candidates.forEach((name, i) => {
      const cmd = BY_NAME.get(name);
      const item = document.createElement("div");
      item.className = "scc-item";
      item.setAttribute("role", "option");
      item.dataset.selected = i === state.selected ? "true" : "false";
      const nameEl = document.createElement("span");
      nameEl.className = "scc-name";
      nameEl.textContent = "[/" + name + ";]";
      const descEl = document.createElement("span");
      descEl.className = "scc-desc";
      descEl.textContent = cmd ? cmd.desc : "";
      item.append(nameEl, descEl);
      if (cmd && cmd.group) {
        const g = document.createElement("span");
        g.className = "scc-group";
        g.textContent = cmd.group;
        item.appendChild(g);
      }
      item.addEventListener("mousedown", (e) => e.preventDefault());
      item.addEventListener("mouseenter", () => { state.selected = i; highlightSelected(); });
      item.addEventListener("click", () => completeWith(name));
      popup.appendChild(item);
    });
    const hint = document.createElement("div");
    hint.className = "scc-hint";
    hint.textContent = state.preview
      ? "Tab 次候補 / Shift+Tab 前候補 / Enter 送信 / Esc 戻す"
      : "Tab 補完 / ↑↓ 選択 / Enter 確定 / Esc 閉じる";
    popup.appendChild(hint);
    popup.style.display = "block";
    const sel = popup.children[state.selected];
    if (sel) sel.scrollIntoView({ block: "nearest" });
  }

  // 現在の入力状態から候補ポップアップを更新する
  function update(el) {
    const comp = readComposer(el);
    if (!comp) { hidePopup(); return; }
    if (state.preview && comp.text !== state.preview.fullText && comp.text !== state.expectedText) state.preview = null;
    if (state.suppressedFor !== null && comp.text !== state.suppressedFor) state.suppressedFor = null;
    const parse = parseComposer(comp.text, comp.caret);
    if (!parse || parse.exact || !parse.candidates.length || comp.text === state.suppressedFor) {
      if (!state.preview) hidePopup();
      state.parse = parse;
      return;
    }
    state.editable = el;
    state.parse = parse;
    state.candidates = parse.candidates;
    if (!state.preview) state.selected = 0;
    state.open = true;
    positionPopup(el);
    renderPopup();
  }

  // 候補1件を確定挿入する（クリック / Enter / 候補が1件だけのTab）
  function completeWith(name) {
    const el = state.editable;
    const parse = state.parse;
    if (!el || !parse) return;
    const comp = readComposer(el);
    if (!comp) return;
    const built = buildCompletion(parse, name);
    const originalText = comp.text.slice(parse.bracketStart, parse.replaceEnd);
    replaceRange(el, parse.bracketStart, parse.replaceEnd, built.text, parse.bracketStart + built.cursor);
    if (built.reopen) {
      state.preview = null;
      update(el); // [/keep+ の続き候補を出す
    } else {
      // Enter でそのまま送信できるようプレビュー扱いにし、Esc で元に戻せるようにする
      state.preview = {
        fullText: parse.leading + built.text + comp.text.slice(parse.replaceEnd),
        originalText,
        replaceStart: parse.bracketStart,
        insertedText: built.text,
        candidates: [name],
        index: 0,
        parse,
      };
      state.candidates = [name];
      state.selected = 0;
      hidePopup();
    }
  }

  // Tab / ↑↓ での候補循環プレビュー
  function cycle(direction, fromArrow = false) {
    const el = state.editable;
    if (!el) return;
    if (state.preview && state.preview.candidates.length > 1) {
      const p = state.preview;
      p.index = (p.index + direction + p.candidates.length) % p.candidates.length;
      const built = buildCompletion(p.parse, p.candidates[p.index]);
      const comp = readComposer(el);
      const trailing = comp ? comp.text.slice(p.replaceStart + p.insertedText.length) : "";
      replaceRange(el, p.replaceStart, p.replaceStart + p.insertedText.length, built.text, p.replaceStart + built.cursor);
      p.insertedText = built.text;
      p.fullText = p.parse.leading + built.text + trailing;
      state.selected = p.index;
      state.candidates = p.candidates;
      state.open = true;
      positionPopup(el);
      renderPopup();
      return;
    }
    const parse = state.parse;
    if (!parse || !parse.candidates.length) return;
    if (parse.candidates.length === 1) { completeWith(parse.candidates[0]); return; }
    const common = commonPrefix(parse.candidates);
    if (!fromArrow && direction > 0 && common.length > parse.segment.length) {
      // 共通接頭辞までまず伸ばす（[/s -> [/sh のような場合）
      const parts = [...parse.parts.slice(0, -1), common];
      const text = "[/" + parts.join("+");
      replaceRange(el, parse.bracketStart, parse.replaceEnd, text, parse.bracketStart + text.length);
      state.preview = null;
      update(el);
      return;
    }
    const comp = readComposer(el);
    if (!comp) return;
    const index = fromArrow
      ? (state.selected + direction + parse.candidates.length) % parse.candidates.length
      : direction > 0 ? 0 : parse.candidates.length - 1;
    const built = buildCompletion(parse, parse.candidates[index]);
    const originalText = comp.text.slice(parse.bracketStart, parse.replaceEnd);
    replaceRange(el, parse.bracketStart, parse.replaceEnd, built.text, parse.bracketStart + built.cursor);
    state.preview = {
      fullText: parse.leading + built.text + comp.text.slice(parse.replaceEnd),
      originalText,
      replaceStart: parse.bracketStart,
      insertedText: built.text,
      candidates: parse.candidates,
      index,
      parse,
    };
    state.selected = index;
    state.candidates = parse.candidates;
    state.open = true;
    positionPopup(el);
    renderPopup();
  }

  function restorePreview() {
    const el = state.editable;
    const p = state.preview;
    if (!el || !p) return;
    replaceRange(el, p.replaceStart, p.replaceStart + p.insertedText.length,
      p.originalText, p.replaceStart + p.originalText.length);
    state.preview = null;
    update(el);
  }

  document.addEventListener("keydown", (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const el = getEditable(e.target);
    if (!el) return;
    const comp = readComposer(el);
    if (!comp) return;

    // 入力欄が [ だけのとき Tab で [/ にして候補を出す
    if (e.key === "Tab" && !e.shiftKey && /^\s*\[$/.test(comp.text.slice(0, comp.caret)) && /^\s*$/.test(comp.text.slice(comp.caret))) {
      e.preventDefault();
      e.stopPropagation();
      const start = comp.text.indexOf("[");
      state.editable = el;
      replaceRange(el, start, start + 1, "[/", start + 2);
      update(el);
      return;
    }

    const parse = parseComposer(comp.text, comp.caret);
    const previewActive = state.preview && comp.text === state.preview.fullText;
    if (!previewActive && (!parse || parse.exact || !parse.candidates.length)) return;
    state.editable = el;
    if (!previewActive) { state.parse = parse; state.candidates = parse.candidates; }

    if (e.key === "Tab") {
      if (previewActive && state.preview.candidates.length === 1) return; // 補完済み。通常のフォーカス移動に通す
      e.preventDefault();
      e.stopPropagation();
      cycle(e.shiftKey ? -1 : 1);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!state.open) return;
      e.preventDefault();
      e.stopPropagation();
      cycle(e.key === "ArrowDown" ? 1 : -1, true);
    } else if (e.key === "Enter") {
      if (previewActive) return; // 補完済み。送信に通す
      if (!state.open) return;
      e.preventDefault();
      e.stopPropagation();
      completeWith(state.candidates[state.selected] || state.candidates[0]);
    } else if (e.key === "Escape") {
      if (previewActive && (state.open || state.preview.candidates.length > 1)) {
        e.preventDefault();
        e.stopPropagation();
        restorePreview();
      } else if (state.open) {
        e.preventDefault();
        e.stopPropagation();
        state.suppressedFor = comp.text;
        hidePopup();
      }
    }
  }, true);

  document.addEventListener("input", (e) => {
    const el = getEditable(e.target);
    if (el) update(el);
  });
  document.addEventListener("focusin", (e) => {
    const el = getEditable(e.target);
    if (el) update(el);
  });
  document.addEventListener("focusout", () => hidePopup());
  document.addEventListener("scroll", () => { if (state.open && state.editable) positionPopup(state.editable); }, true);
  window.addEventListener("resize", () => { if (state.open && state.editable) positionPopup(state.editable); });

  return api;
})();
