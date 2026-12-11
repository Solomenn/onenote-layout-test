// app.js：Game Life 独立程序的启动，以及和 Obsidian 版不一样的地方
// game.js 是从插件原样搬来的代码，这里不改它，只用子类 GameLifeApp 换掉几个原来靠 Obsidian、Electron 的方法：
//   save            原来写插件的 data.json → 现在交给后台写 数据/设置.json，只送这个窗口改过的那几项
//   打开笔记         原来在 Obsidian 的标签页里打开 → 现在在新程序自己的笔记窗口（NoteModal）里打开、编辑
//   renderGameSoon  原来找 Obsidian 里打开着的主页重画 → 现在重画这个窗口里的主页和左栏
//   桌面小窗口       原来是 Electron 的窗口 → 现在请后台用 pywebview 开（GLWin），三种：
//                     专注计时（openFocusWindow）、便笺（openDesktopCard）、单看一天（openDesktopDay）
// 同一个程序有好几个窗口：主窗口（地址 /）、便笺（/?win=card&path=随记/甲.md）、单看一天（/?win=day&date=2026-12-05）
//   每个窗口各自在内存里有一份笔记和设置；每秒问一次后台"别的窗口改过什么没有"（watchChanges），改过就重新读

/* global App, GameLifePlugin, GameView, GameDayView, GAME_DAY_VIEW, drawMurmur, moment, TylTheme, SkinTheme, DeskSound, STICKY_COLORS, FOCUS_DESKTOP_PAGE */

const GL_QS = new URLSearchParams(location.search);

// ---------- 出错时：写进 日志.txt（后台 /api/log），主页上那一块的位置显示一行红字，别的块照常画 ----------
// 例：画看板时某篇笔记的属性读不了 → 看板那一块是一行红字"看板出错：…"，横幅、日历照常显示
function glReport(where, e) {
  const msg = `${where}：${e && e.stack ? e.stack : e}`;
  console.error(msg);
  try { glApi('log', { msg }); } catch (x) { /* 后台没回话 */ }
  return msg;
}
window.addEventListener('error', (e) => glReport('出错', e.error || e.message));
window.addEventListener('unhandledrejection', (e) => glReport('出错', e.reason));
// 主页每一块（drawBanner、drawWeek、drawKanban……）包一层：这一块出错 → 这一块换成红字，不影响别的块
// 横幅取今天的图最多等 4 秒：网慢时先画别的，图取到了再重画一次
for (const [name, label] of [['drawBanner', '横幅'], ['drawQuoteBlock', '摘句卡'], ['drawHeat', '热力图'], ['drawNumbers', '数字'], ['drawSuns', '太阳'],
  ['drawFocus', '专注'], ['drawAnki', 'Anki'], ['drawStars', '星星'], ['drawWeek', '日历'], ['drawKanban', '看板']]) {
  const orig = GameView.prototype[name];
  if (!orig) continue;
  GameView.prototype[name] = async function (box, ...rest) {
    // 这一块画了 3 秒还没画完 → 日志里记一句"还在画"（主页一直空白时，看日志就知道卡在哪一块）
    const t0 = Date.now();
    const slow = setTimeout(() => glReport(label + '画了 3 秒还没画完', '可能卡住了'), 3000);
    try { return await orig.call(this, box, ...rest); } catch (e) {
      const msg = glReport(label + '出错', e);
      box.createDiv({ cls: 'gl-block-error', text: msg.split('\n')[0] });
    } finally {
      clearTimeout(slow);
      if (Date.now() - t0 > 3000) glReport(label + '画完了', `用了 ${Date.now() - t0} 毫秒`);
    }
  };
}

const GL_MODE = GL_QS.get('win') || 'main';   // main 主窗口；card 便笺；day 单看一天

// ---------- 笔记编辑器（照 Obsidian 的实时预览）：标题 + 属性表 + 正文，改完 0.8 秒自动存 ----------
// 主窗口的笔记窗口（NoteModal）和便笺窗口都用它：标题框放进 titleBox，属性表和正文放进 bodyBox，编辑的是笔记 file
// 文件内容拆成两半：开头的属性（--- … ---）和后面的正文
//   属性 → 一张表，每个属性一行"名字 | 值"，值可以直接改（列表写成用逗号隔开，例 tags: project, rsi）；便笺上不显示（showProps 为假）
//   正文 → CodeMirror 编辑器（web/lib/editor.js）：光标不在的那一行只看到效果（方框、圆点、大标题、加粗），光标在的那一行露出 Markdown 符号
// 存的时候：属性没改过 → 原来那段 --- … --- 一个字不动接回去；改过 → 按表里的值重新写这一段
// 返回 { flush 马上把没存的存掉, name 标题框, focus 光标放进正文, off 不再跟着别的窗口的改动更新 }
const GL_EDITORS = new Set();   // 开着的编辑器各自的 flush：导出前一起调一遍，没存的字先存掉
window.glFlushAll = () => Promise.all([...GL_EDITORS].map((f) => f()));
function glEditor(plugin, file, titleBox, bodyBox, showProps) {
  const app = plugin.app;
  // 标题框：一个只有一行高、字多了自动换行变高的文本框（便笺很窄，长标题要能折行看全）
  // 照 Obsidian 的标题：按回车 → 标题写完了，光标到正文第一行最前面；光标在标题最后一行按 ↓ → 也到正文；正文第一行按 ↑ → 回到标题
  const name = titleBox.createEl('textarea', { cls: 'gl-note-title', attr: { rows: 1, spellcheck: 'false', placeholder: '标题' } });
  // 还没起名的笔记（叫"未命名""未命名 2"……，便笺上点 + 新建的就是）：标题框空着，灰字提示"标题"，等你自己写
  const unnamed = (b) => /^未命名( \d+)?$/.test(b);
  name.value = unnamed(file.basename) ? '' : file.basename;
  const fit = () => { name.style.height = 'auto'; name.style.height = name.scrollHeight + 'px'; };
  name.addEventListener('input', fit);
  name.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.key === 'Enter') { e.preventDefault(); ed.focusStart(); return; }
    if (e.key === 'ArrowDown' && !e.shiftKey && name.selectionStart === name.value.length) { e.preventDefault(); ed.focusStart(); }
  });
  requestAnimationFrame(fit);
  window.addEventListener('resize', fit);
  // 改名：标题框里写了字、停手 0.8 秒，或者点到别处 → 笔记改成这个名字（写的和现在的名字一样、或者没写字 → 不改）
  // 例：新便笺叫"未命名"，写"周末计划" → 停手 0.8 秒后变成"周末计划.md"
  let renameT = 0;
  const rename = async () => {
    clearTimeout(renameT);
    const v = name.value.trim().replace(/[\\/:*?"<>|#^[\]]/g, ' ').trim();
    if (!v || v === file.basename) return;
    try { await app.fileManager.renameFile(file, (file.parent && file.parent.path !== '/' ? file.parent.path + '/' : '') + v + '.md'); } catch (e) { new Notice(e.message); name.value = unnamed(file.basename) ? '' : file.basename; }
  };
  name.addEventListener('input', () => { clearTimeout(renameT); renameT = setTimeout(rename, 800); });
  name.addEventListener('change', rename);

  // 把文件内容拆成属性和正文；例 "---\ntags:\n  - project\n---\n\n你好" → ["---\ntags:\n  - project\n---\n", "\n你好"]
  const split = (text) => {
    const m = /^---\n[\s\S]*?\n---(\n|$)/.exec(text);
    return m ? [m[0], text.slice(m[0].length)] : ['', text];
  };
  let fmText = '';        // 现在这篇开头那段属性（原文）
  let fmEdited = null;    // 在表里改过的属性（对象）；没改过是 null
  let t = 0;              // 等着存的计时器；0 = 没有没存的
  const props = showProps ? bodyBox.createDiv('gl-props') : null;
  // 图片：![[图.png]] → 按笔记库里的这个文件给网址（照 Obsidian 找链接的规则）；![说明](路径或网址) → 网址直接用，路径按笔记库里找
  const imageUrl = (ref) => {
    if (/^(https?:|data:)/.test(ref)) return ref;
    const p = decodeURI(ref).split('#')[0];
    const f = app.metadataCache.getFirstLinkpathDest(p, file.path) || app.vault.getAbstractFileByPath(p);
    return f && f.extension ? app.vault.getResourcePath(f) : null;
  };
  // 粘贴（⌘V）、拖进来的图片：存进笔记最外层的"附件"文件夹，名字照 Obsidian：Pasted image 年月日时分秒.png（同一秒好几张 → 后面加 1、2…）
  // 返回插进正文的 Markdown，例 '![[Pasted image 20261206093000.png]]'
  const pasteFiles = async (files) => {
    const out = [];
    if (!app.vault.getAbstractFileByPath('附件')) await app.vault.createFolder('附件').catch(() => {});
    for (const f of files) {
      const ext = (f.type.split('/')[1] || 'png').replace('jpeg', 'jpg').replace('svg+xml', 'svg');
      const base = 'Pasted image ' + moment().format('YYYYMMDDHHmmss');
      let n = base + '.' + ext, i = 1;
      while (app.vault.getAbstractFileByPath('附件/' + n)) n = `${base} ${i++}.${ext}`;
      try {
        await app.vault.createBinary('附件/' + n, await f.arrayBuffer());
        out.push(`![[${n}]]`);
      } catch (e) { new Notice('图片存不进去：' + e.message); }
    }
    return out.join('\n');
  };
  const ed = window.GLEditor.create(bodyBox.createDiv('gl-note-cm'), {
    onChange: () => later(), imageUrl, pasteFiles,
    onUpAtTop: () => { name.focus(); name.setSelectionRange(name.value.length, name.value.length); },
  });
  const later = () => { clearTimeout(t); t = setTimeout(flush, 800); };

  // 右键正文或标题 → 菜单：剪切、复制、粘贴、全选，然后是"在访达中显示"（打开访达、选中这篇笔记的 .md 文件）
  //   网页自己没法往系统右键菜单里加东西，所以整个菜单换成自己的；剪贴板交给后台（pbcopy、pbpaste），不用弹"允许粘贴"
  //   右键的是图片 → 不管（glImageMenu 给图片自己的菜单：复制原图）
  // 例：便笺"周末计划"正文里右键 → 在访达中显示 → 访达打开 数据/笔记/随记，选中"周末计划.md"
  const textMenu = (e) => {
    if (e.target instanceof HTMLImageElement) return;
    e.preventDefault(); e.stopPropagation();
    const inTitle = e.target === name;
    const v = ed.view;
    const selText = () => (inTitle ? name.value.slice(name.selectionStart, name.selectionEnd) : v.state.sliceDoc(v.state.selection.main.from, v.state.selection.main.to));
    const put = (text) => {
      if (inTitle) { name.setRangeText(text, name.selectionStart, name.selectionEnd, 'end'); name.dispatchEvent(new Event('input', { bubbles: true })); name.focus(); }
      else { v.dispatch(v.state.replaceSelection(text)); v.focus(); }
    };
    const m = new Menu();
    m.addItem((i) => i.setTitle('剪切').setIcon('scissors').onClick(async () => { const t0 = selText(); if (!t0) return; await glApi('clip', { text: t0 }); put(''); }));
    m.addItem((i) => i.setTitle('复制').setIcon('copy').onClick(() => { const t0 = selText(); if (t0) glApi('clip', { text: t0 }); }));
    m.addItem((i) => i.setTitle('粘贴').setIcon('clipboard').onClick(async () => { const r = await glApi('clip', {}); if (r && r.text) put(r.text); }));
    m.addItem((i) => i.setTitle('全选').setIcon('text-select').onClick(() => {
      if (inTitle) { name.focus(); name.select(); } else { v.dispatch({ selection: { anchor: 0, head: v.state.doc.length } }); v.focus(); }
    }));
    m.addSeparator();
    m.addItem((i) => i.setTitle('在访达中显示').setIcon('folder-open').onClick(async () => { await flush(); glApi('reveal', { path: file.path }); }));
    m.showAtMouseEvent(e);
  };
  ed.view.dom.addEventListener('contextmenu', textMenu);
  name.addEventListener('contextmenu', textMenu);

  // 属性表：每个属性一行；值是列表 → 用逗号连起来显示，改完按逗号拆回列表
  // 例：tags: [project] → 一行"tags | project"；status: TO DO → 一行"status | TO DO"
  const drawProps = () => {
    if (!props) return;
    props.empty();
    let fm = {};
    try { fm = fmText ? (window.jsyaml.load(fmText.replace(/^---\n/, '').replace(/\n---\n?$/, ''), { schema: window.jsyaml.CORE_SCHEMA }) || {}) : {}; } catch (e) { fm = null; }
    if (!fm || typeof fm !== 'object' || !Object.keys(fm).length) { props.hide(); return; }
    props.show();
    for (const [k, v] of Object.entries(fm)) {
      const row = props.createDiv('gl-prop');
      setIcon(row.createSpan('gl-prop-icon'), Array.isArray(v) ? 'list' : /date|time/i.test(k) ? 'calendar' : k === 'tags' ? 'tags' : 'text');
      row.createSpan({ cls: 'gl-prop-key', text: k });
      const isList = Array.isArray(v);
      const shown = isList ? v.join(', ') : v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
      const inp = row.createEl('input', { cls: 'gl-prop-val', value: shown, attr: { spellcheck: 'false' } });
      if (isList) inp.addClass('is-list');
      inp.addEventListener('change', () => {
        const next = Object.assign({}, fmEdited || fm);
        const raw = inp.value.trim();
        next[k] = isList ? raw.split(/\s*,\s*/).filter(Boolean) : raw;
        fmEdited = next;
        flush();
      });
    }
  };
  const show = (text) => {
    const [fm, body] = split(text);
    fmText = fm; fmEdited = null;
    ed.setDoc(body);
    drawProps();
  };
  const flush = async () => {
    clearTimeout(t); t = 0;
    const cur = app.vault.text.get(file.path) || '';
    let head = split(cur)[0];
    if (fmEdited) { head = '---\n' + window.jsyaml.dump(fmEdited, { lineWidth: -1, schema: window.jsyaml.CORE_SCHEMA }) + '---\n'; fmText = head; fmEdited = null; }
    const next = head + ed.getDoc();
    if (next !== cur) await app.vault.modify(file, next);
  };
  app.vault.read(file).then(show);
  // 别的窗口改了这篇（或改了名）→ 这里没有没存的字时，换成新内容、新名字
  const onMod = (f) => { if (f === file && !t) show(app.vault.text.get(f.path) || ''); };
  const onRen = (f) => { if (f === file && document.activeElement !== name) { name.value = f.basename; fit(); } };
  app.vault.on('modify', onMod);
  app.vault.on('rename', onRen);
  GL_EDITORS.add(flush);
  return { flush, name, focus: () => ed.focus(), off: () => { GL_EDITORS.delete(flush); app.vault.off('modify', onMod); app.vault.off('rename', onRen); ed.destroy(); } };
}

// ---------- 主窗口里的笔记窗口：点主页卡片的标题打开，可以直接改；Esc 或点外面关掉 ----------
// 右上角 × 左边一个 ⋯ 按钮：导出为 Markdown、导出为 PDF、在访达中显示、在桌面小窗口里打开（右键标题也是这个菜单）
class NoteModal extends Modal {
  constructor(plugin, file) { super(plugin.app); this.plugin = plugin; this.file = file; }
  async onOpen() {
    this.modalEl.addClass('onl-note-modal', 'gl-note-modal');
    this.ed = glEditor(this.plugin, this.file, this.titleEl, this.contentEl, false);
    const more = this.modalEl.createDiv({ cls: 'clickable-icon gl-note-more', attr: { 'aria-label': '更多' } });
    setIcon(more, 'more-horizontal');
    const menu = (e) => {
      e.preventDefault();
      const m = new Menu();
      m.addItem((i) => i.setTitle('在桌面小窗口里打开').setIcon('picture-in-picture-2').onClick(async () => { await this.ed.flush(); this.close(); this.plugin.openDesktopCard(this.file); }));
      m.addSeparator();
      this.plugin.addRevealItems(m, this.file);
      m.showAtMouseEvent(e);
    };
    more.addEventListener('click', menu);
    this.titleEl.addEventListener('contextmenu', menu);
    setTimeout(() => this.ed.focus(), 0);
  }
  async onClose() { if (this.ed) { await this.ed.flush(); this.ed.off(); } this.plugin.renderGameSoon(); }
}
// 主页代码里写的是 new GameNoteModal(…)：换成新程序的笔记窗口
// eslint-disable-next-line no-global-assign
GameNoteModal = NoteModal;
// 任务文字、随记里点 [[笔记]]（shim.js 的 MarkdownRenderer）→ 在笔记窗口里打开那篇
window.glOpenNote = (f) => new NoteModal(window.glPlugin, f).open();

// ---------- 导出一篇笔记：kind 是 'exportMd'（Markdown）或 'exportPdf'（PDF） ----------
// 先把开着的笔记窗口里没存的字存掉 → 请后台导出（后台弹出"存储"窗口让你选存到哪）→ 存好了在右上角说一声存到了哪
// 只开了后台、在浏览器里测试时导出 PDF：后台回一个打印页的地址 → 新开这一页，调浏览器的打印
async function glExport(kind, f) {
  const n = new Notice(kind === 'exportPdf' ? `正在把"${f.basename}"存成 PDF…` : `正在导出"${f.basename}"…`, 0);
  try {
    if (window.glFlushAll) await window.glFlushAll();
    const r = await glApi(kind, { path: f.path });
    n.hide();
    if (r.print) { window.open(r.print + '&auto=1'); return; }
    if (r.dest) new Notice('已导出到 ' + r.dest, 6000);
  } catch (e) { n.hide(); new Notice('导出不了：' + e.message, 8000); glReport('导出出错', e); }
}

// ---------- 桌面小窗口（GLWin）：照 Electron 的 BrowserWindow 的样子包一层，插件代码里怎么用 _fwin 就怎么用 ----------
// 在 GameLife.app 里：请后台开（/api/winOpen），后台用 pywebview 开真的窗口；挪、改大小、关也请后台做（/api/win）
// 只开了后台、在浏览器里看（测试）时：后台说开不了（id 是 null）→ 用浏览器的 window.open 开弹出窗口
// 窗口那边发生的事（挪了、改了大小、关了、专注窗口里点了按钮）由后台调每个窗口的 glWinEvent 告诉过来
class GLWin {
  // opts：{ kind: 'focus' | 'card' | 'day', html（专注窗口的整页）或 url（便笺、一天：/?win=…）, x, y, w, h, top 置顶吗, title }
  static async open(opts) {
    const r = await glApi('winOpen', opts);
    if (r.id) return new GLWin(r.id, null, opts);
    // 浏览器里：弹出窗口
    const id = 'd' + (++GLWin.n);
    const feat = `popup,width=${opts.w},height=${opts.h}` + (typeof opts.x === 'number' ? `,left=${opts.x},top=${opts.y}` : '');
    const w = window.open(opts.url ? opts.url + '&wid=' + id + (opts.new ? '&new=1' : '') : '', id, feat);
    if (!w) throw new Error('浏览器不让开弹出窗口');
    if (opts.html) { w.document.open(); w.document.write(opts.html.split('__GLID__').join(id)); w.document.close(); }
    const win = new GLWin(id, w, opts);
    const poll = setInterval(() => { if (w.closed) { clearInterval(poll); win.emit('closed', null); } }, 500);
    return win;
  }
  constructor(id, dom, opts) {
    this.id = id; this.dom = dom; this.dead = false; this.handlers = {};
    this.pos = [opts.x || 0, opts.y || 0]; this.size = [opts.w, opts.h];
    GLWin.all.set(id, this);
    this.webContents = {
      executeJavaScript: async (code) => this.call('eval', code),
      on: (ev, cb) => this.on(ev === 'console-message' ? 'console' : ev, cb),
    };
  }
  call(m, ...a) {
    if (this.dead) return Promise.resolve(null);
    if (!this.dom) return glApi('win', { id: this.id, m, a }).then((r) => r.r).catch(() => null);
    const w = this.dom;
    try {
      if (m === 'eval') return Promise.resolve(w.eval(a[0]));
      if (m === 'move') w.moveTo(a[0], a[1]);
      if (m === 'resize') w.resizeTo(a[0], a[1]);
      if (m === 'show') w.focus();
      if (m === 'close') w.close();
    } catch (e) { /* 弹出窗口已经关了 */ }
    return Promise.resolve(true);
  }
  isDestroyed() { return this.dead; }
  getPosition() { return this.pos.slice(); }
  setPosition(x, y) { this.pos = [x, y]; this.call('move', x, y); }
  getSize() { return this.size.slice(); }
  setSize(w, h) { this.size = [w, h]; this.call('resize', w, h); }
  setContentSize(w, h) { this.setSize(w, h); }
  setAlwaysOnTop(b) { this.call('top', !!b); }
  show() { this.call('show'); }
  showInactive() { this.call('show'); }
  focus() { this.call('show'); }
  close() { this.call('close'); }
  destroy() { this.call('close'); }
  on(ev, cb) { (this.handlers[ev] = this.handlers[ev] || []).push(cb); }
  emit(ev, data) {
    if (ev === 'moved') this.pos = data;
    if (ev === 'resized') this.size = data;
    if (ev === 'closed') { if (this.dead) return; this.dead = true; GLWin.all.delete(this.id); }
    for (const cb of this.handlers[ev] || []) { try { cb(data); } catch (e) { console.error(e); } }
  }
}
GLWin.all = new Map();
GLWin.n = 0;
window.glWinEvent = (id, ev, data) => { const w = GLWin.all.get(id); if (w) w.emit(ev, data); };

// 专注窗口的页面：插件的 FOCUS_DESKTOP_PAGE，前面加一小段——页面写的 "ONL:{…}" 不只写进控制台，还转给主窗口
//   GameLife.app 里：window.pywebview.api.send（run_gui.py 的 FocusApi）；浏览器弹出窗口里：opener.glWinEvent
function glFocusPage(css) {
  const pre = `<script>(function(){const q=[],log=console.log.bind(console);
    const fire=(m)=>{if(window.pywebview&&window.pywebview.api&&window.pywebview.api.send){window.pywebview.api.send(m);return true;}
      if(window.opener&&window.opener.glWinEvent){window.opener.glWinEvent('__GLID__','console',m);return true;}return false;};
    console.log=function(m){if(typeof m==='string'&&m.startsWith('ONL:')){if(!fire(m))q.push(m);}else log.apply(null,arguments);};
    window.addEventListener('pywebviewready',()=>{while(q.length)fire(q.shift());});})();</script>`;
  // 右键菜单：插件里用 Electron 的菜单（Game Life 没有）→ 这里在小窗口自己的页面里画一个
  //   右键 → 记下点的位置，问主窗口要菜单里的勾选状态（ONL:{cmd:'glMenu'}）→ 主窗口调 glFocusMenu(状态) 把菜单画出来
  //   菜单和插件里的一样：一直在最上面（打勾）、5 分钟到了之后（自动接着走 / 停下来问）、关掉桌面小窗
  //   点菜单外面、按 Esc → 收起
  const post = `<style>
    .gl-fmenu{position:fixed;z-index:99999;min-width:190px;padding:4px;background:#fff;border-radius:8px;box-shadow:0 6px 24px rgba(0,0,0,.22),0 0 0 1px rgba(0,0,0,.08);font:13px -apple-system,"PingFang SC",sans-serif;color:#222}
    .gl-fmenu div{padding:5px 10px 5px 26px;border-radius:5px;cursor:default;position:relative;white-space:nowrap}
    .gl-fmenu div:hover{background:#7c6cf0;color:#fff}
    .gl-fmenu div.on::before{content:"✓";position:absolute;left:9px}
    .gl-fmenu hr{border:0;border-top:1px solid rgba(0,0,0,.1);margin:4px 6px}
    .gl-fmenu .head{padding:5px 10px 2px 10px;color:#888;font-size:11.5px}
    .gl-fmenu .head:hover{background:none;color:#888}
  </style><script>(function(){
    let at={x:0,y:0},box=null;
    const send=(o)=>console.log('ONL:'+JSON.stringify(o));
    const hide=()=>{if(box){box.remove();box=null;}};
    window.addEventListener('contextmenu',(e)=>{e.preventDefault();e.stopImmediatePropagation();at={x:e.clientX,y:e.clientY};send({cmd:'glMenu'});},true);
    window.addEventListener('mousedown',(e)=>{if(box&&!box.contains(e.target))hide();},true);
    window.addEventListener('keydown',(e)=>{if(e.key==='Escape')hide();},true);
    window.glFocusMenu=(st)=>{
      hide();
      box=document.createElement('div');box.className='gl-fmenu';
      const item=(text,on,cmd)=>{const d=document.createElement('div');d.textContent=text;if(on)d.className='on';d.onclick=()=>{hide();send(cmd);};box.appendChild(d);};
      item('一直在最上面',st.top,{cmd:'glTop'});
      box.appendChild(document.createElement('hr'));
      const h=document.createElement('div');h.className='head';h.textContent='5 分钟到了之后';box.appendChild(h);
      item('自动接着走',st.afterRamp==='auto',{cmd:'glAfterRamp',v:'auto'});
      item('停下来，问"再来几分钟"',st.afterRamp==='ask',{cmd:'glAfterRamp',v:'ask'});
      box.appendChild(document.createElement('hr'));
      item('关掉桌面小窗',false,{cmd:'glClose'});
      document.body.appendChild(box);
      const r=box.getBoundingClientRect();
      box.style.left=Math.max(4,Math.min(at.x,innerWidth-r.width-4))+'px';
      box.style.top=Math.max(4,Math.min(at.y,innerHeight-r.height-4))+'px';
    };})();</script>`;
  let html = FOCUS_DESKTOP_PAGE(css);
  html = html.includes('<head>') ? html.replace('<head>', '<head>' + pre) : pre + html;
  return html.includes('</body>') ? html.replace('</body>', post + '</body>') : html + post;
}

// ---------- 假的"标签页"（leaf）：主页代码里拿它找视图、打开文件 ----------
class Leaf {
  constructor(app, plugin) { this.app = app; this.plugin = plugin; this.view = null; }
  getRoot() { return this.app.workspace.rootSplit; }
  getContainer() { return { win: window }; }
  async openFile(f) { new NoteModal(this.plugin, f).open(); }
  async setViewState(state) { if (state && state.type === GAME_DAY_VIEW) await this.plugin.openDesktopDay(state.state.date); }
  detach() { if (this.view) this.view.unload(); }
  getViewState() { return { type: this.view && this.view.getViewType ? this.view.getViewType() : '', state: this.view && this.view.getState ? this.view.getState() : {} }; }
}

class GameLifeApp extends GameLifePlugin {
  constructor(app, settings) {
    super(app, settings);
    this.manifest = { id: 'game-life', dir: '' };
    this.takeSnap();
  }
  // ---- 存设置：只送这个窗口改过的那几项（和上次存的、上次从后台读的比），免得盖掉别的窗口刚存的 ----
  // snap：每一项上次存的、或上次从后台读到的样子（JSON 文字）
  takeSnap() { this.snap = {}; for (const k of Object.keys(this.settings)) this.snap[k] = JSON.stringify(this.settings[k]); }
  async save() {
    if (this.saveBlocked) return;   // 正在从 Obsidian 搬设置过来（MigrateModal）：这个窗口里还是旧设置，不要存
    const patch = {}, drop = [];
    for (const k of Object.keys(this.settings)) {
      const j = JSON.stringify(this.settings[k]);
      if (j !== this.snap[k]) { patch[k] = this.settings[k]; this.snap[k] = j; }
    }
    for (const k of Object.keys(this.snap)) if (!(k in this.settings)) { drop.push(k); delete this.snap[k]; }
    if (!Object.keys(patch).length && !drop.length) return;
    await glApi('saveSettings', { patch, drop });
  }
  async saveData() { await this.save(); }
  // 别的窗口存了设置 → 读回来：别的窗口改过的项换成新的（这个窗口自己改了还没存的项不动）；返回有没有换
  async reloadSettings() {
    const s = (await glApi('settings')).settings || {};
    let changed = false;
    for (const k of Object.keys(s)) {
      const j = JSON.stringify(s[k]);
      if (j === this.snap[k]) continue;
      if (this.snap[k] !== undefined && JSON.stringify(this.settings[k]) !== this.snap[k]) continue;
      this.settings[k] = s[k]; this.snap[k] = j; changed = true;
    }
    return changed;
  }
  // 横幅今天的图：最多等 4 秒；还没取到 → 这次先不带图画，取到以后主页重画一次
  async gameBannerImage(force) {
    const p = super.gameBannerImage(force);
    const late = new Promise((r) => setTimeout(() => r('__late'), 4000));
    const res = await Promise.race([p, late]);
    if (res !== '__late') return res;
    p.then(() => this.renderGameSoon()).catch((e) => glReport('横幅取图出错', e));
    return null;
  }
  nodeFs() { return null; }
  dataPath() { return null; }
  mainLeaf() { return this.leaf; }
  register() {}
  registerEvent() {}
  registerInterval(id) { return id; }
  registerDomEvent(el, t, cb, o) { el.addEventListener(t, cb, o); }
  // 主页、左栏重画：等 0.3 秒，这期间又改了就只画一次；拖卡片的时候不画
  renderGameSoon() {
    clearTimeout(this._gameTimer);
    this._gameTimer = setTimeout(() => {
      if (this.gameDragging) { this.renderGameSoon(); return; }
      if (this.view) this.view.render();
      if (GL_MODE === 'main') this.drawSide();
    }, 300);
  }
  renderMurmurSoon() { this.renderGameSoon(); }
  onGameLife() { return true; }
  // Obsidian 里左栏几栏之间切换、阅读器这些：新程序里没有，什么都不做
  openOverview() {}
  openNavTab() {}
  setNavMode() {}
  clearReaderPdf() {}
  applyDerivedWindow() {}
  leavesOfWindow(win) { return win === window && this.cardLeaf ? [this.cardLeaf] : []; }
  // 右键菜单靠后的一项：在访达里显示这个文件
  // 右键菜单靠后的几项（主页卡片、随记卡片、左栏笔记本列表、笔记窗口的 ⋯ 都用这里）：
  //   是一篇笔记（.md）→ 导出为 Markdown…、导出为 PDF…；不管是笔记还是文件夹 → 在访达中显示
  // 便笺菜单里的导出、在访达中显示（插件里是 exportMarkdownTo、exportPdf、showInSystem 三个方法，这里换成请后台做）
  exportMarkdownTo(files) { if (files[0]) glExport('exportMd', files[0]); }
  exportPdf(f) { glExport('exportPdf', f); }
  showInSystem(f) { glApi('reveal', { path: f.path }); }
  // 主页右上角的废纸篓按钮
  openTrash() { new TrashModal(this).open(); }
  addRevealItems(m, item) {
    if (item instanceof TFile && item.extension === 'md') {
      m.addItem((i) => i.setTitle('导出为 Markdown（带图片）…').setIcon('download').onClick(() => glExport('exportMd', item)));
      m.addItem((i) => i.setTitle('导出为 PDF…').setIcon('file-output').onClick(() => glExport('exportPdf', item)));
    }
    m.addItem((i) => i.setTitle('在访达中显示').setIcon('folder-open').onClick(() => glApi('reveal', { path: item.path })));
    m.addItem((i) => i.setTitle('复制文件路径').setIcon('copy').onClick(() => this.copyFullPath(item)));
  }
  // 复制 item 在电脑上的完整路径（例 /Users/xx/Game Life/数据/笔记/项目/学习RSI.md）：后台算出完整路径、放进剪贴板（Mac 用 pbcopy）；
  // 后台放不进去 → 网页自己放
  async copyFullPath(item) {
    try {
      const r = await glApi('copyPath', { path: item.path });
      if (!r.copied) await navigator.clipboard.writeText(r.full);
      new Notice(`已复制：${r.full}`);
    } catch (e) { new Notice('复制失败：' + e.message); }
  }

  // ---- 专注计时的桌面小窗口（照插件的 openFocusWindow，Electron 的部分换成 GLWin）----
  // x、y 是卡片左上角在屏幕上的位置（拖出主页时就是松手的地方）；不给 → 用上次记下的位置；已经开着 → 挪过去、显示出来
  async openFocusWindow(x, y) {
    if (GL_MODE !== 'main') return;
    if (this._fwin && !this._fwin.isDestroyed()) {
      if (typeof x === 'number') { const fw0 = this.settings.focusWin; fw0.x = Math.round(x) - 24; fw0.y = Math.round(y) - 20; this._fwin.setPosition(fw0.x, fw0.y); this.save(); }
      this._fwin.show();
      return;
    }
    const fw = this.settings.focusWin = Object.assign({ out: false, x: null, y: null, top: true }, this.settings.focusWin);
    if (typeof x === 'number') { fw.x = Math.round(x) - 24; fw.y = Math.round(y) - 20; }
    // 没记过位置 → 主窗口右上角
    if (typeof fw.x !== 'number') { fw.x = window.screenX + window.outerWidth - 380; fw.y = window.screenY + 60; }
    // 有一部分跑到屏幕外面 → 挪回屏幕以内
    const sc = window.screen, ax = sc.availLeft || 0, ay = sc.availTop || 0;
    fw.x = Math.min(Math.max(fw.x, ax), ax + sc.availWidth - 330);
    fw.y = Math.min(Math.max(fw.y, ay), ay + sc.availHeight - 250);
    fw.out = true;
    await this.save();
    let css = '';
    try { css = await (await fetch('plugin.css')).text(); } catch (e) { /* 读不到样式就不带 */ }
    let win;
    try {
      win = await GLWin.open({ kind: 'focus', html: glFocusPage(css), x: fw.x, y: fw.y, w: 330, h: 250, top: fw.top !== false, title: '专注' });
    } catch (e) { new Notice('开不了桌面小窗口：' + e.message); fw.out = false; this.save(); return; }
    this._fwin = win;
    this._fwinKeep = false;
    win.on('console', (msg) => {
      if (typeof msg === 'string' && msg.startsWith('ONL:')) { try { this.focusDesktopCmd(JSON.parse(msg.slice(4))); } catch (e) { console.error(e); } }
    });
    // 窗口挪了 → 停下 0.4 秒后记下位置
    let posTimer = null;
    win.on('moved', ([nx, ny]) => { clearTimeout(posTimer); posTimer = setTimeout(() => { fw.x = nx; fw.y = ny; this.save(); }, 400); });
    // 窗口关了：程序自己关的（放回主页）→ 什么都不改；别的办法关的 → 记成放回主页
    win.on('closed', () => {
      if (this._fwin === win) this._fwin = null;
      if (this._fwinKeep) return;
      fw.out = false; this.save(); this.renderGameSoon();
    });
    await this.refreshFocusTasks();
    // 页面刚开、还没准备好时送过去的会丢：开好以后再送几次
    for (const ms of [300, 900, 2000]) setTimeout(() => this.pushFocusDesktop(), ms);
    this.renderGameSoon();
  }

  // ---- 专注计时小窗口里点了什么：右键菜单那几项在这里做，别的照插件（focusDesktopCmd）----
  //   glMenu：小窗口里右键了 → 把"一直在最上面""5 分钟到了之后"现在的选择送过去，小窗口画菜单
  //   glTop：一直在最上面 开 ↔ 关；glAfterRamp：5 分钟到了之后 选 v（auto 自动接着走 / ask 停下来问）
  //   glClose：关掉桌面小窗（和插件里的"关掉桌面小窗"一样：计时放回主页，记下"不在桌面上"）
  async focusDesktopCmd(c) {
    const fw = this.settings.focusWin || {}, g = this.gameConfig().focus, win = this._fwin;
    if (c.cmd === 'glMenu') {
      if (win && !win.isDestroyed()) win.webContents.executeJavaScript(`window.glFocusMenu && window.glFocusMenu(${JSON.stringify({ top: fw.top !== false, afterRamp: g.afterRamp || 'auto' })})`).catch(() => {});
      return;
    }
    if (c.cmd === 'glTop') { fw.top = fw.top === false; if (win && !win.isDestroyed()) win.setAlwaysOnTop(fw.top); this.save(); return; }
    if (c.cmd === 'glAfterRamp') { g.afterRamp = c.v; this.save(); return; }
    if (c.cmd === 'glClose') { this.sound.play('tab', { vol: 0.7 }); this.closeFocusWindow(); return; }
    return super.focusDesktopCmd(c);
  }

  // ---- 便笺：在一个单独的小窗口里打开 file（默认 222×482，调过大小的用记下的大小），像一张便利贴 ----
  // x、y 是小窗口左上角在屏幕上的位置（从主页把卡片拖出窗口时，就是松手的地方）；不给 → 让系统自己放
  // focusTitle 为真（便笺上的 + 新建出来的）→ 新窗口打开后光标在标题框里、标题全选，直接打字就是这篇的名字
  async openDesktopCard(file, x, y, focusTitle) {
    const size = this.settings.stickySizes[file.path] || { width: 222, height: 482 };
    const opts = { kind: 'card', url: '/?win=card&path=' + encodeURIComponent(file.path), w: size.width, h: size.height, top: this.settings.stickyTops[file.path] !== false, title: file.basename, frameless: true };
    if (focusTitle) opts.new = true;
    // 窗口一开出来就是这张便笺的纸色（网页还没加载完时，后台用它当窗口底色；不传就是白的，看着像"还没弹出来"）
    opts.bg = (STICKY_COLORS[this.settings.stickyColors[file.path] || 0] || STICKY_COLORS[0]).paper;
    if (typeof x === 'number' && typeof y === 'number') { opts.x = Math.max(0, Math.round(x)); opts.y = Math.max(0, Math.round(y)); }
    const sc = window.screen;
    opts.scr = [sc.availLeft || 0, sc.availTop || 0, sc.availWidth, sc.availHeight];   // 这块屏幕能放窗口的范围，后台据此把窗口拉回屏幕里
    // 在便笺窗口里开（便笺上点 +）：便笺窗口里网页拿到的 window.screenX、screenY 不对（Mac 上测到的是 0 和屏幕高度，新窗口会开到屏幕下面、看不见）
    //   → 不用网页算的位置，告诉后台"开在哪个窗口旁边"（near：这个便笺窗口的窗口号），后台按它记着的那个窗口的位置往右下错开 24
    if (GL_MODE === 'card' && window.GL_WIN && window.GL_WIN.startsWith('w')) { opts.near = window.GL_WIN; delete opts.x; delete opts.y; delete opts.scr; }
    try { await GLWin.open(opts); } catch (e) { new Notice('开不了桌面小窗口：' + e.message); }
  }

  // ---- 单看一天：在一个单独的小窗口里看 day 这一天的日程（300×560）----
  async openDesktopDay(day, x, y) {
    const date = moment(day).format('YYYY-MM-DD');
    const opts = { kind: 'day', url: '/?win=day&date=' + date, w: 300, h: 560, title: `${moment(date).format('M月D日')}的日程` };
    if (typeof x === 'number' && typeof y === 'number') { opts.x = Math.max(0, Math.round(x)); opts.y = Math.max(0, Math.round(y)); }
    try { await GLWin.open(opts); } catch (e) { new Notice('开不了桌面小窗口：' + e.message); }
  }

  // 便笺窗口：涂成这篇笔记的颜色，置顶照记下的（照插件的 updateStickyBars，只管这个窗口自己）
  updateStickyBars() {
    if (GL_MODE !== 'card' || !this.cardLeaf) return;
    const path = this.cardLeaf.view.file.path;
    const body = document.body;
    body.dataset.onlStickyPath = path;
    const c = STICKY_COLORS[this.settings.stickyColors[path] || 0];
    body.style.setProperty('--onl-paper', c.paper);
    body.style.setProperty('--onl-bar', c.bar);
    body.style.setProperty('--onl-ink', c.ink);
    body.style.setProperty('--onl-icon', c.icon);
    const want = this.settings.stickyTops[path] !== false;
    if (window.onlStickyTop !== want) { window.onlStickyTop = want; window.electronWindow.setAlwaysOnTop(want); }
  }
  applyStickyTop() { this.updateStickyBars(); }
  fitStickyToScreen() {}

  // 主窗口左栏：只有 Game Life 笔记本（计时器、随记不放在这里了：计时用别的程序，空间都给主页的项目看板）
  //   收起（默认；settings.glNbOpen 不是 true）：左栏缩成一条 40 像素宽的窄边，上面一个书架图标；点它 → 展开
  //   展开：左栏 260 像素宽，最上面一行"Game Life 笔记本"（点它 → 收起），下面是笔记本里的文件夹和笔记（drawNotebooks）
  //   收起、展开都记在 settings.glNbOpen（和插件里同一项），下次打开照旧
  drawSide() {
    const side = document.getElementById('gl-side');
    if (!side) return;
    const scroll = side.scrollTop;
    side.empty();
    const open = !!this.settings.glNbOpen;
    document.body.toggleClass('gl-side-closed', !open);
    const toggle = () => { this.settings.glNbOpen = !open; this.sound.play(!open ? 'coverOpen' : 'coverClose', { vol: 0.6 }); this.save(); this.drawSide(); };
    if (!open) {
      const btn = side.createDiv({ cls: 'gl-side-open clickable-icon', attr: { 'aria-label': 'Game Life 笔记本' } });
      setIcon(btn, 'library');
      btn.onclick = toggle;
      return;
    }
    this.drawNotebooks(side, toggle);
    side.scrollTop = scroll;
  }

  // Game Life 笔记本（左栏展开时）：最上面一行"Game Life 笔记本"，点它 → 收起左栏（toggle）
  //   下面：数据/笔记/ 里每个文件夹一行（日程、随记、项目、项目归档……）；点文件夹 → 展开它里面的笔记（记在 settings.glNbFolders）；点笔记 → 在笔记窗口里打开
  // 例：展开"日程" → 11.19完成事项、11.22今日事项……，按文件名排
  drawNotebooks(side, toggle) {
    const p = this;
    const box = side.createDiv('gl-nbs');
    const head = box.createDiv({ cls: 'onl-nb onl-gl-head', attr: { 'aria-label': '收起' } });
    setIcon(head.createDiv('onl-chev'), 'chevron-left');
    setIcon(head.createSpan('onl-nb-icon'), 'library');
    head.createSpan({ cls: 'onl-name', text: 'Game Life 笔记本' });
    head.onclick = toggle;
    const open = p.settings.glNbFolders = p.settings.glNbFolders || {};
    const folders = p.app.vault.getRoot().children.filter((f) => f instanceof TFolder).sort((a, b) => a.name.localeCompare(b.name, 'zh'));
    for (const fd of folders) {
      const files = [];
      const walk = (f) => { for (const c of f.children) { if (c instanceof TFolder) walk(c); else if (c.extension === 'md') files.push(c); } };
      walk(fd);
      const row = box.createDiv({ cls: 'onl-nb gl-nb-folder' + (open[fd.path] ? '' : ' is-collapsed') });
      setIcon(row.createDiv('onl-chev'), 'chevron-down');
      setIcon(row.createSpan('onl-nb-icon'), 'book');
      row.createSpan({ cls: 'onl-name', text: fd.name });
      row.createSpan({ cls: 'gl-nb-count', text: String(files.length) });
      row.onclick = () => { if (open[fd.path]) delete open[fd.path]; else open[fd.path] = true; p.sound.play('pageTurn', { vol: 0.5 }); p.save(); p.drawSide(); };
      row.oncontextmenu = (e) => { const m = new Menu(); p.addRevealItems(m, fd); m.showAtMouseEvent(e); };
      if (!open[fd.path]) continue;
      files.sort((a, b) => a.path.localeCompare(b.path, 'zh'));
      for (const f of files) {
        const it = box.createDiv({ cls: 'gl-nb-page', text: f.path.slice(fd.path.length + 1, -3) });
        it.onclick = () => new NoteModal(p, f).open();
        it.oncontextmenu = (e) => {
          const m = new Menu();
          m.addItem((i) => i.setTitle('在桌面小窗口里打开').setIcon('picture-in-picture-2').onClick(() => p.openDesktopCard(f)));
          p.addRevealItems(m, f);
          m.showAtMouseEvent(e);
        };
      }
    }
  }
}

// ---------- 每秒问一次后台：别的窗口改过笔记、设置没有 ----------
// 改过笔记 → 重新读一遍（vault.resync 会发 create / modify / delete / rename，主页、便笺跟着变）
// 改过设置 → 读回来，重画
async function watchChanges(plugin) {
  let since = (await glApi('changes', { since: 1e12 })).seq;
  setInterval(async () => {
    try {
      const c = await glApi('changes', { since });
      since = c.seq;
      if (c.files) {
        plugin.app.vault.syncing = true;
        try { await plugin.app.vault.resync(); } finally { plugin.app.vault.syncing = false; }
      }
      if (c.settings && await plugin.reloadSettings()) { plugin.renderGameSoon(); plugin.updateStickyBars(); }
    } catch (e) { /* 后台没回话（程序正在关）→ 下一秒再问 */ }
  }, 1000);
}

// ---------- 右键图片：复制原图 ----------
// 右键的是笔记里的一张图（网址是 /file/附件/图.png 这种，图片文件在 数据/笔记/ 里）→ 菜单"复制原图"
//   点了 → 后台（/api/copyImage）把图片文件本身（原来的大小）放进剪贴板，右上角提示一句
//   右键的是网上的图（横幅的 Unsplash 图）、不是图 → 不管
// 例：便笺里右键"Pasted image 20261207.png" → 复制原图 → 提示"已复制原图 Pasted image 20261207.png（2400×1600）"
function glImageMenu() {
  document.addEventListener('contextmenu', (e) => {
    const img = e.target;
    if (!(img instanceof HTMLImageElement)) return;
    let path = null;
    try {
      const u = new URL(img.currentSrc || img.src, location.href);
      if (u.origin === location.origin && u.pathname.startsWith('/file/')) path = decodeURIComponent(u.pathname.slice('/file/'.length));
    } catch (x) { /* 网址不对 → 不管 */ }
    if (!path) return;
    e.preventDefault();
    e.stopPropagation();
    const name = path.split('/').pop();
    const m = new Menu();
    m.addItem((i) => i.setTitle('复制原图').setIcon('copy').onClick(async () => {
      try {
        const r = await glApi('copyImage', { path });
        new Notice(`已复制原图 ${name}（${r.width}×${r.height}）`);
      } catch (x) { new Notice('复制不了：' + x.message); }
    }));
    m.showAtMouseEvent(e);
  }, true);
}

// ---------- 便笺窗口：/?win=card&path=随记/甲.md ----------
// 照插件里的便笺：一张纸（颜色见 STICKY_COLORS），最上面一条细条（左边 + 新建、右边 ⋯ 菜单和 × 关闭，空白处按住能拖窗口），下面是笔记
// ── 便笺停靠在屏幕上方 ──
// 便笺 ⋯ 菜单里点"停靠在屏幕上方" → 这张便笺贴到菜单栏下面，平时收成一个便笺口（写着标题、带一个向下的小箭头）
//   收着：点便笺口，或者按住往下拉 → 便笺拉下来（窗口变回原来的大小，上边贴着菜单栏）
//   拉下来：便笺最底下有一道短横条，点它或者按住往上推 → 收起；鼠标移出便笺 0.8 秒 → 自己收起
//     顶上细条多一个图钉：钉住 → 鼠标移开也不收；再点一下取消
//   ⋯ 菜单里点"取消停靠" → 变回普通便笺，大小变回去，留在原处
// 状态记在后台（数据/桌面小窗口.json 里这个窗口的 dock、pin、dw、dh），重开程序照样停靠；开窗口时后台把它写进地址（dock=tab|open、dw、dh、pin）
// 例：面试速记卡 248×420 停靠 → 收成 26 高的口贴在菜单栏下；点口 → 拉下 248×420；鼠标移开 → 收回
function setupDock(plugin, self, file) {
  let state = GL_QS.get('dock') || '';          // ''：没停靠；'tab'：收着；'open'：拉下来
  let pinned = GL_QS.get('pin') === '1';
  // 展开时多大：地址里给了（dw、dh）用它；没给 → 现在窗口的大小；窗口现在只有便笺口那么小 → 用记着的这张便笺的大小（没记过 222×482）
  const known = (plugin.settings.stickySizes || {})[file.path];
  let full = [parseInt(GL_QS.get('dw'), 10) || (window.innerHeight > 60 ? window.innerWidth : (known && known.width) || 222),
    parseInt(GL_QS.get('dh'), 10) || (window.innerHeight > 60 ? window.innerHeight : (known && known.height) || 482)];
  const body = document.body;
  const tab = body.createDiv('gl-dock-tab');
  const tabName = tab.createSpan('gl-dock-tab-name');
  const tabIcon = tab.createSpan('gl-dock-tab-icon'); setIcon(tabIcon, 'chevron-down');
  const grip = body.createDiv('gl-dock-grip'); grip.setAttribute('aria-label', '收起');
  let pinBtn = null;
  const tabWidth = () => { tabName.textContent = file.basename || '便笺'; return Math.min(220, Math.max(96, Math.ceil(tabName.scrollWidth) + 46)); };
  const paint = () => {
    body.toggleClass('gl-dock', !!state); body.toggleClass('gl-dock-tab-on', state === 'tab'); body.toggleClass('gl-dock-open', state === 'open');
    tabName.textContent = file.basename || '便笺';
    if (pinBtn) { pinBtn.toggleClass('is-active', pinned); setIcon(pinBtn, pinned ? 'pin' : 'pin-off'); pinBtn.toggleClass('gl-hidden', state !== 'open'); }
  };
  const go = (next) => {
    // 收起前先把开着的 ⋯ 菜单直接拿掉（不等它 0.2 秒的滑走动画），不然窗口缩成便笺口时露出菜单里的色块
    if (next === 'tab') document.querySelectorAll('.onl-sticky-menu, .onl-sticky-mask').forEach((el) => el.remove());
    if (next === 'tab' && state !== 'tab' && window.innerHeight > 60) full = [window.innerWidth, window.innerHeight];
    state = next; paint();
    if (next === 'tab') self('dock', 'tab', tabWidth(), 26, pinned);
    else if (next === 'open') self('dock', 'open', full[0], full[1], pinned);
    else self('dock', 'off', full[0], full[1]);
  };
  // 顶上细条加图钉（只在拉下来时看得见），放在 ⋯ 前面
  const bar = document.querySelector('.onl-sticky-bar');
  if (bar) {
    pinBtn = createDiv('onl-sticky-btn gl-dock-pin'); pinBtn.setAttribute('aria-label', '钉住，鼠标移开也不收起');
    pinBtn.addEventListener('click', () => { pinned = !pinned; paint(); self('dock', 'open', full[0], full[1], pinned); });
    const more = bar.querySelector('[aria-label="菜单"]'); bar.insertBefore(pinBtn, more || null);
  }
  // 便笺口：点一下，或者按住往下拉 → 拉下来；按住往上推细横条，或者点它 → 收起
  const dragOrClick = (el, dir, fire) => el.addEventListener('mousedown', (e) => {
    e.preventDefault();
    const y0 = e.screenY; let done = false;
    const mv = (ev) => { if (!done && (ev.screenY - y0) * dir > 6) { done = true; fire(); } };
    const up = () => { window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up); if (!done) fire(); };
    window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up);
  });
  dragOrClick(tab, 1, () => { if (!state) pinned = false; go('open'); });
  dragOrClick(grip, -1, () => go('tab'));
  // 拉下来、没钉住：鼠标离开窗口 0.8 秒还没回来 → 收起
  let leaveTimer = null;
  document.documentElement.addEventListener('mouseleave', () => {
    if (state !== 'open' || pinned) return;
    clearTimeout(leaveTimer);
    leaveTimer = setTimeout(() => { if (state === 'open' && !pinned) go('tab'); }, 800);
  });
  document.documentElement.addEventListener('mouseenter', () => clearTimeout(leaveTimer));
  // 后台看到鼠标在便笺外面 0.8 秒（Mac 上不是当前窗口时网页自己收不到"鼠标离开"）→ 调这个收起
  window.glDockCollapse = () => { if (state === 'open' && !pinned) go('tab'); };
  // ⋯ 菜单里的开关
  plugin.stickyMenuExtra = (win, addItem) => {
    addItem('panel-top', state ? '取消停靠' : '停靠在屏幕上方', '', () => {
      if (state) go(''); else { full = [window.innerWidth, window.innerHeight]; go('tab'); }
    });
  };
  plugin.app.vault.on('rename', (f) => { if (f === file && state === 'tab') self('dock', 'tab', tabWidth(), 26, pinned); });
  paint();
  if (state === 'tab') self('dock', 'tab', tabWidth(), 26, pinned);
}

async function startCard(app, plugin) {
  let file = app.vault.getFileByPath(GL_QS.get('path') || '');
  // 便笺上点 + 新建的（地址里有 new=1）：窗口和笔记是同时开始建的，网页加载好时笔记可能还没写完 → 每 0.15 秒再问一次后台，最多等 3 秒
  for (let i = 0; !file && GL_QS.get('new') === '1' && i < 20; i++) {
    await new Promise((r) => setTimeout(r, 150));
    await app.vault.resync();
    file = app.vault.getFileByPath(GL_QS.get('path') || '');
  }
  document.body.addClass('is-popout-window', 'onl-sticky', 'gl-card');
  // 插件代码里拿 win.electronWindow 关窗口、问大小、置顶：换成请后台对这个窗口做（浏览器里测试时直接关弹出窗口）
  const inApp = window.GL_WIN.startsWith('w');
  const self = (wm, ...a) => (inApp ? glApi('win', { id: window.GL_WIN, m: wm, a }) : null);
  // 这篇笔记找不到了（删了，或者改了名、窗口没跟上；程序重开时按旧记录开出来的也会这样）→ 窗口自己关掉，后台也不再记着它，下次不再开出来
  if (!file) {
    document.body.createDiv({ cls: 'gl-card-gone', text: '这篇笔记已经不在了' });
    glApi('log', { msg: `card 窗口（${window.GL_WIN}）找不到笔记 ${GL_QS.get('path')}，${GL_QS.get('new') === '1' ? '是 + 新建的（等了 3 秒）' : '不是新建的'}，关掉` }).catch(() => {});
    setTimeout(() => (inApp ? self('close') : window.close()), 400);
    return;
  }
  document.title = file.basename;
  window.electronWindow = {
    close: () => (inApp ? self('close') : window.close()),
    getSize: () => [window.innerWidth, window.innerHeight],
    setAlwaysOnTop: (b) => self('top', !!b),
    show: () => self('show'),
    focus: () => self('show'),
  };
  plugin.cardLeaf = { view: { file, getViewType: () => 'markdown' }, getViewState: () => ({ state: { file: file.path } }) };
  // 照原版：最上面 32 像素是便笺细条的位置，不滚；下面一整块（标题 + 正文）一起上下滚，滚动条在这一块的右边
  const content = document.body.createDiv('workspace-leaf-content').createDiv('view-content');
  const scroll = content.createDiv('gl-card-scroll');
  const ed = glEditor(plugin, file, scroll.createDiv('gl-card-title'), scroll, false);
  // 新建出来的便笺（地址里有 new=1）：光标放进标题框（空的，灰字提示"标题"），直接打字就是名字，按回车到正文
  if (GL_QS.get('new') === '1') { const nm = document.querySelector('.gl-note-title'); if (nm) setTimeout(() => nm.focus(), 60); }
  plugin.addStickyBar(window);
  // 细条上的空白处按住能拖动窗口（pywebview 认 pywebview-drag-region 这个 class）
  const space = document.querySelector('.onl-sticky-space');
  if (space) space.addClass('pywebview-drag-region');
  plugin.updateStickyBars();
  if (inApp) setupDock(plugin, self, file);
  // 鼠标按在便笺里 → 细条出来；窗口不是当前窗口了 → 收回（照插件 watchTopBar 里便笺的规则）
  document.addEventListener('mousedown', () => document.body.addClass('onl-pop-peek'), true);
  window.addEventListener('blur', () => document.body.removeClass('onl-pop-peek'));
  window.addEventListener('beforeunload', () => { ed.flush(); });
  // 笔记删了 → 便笺关掉；改了名 → 窗口标题跟着变
  app.vault.on('delete', (f) => { if (f === file) window.electronWindow.close(); });
  app.vault.on('rename', (f) => {
    if (f !== file) return;
    document.title = file.basename; plugin.updateStickyBars();
    // 改了名 → 告诉后台这个窗口现在是哪篇笔记：以后在主页再点"在桌面小窗口里打开"这一篇，找到的是这个窗口，不会再开一个
    if (inApp) self('url', '/?win=card&path=' + encodeURIComponent(file.path), file.basename);
  });
}

// ---------- 单看一天的窗口：/?win=day&date=2026-12-05 ----------
async function startDay(app, plugin) {
  document.body.addClass('is-popout-window', 'gl-day');
  const leaf = new Leaf(app, plugin);
  plugin.leaf = leaf;
  const view = new GameDayView(leaf, plugin);
  leaf.view = view;
  plugin.view = view;
  document.body.appendChild(view.containerEl);
  await view.onOpen();
  await view.setState({ date: GL_QS.get('date') || moment().format('YYYY-MM-DD') }, {});
  document.title = view.getDisplayText();
}

// ---------- 第一次打开：还没有数据 → 问要不要从 Obsidian 搬过来 ----------
// 后台列出这台 Mac 上用过 onenote-layout 插件的笔记库（/api/vaults）；每个一个按钮，点了就搬（/api/migrate），搬完重新打开
// "先不搬"：记下 noMigrate，以后不再问（以后想搬，在终端里运行 迁移.py）
// 废纸篓：删掉的项目、日程、随记都搬进 数据/废纸篓/（见 server.py 的 api_trash）
// 一样一行：名字、原来在哪、什么时候删的；右边「还原」（放回原来的位置）和「彻底删除」（不问，直接删）；最下面「清空废纸篓」（一次删掉全部，先问一次）
class TrashModal extends Modal {
  constructor(plugin) { super(plugin.app); this.plugin = plugin; }
  onOpen() { this.titleEl.setText('废纸篓'); this.modalEl.addClass('gl-trash-modal'); this.draw(); }
  async draw() {
    const el = this.contentEl;
    let items = [];
    try { items = (await glApi('trashList')).items; } catch (e) { el.empty(); el.createDiv({ cls: 'gl-trash-empty', text: '读不了废纸篓：' + e.message }); return; }
    el.empty();
    if (!items.length) { el.createDiv({ cls: 'gl-trash-empty', text: '废纸篓是空的' }); return; }
    const list = el.createDiv('gl-trash-list');
    for (const it of items) {
      const row = list.createDiv('gl-trash-row');
      setIcon(row.createDiv('gl-trash-icon'), it.dir ? 'folder' : 'file-text');
      const info = row.createDiv('gl-trash-info');
      info.createDiv({ cls: 'gl-trash-name', text: it.dir ? it.name : it.name.replace(/\.md$/, '') });
      const from = it.from ? '原来在 ' + (it.from.split('/').slice(0, -1).join('/') || '笔记最外层') : '不知道原来在哪（还原到笔记最外层）';
      info.createDiv({ cls: 'gl-trash-meta', text: `${moment(it.at * 1000).format('M月D日 HH:mm')} 删除 · ${from}` });
      const back = row.createEl('button', { cls: 'gl-trash-btn', text: '还原' });
      back.onclick = async () => {
        try {
          const r = await glApi('trashRestore', { name: it.name });
          await this.app.vault.resync();
          new Notice(`已还原到 ${r.path}`);
        } catch (e) { new Notice('还原失败：' + e.message); }
        this.draw();
      };
      const del = row.createEl('button', { cls: 'gl-trash-btn mod-warning', text: '彻底删除' });
      del.onclick = async () => {
        try { await glApi('trashDelete', { names: [it.name] }); } catch (e) { new Notice('删除失败：' + e.message); }
        this.draw();
      };
    }
    const foot = el.createDiv('gl-trash-foot');
    const all = foot.createEl('button', { cls: 'gl-trash-btn mod-warning', text: `清空废纸篓（${items.length} 样）` });
    all.onclick = () => new ConfirmModal(this.app, `把废纸篓里的 ${items.length} 样东西全部彻底删除？删了就找不回来了。`, async () => {
      try { await glApi('trashDelete', { all: true }); } catch (e) { new Notice('清空失败：' + e.message); }
      this.draw();
    }, '清空').open();
  }
  onClose() { this.contentEl.empty(); }
}

class MigrateModal extends Modal {
  constructor(app, vaults) { super(app); this.vaults = vaults; }
  onOpen() {
    this.titleEl.setText('把 Game Life 从 Obsidian 搬过来');
    const c = this.contentEl;
    c.createEl('p', { text: '下面这些笔记库用过 OneNote 布局插件。点一个：它的项目、日程、随记这些文件夹会搬进 Game Life，设置和专注记录一起搬；笔记库里原来的文件夹挪到"文稿"里的备份文件夹，Obsidian 里就不再显示了。' });
    const btns = c.createDiv('gl-mig-list');
    for (const v of this.vaults) {
      const b = btns.createEl('button', { cls: 'mod-cta', text: v.name });
      b.setAttr('title', v.path);
      b.onclick = async () => {
        btns.querySelectorAll('button').forEach((x) => { x.disabled = true; });
        b.setText('正在搬…');
        window.glPlugin.saveBlocked = true;
        try {
          const r = await glApi('migrate', { vault: v.path });
          c.createEl('pre', { cls: 'gl-mig-log', text: r.log.join('\n') });
          setTimeout(() => location.reload(), 2500);
        } catch (e) { window.glPlugin.saveBlocked = false; c.createEl('p', { cls: 'gl-mig-err', text: '搬不了：' + e.message }); b.setText(v.name); btns.querySelectorAll('button').forEach((x) => { x.disabled = false; }); }
      };
    }
    const skip = btns.createEl('button', { text: '先不搬，从空白开始' });
    skip.onclick = async () => { await glApi('saveSettings', { patch: { noMigrate: true } }); this.close(); };
  }
}

// ---------- 打印页：/?win=print&path=项目/甲.md（导出 PDF 用）----------
// 白纸上：标题（文件名）+ 排好版的正文（属性不印），照 Obsidian 导出 PDF 的样子；排好以后 window.glPrintReady = true，后台据此存 PDF
// 地址里有 auto=1（浏览器里测试）→ 排好以后直接调浏览器的打印
async function startPrint(app) {
  document.body.addClass('is-popout-window', 'gl-print');
  const f = app.vault.getFileByPath(GL_QS.get('path') || '');
  const page = document.body.createDiv('gl-print-page');
  if (!f) { page.setText('找不到这篇笔记'); window.glPrintReady = true; return; }
  document.title = f.basename;
  page.createEl('h1', { cls: 'gl-print-title', text: f.basename });
  const body = page.createDiv('gl-print-body markdown-rendered');
  const text = (await app.vault.read(f)).replace(/^---\n[\s\S]*?\n---(\n|$)/, '');
  await MarkdownRenderer.render(app, text, body, f.path);
  // 图片都加载完再算排好
  await Promise.all([...body.querySelectorAll('img')].map((im) => (im.complete ? 0 : new Promise((r) => { im.onload = im.onerror = r; }))));
  window.glPrintReady = true;
  if (GL_QS.get('auto') === '1') setTimeout(() => window.print(), 300);
}

// ---------- 主窗口 ----------
async function startMain(app, plugin) {
  const leaf = new Leaf(app, plugin);
  plugin.leaf = leaf;
  const view = new GameView(leaf, plugin);
  leaf.view = view;
  plugin.view = view;
  document.getElementById('gl-main').appendChild(view.containerEl);
  await view.onOpen();
  plugin.drawSide();
  // 改了一篇笔记 → 热力图记一次编辑（和插件里一样：同一篇 10 分钟内的多次保存算一次）
  app.vault.on('modify', (f) => plugin.logGameEdit(f));
  // 计时：每秒走一下（插件 onload 里的同一句）
  setInterval(() => plugin.focusTick(), 1000);
  try { const v = (await glApi('vaults')).vaults; if (v.length) new MigrateModal(app, v).open(); } catch (e) { console.error(e); }
  // 上次关程序时计时卡片在桌面上 → 在上次的位置重新开（插件里是 Obsidian 布局好了 1.5 秒后）
  // 笔记变了 → 桌面计时窗口下拉框里的方框任务跟着更新
  app.metadataCache.on('changed', () => {
    if (!plugin._fwin) return;
    clearTimeout(plugin._ftTimer);
    plugin._ftTimer = setTimeout(async () => { await plugin.refreshFocusTasks(); plugin.pushFocusDesktop(); }, 800);
  });
}

(async function start() {
  try {
    moment.locale('zh-cn');
    await glLoadIcons();
    const app = new App();
    window.app = app;
    if (GL_MODE === 'card') app.vault.lean = { keep: GL_QS.get('path') || '' };   // 便笺窗口：只读自己这一篇的全文，开得快
    await app.load();
    // 没有的项用默认值补上（和插件里的 DEFAULT_SETTINGS 一样）：第一次打开、数据/设置.json 还是空的时候也能用
    const GL_DEFAULTS = { soundOn: true, typeSound: false, soundVol: {}, gameLifeV: 0, skin: {}, tyl: {}, game: {}, focusWin: { out: false, x: null, y: null }, focusGiveups: [], focusDone: null, focusRun: null, focusLog: [], stickySizes: {}, stickyColors: {}, stickyTops: {} };
    const settings = Object.assign({}, GL_DEFAULTS, (await glApi('settings')).settings || {});
    const plugin = new GameLifeApp(app, settings);
    window.glPlugin = plugin;
    plugin.sound = new DeskSound(plugin);
    try { plugin.tylTheme = new TylTheme(plugin); } catch (e) { plugin.tylTheme = { ready: false }; }
    try { plugin.skinTheme = new SkinTheme(plugin); } catch (e) { /* 皮肤用不了就算了 */ }
    const ws = app.workspace;
    ws.rootSplit = { children: [] };
    ws.getLeaf = () => plugin.leaf;
    ws.getMostRecentLeaf = () => plugin.leaf;
    ws.getActiveViewOfType = () => null;
    ws.iterateAllLeaves = (cb) => plugin.leaf && cb(plugin.leaf);
    ws.iterateRootLeaves = (cb) => plugin.leaf && cb(plugin.leaf);
    ws.getLeavesOfType = (t) => (plugin.leaf && plugin.view && plugin.view.getViewType() === t ? [plugin.leaf] : []);
    ws.setActiveLeaf = () => {};
    if (GL_MODE === 'print') { await startPrint(app); return; }
    if (GL_MODE === 'card') await startCard(app, plugin);
    else if (GL_MODE === 'day') await startDay(app, plugin);
    else await startMain(app, plugin);
    // 文件改了（拖卡片、勾任务、打字、别的窗口改的……）→ 主页和左栏过一会儿重画
    ['create', 'modify', 'delete', 'rename'].forEach((ev) => app.vault.on(ev, () => plugin.renderGameSoon()));
    // 笔记改名、搬走：专注记录、便笺颜色和大小、随记卡片的收起状态跟着新路径走；删了 → 忘掉（插件 onload 里的同两段）
    //   只在动手改的那个窗口里做：别的窗口从 resync 收到的 rename、delete（vault.syncing 为真）不再做一遍
    app.vault.on('rename', (f, old) => {
      if (app.vault.syncing) return;
      if (f instanceof TFile) plugin.renameInLogs(f.path, old);
      const fold = plugin.gameConfig().murmur.cardFold || {};
      for (const map of [plugin.settings.stickyColors, plugin.settings.stickySizes, plugin.settings.stickyTops, fold]) {
        if (map[old] === undefined) continue;
        map[f.path] = map[old];
        delete map[old];
        plugin.save();
      }
    });
    app.vault.on('delete', (f) => {
      if (app.vault.syncing) return;
      for (const map of [plugin.settings.stickyColors, plugin.settings.stickySizes, plugin.settings.stickyTops, plugin.gameConfig().murmur.cardFold || {}]) {
        if (map[f.path] !== undefined) { delete map[f.path]; plugin.save(); }
      }
    });
    watchChanges(plugin);
    glImageMenu();
    // 主页第一次画好 → 日志里记一句（没有这一句 = 主页没画出来）
    if (GL_MODE === 'main') {
      const t0 = Date.now();
      const wait = setInterval(() => {
        if (document.querySelector('#gl-main .onl-game')) { clearInterval(wait); glApi('log', { msg: `主页画好了（打开后 ${Date.now() - t0} 毫秒）` }); }
        else if (Date.now() - t0 > 20000) { clearInterval(wait); glReport('主页 20 秒还没画出来', '看上面几行是哪一块卡住或出错'); }
      }, 300);
    }
    document.body.addClass('gl-ready');
    // 便笺、单看一天的窗口画好了 → 日志里记一句：页面从开始加载到现在用了多久（和 run_gui.py 记的"系统创建窗口用了多久"合起来，就知道慢在哪）
    if (GL_MODE !== 'main') glApi('log', { msg: `${GL_MODE} 窗口画好了（${window.GL_WIN}）：页面从开始加载到现在 ${Math.round(performance.now())} 毫秒` }).catch(() => {});
  } catch (e) {
    console.error(e);
    document.body.createDiv({ cls: 'gl-fatal', text: '打开出错：' + (e && e.stack || e) });
  }
})();
