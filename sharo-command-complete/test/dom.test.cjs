const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// 最小限の DOM ハーネスでブラウザ側キー操作・contenteditable 挙動を回帰テストする
function createHarness() {
  const docListeners = new Map();
  const winListeners = new Map();
  let activeElement = null;
  let selection = null;
  let rafQueue = [];
  let rafId = 1;

  function makeEvent(type, props = {}) {
    return {
      type,
      defaultPrevented: false,
      propagationStopped: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() { this.propagationStopped = true; },
      ...props,
    };
  }

  class FakeNode {
    constructor(nodeType) {
      this.nodeType = nodeType;
      this.parentNode = null;
      this.childNodes = [];
    }
    get parentElement() { return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null; }
    get firstChild() { return this.childNodes[0] || null; }
    get nextSibling() {
      if (!this.parentNode) return null;
      const idx = this.parentNode.childNodes.indexOf(this);
      return idx >= 0 ? this.parentNode.childNodes[idx + 1] || null : null;
    }
    get isConnected() {
      let n = this;
      while (n) {
        if (n === document.documentElement) return true;
        n = n.parentNode;
      }
      return false;
    }
    contains(other) {
      let n = other;
      while (n) {
        if (n === this) return true;
        n = n.parentNode;
      }
      return false;
    }
  }

  class FakeText extends FakeNode {
    constructor(text) {
      super(3);
      this.nodeValue = String(text);
    }
    get textContent() { return this.nodeValue; }
    set textContent(v) { this.nodeValue = String(v); }
  }

  class FakeElement extends FakeNode {
    constructor(tagName) {
      super(1);
      this.tagName = tagName.toUpperCase();
      this.id = "";
      this.className = "";
      this.dataset = {};
      this.style = {};
      this.attrs = {};
      this.listeners = new Map();
      this._value = "";
      this.selectionStart = 0;
      this.selectionEnd = 0;
      this.readOnly = false;
      this.disabled = false;
      this.type = "";
      this.classList = {
        contains: (c) => this.className.split(/\s+/).includes(c),
      };
    }
    get children() { return this.childNodes.filter((n) => n.nodeType === 1); }
    get isContentEditable() {
      let n = this;
      while (n && n.nodeType === 1) {
        if ("contenteditable" in n.attrs) {
          const v = n.attrs.contenteditable;
          return v === "" || v === "true" || v === "plaintext-only";
        }
        n = n.parentElement;
      }
      return false;
    }
    get textContent() {
      return this.childNodes.map((c) => c.textContent).join("");
    }
    set textContent(v) {
      this.childNodes = v ? [Object.assign(new FakeText(v), { parentNode: this })] : [];
    }
    get value() { return this._value; }
    set value(v) { this._value = String(v); }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    getAttribute(k) { return this.attrs[k] ?? null; }
    appendChild(child) {
      if (child.parentNode) {
        const i = child.parentNode.childNodes.indexOf(child);
        if (i >= 0) child.parentNode.childNodes.splice(i, 1);
      }
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    }
    append(...nodes) { for (const n of nodes) this.appendChild(n); }
    remove() {
      if (!this.parentNode) return;
      const i = this.parentNode.childNodes.indexOf(this);
      if (i >= 0) this.parentNode.childNodes.splice(i, 1);
      this.parentNode = null;
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    dispatchEvent(ev) {
      ev.target = ev.target || this;
      for (const fn of this.listeners.get(ev.type) || []) fn(ev);
      if (ev.bubbles) {
        for (const fn of docListeners.get(ev.type) || []) fn(ev);
      }
      return !ev.defaultPrevented;
    }
    focus() { activeElement = this; }
    setSelectionRange(s, e) { this.selectionStart = s; this.selectionEnd = e; }
    setRangeText(text, s, e) {
      this._value = this._value.slice(0, s) + text + this._value.slice(e);
      this.selectionStart = this.selectionEnd = s + text.length;
    }
    getBoundingClientRect() { return { left: 20, top: 400, bottom: 440, width: 300, height: 40 }; }
    scrollIntoView() {}
    closest(sel) {
      const parts = sel.split(",").map((s) => s.trim());
      let n = this;
      while (n && n.nodeType === 1) {
        for (const p of parts) {
          if (p === "code" && n.tagName === "CODE") return n;
          if (p === "pre" && n.tagName === "PRE") return n;
          const m = /^\[contenteditable="(.*)"\]$/.exec(p);
          if (m && n.attrs.contenteditable === m[1]) return n;
        }
        n = n.parentElement;
      }
      return null;
    }
  }

  class FakeRange {
    constructor() {
      this.startContainer = null;
      this.startOffset = 0;
      this.endContainer = null;
      this.endOffset = 0;
      this._root = null;
    }
    selectNodeContents(root) { this._root = root; this.startContainer = root; this.startOffset = 0; }
    setStart(node, off) { this.startContainer = node; this.startOffset = off; }
    setEnd(node, off) { this.endContainer = node; this.endOffset = off; }
    collapse() { this.endContainer = this.startContainer; this.endOffset = this.startOffset; }
    toString() {
      if (!this._root) return "";
      const out = [];
      let stopped = false;
      const walk = (n) => {
        if (stopped) return;
        if (n === this.endContainer) {
          if (n.nodeType === 3) out.push(n.nodeValue.slice(0, this.endOffset));
          stopped = true;
          return;
        }
        if (n.nodeType === 3) { out.push(n.nodeValue); return; }
        for (const c of n.childNodes) { walk(c); if (stopped) return; }
      };
      walk(this._root);
      return out.join("");
    }
    deleteContents() {
      if (this.startContainer && this.startContainer === this.endContainer && this.startContainer.nodeType === 3) {
        const s = this.startContainer.nodeValue;
        this.startContainer.nodeValue = s.slice(0, this.startOffset) + s.slice(this.endOffset);
      }
    }
    insertNode(node) {
      if (this.startContainer && this.startContainer.nodeType === 3) {
        const s = this.startContainer.nodeValue;
        this.startContainer.nodeValue = s.slice(0, this.startOffset) + node.nodeValue + s.slice(this.startOffset);
      } else if (this._root) {
        this._root.appendChild(node);
      }
    }
  }

  const documentElement = new FakeElement("html");
  const head = new FakeElement("head");
  const body = new FakeElement("body");
  documentElement.append(head, body);

  const document = {
    documentElement,
    head,
    body,
    get activeElement() { return activeElement; },
    createElement: (tag) => new FakeElement(tag),
    createTextNode: (txt) => new FakeText(txt),
    createRange: () => new FakeRange(),
    createTreeWalker(root) {
      const list = [];
      const walk = (n) => {
        if (n.nodeType === 3) list.push(n);
        else for (const c of n.childNodes) walk(c);
      };
      walk(root);
      let idx = 0;
      return { nextNode: () => list[idx++] || null };
    },
    execCommand(cmd, _ui, text) {
      if (cmd !== "insertText" || !activeElement) return false;
      if (activeElement.tagName === "TEXTAREA" || activeElement.tagName === "INPUT") {
        const s = activeElement.selectionStart;
        const e = activeElement.selectionEnd;
        activeElement.setRangeText(text, s, e);
        // ブラウザ同様に execCommand 中に同期で input イベントを発火させる
        activeElement.dispatchEvent(makeEvent("input", { bubbles: true }));
        return true;
      }
      return false;
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
  };

  const window = {
    innerWidth: 1024,
    innerHeight: 768,
    getSelection: () => selection,
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
  };

  const context = {
    window,
    document,
    NodeFilter: { SHOW_TEXT: 4 },
    InputEvent: function InputEvent(type, opts) { return makeEvent(type, opts); },
    Event: function Event(type, opts) { return makeEvent(type, opts); },
    requestAnimationFrame(cb) { const id = rafId++; rafQueue.push({ id, cb }); return id; },
    cancelAnimationFrame(id) { rafQueue = rafQueue.filter((x) => x.id !== id); },
    console,
  };
  const code = fs.readFileSync(path.resolve(__dirname, "../src/core.js"), "utf8");
  vm.runInNewContext(code, context);

  const fireDoc = (type, target, props = {}) => {
    const ev = makeEvent(type, { target, bubbles: true, ...props });
    for (const fn of docListeners.get(type) || []) fn(ev);
    return ev;
  };
  const popup = body.children.find((c) => c.id === "sharo-command-complete");

  return {
    document,
    window,
    popup,
    FakeElement,
    FakeText,
    makeEvent,
    fireDoc,
    setSelection(s) { selection = s; },
    flushRaf() { const q = rafQueue; rafQueue = []; q.forEach((x) => x.cb()); },
  };
}

// 1. ↑↓ + Enter は送信せず確定する（README通り、誤送信防止）
{
  const h = createHarness();
  const ta = h.document.createElement("textarea");
  h.document.body.appendChild(ta);
  ta.focus();
  ta.value = "[/";
  ta.setSelectionRange(2, 2);
  h.fireDoc("input", ta);
  assert.strictEqual(h.popup.style.display, "block");

  // ↓ を押しても入力欄はまだ置換されない（選択移動のみ）
  const downEv = h.fireDoc("keydown", ta, { key: "ArrowDown" });
  assert.strictEqual(downEv.defaultPrevented, true);
  assert.strictEqual(ta.value, "[/");

  // 1回目の Enter は確定（defaultPrevented === true = 送信させない）
  const enter1 = h.fireDoc("keydown", ta, { key: "Enter" });
  assert.strictEqual(enter1.defaultPrevented, true);
  assert.strictEqual(ta.value, "[/options;]");
  assert.strictEqual(ta.selectionStart, 9); // ; の前

  // 2回目の Enter は送信に通す（defaultPrevented === false）
  const enter2 = h.fireDoc("keydown", ta, { key: "Enter" });
  assert.strictEqual(enter2.defaultPrevented, false);
}

// 2. Tab 循環で keep に止まったとき Enter で未完成の [/keep+ を送信せず続き候補を開く
{
  const h = createHarness();
  const ta = h.document.createElement("textarea");
  h.document.body.appendChild(ta);
  ta.focus();
  ta.value = "[/";
  ta.setSelectionRange(2, 2);
  h.fireDoc("input", ta);
  // keep は index 13（14回目の Tab で到達）
  for (let i = 0; i < 14; i++) {
    const ev = h.fireDoc("keydown", ta, { key: "Tab" });
    assert.strictEqual(ev.defaultPrevented, true);
  }
  assert.strictEqual(ta.value, "[/keep+");
  // ここで Enter を押しても送信せず（defaultPrevented === true）、keep+ の続き候補を開く
  const enterEv = h.fireDoc("keydown", ta, { key: "Enter" });
  assert.strictEqual(enterEv.defaultPrevented, true);
  assert.strictEqual(ta.value, "[/keep+");
  assert.strictEqual(h.popup.style.display, "block");
  const optionNames = h.popup.children
    .filter((c) => c.className === "scc-item")
    .map((c) => c.children[0].textContent);
  assert.deepStrictEqual(optionNames, ["[/brief;]", "[/detail;]", "[/verify;]", "[/options;]", "[/obey;]", "[/temp;]"]);
}

// 3. [/brief+;] の Tab プレビューから Esc で戻したとき、カーソルが ; の前（index 8）に戻る
{
  const h = createHarness();
  const ta = h.document.createElement("textarea");
  h.document.body.appendChild(ta);
  ta.focus();
  ta.value = "[/brief+;]";
  ta.setSelectionRange(8, 8);
  h.fireDoc("input", ta);
  assert.strictEqual(h.popup.style.display, "block");

  h.fireDoc("keydown", ta, { key: "Tab" });
  assert.strictEqual(ta.value, "[/brief+verify;]");
  assert.strictEqual(ta.selectionStart, 14);

  const esc = h.fireDoc("keydown", ta, { key: "Escape" });
  assert.strictEqual(esc.defaultPrevented, true);
  assert.strictEqual(ta.value, "[/brief+;]");
  assert.strictEqual(ta.selectionStart, 8); // ] の後ろ(10)ではなく ; の前(8)
  assert.strictEqual(h.popup.style.display, "block");
}

// 4. Esc でポップアップを閉じた直後は Tab が横取りされない（suppressedFor）
{
  const h = createHarness();
  const ta = h.document.createElement("textarea");
  h.document.body.appendChild(ta);
  ta.focus();
  ta.value = "[/s";
  ta.setSelectionRange(3, 3);
  h.fireDoc("input", ta);
  assert.strictEqual(h.popup.style.display, "block");

  const esc = h.fireDoc("keydown", ta, { key: "Escape" });
  assert.strictEqual(esc.defaultPrevented, true);
  assert.strictEqual(h.popup.style.display, "none");

  const tab = h.fireDoc("keydown", ta, { key: "Tab" });
  assert.strictEqual(tab.defaultPrevented, false);
  assert.strictEqual(ta.value, "[/s");
}

// 5. readonly textarea と contenteditable の複数行/コードブロックは横取りしない
{
  const h = createHarness();
  const ro = h.document.createElement("textarea");
  ro.readOnly = true;
  h.document.body.appendChild(ro);
  ro.focus();
  ro.value = "[/st";
  ro.setSelectionRange(4, 4);
  h.fireDoc("input", ro);
  assert.strictEqual(h.popup.style.display, undefined); // 未表示のまま
  const tabRo = h.fireDoc("keydown", ro, { key: "Tab" });
  assert.strictEqual(tabRo.defaultPrevented, false);

  // contenteditable: [/s<br>t は複数行なので [/st と誤認しない
  const ce = h.document.createElement("div");
  ce.setAttribute("contenteditable", "true");
  const t1 = h.document.createTextNode("[/s");
  const br = h.document.createElement("br");
  const t2 = h.document.createTextNode("t");
  ce.append(t1, br, t2);
  h.document.body.appendChild(ce);
  ce.focus();
  h.setSelection({ isCollapsed: true, anchorNode: t2, anchorOffset: 1 });
  h.fireDoc("input", ce);
  const tabBr = h.fireDoc("keydown", ce, { key: "Tab" });
  assert.strictEqual(tabBr.defaultPrevented, false);

  // contenteditable: <code>[/st</code> 内では発動しない
  const ceCode = h.document.createElement("div");
  ceCode.setAttribute("contenteditable", "true");
  const codeEl = h.document.createElement("code");
  const tc = h.document.createTextNode("[/st");
  codeEl.appendChild(tc);
  ceCode.appendChild(codeEl);
  h.document.body.appendChild(ceCode);
  ceCode.focus();
  h.setSelection({ isCollapsed: true, anchorNode: tc, anchorOffset: 4 });
  h.fireDoc("input", ceCode);
  const tabCode = h.fireDoc("keydown", ceCode, { key: "Tab" });
  assert.strictEqual(tabCode.defaultPrevented, false);

  // contenteditable="plaintext-only" は対象になる
  const cePlain = h.document.createElement("div");
  cePlain.setAttribute("contenteditable", "plaintext-only");
  const tp = h.document.createTextNode("[/st");
  cePlain.appendChild(tp);
  h.document.body.appendChild(cePlain);
  cePlain.focus();
  h.setSelection({ isCollapsed: true, anchorNode: tp, anchorOffset: 4 });
  h.fireDoc("input", cePlain);
  assert.strictEqual(h.popup.style.display, "block");
}

// 6. ポップアップ本体（スクロールバー領域）の mousedown は preventDefault される & SPA で切り離されても再マウントされる
{
  const h = createHarness();
  const md = h.makeEvent("mousedown");
  h.popup.dispatchEvent(md);
  assert.strictEqual(md.defaultPrevented, true);

  // SPA再描画で popup が body から外されたケース
  h.popup.remove();
  assert.strictEqual(h.popup.isConnected, false);
  const ta = h.document.createElement("textarea");
  h.document.body.appendChild(ta);
  ta.focus();
  ta.value = "[/st";
  ta.setSelectionRange(4, 4);
  h.fireDoc("input", ta);
  assert.strictEqual(h.popup.isConnected, true);
  assert.strictEqual(h.popup.style.display, "block");
}

console.log("all DOM tests passed");
