// 在 Mac 测试机上模拟几类人的操作（真鼠标、真键盘）：新建笔记的、收起笔记本的、用便笺的、标荧光笔的、跟着目录和链接跳着读的
// 用法：node persona2_test.js 输出文件夹；库由 persona2_test.sh 建
const { execSync } = require('child_process');
const fs = require('fs');
const WebSocket = require('ws');
const [out] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lines = [];
const log = (s) => { lines.push(s); console.log(s); };
(async () => {
  const page = (await (await fetch('http://127.0.0.1:9222/json')).json()).find((p) => p.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => ws.on('open', r));
  let n = 0; const wait = {}; const errors = [];
  ws.on('message', (m) => { const d = JSON.parse(m); if (d.id && wait[d.id]) { wait[d.id](d); delete wait[d.id]; } if (d.method === 'Runtime.exceptionThrown') errors.push(JSON.stringify(d.params.exceptionDetails.exception?.description)); });
  const send = (method, params = {}) => new Promise((r) => { const id = ++n; wait[id] = r; ws.send(JSON.stringify({ id, method, params })); });
  const run = async (expr) => { const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true }); return r.result?.exceptionDetails ? '出错：' + r.result.exceptionDetails.exception?.description : r.result?.result?.value; };
  const key = async (k, code, vk) => { await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk }); };
  const click = async (expr) => {
    const r = await run(`const e = ${expr}; if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }`);
    if (!r) return false;
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.x, y: r.y });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: r.x, y: r.y, button: 'left', buttons: 1, clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: r.x, y: r.y, button: 'left', buttons: 0, clickCount: 1 });
    return true;
  };
  await send('Runtime.enable');
  await run(`localStorage.setItem('enable-plugin-' + app.appId, 'true'); await app.plugins.setEnable(true); return 1`);
  await sleep(3000);
  await run(`const b = [...document.querySelectorAll('.modal button')].find((x) => /Trust author|信任/.test(x.textContent)); if (b) b.click(); return 1`);
  await sleep(2000);
  await run(`await app.plugins.enablePluginAndSave('onenote-layout'); app.setting?.close(); return 1`);
  await sleep(4000);
  await run(`const w = window.electron.remote.getCurrentWindow(); w.setBounds({ x: 0, y: 30, width: 1020, height: 700 }); return 1`);
  log('Obsidian ' + (await run(`return electron.ipcRenderer.sendSync('version')`)) + '，插件 ' + (await run(`return app.plugins.manifests['onenote-layout'].version`)));
  const P = `const p = app.plugins.plugins['onenote-layout'];`;
  // 现在的样子：正文开着哪一页、选中哪个标签、有没有空白页（写的什么）、右栏列着哪些页、目录藏没藏
  const look = () => run(`const leaf = app.workspace.getMostRecentLeaf(); const el = leaf.view.containerEl;
    const cover = el.querySelector('.onl-blank-cover');
    return { 开着: leaf.view.file && leaf.view.file.path, 标签: [...el.querySelectorAll('.onl-tab[data-path]')].map((t) => t.textContent + (t.classList.contains('is-active') ? '(选中)' : '')),
      空白页: cover ? '「' + cover.dataset.path.split('/').pop() + '」里还没有页' : null, 光标在正文里: el.contains(document.activeElement) && !!document.activeElement.closest('.cm-editor'),
      右栏: [...document.querySelectorAll('.onl-pages .onl-page-item')].map((x) => x.textContent.trim()) }`);
  const shot = (name) => execSync(`screencapture -x "${out}/多人2-${name}.png"`);
  const results = [];
  const check = (name, ok, s) => { results.push(ok); log(`${ok ? '对' : '不对'}  ${name}：${JSON.stringify(s)}`); };

  const NB = '笔记本/测试笔记本';
  const F = (x) => `app.vault.getAbstractFileByPath(${JSON.stringify(x)})`;
  const cur = () => run(`return app.workspace.getActiveFile() && app.workspace.getActiveFile().path`);
  const collapsed = (nb) => run(`return app.plugins.plugins['onenote-layout'].nbCollapsed(${F(nb)})`);
  const at = (expr) => run(`const e = ${expr}; if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }`);
  const press = async (r, count) => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.x, y: r.y });
    for (let c = 1; c <= count; c++) {
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: r.x, y: r.y, button: 'left', buttons: 1, clickCount: c });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: r.x, y: r.y, button: 'left', buttons: 0, clickCount: c });
    }
    await sleep(1800);
  };
  const nbName = (name) => `[...document.querySelectorAll('.onl-nb')].find((x) => x.querySelector('.onl-name') && x.querySelector('.onl-name').textContent === ${JSON.stringify(name)})`;
  const modalVal = () => run(`const i = document.querySelector('.modal .onl-input'); return i ? i.value : null`);
  const A = '笔记本/A本', B = '笔记本/B本';
  // 查一致：返回 { 正文, 右栏, 左栏, 标签, 不对: [...] }
  const look2 = () => run(`${P} const leaf = p.mainLeaf(); const f = leaf && leaf.view && leaf.view.file; const cover = document.querySelector('.onl-blank-cover');
    const eh = p.emptyHolder; const shown = cover && eh ? eh : p.holderOf(f);
    const secOf = (h) => h ? (p.isSub(h) ? h.parent : h) : null;
    const right = p.currentSection(); const tabEl = [...document.querySelectorAll('.onl-tabs')].filter((x) => x.offsetParent); const rowOn = [...document.querySelectorAll('.onl-pages .onl-page-item.is-active')].map((x) => x.dataset.path);
    const bad = [];
    if (!shown) bad.push('正文没有显示任何分区里的东西');
    if (shown && right !== secOf(shown)) bad.push('右栏列的不是正文所在的分区');
    if (shown && !cover && f && p.holderFor() !== shown) bad.push('记着的文件夹不是正文那一页所在的');
    if (shown && !cover && f && !p.isBookPage(f) && !(rowOn.length === 1 && rowOn[0] === f.path)) bad.push('右栏没标着正文开着的那一页：' + rowOn.join(','));
    if (shown && p.settings.currentSection !== secOf(shown).path) bad.push('左栏选中的不是正文所在的分区');
    if (tabEl.length) bad.push('还有小节标签栏');
    return { 正文: cover ? '空白页 ' + (eh && eh.path) : f && f.path, 右栏: right && right.path, 左栏: p.settings.currentSection, 不对: bad }`);
  let stepNo = 0;
  const step = async (name, code, expectNb) => {
    stepNo++;
    const r0 = await run(`${P} ${code}; return 1`);
    await sleep(2200);
    const s = await look2();
    if (typeof r0 === 'string') s.不对.push(r0);
    if (expectNb && !(String(s.正文).includes(expectNb))) s.不对.push('正文不在' + expectNb + '里（跳到了别处）');
    shot(`${String(stepNo).padStart(2, '0')}-${name}`);
    check(`${stepNo}. ${name}`, s.不对.length === 0, s);
  };
  // 用鼠标点一下正文窗口顶上的标题栏：让这个窗口变成当前窗口（Obsidian 会再报一次"打开了"）
  const clickMain = async () => { const r = await at(`(() => { const l = app.plugins.plugins['onenote-layout'].mainLeaf(); return l.view.containerEl.querySelector('.view-header-title-container') || l.view.containerEl.querySelector('.view-header'); })()`); if (r) await press(r, 1); await sleep(1500); };
  await run(`app.workspace.leftSplit.expand(); app.workspace.rightSplit.expand(); return 1`);
  const type = async (t, gap = 40) => { for (const ch of t) { await send('Input.insertText', { text: ch }); await sleep(gap); } };
  const enter = async () => { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }); };
  const find = (base) => run(`const f = app.vault.getFiles().filter((x) => x.basename === ${JSON.stringify(base)}); return f.length ? f.map((x) => x.path).join(' , ') : null`);
  const read = (p) => run(`const f = ${F(p)}; return f ? await app.vault.read(f) : null`);
  const open = async (p) => { await run(`${P} await p.openPage(${F(p)}); return 1`); await sleep(1500); };
  const cmd = (id) => run(`app.commands.executeCommandById('${id}'); return 1`);
  const T = async (name, fn) => { try { const r = await fn(); shot(name.slice(0, 3)); check(name, r.ok, r.s); } catch (e) { check(name, false, '测试出错 ' + e.message); } };
  // 点新标签页上的"新建笔记"
  const newFromTab = async () => { await cmd('workspace:new-tab'); await sleep(900); return click(`[...document.querySelectorAll('.workspace-leaf.mod-active .empty-state-action, .empty-state-action')].filter((x) => x.offsetParent)[0]`); };
  const V = `const v = app.workspace.getMostRecentLeaf().view; const e = v.editor, cm = e && e.cm;`;

  const items = `[...document.querySelectorAll('.onl-pages .onl-page-item')].filter((x) => x.offsetParent)`;
  const row = (name) => `${items}.find((x) => x.querySelector('.onl-page-name').textContent.trim() === ${JSON.stringify(name)})`;
  const listed = () => run(`return ${items}.map((x) => x.querySelector('.onl-page-name').textContent.trim() + (x.classList.contains('is-active') ? '*' : ''))`);
  const modKey = async (k, code, vk) => { await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers: 4 }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers: 4 }); };
  const esc = () => key('Escape', 'Escape', 27);
  const clearInput = () => run(`const i = document.activeElement; if (i && 'value' in i) { i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); } return i && i.className`);
  // 用页面自己的拖动事件：从 from 拖到 to 的上半（before）或下半（after）
  const drag = (from, to, side) => run(`const a = ${from}, b = ${to}; if (!a || !b) return '找不到'; const dt = new DataTransfer(); const ra = a.getBoundingClientRect(), r = b.getBoundingClientRect(); const pos = { bubbles: true, cancelable: true, dataTransfer: dt, clientX: ra.left + 40, clientY: r.top + (${JSON.stringify(side)} === 'before' ? 3 : ${JSON.stringify(side)} === 'after' ? r.height - 3 : r.height / 2) };
    const p = app.plugins.plugins['onenote-layout'], real = p.cursorPoint; p.cursorPoint = () => { const w = electronWindow.getBounds(); return { x: w.x + 50, y: w.y + 50 }; };
    a.dispatchEvent(new DragEvent('dragstart', { ...pos, clientY: ra.top + 5 })); b.dispatchEvent(new DragEvent('dragover', pos)); await new Promise((q) => setTimeout(q, 60)); b.dispatchEvent(new DragEvent('drop', pos)); a.dispatchEvent(new DragEvent('dragend', pos)); await new Promise((q) => setTimeout(q, 50)); p.cursorPoint = real; return 1`);
  const right = async (expr) => { const r = await at(expr); if (!r) return false; await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: r.x, y: r.y, button: 'right', buttons: 2, clickCount: 1 }); await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: r.x, y: r.y, button: 'right', buttons: 0, clickCount: 1 }); await sleep(700); return true; };
  const menu = async (name) => { const ok = await click(`[...document.querySelectorAll('.menu .menu-item')].filter((x) => x.offsetParent && x.textContent.trim() === ${JSON.stringify(name)})[0]`); await sleep(900); return ok; };
  const J = JSON.stringify;

  // ── 己：靠搜索找东西的人 ──
  await T('己1 ⌘F，打字，回车列出，再回车跳过去：停在那一行', async () => {
    await open(A + '/A1/a甲/p1.md'); await modKey('f', 'KeyF', 70); await sleep(800); await clearInput(); await type('长甲答 20-2'); await enter(); await sleep(1500); const n = await run(`return document.querySelectorAll('.onl-search-hit').length`); await enter(); await sleep(3500);
    const s = await run(`${V} const c = cm.coordsAtPos(cm.state.selection.main.from), r = cm.scrollDOM.getBoundingClientRect(); return { 文件: v.file.basename, 选中: e.getSelection(), 光标: e.getCursor(), 那几行: [0, 1, 2, 3].map((i) => e.getLine(Math.max(0, e.getCursor().line - 2) + i)), 总行数: e.lineCount(), 看得见: !!c && c.top > r.top && c.bottom < r.bottom, 弹窗: !!document.querySelector('.onl-search-modal') }`); return { ok: n > 0 && s.文件 === '长甲' && s.选中 === '长甲答' && s.看得见 && !s.弹窗, s: { n, s } };
  });
  if (process.env.ONLY1) { fs.writeFileSync(`${out}/多人2-结果.txt`, lines.join("\n")); process.exit(0); }
  await T('己2 搜一篇落在笔记库最外层的笔记：搜得到、打得开', async () => {
    await modKey('f', 'KeyF', 70); await sleep(800); await clearInput(); await type('落在外面的'); await enter(); await sleep(1500); const list = await run(`return [...document.querySelectorAll('.onl-search-item')].map((x) => x.textContent)`); if (list.length) { await enter(); await sleep(2000); } else await esc(); await sleep(400);
    const f = await cur(); return { ok: list.length > 0 && f === '落在外面的.md', s: { list, f } };
  });
  await T('己3 收起了子页的父页，搜索打开子页：右栏看得到它', async () => {
    await open(A + '/A3/父页.md'); await run(`${P} p.shiftPage(${F(A + '/A3/子页.md')}, 1); await new Promise((r) => setTimeout(r, 400)); p.togglePageFold(${F(A + '/A3/父页.md')}); return 1`); await sleep(600); const l0 = await listed(); await open(A + '/A3/子页.md'); const l = await listed(); return { ok: !l0.includes('子页') && l.includes('子页*'), s: { l0, l } };
  });

  // ── 庚：爱改名的人 ──
  await T('庚1 点一页，按回车，打新名字，回车：改了名，右栏还选着它，位置不变', async () => {
    await open(A + '/A4/一.md'); const l0 = await listed(); await click(row('二')); await sleep(1500); await enter(); await sleep(600); const m = await modalVal(); await clearInput(); await type('二改'); await enter(); await sleep(1500); const l = await listed(); return { ok: m === '二' && J(l) === J(['一', '二改*', '三', '四']), s: { l0, m, l } };
  });
  await T('庚2 改名时拼音还没上屏就按回车：不提交', async () => {
    await click(row('三')); await sleep(1500); await enter(); await sleep(600); const s = await run(`const i = document.querySelector('.modal .onl-input'); if (!i) return '没弹窗'; i.value = 'san'; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, isComposing: true, bubbles: true })); await new Promise((r) => setTimeout(r, 600)); return { 弹窗还在: !!document.querySelector('.modal .onl-input') }`); await esc(); await sleep(500); return { ok: s.弹窗还在 === true && (await listed()).join().includes('三'), s: { s, l: await listed() } };
  });
  await T('庚3 点一页，再点正文，按回车：是换行，不弹改名', async () => {
    await click(row('四')); await sleep(1500); await click(`[...document.querySelectorAll('.cm-line')].filter((x) => x.offsetParent)[0]`); await sleep(400); await enter(); await sleep(600); const m = await modalVal(); const s = await run(`${V} return e.lineCount()`); if (m != null) await esc(); return { ok: m == null && s >= 2, s: { m, s } };
  });

  // ── 辛：在右栏整理页的人 ──
  await T('辛1 把"四"拖到"一"前面；再点"添加页"：新页在最下面', async () => {
    const 三 = '三';
    const r = await drag(row('四'), row('一'), 'before'); await sleep(900); const l1 = await listed(); await click(`document.querySelector('.onl-page-add')`); await sleep(1800); await type('新加的'); await enter(); await sleep(1500); const l2 = await listed(); return { ok: l1.map((x) => x.replace('*', '')).join() === '四,一,二改,' + 三 && l2.join() === '四,一,二改,' + 三 + ',新加的*', s: { r, l1, l2 } };
  });
  await T('辛2 ⌘N 新建的页也排在最下面', async () => { await cmd('file-explorer:new-file'); await sleep(2500); const l = await listed(); return { ok: /^(Untitled|未命名)/.test(l[l.length - 1]) && l[l.length - 1].endsWith('*'), s: l }; });
  await T('辛3 选两页拖到左栏分区 A5：两页都过去，正文留在 A4', async () => {
    await click(row('一')); await sleep(1300); const r2 = await at(row('二改')); await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: r2.x, y: r2.y, button: 'left', buttons: 1, clickCount: 1, modifiers: 8 }); await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: r2.x, y: r2.y, button: 'left', clickCount: 1, modifiers: 8 }); await sleep(500);
    const sel = await run(`return document.querySelectorAll('.onl-page-item.is-selected').length`); await run(`${P} p.settings.collapsed['${A}'] = false; p.save(); p.refresh(); return 1`); await sleep(600); const r = await drag(row('一'), `[...document.querySelectorAll('.onl-sec')].filter((x) => x.offsetParent && x.textContent.trim() === 'A5')[0]`, 'into'); await sleep(2500);
    const s = await run(`return app.vault.getMarkdownFiles().filter((x) => x.parent.path === '${A}/A5').map((x) => x.basename).sort()`), l = await look2(); return { ok: sel === 2 && s.includes('一') && s.includes('二改') && !l.不对.length && String(l.正文).includes('/A4/'), s: { r, sel, s, l } };
  });
  await T('辛4 选两页删除：两页都删掉，右上角只提示"已删除 2 页"，没有撤销按钮；删完按原来的路径和内容建回去，后面的测试接着用', async () => {
    const l0 = (await listed()).map((x) => x.replace('*', ''));
    const got = await run(`${P} const v = app.workspace.getLeavesOfType('onl-pages')[0] || app.workspace.getLeavesOfType(document.querySelector('.onl-pages').closest('.workspace-leaf-content').dataset.type)[0]; const pg = v.view.pages.slice(0, 2); const keep = []; for (const f of pg) keep.push([f.path, await app.vault.read(f)]); await p.trashItems(pg, '已删除 2 页'); return keep`);
    await sleep(800);
    const l1 = await listed();
    const nt = await run(`return [...document.querySelectorAll('.notice')].map((n) => ({ 字: n.textContent, 撤销: !!n.querySelector('button') }))`);
    for (const [path, text] of got) await run(`await app.vault.create(${J(path)}, ${J(text)}); return 1`);
    await sleep(1500);
    return { ok: l1.length === l0.length - 2 && nt.some((x) => x.字 === '已删除 2 页' && !x.撤销), s: { l0, l1, nt } };
  });
  await T('辛5 右键页"创建副本"：副本紧跟在原来那页下面', async () => { const l0 = (await listed()).map((x) => x.replace('*', '')); const first = l0[0]; await run(`${P} const f = app.vault.getMarkdownFiles().find((x) => x.basename === ${J('四')}); await p.duplicatePage(f); return 1`); await sleep(1500); const l = (await listed()).map((x) => x.replace('*', '')); return { ok: l.indexOf('四 副本') === l.indexOf('四') + 1, s: { l0, l } }; });
  await T('辛6 隐藏正开着的页：正文换到旁边那页', async () => { await open(A + '/A4/三.md'); await run(`${P} await p.hideItems('page', [${F(A + '/A4/三.md')}]); return 1`); await sleep(1500); const l = await listed(), f = await cur(); await run(`${P} p.setHidden('page', ${F(A + '/A4/三.md')}, false); return 1`); return { ok: f !== A + '/A4/三.md' && l.some((x) => x.endsWith('*')), s: { l, f } }; });

  // ── 壬：搭笔记本架子的人 ──
  const inlineInput = `document.querySelector('.onl-inline-input')`;
  await T('壬1 在直接放着页的分区 A5 里新建页：和原来的页在一起，没有多出文件夹', async () => { await run(`${P} await p.openSection(${F(A + '/A5')}); return 1`); await sleep(1500); await click(`document.querySelector('.onl-page-add')`); await sleep(2500); const s = await run(`return ${F(A + '/A5')}.children.map((x) => x.name)`), l = await look2(); return { ok: s.some((x) => x.startsWith('无标题页')) && s.every((x) => x.endsWith('.md')) && !l.不对.length, s: { s, l } }; });
  await T('壬2 新建分区时名字和已有的重复：提示、不关；按 Esc：什么都不多', async () => { const n0 = await run(`return ${F(A)}.children.length`); await run(`${P} p.addSection(${F(A)}); return 1`); await sleep(700); await type('a4'); await enter(); await sleep(500); const still = await run(`return !!${inlineInput}`); await esc(); await sleep(800); const n1 = await run(`return ${F(A)}.children.length`); return { ok: still && n0 === n1 && !(await run(`return !!${inlineInput}`)), s: { still, n0, n1 } }; });
  await T('壬3 新建笔记本、起名，分区那步按 Esc；接着 ⌘N：新页在这个新笔记本里', async () => { await run(`${P} p.addNotebook(); return 1`); await sleep(700); await type('新本子'); await enter(); await sleep(1500); const second = await run(`return !!${inlineInput}`); await esc(); await sleep(1000); await cmd('file-explorer:new-file'); await sleep(2500); const s = await run(`return app.vault.getMarkdownFiles().filter((x) => /Untitled|未命名/.test(x.basename)).sort((a, b) => b.stat.ctime - a.stat.ctime).map((x) => x.path)[0]`); return { ok: second && String(s).startsWith('笔记本/新本子/'), s: { second, s, l: await look2() } }; });

  // ── 癸：开很多窗口、来回跳的人 ──
  await T('癸1 依次开 p1、p6，按"后退"：左栏右栏跟着回到 p1', async () => { await open(A + '/A1/a甲/p1.md'); await open(B + '/B2/p6.md'); await cmd('app:go-back'); await sleep(1800); const l = await look2(); return { ok: String(l.正文).endsWith('p1.md') && !l.不对.length, s: l }; });
  await T('癸2 左右分屏，点另一边：左栏右栏跟着换', async () => { await open(A + '/A1/a甲/p1.md'); await run(`await app.workspace.getLeaf('split', 'vertical').openFile(${F(B + '/B2/p6.md')}); return 1`); await sleep(1500); const l1 = await look2(); await click(`(() => { let e; app.workspace.iterateRootLeaves((l) => { if (l.view.file && l.view.file.basename === 'p1' && l.view.containerEl.offsetParent) e = l.view.containerEl.querySelector('.cm-content'); }); return e; })()`); await sleep(1500); const l2 = await look2(); return { ok: String(l1.正文).endsWith('p6.md') && String(l2.正文).endsWith('p1.md') && !l1.不对.length && !l2.不对.length, s: { l1, l2 } }; });
  await T('癸3 关掉所有标签页，再点右栏的页：打得开', async () => { await run(`const ls = []; app.workspace.iterateRootLeaves((l) => ls.push(l)); ls.forEach((l) => l.detach()); return 1`); await sleep(1500); const n = (await listed()).length; await click(`${items}[0]`); await sleep(2000); const l = await look2(); return { ok: n > 0 && !l.不对.length, s: { n, l } }; });
  await T('癸4 打开空文件夹 a空 所在的分区、重新载入：回来还是一致的', async () => { await run(`${P} await p.openHolder(${F(A + '/A1/a空')}); return 1`); await sleep(2500); await send('Page.reload'); await sleep(14000); const l = await look2(); return { ok: l && l.不对 && !l.不对.length, s: l }; });
  await T('癸5 收起一个笔记本、开着一页，重新载入：都还在', async () => { await open(A + '/A1/a甲/p1.md'); await run(`${P} await p.setStashed(${F(B)}, true); return 1`); await sleep(2500); await send('Page.reload'); await sleep(14000); const l = await look2(), st = await run(`${P} return p.settings.stashed`); return { ok: !l.不对.length && String(l.正文).endsWith('p1.md') && st[B] === true, s: { l, st } }; });
  log('网页报错：' + (errors.join(' | ') || '没有'));
  log(results.every(Boolean) ? '全部对' : '有不对的');
  fs.writeFileSync(`${out}/多人2-结果.txt`, lines.join('\n') + '\n');
  ws.close(); process.exit(0);
})();
