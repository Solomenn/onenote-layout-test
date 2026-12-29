// 在 Mac 测试机上模拟几类人的操作（真鼠标、真键盘）：新建笔记的、收起笔记本的、用便笺的、标荧光笔的、跟着目录和链接跳着读的
// 用法：node persona3_test.js 输出文件夹；库由 persona3_test.sh 建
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
  const run = async (expr) => { const r = await Promise.race([sleep(40000).then(() => ({ result: { exceptionDetails: { exception: { description: '等了 40 秒没回来' } } } })), send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true })]); return r.result?.exceptionDetails ? '出错：' + r.result.exceptionDetails.exception?.description : r.result?.result?.value; };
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
  const shot = (name) => execSync(`screencapture -x "${out}/分组-${name}.png"`);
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

  const vis = () => run(`const see = (q) => [...document.querySelectorAll(q)].filter((x) => { const b = x.getBoundingClientRect(); return x.offsetParent && b.width > 2 && b.height > 2 && getComputedStyle(x).visibility !== 'hidden'; }).length;
    const ws = app.workspace; return { 专注: document.body.classList.contains('onl-focus'), 左栏: !ws.leftSplit.collapsed, 右栏: !ws.rightSplit.collapsed, 标签行: see('.mod-root .workspace-tab-header-container'), 小节标签: see('.onl-tabs'), 目录: see('.mod-root .fo-root'), 状态栏: see('.status-bar'), 竖条: see('.workspace-ribbon'), 正文几篇: see('.mod-root .workspace-leaf .cm-content'), 看着: ws.getActiveFile() && ws.getActiveFile().basename }`);
  const clean = (s) => s.专注 && !s.左栏 && !s.右栏 && !s.标签行 && !s.小节标签 && !s.目录 && !s.状态栏 && !s.竖条 && s.正文几篇 === 1;
  const focusBtn = `[...document.querySelectorAll('.onl-tool-focus')].filter((x) => x.offsetParent)[0]`;
  const move = (x, y) => send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  const errs = () => errors.length;

  // ── 子：用专注模式的人 ──

  const S = '笔记本/Anki同步', M = '笔记本/数学';
  const list2 = () => run(`return [...document.querySelectorAll('.onl-pages .onl-page-item, .onl-pages .onl-page-group')].filter((x) => x.offsetParent).map((x) => (x.classList.contains('onl-page-group') ? '#' : '') + x.querySelector('.onl-page-name').textContent.trim() + (x.classList.contains('is-active') ? '*' : ''))`);
  const group = (n) => `[...document.querySelectorAll('.onl-page-group')].find((x) => x.offsetParent && x.textContent.trim() === ${JSON.stringify(n)})`;
  const paths = (dir) => run(`return app.vault.getFiles().filter((x) => x.path.startsWith('${dir}/')).map((x) => x.path.slice(${dir.length + 1})).sort()`);
  const goSec = async (x) => { await run(`${P} await p.openSection(${F(x)}); return 1`); await sleep(1800); };
  await T('01 只有一个子文件夹"项目"的分区：右栏直接是页，没有小标题、没有标签栏', async () => { await goSec(S + '/2026面试准备'); const l = await list2(), k = await look2(); return { ok: l.length === 3 && l.every((x) => !x.startsWith('#')) && !k.不对.length, s: { l, k } }; });
  await T('02 点"添加页"：新页放进"项目"，和别的页在一起', async () => { await click(`document.querySelector('.onl-page-add')`); await sleep(2500); const f = await paths(S + '/2026面试准备'), k = await look2(); return { ok: f.length === 4 && f.every((x) => x.startsWith('项目/')) && !k.不对.length, s: { f, k } }; });
  await T('03 右键分区：没有"新建小节"', async () => { await run(`${P} p.setAllCollapsed(false); return 1`); await sleep(1200); await right(`document.querySelector('.onl-sec[data-path="${S}/2026面试准备"]')`); const m = await run(`return [...document.querySelectorAll('.menu .menu-item')].map((x) => x.textContent.trim())`); await esc(); await sleep(400); return { ok: m.length > 3 && !m.some((x) => x.includes('小节')), s: m }; });
  await T('04 有几个子文件夹的分区：只有页，没有文件夹的名字', async () => { await goSec(M + '/napkin'); const l = await list2(), k = await look2(); return { ok: J(l.map((x) => x.replace('*', ''))) === J(['散页', '单页夹', '极限', '连续', '矩阵', '行列式']) && !k.不对.length, s: { l, k } }; });
  await T('06 从别处打开"连续"：标着它', async () => { await open(M + '/napkin/线性代数/矩阵.md'); await open(M + '/napkin/分析/连续.md'); const l = await list2(), k = await look2(); return { ok: l.includes('连续*') && !k.不对.length, s: { l, k } }; });
  await T('07 把"极限"拖到"矩阵"后面：换到"线性代数"里、紧跟在矩阵后面', async () => { await open(M + '/napkin/分析/极限.md'); await drag(row('极限'), row('矩阵'), 'after'); await sleep(2500); const l = await list2(), k = await look2(), f = await find('极限'); return { ok: f === M + '/napkin/线性代数/极限.md' && l.indexOf('极限*') === l.indexOf('矩阵') + 1 && !k.不对.length, s: { f, l, k } }; });
  await T('08 把"极限"拖到"连续"后面：回到"分析"', async () => { await drag(row('极限'), row('连续'), 'after'); await sleep(2500); const f = await find('极限'), k = await look2(); return { ok: f === M + '/napkin/分析/极限.md' && !k.不对.length, s: { f, k } }; });
  await T('10 把一页拖回自己所在的分区上：不动', async () => { await drag(row('矩阵'), `document.querySelector('.onl-sec[data-path="${M}/napkin"]')`, 'into'); await sleep(1500); const f = await find('矩阵'); return { ok: f === M + '/napkin/线性代数/矩阵.md', s: f }; });
  await T('12 重启插件后：一个文件都没有被搬动', async () => { const a = await run(`return app.vault.getFiles().map((x) => x.path).sort().join('|')`); await send('Page.reload'); await sleep(15000); const b = await run(`return app.vault.getFiles().map((x) => x.path).sort().join('|')`), k = await look2(); return { ok: a === b && !k.不对.length, s: { 一样: a === b, k } }; });
  await T('13 子文件夹里的页全搬到分区里（平铺）、重启：页都在，空文件夹不显示', async () => { await run(`for (const f of app.vault.getFiles().filter((x) => /^笔记本\\/数学\\/napkin\\/[^/]+\\//.test(x.path))) await app.fileManager.renameFile(f, '${M}/napkin/' + f.name); return 1`); await sleep(1500); await send('Page.reload'); await sleep(15000); await goSec(M + '/napkin'); const l = await list2(), k = await look2(), f = await paths(M + '/napkin'); return { ok: l.length === 6 && f.length === 6 && f.every((x) => !x.includes('/')) && !k.不对.length, s: { l, f, k } }; });
  await T('15 论文：章下面的几节列成小标题，点一节标着它，正文不变空白', async () => { await goSec('笔记本/论文/2 方法'); const l = await list2(); await click(`[...document.querySelectorAll('.onl-page-group')].find((x) => x.textContent.includes('2.1'))`); await sleep(2500); const l2 = await list2(); shot('论文-节'); const c = await run(`return !!document.querySelector('.onl-blank-cover')`); return { ok: l.some((x) => x.startsWith('#2.1 数据')) && l2.includes('#2.1 数据*') && !c, s: { l, l2, c } }; });
  await T('16 在分区里按 A 新笔记（⌘N）：和正看着的页在一起', async () => { await open(S + '/2026面试准备/项目/QA-RSI.md'); await run(`app.commands.executeCommandById('file-explorer:new-file'); return 1`); await sleep(2500); const f = await run(`return app.workspace.getActiveFile().path`), k = await look2(); return { ok: f.startsWith(S + '/2026面试准备/项目/') && !k.不对.length, s: { f, k } }; });
  const real = (x, y) => { execSync(`osascript -l JavaScript -e 'ObjC.import("CoreGraphics"); $.CGEventPost(0, $.CGEventCreateMouseEvent($(), 5, {x: ${x}, y: ${y}}, 0));'`); };
  const tool = () => run(`const w = electronWindow.getContentBounds(); const o = (q) => { const e = document.querySelector(q); if (!e) return null; const r = e.getBoundingClientRect(); return { 看得见: Number(getComputedStyle(e).opacity), x: Math.round(w.x + r.left + r.width / 2), y: Math.round(w.y + r.top + r.height / 2) }; }; return { 个数: document.querySelectorAll('.onl-tools').length, 正文里: document.querySelectorAll('.view-content .onl-tool, .workspace-leaf .onl-tool').length, 放大镜: o('.onl-tool-search'), 斜箭头: o('.onl-tool-focus'), 箭头: o('.onl-tools + .workspace-tab-header-tab-list') }`);
  await T('17 放大镜、斜箭头：平时看不见；真鼠标移过去出现；移开又看不见', async () => { real(500, 450); await sleep(900); const a = await tool(); shot('按钮-平时'); real(a.放大镜.x, a.放大镜.y); await sleep(900); const b = await tool(); shot('按钮-移过去'); real(500, 450); await sleep(900); const c = await tool(); return { ok: a.个数 === 1 && a.正文里 === 0 && a.放大镜.看得见 === 0 && a.斜箭头.看得见 === 0 && b.放大镜.看得见 === 1 && b.斜箭头.看得见 === 1 && b.箭头.看得见 === 1 && c.放大镜.看得见 === 0, s: { a, b, c } }; });
  await T('18 点放大镜：打开搜索；没有 ×', async () => { await click(`document.querySelector('.onl-tool-search')`); await sleep(800); const o = await run(`return { 搜索: !!document.querySelector('.modal-container input'), 叉: !!document.querySelector('.onl-tool-close') }`); await esc(); await sleep(400); return { ok: o.搜索 && !o.叉, s: o }; });
  await T('19 左右分屏：按钮只有一份，在最右边那一段；关掉分屏还在', async () => { await run(`await app.workspace.getLeaf('split', 'vertical').openFile(${F(M + '/napkin/散页.md')}); return 1`); await sleep(1800); const q = `const h = [...document.querySelectorAll('.mod-root .workspace-tab-header-container')]; const t = [...document.querySelectorAll('.onl-tools')]; return { 几段: h.length, 几份: t.length, 在最右: t[0] && t[0].parentElement === h[h.length - 1] }`; const a = await run(q); shot('按钮-分屏'); await run(`app.workspace.activeLeaf.detach(); return 1`); await sleep(1500); const b = await run(q); return { ok: a.几段 === 2 && a.几份 === 1 && a.在最右 && b.几份 === 1 && b.在最右, s: { a, b } }; });
  await T('20 重新载入以后按钮还在', async () => { await send('Page.reload'); await sleep(15000); const a = await tool(); return { ok: a.个数 === 1, s: a }; });
  const keyRow = (name, ev) => run(`const box = app.setting.activeTab.containerEl; const row = [...box.querySelectorAll('.setting-item')].find((x) => x.querySelector('.onl-key-field') && x.querySelector('.setting-item-name').textContent === '${name}'); row.scrollIntoView({ block: 'center' }); const f = row.querySelector('.onl-key-field'); const old = f.textContent; ${ev ? `f.click(); await new Promise((r) => setTimeout(r, 200)); f.dispatchEvent(new KeyboardEvent('keydown', { ...${ev}, bubbles: true, cancelable: true })); await new Promise((r) => setTimeout(r, 400));` : ''} return { 原来: old, 现在: f.textContent }`);
  const sset = async () => { await run(`app.setting.open(); return 1`); await sleep(1200); await run(`app.setting.openTabById('onenote-layout'); return 1`); await sleep(1500); };
  const press3 = async (k, code, vk, modifiers) => { await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers }); await sleep(1300); };
  const isFocus = () => run(`return document.body.classList.contains('onl-focus')`), isSearch = () => run(`return !!document.querySelector('.modal-container input')`);
  await T('21 默认快捷键：⌘⇧E 进专注、再按退出；⌘F 开搜索；没有别的命令也用 ⌘⇧E', async () => { await open(S + '/2026面试准备/项目/QA-RSI.md'); await run(`app.workspace.getMostRecentLeaf().view.editor.focus(); return 1`); await press3('e', 'KeyE', 69, 12); const a = await isFocus(); await press3('e', 'KeyE', 69, 12); const b = await isFocus(); await press3('f', 'KeyF', 70, 4); const c = await isSearch(); await esc(); await sleep(500); const d = await run(`const hm = app.hotkeyManager; return Object.keys(app.commands.commands).filter((id) => (hm.getHotkeys(id) || hm.getDefaultHotkeys(id) || []).some((k) => k.key.toLowerCase() === 'e' && k.modifiers.includes('Shift') && k.modifiers.includes('Mod')))`); return { ok: a && !b && c && d.length === 1, s: { a, b, c, d } }; });
  await T('22 在插件设置里改：专注换成 ⌥D，搜索换成 ⌥S，新键能用、旧键不再管用', async () => { await sset(); shot('设置-快捷键前'); const a = await keyRow('专注模式（只显示当前文件）', `{ key: '∂', code: 'KeyD', altKey: true }`), b = await keyRow('搜索', `{ key: 'ß', code: 'KeyS', altKey: true }`); shot('设置-快捷键'); await run(`app.setting.close(); return 1`); await sleep(800); await run(`app.workspace.getMostRecentLeaf().view.editor.focus(); return 1`); await press3('e', 'KeyE', 69, 12); const old = await isFocus(); await press3('∂', 'KeyD', 68, 1); const c = await isFocus(); await press3('∂', 'KeyD', 68, 1); const d = await isFocus(); await press3('ß', 'KeyS', 83, 1); const e = await isSearch(); await esc(); await sleep(400); return { ok: a.原来 === '⌘⇧E' && a.现在 === '⌥D' && b.原来 === '⌘F' && b.现在 === '⌥S' && !old && c && !d && e, s: { a, b, old, c, d, e } }; });
  log('网页报错：' + (errors.join(' | ') || '没有'));
  log(results.every(Boolean) ? '全部对' : '有不对的');
  fs.writeFileSync(`${out}/分组-结果.txt`, lines.join('\n') + '\n');
  ws.close(); process.exit(0);
})();
