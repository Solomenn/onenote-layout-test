// shim.js：新程序替 Game Life 补上它用到的 Obsidian 功能（Game Life 的代码原样从插件搬来，里面调的就是这些）
//   DOM 小工具：createDiv / createEl / createSpan、el.empty()、el.addClass() 这些（Obsidian 加在每个元素上的方法）
//   setIcon、setTooltip、Notice、Menu、Modal、Setting（设置行和它里面的输入框、开关、下拉框、按钮）
//   TFile / TFolder、App（vault 读写文件、metadataCache 读笔记属性和任务、fileManager、workspace）、ItemView
//   moment（lib/moment.min.js 给的全局变量）、getAllTags、normalizePath、requestUrl、Platform
// 文件都在新程序自己的数据文件夹里，读写经过后台 server.py 的 /api/…（见 api 函数）

(function () {
  'use strict';

  // ---------- 和后台说话 ----------
  // 例：api('write', { path: '项目/甲.md', text: '...' }) → POST /api/write，返回后台回的 JSON
  async function api(name, body) {
    const r = await fetch('/api/' + name, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-GL-Win': window.GL_WIN }, body: JSON.stringify(body || {}) });
    const j = await r.json();
    if (!r.ok || j.error) throw new Error(j.error || ('后台出错 ' + r.status));
    return j;
  }
  window.glApi = api;
  // 这个窗口的窗口号：主窗口是 main；桌面小窗口（便笺、单看一天）是地址里的 wid，例 /?win=card&path=…&wid=w3
  //   每次和后台说话都带上它，后台据此分清"是别的窗口改的"（见 server.py 的 api_changes）
  window.GL_WIN = new URLSearchParams(location.search).get('wid') || (new URLSearchParams(location.search).get('win') ? 'pop' + Math.random().toString(36).slice(2, 8) : 'main');

  // ---------- DOM 小工具 ----------
  // createEl(标签, 选项, 回调)：选项可以是一个字符串（当成 cls），或者 { cls, text, attr, title, type, value, placeholder, href, prepend, parent }
  function applyOpts(el, o) {
    if (o == null) return;
    if (typeof o === 'string') o = { cls: o };
    if (o.cls) el.className = Array.isArray(o.cls) ? o.cls.join(' ') : o.cls;
    if (o.text != null) { if (o.text instanceof Node) el.appendChild(o.text); else el.textContent = String(o.text); }
    if (o.attr) for (const k in o.attr) if (o.attr[k] != null && o.attr[k] !== false) el.setAttribute(k, o.attr[k] === true ? '' : o.attr[k]);
    if (o.title) el.title = o.title;
    if (o.type) el.type = o.type;
    if (o.value != null) el.value = o.value;
    if (o.placeholder) el.placeholder = o.placeholder;
    if (o.href) el.href = o.href;
  }
  function makeEl(parent, tag, o, cb) {
    if (typeof o === 'function') { cb = o; o = null; }
    const el = document.createElement(tag);
    applyOpts(el, o);
    if (parent) { if (o && o.prepend) parent.insertBefore(el, parent.firstChild); else parent.appendChild(el); }
    else if (o && o.parent) o.parent.appendChild(el);
    if (cb) cb(el);
    return el;
  }
  const P = Node.prototype;
  P.createEl = function (tag, o, cb) { return makeEl(this, tag, o, cb); };
  P.createDiv = function (o, cb) { return makeEl(this, 'div', o, cb); };
  P.createSpan = function (o, cb) { return makeEl(this, 'span', o, cb); };
  P.createSvg = function (tag, o, cb) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    if (o && o.cls) el.setAttribute('class', o.cls);
    if (o && o.attr) for (const k in o.attr) el.setAttribute(k, o.attr[k]);
    this.appendChild(el); if (cb) cb(el); return el;
  };
  P.empty = function () { while (this.firstChild) this.removeChild(this.firstChild); };
  P.detach = function () { if (this.parentNode) this.parentNode.removeChild(this); };
  P.appendText = function (t) { this.appendChild(document.createTextNode(t)); };
  P.setText = function (t) { this.textContent = t == null ? '' : (t instanceof Node ? '' : String(t)); if (t instanceof Node) this.appendChild(t); };
  P.indexOf = function (child) { return Array.prototype.indexOf.call(this.childNodes, child); };
  // el.doc、el.win：这个元素所在的文档、窗口（Obsidian 加的；桌面小窗口里的元素指向小窗口自己）
  Object.defineProperty(P, 'doc', { get() { return this.ownerDocument || document; }, configurable: true });
  Object.defineProperty(P, 'win', { get() { return (this.ownerDocument || document).defaultView || window; }, configurable: true });
  const E = Element.prototype;
  E.addClass = function (...c) { c.flat().forEach((x) => x && this.classList.add(...String(x).split(/\s+/).filter(Boolean))); };
  E.addClasses = function (c) { this.addClass(...c); };
  E.removeClass = function (...c) { c.flat().forEach((x) => x && this.classList.remove(...String(x).split(/\s+/).filter(Boolean))); };
  E.removeClasses = function (c) { this.removeClass(...c); };
  E.toggleClass = function (c, on) { (Array.isArray(c) ? c : [c]).forEach((x) => this.classList.toggle(x, on === undefined ? undefined : !!on)); };
  E.hasClass = function (c) { return this.classList.contains(c); };
  E.setAttr = function (k, v) { if (v === null || v === undefined || v === false) this.removeAttribute(k); else this.setAttribute(k, v === true ? '' : v); };
  E.setAttrs = function (o) { for (const k in o) this.setAttr(k, o[k]); };
  E.getAttr = function (k) { return this.getAttribute(k); };
  E.find = function (s) { return this.querySelector(s); };
  E.findAll = function (s) { return Array.from(this.querySelectorAll(s)); };
  E.hide = function () { this.style.display = 'none'; };
  E.show = function () { this.style.display = ''; };
  E.toggle = function (on) { if (on) this.show(); else this.hide(); };
  E.isShown = function () { return !!(this.offsetParent || this.getClientRects().length) && getComputedStyle(this).visibility !== 'hidden'; };
  E.setCssStyles = function (o) { Object.assign(this.style, o); };
  E.setCssProps = function (o) { for (const k in o) this.style.setProperty(k, o[k]); };
  E.onClickEvent = function (cb, opt) { this.addEventListener('click', cb, opt); };
  E.instanceOf = function (t) { return this instanceof t; };
  window.createEl = (tag, o, cb) => makeEl(null, tag, o, cb);
  window.createDiv = (o, cb) => makeEl(null, 'div', o, cb);
  window.createSpan = (o, cb) => makeEl(null, 'span', o, cb);
  window.createFragment = (cb) => { const f = document.createDocumentFragment(); if (cb) cb(f); return f; };
  window.activeDocument = document;
  window.activeWindow = window;
  window.sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // ---------- 图标：lucide（Obsidian 用的同一套），lib/icons.json 里是 名字 → <svg>…</svg> ----------
  let ICONS = {};
  window.glLoadIcons = async () => { ICONS = await (await fetch('lib/icons.json')).json(); };
  window.setIcon = function (el, name) {
    el.empty();
    const svg = ICONS[name] || ICONS['lucide-' + name];
    if (!svg) return;
    el.insertAdjacentHTML('beforeend', svg.replace('<svg', `<svg class="svg-icon lucide-${name}"`));
  };
  window.setTooltip = function (el, text) { if (text) { el.setAttribute('aria-label', text); el.title = text; } else { el.removeAttribute('aria-label'); el.removeAttribute('title'); } };

  // ---------- Notice：右上角弹一条提示，几秒后消失 ----------
  window.Notice = class Notice {
    constructor(msg, timeout) {
      let box = document.querySelector('.notice-container');
      if (!box) box = document.body.createDiv('notice-container');
      this.noticeEl = box.createDiv('notice');
      this.setMessage(msg);
      this.noticeEl.onclick = () => this.hide();
      if (timeout !== 0) setTimeout(() => this.hide(), timeout || 5000);
    }
    setMessage(m) { this.noticeEl.empty(); if (m instanceof Node) this.noticeEl.appendChild(m); else this.noticeEl.setText(m); return this; }
    hide() { this.noticeEl.detach(); }
  };

  // ---------- Menu：右键菜单 ----------
  class MenuItem {
    constructor(menu) {
      this.menu = menu;
      this.dom = createDiv('menu-item');
      this.iconEl = this.dom.createDiv('menu-item-icon');
      this.titleEl = this.dom.createDiv('menu-item-title');
      this.section = '';
      this.dom.addEventListener('click', (e) => {
        if (this.disabled || this.submenu) return;
        e.stopPropagation();
        this.menu.hideAll();
        if (this.cb) this.cb(e);
      });
      this.dom.addEventListener('mouseenter', () => {
        this.menu.items.forEach((it) => { if (it !== this && it.submenu) it.submenu.hide(); });
        if (this.submenu) {
          const r = this.dom.getBoundingClientRect();
          this.submenu.showAtPosition({ x: r.right - 2, y: r.top - 4 }, true);
        }
      });
    }
    setTitle(t) { this.titleEl.empty(); if (t instanceof Node) this.titleEl.appendChild(t); else this.titleEl.setText(t); return this; }
    setIcon(i) { if (i) setIcon(this.iconEl, i); else this.iconEl.empty(); return this; }
    onClick(cb) { this.cb = cb; return this; }
    setChecked(on) { this.dom.toggleClass('mod-checked', !!on); if (on) { this.checkEl = this.checkEl || this.dom.createDiv('menu-item-icon mod-checked'); setIcon(this.checkEl, 'check'); } else if (this.checkEl) { this.checkEl.detach(); this.checkEl = null; } return this; }
    setSection(s) { this.section = s; return this; }
    setDisabled(d) { this.disabled = !!d; this.dom.toggleClass('is-disabled', this.disabled); return this; }
    setWarning(w) { this.dom.toggleClass('is-warning', !!w); return this; }
    setIsLabel(l) { this.dom.toggleClass('is-label', !!l); return this; }
    setSubmenu() { this.submenu = new Menu(); this.submenu.parent = this.menu; this.dom.addClass('has-submenu'); this.dom.createDiv('menu-item-icon mod-submenu').setText('›'); return this.submenu; }
  }
  class Menu {
    constructor() { this.items = []; this.hideCbs = []; this.dom = createDiv('menu'); }
    addItem(cb) { const it = new MenuItem(this); this.items.push(it); cb(it); return this; }
    addSeparator() { this.items.push({ separator: true }); return this; }
    setNoIcon() { this.noIcon = true; return this; }
    setUseNativeMenu() { return this; }
    onHide(cb) { this.hideCbs.push(cb); return this; }
    build() {
      this.dom.empty();
      let last = null;
      for (const it of this.items) {
        if (it.separator) { if (last && !last.separator) { this.dom.createDiv('menu-separator'); last = it; } continue; }
        if (last && !last.separator && last.section !== it.section && it.section) this.dom.createDiv('menu-separator');
        this.dom.appendChild(it.dom); last = it;
      }
    }
    showAtMouseEvent(e) { if (e && e.preventDefault) e.preventDefault(); this.showAtPosition({ x: e.clientX, y: e.clientY }); return this; }
    showAtPosition(p, sub) {
      if (!sub) Menu.closeAll();
      this.build();
      document.body.appendChild(this.dom);
      const w = this.dom.offsetWidth, h = this.dom.offsetHeight;
      this.dom.style.left = Math.max(4, Math.min(p.x, innerWidth - w - 4)) + 'px';
      this.dom.style.top = Math.max(4, Math.min(p.y, innerHeight - h - 4)) + 'px';
      if (!sub) { Menu.open = this; setTimeout(() => { this._out = (ev) => { if (!ev.target.closest('.menu')) this.hideAll(); }; document.addEventListener('mousedown', this._out, true); this._esc = (ev) => { if (ev.key === 'Escape') this.hideAll(); }; document.addEventListener('keydown', this._esc, true); }, 0); }
      return this;
    }
    hide() { this.items.forEach((it) => it.submenu && it.submenu.hide()); if (this.dom.parentNode) { this.dom.detach(); this.hideCbs.forEach((c) => c()); } }
    hideAll() { let m = this; while (m.parent) m = m.parent; if (m._out) document.removeEventListener('mousedown', m._out, true); if (m._esc) document.removeEventListener('keydown', m._esc, true); m.hide(); if (Menu.open === m) Menu.open = null; }
    static closeAll() { if (Menu.open) Menu.open.hideAll(); }
  }
  window.Menu = Menu;

  // ---------- Modal：浮在页面上的对话框 ----------
  window.Modal = class Modal {
    constructor(app) {
      this.app = app;
      this.containerEl = createDiv('modal-container');
      this.containerEl.createDiv('modal-bg').addEventListener('click', () => this.close());
      this.modalEl = this.containerEl.createDiv('modal');
      const x = this.modalEl.createDiv('modal-close-button');
      x.addEventListener('click', () => this.close());
      this.titleEl = this.modalEl.createDiv('modal-title');
      this.contentEl = this.modalEl.createDiv('modal-content');
      this.scope = { register() {} };
      this._esc = (e) => { if (e.key === 'Escape' && !document.querySelector('.menu')) { e.stopPropagation(); this.close(); } };
    }
    setTitle(t) { this.titleEl.setText(t); return this; }
    setContent(c) { this.contentEl.empty(); if (c instanceof Node) this.contentEl.appendChild(c); else this.contentEl.setText(c); return this; }
    open() { document.body.appendChild(this.containerEl); document.addEventListener('keydown', this._esc, true); this.onOpen && this.onOpen(); }
    close() { if (!this.containerEl.parentNode) return; document.removeEventListener('keydown', this._esc, true); this.containerEl.detach(); this.onClose && this.onClose(); }
  };
  window.FuzzySuggestModal = class extends window.Modal {};

  // ---------- Setting：设置弹窗里的一行（名字、说明、右边的控件） ----------
  class Component { constructor() {} }
  class ValueComponent extends Component {
    setValue(v) { this.inputEl.value = v == null ? '' : v; return this; }
    getValue() { return this.inputEl.value; }
    onChange(cb) { this.inputEl.addEventListener(this.evt || 'input', () => cb(this.getValue())); return this; }
    setPlaceholder(p) { this.inputEl.placeholder = p; return this; }
    setDisabled(d) { this.inputEl.disabled = !!d; return this; }
    then(cb) { cb(this); return this; }
  }
  class TextComponent extends ValueComponent { constructor(el) { super(); this.inputEl = el.createEl('input', { type: 'text' }); } }
  class TextAreaComponent extends ValueComponent { constructor(el) { super(); this.inputEl = el.createEl('textarea'); } }
  class DropdownComponent extends ValueComponent {
    constructor(el) { super(); this.selectEl = this.inputEl = el.createEl('select', 'dropdown'); this.evt = 'change'; }
    addOption(v, t) { this.selectEl.createEl('option', { value: v, text: t }); return this; }
    addOptions(o) { for (const k in o) this.addOption(k, o[k]); return this; }
  }
  class ToggleComponent extends Component {
    constructor(el) { super(); this.toggleEl = el.createDiv('checkbox-container'); this.on = false; this.toggleEl.addEventListener('click', () => { this.setValue(!this.on); this.cbs.forEach((c) => c(this.on)); }); this.cbs = []; }
    setValue(v) { this.on = !!v; this.toggleEl.toggleClass('is-enabled', this.on); return this; }
    getValue() { return this.on; }
    onChange(cb) { this.cbs.push(cb); return this; }
    setTooltip(t) { setTooltip(this.toggleEl, t); return this; }
    setDisabled() { return this; }
  }
  class SliderComponent extends ValueComponent {
    constructor(el) { super(); this.sliderEl = this.inputEl = el.createEl('input', { type: 'range', cls: 'slider' }); }
    setLimits(a, b, s) { Object.assign(this.inputEl, { min: a, max: b, step: s === 'any' ? 'any' : s }); return this; }
    setDynamicTooltip() { return this; }
    getValue() { return Number(this.inputEl.value); }
  }
  class ButtonComponent extends Component {
    constructor(el) { super(); this.buttonEl = el.createEl('button'); }
    setButtonText(t) { this.buttonEl.setText(t); return this; }
    setCta() { this.buttonEl.addClass('mod-cta'); return this; }
    setWarning() { this.buttonEl.addClass('mod-warning'); return this; }
    setIcon(i) { setIcon(this.buttonEl, i); return this; }
    setTooltip(t) { setTooltip(this.buttonEl, t); return this; }
    setClass(c) { this.buttonEl.addClass(c); return this; }
    setDisabled(d) { this.buttonEl.disabled = !!d; return this; }
    onClick(cb) { this.buttonEl.addEventListener('click', cb); return this; }
  }
  class ExtraButtonComponent extends Component {
    constructor(el) { super(); this.extraSettingsEl = el.createDiv('clickable-icon extra-setting-button'); }
    setIcon(i) { setIcon(this.extraSettingsEl, i); return this; }
    setTooltip(t) { setTooltip(this.extraSettingsEl, t); return this; }
    setDisabled() { return this; }
    onClick(cb) { this.extraSettingsEl.addEventListener('click', cb); return this; }
  }
  class ColorComponent extends ValueComponent { constructor(el) { super(); this.colorPickerEl = this.inputEl = el.createEl('input', { type: 'color' }); } }
  window.Setting = class Setting {
    constructor(containerEl) {
      this.settingEl = containerEl.createDiv('setting-item');
      this.infoEl = this.settingEl.createDiv('setting-item-info');
      this.nameEl = this.infoEl.createDiv('setting-item-name');
      this.descEl = this.infoEl.createDiv('setting-item-description');
      this.controlEl = this.settingEl.createDiv('setting-item-control');
      this.components = [];
    }
    setName(n) { this.nameEl.empty(); if (n instanceof Node) this.nameEl.appendChild(n); else this.nameEl.setText(n); return this; }
    setDesc(d) { this.descEl.empty(); if (d instanceof Node) this.descEl.appendChild(d); else this.descEl.setText(d); return this; }
    setHeading() { this.settingEl.addClass('setting-item-heading'); return this; }
    setClass(c) { this.settingEl.addClass(c); return this; }
    setTooltip(t) { setTooltip(this.nameEl, t); return this; }
    setDisabled() { return this; }
    add(C, cb) { const c = new C(this.controlEl); this.components.push(c); if (cb) cb(c); return this; }
    addText(cb) { return this.add(TextComponent, cb); }
    addTextArea(cb) { return this.add(TextAreaComponent, cb); }
    addDropdown(cb) { return this.add(DropdownComponent, cb); }
    addToggle(cb) { return this.add(ToggleComponent, cb); }
    addSlider(cb) { return this.add(SliderComponent, cb); }
    addButton(cb) { return this.add(ButtonComponent, cb); }
    addExtraButton(cb) { return this.add(ExtraButtonComponent, cb); }
    addColorPicker(cb) { return this.add(ColorComponent, cb); }
    then(cb) { cb(this); return this; }
  };

  // ---------- 文件：TFile / TFolder ----------
  class TAbstractFile { constructor(path) { this.path = path; this.name = path.split('/').pop(); this.parent = null; } }
  class TFile extends TAbstractFile {
    constructor(path, stat) {
      super(path);
      const i = this.name.lastIndexOf('.');
      this.basename = i > 0 ? this.name.slice(0, i) : this.name;
      this.extension = i > 0 ? this.name.slice(i + 1).toLowerCase() : '';
      this.stat = stat || { ctime: Date.now(), mtime: Date.now(), size: 0 };
    }
  }
  class TFolder extends TAbstractFile {
    constructor(path) { super(path); this.children = []; }
    isRoot() { return this.path === '/'; }
  }
  window.TAbstractFile = TAbstractFile; window.TFile = TFile; window.TFolder = TFolder;
  window.normalizePath = (p) => String(p || '').replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\/|\/$/g, '') || '/';

  // ---------- 读笔记：属性（frontmatter）、标签、列表和任务 ----------
  // 例：'---\ntags: [project]\nstatus: DOING\n---\n# 甲\n- [ ] 写代码 #急\n'
  //   → { frontmatter: { tags: ['project'], status: 'DOING' }, tags: [{ tag: '#急', … }], listItems: [{ task: ' ', position: { start: { line: 5 } } }] }
  function parseCache(text) {
    const lines = text.split('\n');
    const cache = { listItems: [], tags: [], headings: [] };
    let start = 0;
    if (lines[0] === '---') {
      const end = lines.indexOf('---', 1);
      if (end > 0) {
        try { cache.frontmatter = window.jsyaml.load(lines.slice(1, end).join('\n'), { schema: window.jsyaml.CORE_SCHEMA }) || {}; } catch (e) { cache.frontmatter = {}; }
        if (typeof cache.frontmatter !== 'object' || Array.isArray(cache.frontmatter)) cache.frontmatter = {};
        cache.frontmatterPosition = { start: { line: 0 }, end: { line: end } };
        start = end + 1;
      }
    }
    let fence = null;
    for (let i = start; i < lines.length; i++) {
      const l = lines[i];
      const f = l.match(/^\s*(```|~~~)/);
      if (fence) { if (f && f[1] === fence) fence = null; continue; }
      if (f) { fence = f[1]; continue; }
      const h = l.match(/^(#{1,6})\s+(.*)$/);
      if (h) cache.headings.push({ heading: h[2], level: h[1].length, position: { start: { line: i } } });
      const li = l.match(/^(\s*)(?:[-*+]|\d+[.)])\s+(?:\[(.)\]\s?)?/);
      if (li) cache.listItems.push({ task: li[2], parent: -1, position: { start: { line: i, col: li[1].length } } });
      for (const m of l.matchAll(/(^|\s)(#[^\s#.,;:!?，。；：！？、()（）\[\]{}"'`]+)/g)) {
        if (/^#\d+$/.test(m[2])) continue;
        cache.tags.push({ tag: m[2], position: { start: { line: i } } });
      }
    }
    return cache;
  }
  // 一篇笔记的所有标签：属性 tags 里的（加上 #）+ 正文里的 #标签
  window.getAllTags = function (cache) {
    const out = [];
    const fm = cache.frontmatter || {};
    let t = fm.tags != null ? fm.tags : fm.tag;
    if (typeof t === 'string') t = t.split(/[,\s]+/);
    if (Array.isArray(t)) t.filter(Boolean).forEach((x) => out.push('#' + String(x).replace(/^#/, '')));
    (cache.tags || []).forEach((x) => out.push(x.tag));
    return out;
  };
  // 把属性对象写回 YAML（键的顺序照原来的；日期写成字符串）
  function dumpYaml(fm) {
    return window.jsyaml.dump(fm, { lineWidth: -1, noRefs: true, quotingType: '"', schema: window.jsyaml.CORE_SCHEMA }).replace(/\n$/, '');
  }

  // ---------- 事件 ----------
  class Events {
    constructor() { this._ev = {}; }
    on(name, cb, ctx) { (this._ev[name] = this._ev[name] || []).push(cb); return { e: this, name, cb }; }
    off(name, cb) { this._ev[name] = (this._ev[name] || []).filter((c) => c !== cb); }
    offref(ref) { if (ref) this.off(ref.name, ref.cb); }
    trigger(name, ...a) { (this._ev[name] || []).slice().forEach((c) => { try { c(...a); } catch (e) { console.error(e); } }); }
  }
  window.Events = Events;

  // ---------- Vault：数据文件夹里的全部文件（启动时从后台读一遍，之后改动经后台写到硬盘） ----------
  class Vault extends Events {
    constructor() { super(); this.files = new Map(); this.text = new Map(); this.root = new TFolder('/'); this.files.set('/', this.root); this.adapter = {
      exists: async (p) => this.files.has(p),
      // 以 / 开头的是程序自带的文件（web/ 里的音效 /sounds/…、听雨来信的图 /tyl/…）；别的是 数据/笔记/ 里的文件
      getResourcePath: (p) => (p.startsWith('/') ? encodeURI(p) : '/file/' + encodeURI(p)),
      read: async (p) => { const r = await fetch(this.adapter.getResourcePath(p)); if (!r.ok) throw new Error('读不到 ' + p); return r.text(); },
      readBinary: async (p) => { const r = await fetch(this.adapter.getResourcePath(p)); if (!r.ok) throw new Error('读不到 ' + p); return r.arrayBuffer(); },
    }; }
    getRoot() { return this.root; }
    getName() { return 'Game Life'; }
    folderOf(path, create) {
      const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '/';
      if (dir === '/' || dir === '') return this.root;
      let f = this.files.get(dir);
      if (!f && create) { f = new TFolder(dir); f.parent = this.folderOf(dir, true); f.parent.children.push(f); this.files.set(dir, f); }
      return f;
    }
    _add(path, stat, text, isFolder) {
      if (this.files.has(path)) return this.files.get(path);
      const f = isFolder ? new TFolder(path) : new TFile(path, stat);
      f.parent = this.folderOf(path, true);
      f.parent.children.push(f);
      this.files.set(path, f);
      if (!isFolder && text != null) this.text.set(path, text);
      return f;
    }
    _remove(f) {
      if (f.children) f.children.slice().forEach((c) => this._remove(c));
      if (f.parent) f.parent.children = f.parent.children.filter((c) => c !== f);
      this.files.delete(f.path); this.text.delete(f.path);
    }
    // 便笺窗口只看一篇笔记：lean = { keep: 这篇的路径 } → 后台只把这篇的全文送来（见 server.py 的 api_list），别的笔记用到时再读
    listArgs() {
      if (!this.lean) return undefined;
      const t = this.text.get(this.lean.keep);
      return { keep: this.lean.keep, size: t == null ? null : new TextEncoder().encode(t).length };
    }
    async load() {
      const j = await api('list', this.listArgs());
      j.folders.forEach((p) => this._add(p, null, null, true));
      j.files.forEach((x) => this._add(x.path, { ctime: x.ctime, mtime: x.mtime, size: x.size }, x.text));
    }
    // 别的窗口改了笔记 → 重新问后台要一遍全部文件，和这里的比：
    //   多出来的 → 加上（create）；内容变了的 → 换内容（modify）；没了的 → 删掉（delete）
    //   一个没了、一个多出来、两个内容一样 → 当作改名（rename），这样开着这篇笔记的便笺、专注记录跟着走
    // 例：主窗口把 随记/甲.md 改名成 随记/乙.md → 便笺窗口里 甲 变成 乙，便笺不关
    async resync() {
      // 告诉后台每个文件这边记着的修改时间：没改过的不用再送全文（几百篇笔记的库，每次只送改了的那一两篇）
      const have = {};
      for (const f of this.files.values()) if (f instanceof TFile && this.text.has(f.path)) have[f.path] = f.stat.mtime;
      const j = await api('list', Object.assign({ have }, this.listArgs() || {}));
      const md = this.app.metadataCache;
      const seen = new Set(['/']);
      const added = [];
      j.folders.forEach((p) => { seen.add(p); if (!this.files.has(p)) { const f = this._add(p, null, null, true); this.trigger('create', f); } });
      for (const x of j.files) {
        seen.add(x.path);
        const f = this.files.get(x.path);
        if (!f) { added.push(x); continue; }
        if (f instanceof TFile && (f.stat.mtime !== x.mtime || (x.text != null && this.text.get(x.path) !== x.text))) {
          f.stat.mtime = x.mtime; f.stat.size = x.size;
          if (x.text != null) this.text.set(x.path, x.text); else this.text.delete(x.path);
          md._update(f); this.trigger('modify', f);
        }
      }
      const gone = this.getAllLoadedFiles().filter((f) => !seen.has(f.path) && f instanceof TFile);
      for (const x of added) {
        const old = gone.find((f) => x.text != null && this.text.get(f.path) === x.text);
        if (old) {
          gone.splice(gone.indexOf(old), 1);
          const from = old.path;
          old.parent.children = old.parent.children.filter((c) => c !== old);
          this.files.delete(from); this.text.delete(from);
          old.path = x.path; old.name = x.path.split('/').pop();
          const i = old.name.lastIndexOf('.'); old.basename = i > 0 ? old.name.slice(0, i) : old.name; old.extension = i > 0 ? old.name.slice(i + 1) : '';
          old.stat = { ctime: x.ctime, mtime: x.mtime, size: x.size };
          old.parent = this.folderOf(x.path, true); old.parent.children.push(old);
          this.files.set(x.path, old); this.text.set(x.path, x.text);
          md._move(from, old); this.trigger('rename', old, from);
        } else {
          const f = this._add(x.path, { ctime: x.ctime, mtime: x.mtime, size: x.size }, x.text);
          md._update(f); this.trigger('create', f);
        }
      }
      for (const f of gone) { this._remove(f); md._drop(f.path); this.trigger('delete', f); }
      for (const f of this.getAllLoadedFiles().filter((f) => !seen.has(f.path) && f instanceof TFolder)) { this._remove(f); this.trigger('delete', f); }
    }
    getAbstractFileByPath(p) { return this.files.get(window.normalizePath(p)) || null; }
    getFileByPath(p) { const f = this.getAbstractFileByPath(p); return f instanceof TFile ? f : null; }
    getFolderByPath(p) { const f = this.getAbstractFileByPath(p); return f instanceof TFolder ? f : null; }
    getAllLoadedFiles() { return Array.from(this.files.values()); }
    getFiles() { return this.getAllLoadedFiles().filter((f) => f instanceof TFile); }
    getMarkdownFiles() { return this.getFiles().filter((f) => f.extension === 'md'); }
    getResourcePath(f) { return '/file/' + encodeURI(f.path) + '?t=' + f.stat.mtime; }
    async read(f) { if (this.text.has(f.path)) return this.text.get(f.path); const j = await api('read', { path: f.path }); this.text.set(f.path, j.text); return j.text; }
    cachedRead(f) { return this.read(f); }
    async modify(f, text) {
      const j = await api('write', { path: f.path, text });
      this.text.set(f.path, text); f.stat.mtime = j.mtime; f.stat.size = text.length;
      this.app.metadataCache._update(f); this.trigger('modify', f);
    }
    async process(f, fn) { const t = fn(await this.read(f)); await this.modify(f, t); return t; }
    async append(f, s) { await this.modify(f, (await this.read(f)) + s); }
    async create(path, text) {
      path = window.normalizePath(path);
      if (this.files.has(path)) throw new Error('文件已经存在：' + path);
      const j = await api('write', { path, text: text || '', create: true });
      const f = this._add(path, { ctime: j.ctime, mtime: j.mtime, size: (text || '').length }, text || '');
      this.app.metadataCache._update(f); this.trigger('create', f);
      return f;
    }
    async createBinary(path, data) {
      path = window.normalizePath(path);
      // 二进制 → base64：一次转 32KB（一次全转，大图片会"参数太多"出错）
      const u8 = new Uint8Array(data);
      let bin = '';
      for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
      const b64 = btoa(bin);
      const j = await api('writeBinary', { path, b64 });
      const f = this._add(path, { ctime: j.ctime, mtime: j.mtime, size: data.byteLength });
      this.trigger('create', f); return f;
    }
    async createFolder(path) {
      path = window.normalizePath(path);
      await api('mkdir', { path });
      const f = this._add(path, null, null, true); this.trigger('create', f); return f;
    }
    async rename(f, newPath) {
      newPath = window.normalizePath(newPath);
      const old = f.path;
      await api('rename', { from: old, to: newPath });
      const moves = f instanceof TFolder ? this.getAllLoadedFiles().filter((x) => x.path === old || x.path.startsWith(old + '/')) : [f];
      const texts = new Map(moves.map((x) => [x.path, this.text.get(x.path)]));
      if (f.parent) f.parent.children = f.parent.children.filter((c) => c !== f);
      for (const x of moves) {
        this.files.delete(x.path); this.text.delete(x.path);
        const oldP = x.path;
        x.path = newPath + x.path.slice(old.length); x.name = x.path.split('/').pop();
        if (x instanceof TFile) { const i = x.name.lastIndexOf('.'); x.basename = i > 0 ? x.name.slice(0, i) : x.name; }
        this.files.set(x.path, x); if (texts.get(oldP) != null) this.text.set(x.path, texts.get(oldP));
        this.app.metadataCache._move(oldP, x);
      }
      f.parent = this.folderOf(newPath, true); f.parent.children.push(f);
      this.trigger('rename', f, old);
    }
    async delete(f) { await api('delete', { path: f.path }); this._remove(f); this.app.metadataCache._drop(f.path); this.trigger('delete', f); }
    // 移到废纸篓：返回 {to}（它在废纸篓里的完整路径），撤销时交给 untrash
    async trash(f) { const r = await api('trash', { path: f.path }); this._remove(f); this.app.metadataCache._drop(f.path); this.trigger('delete', f); return r; }
    // 撤销删除：把废纸篓里的 r.to 搬回 path，然后重新读一遍文件列表
    async untrash(r, path) { await api('untrash', { from: r.to, to: path }); await this.resync(); }
  }

  class MetadataCache extends Events {
    constructor(vault) { super(); this.vault = vault; this.cache = new Map(); this.resolvedLinks = {}; }
    _update(f) { if (f.extension !== 'md') return; this.cache.set(f.path, parseCache(this.vault.text.get(f.path) || '')); this.trigger('changed', f); this.trigger('resolved'); }
    _move(oldPath, f) { const c = this.cache.get(oldPath); this.cache.delete(oldPath); if (c) this.cache.set(f.path, c); }
    _drop(p) { this.cache.delete(p); }
    buildAll() { this.vault.getMarkdownFiles().forEach((f) => this.cache.set(f.path, parseCache(this.vault.text.get(f.path) || ''))); }
    getFileCache(f) { return f ? this.cache.get(f.path) || null : null; }
    getCache(p) { return this.cache.get(p) || null; }
    getFirstLinkpathDest(link, from) {
      const name = String(link).split('#')[0].split('|')[0];
      return this.vault.getAbstractFileByPath(name) || this.vault.getAbstractFileByPath(name + '.md')
        || this.vault.getFiles().find((f) => f.basename === name || f.name === name) || null;
    }
    // 属性名 → { name, type }：设置弹窗里列出能选的属性
    getAllPropertyInfos() {
      const out = {};
      for (const c of this.cache.values()) for (const k in (c.frontmatter || {})) if (!out[k.toLowerCase()]) out[k.toLowerCase()] = { name: k, type: Array.isArray(c.frontmatter[k]) ? 'multitext' : 'text', count: 1 };
      return out;
    }
    getTags() { const out = {}; for (const c of this.cache.values()) getAllTags(c).forEach((t) => { out[t] = (out[t] || 0) + 1; }); return out; }
  }

  class FileManager {
    constructor(app) { this.app = app; }
    // 改一篇笔记的属性：fn 拿到属性对象，直接改它；改完写回文件开头的 --- … ---
    async processFrontMatter(f, fn) {
      const text = await this.app.vault.read(f);
      const lines = text.split('\n');
      let fm = {}, body = text, end = -1;
      if (lines[0] === '---') { end = lines.indexOf('---', 1); if (end > 0) { try { fm = window.jsyaml.load(lines.slice(1, end).join('\n'), { schema: window.jsyaml.CORE_SCHEMA }) || {}; } catch (e) { fm = {}; } body = lines.slice(end + 1).join('\n'); } }
      fn(fm);
      const y = dumpYaml(fm);
      const out = (Object.keys(fm).length ? '---\n' + y + '\n---\n' : '') + (end > 0 ? body : text);
      if (out !== text) await this.app.vault.modify(f, out);
    }
    async renameFile(f, path) { await this.app.vault.rename(f, path); }
    async trashFile(f) { return this.app.vault.trash(f); }
    generateMarkdownLink(f) { return `[[${f.basename}]]`; }
    getNewFileParent() { return this.app.vault.getRoot(); }
  }

  // ---------- 视图：ItemView（Game Life 主页、单看一天的窗口都是它） ----------
  window.ItemView = class ItemView extends Component {
    constructor(leaf) {
      super();
      this.leaf = leaf; this.app = leaf.app;
      this.containerEl = createDiv('workspace-leaf-content');
      this.headerEl = this.containerEl.createDiv('view-header');
      this.actionsEl = this.headerEl.createDiv('view-actions');
      this.contentEl = this.containerEl.createDiv('view-content');
      this._cleanups = [];
    }
    addAction(icon, title, cb) { const b = this.actionsEl.createEl('button', 'clickable-icon view-action'); setIcon(b, icon); setTooltip(b, title); b.addEventListener('click', cb); return b; }
    register(cb) { this._cleanups.push(cb); }
    registerInterval(id) { this._cleanups.push(() => clearInterval(id)); return id; }
    registerDomEvent(el, t, cb, o) { el.addEventListener(t, cb, o); this._cleanups.push(() => el.removeEventListener(t, cb, o)); }
    registerEvent(ref) { this._cleanups.push(() => ref && ref.e && ref.e.offref(ref)); }
    getState() { return {}; }
    async setState() {}
    unload() { this._cleanups.forEach((c) => { try { c(); } catch (e) { /* 忽略 */ } }); this._cleanups = []; this.onClose && this.onClose(); }
  };
  window.FileView = window.ItemView;
  window.MarkdownView = class MarkdownView {};

  // ---------- 插件 main.js 开头的几样（主页代码里直接用的） ----------
  window.NAV_VIEW = 'onenote-nav';
  // 分区颜色的调色板（和插件里一样）
  window.PALETTE = [
    { name: '橙色', pill: '#f2610c', tab: '#ffc39f' },
    { name: '绿色', pill: '#00b24a', tab: '#99e0cb' },
    { name: '蓝色', pill: '#0166ac', tab: '#b3c5f0' },
    { name: '青色', pill: '#1cc2b2', tab: '#67e0bc' },
    { name: '紫色', pill: '#8a4fd6', tab: '#d4bff4' },
    { name: '粉色', pill: '#e3418c', tab: '#f7bad5' },
    { name: '黄色', pill: '#d9a400', tab: '#f7df8c' },
    { name: '红色', pill: '#d13438', tab: '#f4b1b3' },
  ];
  // 名称排序：中文按拼音，数字按大小（"新分区 2" 排在 "新分区 10" 前面）
  const collator = new Intl.Collator('zh', { numeric: true });
  window.byName = (a, b) => collator.compare(a.name, b.name);
  // 插件里 require('fs') 只在 Obsidian 桌面版用；这里 Platform.isDesktopApp 是假，走不到，留一个会报错的
  window.require = (m) => { throw new Error('没有 ' + m); };

  // ---------- MarkdownRenderer：代替 Obsidian 的 Markdown 渲染器，画一小段 Markdown（任务文字、随记卡片） ----------
  // 认得这些：`代码`、**加粗**、*斜体* / _斜体_、~~删除线~~、==高亮==、[[笔记|显示的字]]、[字](网址)、裸网址、#标签
  // 整段按块画（见下面的 blocks）：标题、列表、方框、引用、代码块、表格、段落（和 Obsidian 画出来的一样，段落是 <p dir="auto">）
  // 点 [[笔记]] → 在笔记窗口里打开那篇；点网址 → 用默认浏览器打开（后台 /api/openUrl）
  // 例："看 [[RSI项目]] 的 **第二节**" → <p>看 <a class="internal-link">RSI项目</a> 的 <strong>第二节</strong></p>
  const esc = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  function inline(src) {
    const keep = [];   // 先把代码、链接换成占位符，免得里面的 * _ 被当成加粗斜体
    const hold = (html) => { keep.push(html); return '\u0000' + (keep.length - 1) + '\u0000'; };
    let t = src;
    t = t.replace(/`([^`]+)`/g, (m, c) => hold(`<code>${esc(c)}</code>`));
    // 图片：![[图.png]]（Obsidian 的嵌入，按名字在笔记里找）、![说明](网址或路径)
    t = t.replace(/!\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g, (m, name) => {
      const f = window.app && window.app.metadataCache.getFirstLinkpathDest(name.trim(), '');
      return f ? hold(`<img src="${esc(window.app.vault.getResourcePath(f))}" alt="${esc(f.basename)}">`) : m;
    });
    t = t.replace(/!\[([^\]]*)\]\(<?([^)>\s]+)>?\)/g, (m, alt, src) => hold(`<img src="${esc(/^https?:/.test(src) ? src : '/file/' + encodeURI(src))}" alt="${esc(alt)}">`));
    t = t.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (m, link, alias) => hold(`<a class="internal-link" data-href="${esc(link)}" href="#">${esc(alias || link)}</a>`));
    t = t.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (m, txt, url) => hold(`<a class="external-link" href="${esc(url)}">${esc(txt)}</a>`));
    t = t.replace(/https?:\/\/[^\s<>()]+/g, (url) => hold(`<a class="external-link" href="${esc(url)}">${esc(url)}</a>`));
    t = t.replace(/(^|\s)#([^\s#.,，。;；:：!！?？()（）\[\]]+)/g, (m, sp, tag) => sp + hold(`<a class="tag" href="#">#${esc(tag)}</a>`));
    t = esc(t);
    t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/__([^_]+)__/g, '<strong>$1</strong>');
    t = t.replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>').replace(/(^|[^_\w])_([^_\s][^_]*)_/g, '$1<em>$2</em>');
    t = t.replace(/~~([^~]+)~~/g, '<del>$1</del>').replace(/==([^=]+)==/g, '<mark>$1</mark>');
    return t.replace(/\u0000(\d+)\u0000/g, (m, i) => keep[+i]);
  }
  // 整段 Markdown → HTML（一行一行看，认得这些块）：
  //   ``` 代码块、# 标题、--- 分隔线、> 引用、- / * / 1. 列表、- [ ] 方框、| 表格 |，别的是段落（连着的几行是一段，行与行之间换行）
  // 例："## 今天\n- [x] 写完\n普通一句" → <h2>今天</h2><ul><li class="task-list-item is-checked"><input type="checkbox" checked>写完</li></ul><p>普通一句</p>
  function blocks(md) {
    const L = String(md || '').replace(/\r/g, '').split('\n');
    const out = [];
    let para = [], list = null;
    const endPara = () => { if (para.length) { out.push(`<p dir="auto">${para.map(inline).join('<br>')}</p>`); para = []; } };
    const endList = () => { if (list) { out.push(`<${list.tag}>${list.items.join('')}</${list.tag}>`); list = null; } };
    for (let i = 0; i < L.length; i++) {
      const line = L[i];
      let m;
      if ((m = /^\s*(```|~~~)(.*)$/.exec(line))) {
        endPara(); endList();
        const code = [];
        for (i++; i < L.length && !L[i].trim().startsWith(m[1]); i++) code.push(L[i]);
        out.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`);
      } else if (!line.trim()) { endPara(); endList(); }
      else if ((m = /^(#{1,6})\s+(.*)$/.exec(line))) { endPara(); endList(); out.push(`<h${m[1].length} dir="auto">${inline(m[2])}</h${m[1].length}>`); }
      else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { endPara(); endList(); out.push('<hr>'); }
      else if ((m = /^\s*>\s?(.*)$/.exec(line))) {
        endPara(); endList();
        const q = [m[1]];
        while (i + 1 < L.length && /^\s*>/.test(L[i + 1])) q.push(L[++i].replace(/^\s*>\s?/, ''));
        out.push(`<blockquote>${blocks(q.join('\n'))}</blockquote>`);
      } else if ((m = /^(\s*)([-+*]|\d+[.)])\s+(.*)$/.exec(line))) {
        endPara();
        const tag = /\d/.test(m[2]) ? 'ol' : 'ul';
        if (!list || list.tag !== tag) { endList(); list = { tag, items: [] }; }
        const indent = Math.floor(m[1].replace(/\t/g, '    ').length / 2);
        const t = /^\[([ xX])\]\s?(.*)$/.exec(m[3]);
        const pad = indent ? ` style="margin-left:${indent * 1.4}em"` : '';
        if (t) list.items.push(`<li class="task-list-item${t[1] !== ' ' ? ' is-checked' : ''}"${pad}><input type="checkbox" class="task-list-item-checkbox" disabled${t[1] !== ' ' ? ' checked' : ''}>${inline(t[2])}</li>`);
        else list.items.push(`<li${pad}>${inline(m[3])}</li>`);
      } else if (/^\s*\|.*\|\s*$/.test(line) && i + 1 < L.length && /^\s*\|?\s*:?-{2,}/.test(L[i + 1])) {
        endPara(); endList();
        const cells = (r) => r.trim().replace(/^\||\|$/g, '').split('|').map((c) => inline(c.trim()));
        const head = cells(line);
        i++;
        const rows = [];
        while (i + 1 < L.length && /^\s*\|.*\|\s*$/.test(L[i + 1])) rows.push(cells(L[++i]));
        out.push(`<table><thead><tr>${head.map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
      } else { endList(); para.push(line); }
    }
    endPara(); endList();
    return out.join('');
  }
  window.glMarkdownHtml = blocks;
  window.MarkdownRenderer = {
    // 和 Obsidian 的用法一样：render(app, Markdown 文字, 放进哪个元素, 这段文字所在笔记的路径, 组件)
    async render(app, md, el, sourcePath) {
      el.insertAdjacentHTML('beforeend', blocks(md));
      el.querySelectorAll('a.internal-link').forEach((a) => a.addEventListener('click', (e) => {
        e.preventDefault(); e.stopPropagation();
        const f = app.metadataCache.getFirstLinkpathDest(a.dataset.href.split('#')[0], sourcePath || '');
        if (f && window.glOpenNote) window.glOpenNote(f);
        else new Notice('找不到笔记"' + a.dataset.href + '"');
      }));
      el.querySelectorAll('a.external-link').forEach((a) => a.addEventListener('click', (e) => {
        e.preventDefault(); e.stopPropagation();
        api('openUrl', { url: a.getAttribute('href') }).catch(() => window.open(a.getAttribute('href')));
      }));
      el.querySelectorAll('a.tag').forEach((a) => a.addEventListener('click', (e) => e.preventDefault()));
    },
    async renderMarkdown(md, el, sourcePath, comp) { return this.render(window.app, md, el, sourcePath, comp); },
  };
  window.Component = Component;
  window.Plugin = class Plugin {};
  window.PluginSettingTab = class PluginSettingTab {};
  window.Scope = class Scope { register() {} unregister() {} };
  window.Platform = { isDesktopApp: false, isDesktop: true, isMacOS: true, isWin: false, isMobile: false };
  window.Keymap = { isModEvent: (e) => !!(e && (e.metaKey || e.ctrlKey)) };
  // requestUrl：经后台转发（AnkiConnect、Unsplash 这些地址不让网页直接跨域访问）
  window.requestUrl = async function (o) {
    if (typeof o === 'string') o = { url: o };
    const j = await api('fetch', { url: o.url, method: o.method || 'GET', headers: o.headers || {}, body: o.body || null });
    const res = { status: j.status, text: j.text, headers: j.headers || {} };
    Object.defineProperty(res, 'json', { get() { return JSON.parse(j.text); } });
    if (j.b64 != null) { const bin = atob(j.b64); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); res.arrayBuffer = u.buffer; }
    if (o.throw !== false && j.status >= 400) { const e = new Error('请求失败 ' + j.status); e.status = j.status; throw e; }
    return res;
  };

  window.App = class App {
    constructor() {
      this.vault = new Vault(); this.vault.app = this;
      this.metadataCache = new MetadataCache(this.vault);
      this.fileManager = new FileManager(this);
      this.workspace = new Events();
      this.scope = new window.Scope();
    }
    async load() { await this.vault.load(); this.metadataCache.buildAll(); }
  };
})();
