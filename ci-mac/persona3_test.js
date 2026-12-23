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
      空白页: cover ? cover.querySelector('.onl-blank-text').textContent : null, 光标在正文里: el.contains(document.activeElement) && !!document.activeElement.closest('.cm-editor'),
      右栏: [...document.querySelectorAll('.onl-pages .onl-page-item')].map((x) => x.textContent.trim()) }`);
  const shot = (name) => execSync(`screencapture -x "${out}/多人3-${name}.png"`);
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
  await T('子1 点斜箭头进专注：只剩正文；退出按钮先露一下再藏起来', async () => { await open(A + '/A2/长甲.md'); const b = await vis(); const ok = await click(focusBtn); await sleep(1200); const s = await vis(); const p1 = await run(`return getComputedStyle(document.querySelector('.onl-focus-exit')).opacity`); shot('专注-刚进入'); await move(400, 400); await sleep(2800); const p2 = await run(`return getComputedStyle(document.querySelector('.onl-focus-exit')).opacity`); shot('专注'); return { ok: ok && clean(s) && s.看着 === '长甲' && +p1 > 0.9 && +p2 < 0.1, s: { b, s, p1, p2 } }; });
  await T('子2 专注里打字、滚动：正文照常，不跳', async () => { await run(`${V} cm.scrollDOM.scrollTop = 0; return 1`); await sleep(500); await click(`[...document.querySelectorAll('.cm-line')].filter((x) => x.offsetParent && x.textContent.startsWith('长甲答 1-2'))[0]`); await sleep(500); await type('专注里打的字'); await sleep(2500); const s = await run(`${V} return { 有: e.getValue().includes('专注里打的字'), 滚到: cm.scrollDOM.scrollTop }`); return { ok: s.有 && s.滚到 < 100, s }; });
  await T('子3 专注里打 [[ 出补全，按 Esc：只关补全；再按 Esc：退出，左右栏都回来', async () => { await enter(); await type('[['); await sleep(900); const sug = await run(`return !!document.querySelector('.suggestion-container')`); await esc(); await sleep(500); const s1 = await vis(); await esc(); await sleep(1500); const s2 = await vis(); return { ok: sug && s1.专注 && !s2.专注 && s2.左栏 && s2.右栏 && s2.标签行 > 0, s: { sug, s1, s2 } }; });
  await T('子4 专注里 ⌘F 搜索跳到另一篇：还是只剩那一篇；按 Esc 关搜索框不退出', async () => { await click(focusBtn); await sleep(1000); await modKey('f', 'KeyF', 70); await sleep(800); await esc(); await sleep(500); const s0 = await vis(); await modKey('f', 'KeyF', 70); await sleep(800); await clearInput(); await type('长乙答 30-2'); await enter(); await sleep(1500); await enter(); await sleep(3000); const s = await vis(); return { ok: clean(s0) && clean(s) && s.看着 === '长乙', s: { s0, s } }; });
  await T('子5 专注里新开标签页新建笔记：只剩新笔记', async () => { await newFromTab(); await sleep(500); await type('专注里新建'); await enter(); await sleep(2000); const s = await vis(); return { ok: clean(s) && s.看着 === '专注里新建', s: { s, 在: await find('专注里新建') } }; });
  await T('子6 鼠标移到最上面，点退出按钮：回到原样', async () => { await move(500, 300); await move(500, 10); await sleep(500); const o = await run(`return getComputedStyle(document.querySelector('.onl-focus-exit')).opacity`); shot('专注-移到上面'); await click(`document.querySelector('.onl-focus-exit')`); await sleep(1500); const s = await vis(); return { ok: +o > 0.9 && !s.专注 && s.左栏 && s.右栏, s: { o, s, l: await look2() } }; });
  await T('子7 左栏本来就收着：退出后还收着', async () => { await run(`app.workspace.leftSplit.collapse(); return 1`); await sleep(600); await click(focusBtn); await sleep(900); await esc(); await sleep(1200); const s = await vis(); await run(`app.workspace.leftSplit.expand(); return 1`); return { ok: !s.专注 && !s.左栏 && s.右栏, s }; });
  await T('子8 左右分屏时专注：只剩当前这一篇，退出后两篇都在', async () => { await open(A + '/A1/a甲/p1.md'); await run(`await app.workspace.getLeaf('split', 'vertical').openFile(${F(B + '/B2/p6.md')}); return 1`); await sleep(1500); await cmd('onenote-layout:focus-mode'); await sleep(1200); const s = await vis(); shot('专注-分屏'); await cmd('onenote-layout:focus-mode'); await sleep(1500); const s2 = await vis(); await run(`app.workspace.getMostRecentLeaf().detach(); return 1`); await sleep(800); return { ok: clean(s) && s.看着 === 'p6' && s2.正文几篇 === 2, s: { s, s2 } }; });
  await T('子9 专注着重新载入 Obsidian：回来是普通样子，左右栏都在', async () => { await open(A + '/A1/a甲/p1.md'); await cmd('onenote-layout:focus-mode'); await sleep(3000); await send('Page.reload'); await sleep(14000); const s = await vis(); return { ok: !s.专注 && s.左栏 && s.右栏 && s.标签行 > 0, s }; });
  await T('子10 看着空分区的空白页进专注，再退出：都一致', async () => { await run(`${P} await app.vault.createFolder('${A}/A空'); await p.openSection(${F(A + '/A空')}); return 1`); await sleep(1500); await cmd('onenote-layout:focus-mode'); await sleep(1200); const s = await vis(); shot('专注-空白页'); await cmd('onenote-layout:focus-mode'); await sleep(1200); const l = await look2(); return { ok: s.专注 && !s.左栏 && !l.不对.length, s: { s, l } }; });

  await T('子11 专注里右键正文开菜单，按 Esc：只关菜单', async () => { await open(A + '/A2/长甲.md'); await cmd('onenote-layout:focus-mode'); await sleep(1000); await right(`[...document.querySelectorAll('.cm-line')].filter((x) => x.offsetParent && x.textContent.startsWith('长甲答 1-1'))[0]`); const m = await run(`return !!document.querySelector('.menu')`); await esc(); await sleep(500); const s = await vis(), m2 = await run(`return !!document.querySelector('.menu')`); await esc(); await sleep(900); const s2 = await vis(); return { ok: m && !m2 && s.专注 && !s2.专注, s: { m, m2, s, s2 } }; });
  await T('子12 专注里点链接去长乙：停在开头、还是只剩那一篇', async () => { await cmd('onenote-layout:focus-mode'); await sleep(800); await run(`${V} cm.scrollDOM.scrollTop = 1e7; return 1`); await sleep(800); await run(`${V} cm.scrollDOM.scrollTop = 1e7; return 1`); await sleep(600); const ok = await click(`[...document.querySelectorAll('.cm-hmd-internal-link .cm-underline, .cm-hmd-internal-link')].filter((x) => x.offsetParent && x.textContent.includes('长乙'))[0]`); await sleep(2500); const s = await vis(), top = await run(`${V} return cm.scrollDOM.scrollTop`); await cmd('onenote-layout:focus-mode'); await sleep(900); return { ok: ok && clean(s) && s.看着 === '长乙', s: { s, top } }; });

  // ── 丑：反悔的人（标完、改完、删完又撤回） ──
  const undoKey = async () => { await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'z', code: 'KeyZ', windowsVirtualKeyCode: 90, modifiers: 4, commands: ['undo'] }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'z', code: 'KeyZ', windowsVirtualKeyCode: 90, modifiers: 4 }); await sleep(400); };
  await T('丑1 标颜色后按一次 ⌘Z：回到没标的样子', async () => { await run(`${P} const f = await app.vault.create('${A}/A2/撤.md', '甲乙丙丁\n\n第二段'); await p.openPage(f); await new Promise((r) => setTimeout(r, 1300)); return 1`.replace(/\n/g, '\\n')); await run(`${P} ${V} e.focus(); e.setSelection({ line: 0, ch: 1 }, { line: 0, ch: 3 }); p.setMarkColor(e, '深红'); return 1`); const a1 = await run(`${V} return e.getValue()`); await undoKey(); const a2 = await run(`${V} return e.getValue()`); return { ok: a1.startsWith('甲=={深红}乙丙==丁') && a2.startsWith('甲乙丙丁'), s: { a1, a2 } }; });
  await T('丑2 删掉一个有页的分区，点撤销：分区、小节、页、颜色都回来，正文回到原来那页', async () => { await run(`${P} p.settings.colors['${B}/B1'] = 3; await p.openPage(${F(B + '/B1/b甲/p5.md')}); return 1`); await sleep(1500); await run(`${P} await p.remove(${F(B + '/B1')}, '分区'); return 1`); await sleep(1500); const l1 = await look2(); await click(`document.querySelector('.onl-undo')`); await sleep(3000); const l2 = await look2(); const c = await run(`${P} return p.settings.colors['${B}/B1']`); return { ok: !l1.不对.length && !l2.不对.length && String(l2.正文).endsWith('p5.md') && c === 3, s: { l1, l2, c } }; });
  await T('丑3 删掉整个笔记本（正开着），点撤销：都回来', async () => { await run(`${P} await p.remove(${F(B)}, '笔记本'); return 1`); await sleep(1800); const l1 = await look2(); await click(`document.querySelector('.onl-undo')`); await sleep(3500); const l2 = await look2(); return { ok: !l1.不对.length && !l2.不对.length && String(l2.正文).endsWith('p5.md'), s: { l1, l2 } }; });

  // ── 寅：在左栏拖来拖去、改名的人 ──
  const sec = (n) => `[...document.querySelectorAll('.onl-sec')].filter((x) => x.offsetParent && x.textContent.trim() === ${J(n)})[0]`;
  await T('寅1 把分区 A4 拖到 A2 前面：左栏顺序变，正文不动', async () => { await open(A + '/A4/一.md'); await run(`${P} p.settings.collapsed['${A}'] = false; p.refresh(); return 1`); await sleep(600); const r = await drag(sec('A4'), sec('A2'), 'before'); await sleep(1500); const o = await run(`return [...document.querySelectorAll('.onl-sec')].filter((x) => x.offsetParent && /^A[0-9]$/.test(x.textContent.trim())).map((x) => x.textContent.trim())`), l = await look2(); return { ok: o.indexOf('A4') === o.indexOf('A2') - 1 && !l.不对.length && String(l.正文).endsWith('一.md'), s: { r, o, l } }; });
  await T('寅2 点分区 A4，按回车改名成"面试题"：正文、左栏跟着新名字', async () => { await click(sec('A4')); await sleep(1800); await enter(); await sleep(600); const m = await modalVal(); await clearInput(); await type('面试题'); await enter(); await sleep(2000); const l = await look2(); return { ok: m === 'A4' && !l.不对.length && String(l.左栏).endsWith('面试题'), s: { m, l } }; });
  await T('寅3 只改大小写：p1 → P1，改得成、文件还在', async () => { await run(`${P} p.rename(${F(A + '/A1/a甲/p1.md')}); return 1`); await sleep(600); await clearInput(); await type('P1'); await enter(); await sleep(1500); const w = await run(`return app.vault.getMarkdownFiles().filter((x) => x.basename.toLowerCase() === 'p1').map((x) => x.path)`); return { ok: w.length === 1 && w[0].endsWith('/P1.md'), s: w }; });
  await T('寅4 把文件夹 a乙 移到分区 A2：文件夹和页一起过去，A2 原来的页还在原处', async () => { const before = await run(`return app.vault.getMarkdownFiles().length`); await run(`${P} await p.openPage(${F(A + '/A1/a乙/p3.md')}); return 1`); await sleep(1500); const r = await run(`${P} const d = p.dropOnSection(${F(A + '/A2')}, { kind: 'sub', item: ${F(A + '/A1/a乙')} }, 'into'); await d.run(); return d.mark`); await sleep(3000); const s = await run(`return { 总数: app.vault.getMarkdownFiles().length, p3: app.vault.getMarkdownFiles().find((x) => x.basename === 'p3').path, A2里直接放着的: ${F(A + '/A2')}.children.filter((x) => x.extension).map((x) => x.name) }`), l = await look2(); return { ok: s.总数 === before && s.p3 === A + '/A2/a乙/p3.md' && s.A2里直接放着的.length > 0 && !l.不对.length, s: { r, before, s, l } }; });

  // ── 卯：看目录筛颜色、换着笔记看的人 ──
  await T('卯1 目录只看浅红，换到一篇没标过颜色的笔记：目录不是空的', async () => { await run(`${P} const f = await app.vault.create('${A}/面试题/有色.md', '#### =={浅红}会一点==\\n\\n#### 没标的\\n'); await p.openPage(f); await new Promise((r) => setTimeout(r, 1500)); await p.openOutlineSide('md'); await new Promise((r) => setTimeout(r, 1500)); return 1`); const dots = await click(`[...document.querySelectorAll('.fo-root .fo-markdot[data-c="浅红"]')].filter((x) => x.offsetParent)[0]`); await sleep(900); const items2 = () => run(`return [...document.querySelectorAll('.fo-root .fo-item')].filter((x) => x.offsetParent).map((x) => x.textContent.trim())`); const a1 = await items2(); await open((await find('长甲')).split(' , ')[0]); await sleep(1500); const a2 = await items2(); shot('目录-换到没标色的'); return { ok: dots && J(a1) === J(['会一点']) && a2.length > 0, s: { a1, a2: a2.length } }; });
  // ── 辰：便笺和专注一起用的人 ──
  const SW = (path) => `${P} const l = app.workspace.getLeavesOfType('markdown').find((x) => x.getContainer().win !== window && x.view.file && x.view.file.path === ${J(path)}); const w = l && l.getContainer().win;`;
  const P4 = await find('p4');
  await T('辰1 专注时开一张便笺：便笺是正常的便笺，主窗口还在专注', async () => { await open((await find('长乙'))); await cmd('onenote-layout:focus-mode'); await sleep(800); await run(`${P} await p.openDesktopCard(${F(P4)}, 300, 200); return 1`); await sleep(3200); const s = await vis(); const k = await run(`${SW(P4)} return w ? { 便笺: w.document.body.hasClass('onl-sticky'), 顶上空出: w.getComputedStyle(w.document.querySelector('.cm-content').closest('.workspace-split')).paddingTop, 细条看得见: !!w.document.querySelector('.onl-sticky-bar').offsetHeight, 有正文: [...w.document.querySelectorAll('.cm-content')].filter((x) => x.offsetHeight > 0 && x.offsetWidth > 0).length, 高: w.electronWindow.getBounds().height } : null`); return { ok: s.专注 && !s.左栏 && s.看着 !== null && k && k.便笺 && k.顶上空出 !== '44px' && k.有正文 > 0 && k.高 > 60, s: { s, k } }; });
  await T('辰2 便笺里打字，主窗口打开同一篇：内容一样，没丢字', async () => { await run(`${SW(P4)} l.view.editor.replaceRange('便笺里写的', { line: l.view.editor.lastLine(), ch: 0 }); return 1`); await cmd('onenote-layout:focus-mode'); await sleep(2500); await open(P4); const s = await run(`const l = app.plugins.plugins['onenote-layout'].mainLeaf(); return { 主窗口: l.view.file.basename, 有: l.view.editor.getValue().includes('便笺里写的') }`); await run(`app.workspace.getLeavesOfType('markdown').filter((x) => x.getContainer().win !== window).forEach((x) => x.detach()); return 1`); await sleep(1000); return { ok: s.主窗口 === 'p4' && s.有, s }; });

  // ── 巳：置顶、隐藏的人 ──
  await T('巳1 置顶一页，改名，再点置顶区里的它：打得开', async () => { const f = await find('长乙'); await run(`${P} const f = app.vault.getAbstractFileByPath('${f}'); p.setPinned('page', f, true); await new Promise((r) => setTimeout(r, 600)); await app.fileManager.renameFile(f, '${f}'.replace('长乙', '长乙新')); return 1`); await sleep(1500); await open(A + '/A1/a甲/' + (await run(`return app.vault.getMarkdownFiles().find((x) => x.parent.name === 'a甲').name`))); const ok = await click(`[...document.querySelectorAll('.onl-pins *')].filter((x) => x.offsetParent && !x.children.length && x.textContent.trim() === '长乙新')[0]`); await sleep(1800); const c = await cur(); return { ok: ok && String(c).endsWith('长乙新.md'), s: { ok, c, l: await look2() } }; });
  await T('巳2 隐藏正看着的分区：正文换到旁边的分区；再显示回来还在', async () => { await run(`${P} await p.hideItems('section', [${F(A + '/A2')}]); return 1`); await sleep(1800); const l = await look2(); await run(`${P} p.setHidden('section', ${F(A + '/A2')}, false); return 1`); await sleep(800); const back = await run(`return !!${sec('A2')}`); return { ok: !l.不对.length && !String(l.正文).includes('/A2/') && back, s: { l, back } }; });

  // ── 午：给各种段落标颜色的人 ──
  let mk = 0; const mark = async (text, sel, color) => run(`${P} const f = await app.vault.create('${A}/A2/午${++mk}.md', ${JSON.stringify(text)}); await p.openPage(f); await new Promise((r) => setTimeout(r, 1200)); const e = app.workspace.getMostRecentLeaf().view.editor; e.setSelection(${sel}); p.setMarkColor(e, ${JSON.stringify(color)}); return e.getValue()`);
  await T('午1 一次选中任务、编号、引用三行标色：记号都留在外面', async () => { const s = await mark('- [ ] 任务一\n1. 编号二\n> 引用三', `{ line: 0, ch: 0 }, { line: 2, ch: 5 }`, '浅红'); return { ok: s === '- [ ] =={浅红}任务一==\n1. =={浅红}编号二==\n> =={浅红}引用三==', s }; });
  await T('午2 选中的字里有加粗和链接：都还在', async () => { const s = await mark('看 **重点** 和 [[p4]] 这里', `{ line: 0, ch: 2 }, { line: 0, ch: 17 }`, '暗红'); return { ok: s === '看 =={暗红}**重点** 和 [[p4]]== 这里', s }; });
  await T('午3 同一段标黄 → 深红 → 橡皮：回到原样', async () => { const a1 = await mark('这一句话', `{ line: 0, ch: 0 }, { line: 0, ch: 4 }`, '黄'); const a2 = await run(`${P} ${V} e.setCursor(0, 4); p.setMarkColor(e, '深红'); return e.getValue()`), a3 = await run(`${P} ${V} p.setMarkColor(e, null); return e.getValue()`); return { ok: a1 === '==这一句话==' && a2 === '=={深红}这一句话==' && a3 === '这一句话', s: { a1, a2, a3 } }; });
  await T('午4 阅读模式里颜色照样有，不露出 {浅红}', async () => { await mark('#### 题目\n\n答案在这\n', `{ line: 2, ch: 0 }, { line: 2, ch: 4 }`, '浅红'); await run(`const v = app.workspace.getMostRecentLeaf().view; const st = v.getState(); st.mode = 'preview'; await v.setState(st, {}); return 1`); await sleep(1800); const s = await run(`const c = app.workspace.getMostRecentLeaf().view.containerEl.querySelector('.markdown-preview-view'); return { 有色: c.querySelectorAll('mark.onl-mark-浅红').length, 露出: c.innerText.includes('{') }`); await run(`const v = app.workspace.getMostRecentLeaf().view; const st = v.getState(); st.mode = 'source'; await v.setState(st, {}); return 1`); return { ok: s.有色 === 1 && !s.露出, s }; });
  log('网页报错：' + (errors.join(' | ') || '没有'));
  log(results.every(Boolean) ? '全部对' : '有不对的');
  fs.writeFileSync(`${out}/多人3-结果.txt`, lines.join('\n') + '\n');
  ws.close(); process.exit(0);
})();
