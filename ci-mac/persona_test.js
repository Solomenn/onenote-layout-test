// 在 Mac 测试机上模拟几类人的操作（真鼠标、真键盘）：新建笔记的、收起笔记本的、用便笺的、标荧光笔的、跟着目录和链接跳着读的
// 用法：node persona_test.js 输出文件夹；库由 persona_test.sh 建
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
  const shot = (name) => execSync(`screencapture -x "${out}/多人-${name}.png"`);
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

  // ── 甲：不停新建笔记的人 ──
  await T('甲1 新标签页点"新建笔记"，慢慢打名字（跨过 1.5 秒那次搬家），回车，打正文', async () => {
    await open(A + '/A1/a甲/p1.md'); const ok = await newFromTab(); await sleep(500);
    await type('手写代码模型结构', 380); await enter(); await sleep(300); await type('正文第一句'); await sleep(3000);
    const where = await find('手写代码模型结构'), text = where && await read(where), l = await look2();
    return { ok: ok && where === A + '/A1/a甲/手写代码模型结构.md' && text === '正文第一句' && l.不对.length === 0, s: { where, text, l, 全部: await run(`return app.vault.getMarkdownFiles().map((x) => x.path).filter((x) => !x.includes('/') || x.includes('未命名') || x.includes('Untitled'))`) } };
  });
  await T('甲2 新建以后什么都没起名，连着新建三篇', async () => {
    await open(A + '/A1/a甲/p1.md'); const n0 = await run(`return app.vault.getMarkdownFiles().length`);
    for (let i = 0; i < 3; i++) { await cmd('file-explorer:new-file'); await sleep(350); } await sleep(4000);
    const s = await run(`return { 多了: app.vault.getMarkdownFiles().length - ${n0}, 最外层: app.vault.getMarkdownFiles().filter((x) => !x.path.includes('/')).map((x) => x.path), 在a甲: app.vault.getMarkdownFiles().filter((x) => x.parent.path === '${A}/A1/a甲').map((x) => x.basename) }`);
    return { ok: s.多了 === 3 && s.最外层.length === 0, s };
  });
  await T('甲3 点正文里还不存在的链接', async () => {
    await open(A + '/A1/a甲/p2.md'); const ok = await click(`[...document.querySelectorAll('.cm-hmd-internal-link .cm-underline, .cm-hmd-internal-link')].filter((x) => x.offsetParent && x.textContent.includes('还没有的页'))[0]`); await sleep(3500);
    const where = await find('还没有的页'), l = await look2();
    return { ok: ok && where === A + '/A1/a甲/还没有的页.md' && l.不对.length === 0, s: { where, l, p2: await read(A + '/A1/a甲/p2.md') } };
  });
  await T('甲4 点了空文件夹 a空（分区里别处有页）再新建：放在正看着的页旁边', async () => {
    await run(`${P} await p.openHolder(${F(A + '/A1/a空')}); return 1`); await sleep(1500); await newFromTab(); await sleep(400); await type('空小节里的'); await enter(); await sleep(3000);
    const where = await find('空小节里的'), l = await look2(); return { ok: where && where.startsWith(A + '/A1/') && !where.includes('a空') && l.不对.length === 0, s: { where, l } };
  });
  await T('甲5 两个标签页分别开着 A 本、B 本，切到 B 本那个标签页再新建', async () => {
    await open(A + '/A1/a甲/p1.md'); await run(`await app.workspace.getLeaf('tab').openFile(${F(B + '/B2/p6.md')}); return 1`); await sleep(1500);
    await newFromTab(); await sleep(400); await type('该在B本'); await enter(); await sleep(3000);
    const where = await find('该在B本'); return { ok: where === B + '/B2/该在B本.md', s: { where, l: await look2() } };
  });
  await T('甲6 "打开今天的日记"点两次：还是同一篇', async () => {
    await run(`await app.internalPlugins.getPluginById('daily-notes').enable(true); return 1`); await sleep(500);
    await cmd('daily-notes'); await sleep(3500); const a = await run(`return app.workspace.getActiveFile() && app.workspace.getActiveFile().path`); await cmd('daily-notes'); await sleep(3500);
    const all = await run(`const d = window.moment().format('YYYY-MM-DD'); return app.vault.getMarkdownFiles().filter((x) => x.basename.startsWith(d)).map((x) => x.path)`); return { ok: all.length === 1, s: { 第一次: a, all } };
  });

  // ── 乙：收起笔记本的人 ──
  await T('乙1 收起正开着的笔记本：正文还开着它；点别的再回来都一致', async () => {
    await open(B + '/B2/p6.md'); await run(`${P} await p.setStashed(${F(B)}, true); return 1`); await sleep(1200); const l1 = await look2(); await open(A + '/A1/a甲/p1.md'); const l2 = await look2();
    return { ok: !l1.不对.length && !l2.不对.length, s: { l1, l2 } };
  });
  await T('乙2 搜索打开收起的笔记本里的页（B1）：看得出现在在哪个分区', async () => {
    await open(B + '/B1/b甲/p5.md'); await sleep(800);
    const s = await run(`return { 看得见B1: [...document.querySelectorAll('.onl-sec')].filter((x) => x.offsetParent && x.textContent.trim() === 'B1').length, 收着那块: !document.querySelector('.onl-stash-list'), 图标亮: !!document.querySelector('.onl-stash-head.has-current') }`); return { ok: s.看得见B1 > 0 || s.图标亮, s };
  });
  await T('乙3 收起的笔记本改名：还在收起里', async () => {
    await run(`await app.fileManager.renameFile(${F(B)}, '笔记本/B改'); return 1`); await sleep(1500);
    const s = await run(`${P} const r = { 收起的: p.settings.stashed, 列表里: [...document.querySelectorAll('.onl-nb .onl-name')].map((x) => x.textContent) }; await app.fileManager.renameFile(${F('笔记本/B改')}, '${B}'); return r`); await sleep(1500); return { ok: s.收起的['笔记本/B改'] === true && !s.收起的[B], s };
  });
  await T('乙4 删掉收起的笔记本，再建一个同名的：新的在列表里，不会一出生就收着', async () => {
    await run(`await app.vault.createFolder('笔记本/C本'); await app.vault.createFolder('笔记本/C本/C1'); return 1`); await sleep(800);
    await run(`${P} await p.setStashed(${F('笔记本/C本')}, true); return 1`); await sleep(600); await run(`${P} await p.remove(${F('笔记本/C本')}, '笔记本'); return 1`); await sleep(1500); await run(`await app.vault.createFolder('笔记本/C本'); await app.vault.createFolder('笔记本/C本/C1'); return 1`); await sleep(1500);
    const s = await run(`${P} return { 还记着收起: !!p.settings.stashed['笔记本/C本'] }`); return { ok: !s.还记着收起, s };
  });

  // ── 丙：用便笺的人 ──
  const SW = (path) => `${P} const l = app.workspace.getLeavesOfType('markdown').find((x) => x.getContainer().win !== window && x.view.file && x.view.file.path === ${JSON.stringify(path)}); const w = l && l.getContainer().win; const B0 = () => w.electronWindow.getBounds();`;
  const p1 = A + '/A1/a甲/p1.md', p1n = A + '/A1/a甲/p1改名.md';
  await T('丙1 停靠着的便笺，笔记改名：还停靠、口上换成新名字，点开是原来的大小', async () => {
    await run(`${P} await p.openDesktopCard(${F(p1)}, 200, 200); return 1`); await sleep(3000); const b0 = await run(`${SW(p1)} const b = B0(); p.settings.stickyTops['${p1}'] = false; p.dockGo(w, 'tab'); return b`); await sleep(900);
    await run(`await app.fileManager.renameFile(${F(p1)}, '${p1n}'); return 1`); await sleep(3500);
    const s = await run(`${SW(p1n)} if (!w) return '便笺没了'; const r = { 收着: B0(), 口上: w.document.querySelector('.onl-dock-tab-name').textContent, 记着停靠: !!p.settings.stickyDock['${p1n}'], 旧的还在: !!p.settings.stickyDock['${p1}'], 不置顶还记着: p.settings.stickyTops['${p1n}'] === false };
      w.document.querySelector('.onl-dock-tab').dispatchEvent(new w.MouseEvent('mousedown', { bubbles: true })); w.dispatchEvent(new w.MouseEvent('mouseup')); await new Promise((r) => setTimeout(r, 400)); r.点开 = B0(); return r`);
    return { ok: s.记着停靠 && !s.旧的还在 && s.不置顶还记着 && s.口上 === 'p1改名' && s.点开.height === b0.height && s.点开.width === b0.width, s: { b0, s } };
  });
  await T('丙2 收着的停靠便笺关掉后，右键"在桌面便笺打开"：出来的是能看的便笺，不是只有一个口', async () => {
    await run(`${SW(p1n)} if (w) { p.dockGo(w, 'tab'); await new Promise((r) => setTimeout(r, 700)); w.electronWindow.close(); } return 1`); await sleep(1500);
    await run(`${P} await p.openDesktopCard(${F(p1n)}, 300, 300); return 1`); await sleep(3200); const s = await run(`${SW(p1n)} return w ? B0() : null`); return { ok: !!s && s.height > 60, s };
  });
  await T('丙3 便笺已经停靠收着，再右键"在桌面便笺打开"：拉下来', async () => {
    await run(`${SW(p1n)} if (w) p.dockGo(w, 'tab'); return 1`); await sleep(900); await run(`${P} await p.openDesktopCard(${F(p1n)}, 300, 300); return 1`); await sleep(500); const s = await run(`${SW(p1n)} return w ? B0() : null`); return { ok: !!s && s.height > 60, s };
  });
  await T('丙4 两张便笺都停靠：两个口不叠在一起', async () => {
    const p2 = A + '/A1/a甲/p2.md'; await run(`${SW(p1n)} if (w) p.dockGo(w, 'tab'); await p.openDesktopCard(${F(p2)}, 300, 300); return 1`); await sleep(3200);
    await run(`${SW(p1n)} const b = B0(); const l2 = app.workspace.getLeavesOfType('markdown').find((x) => x.getContainer().win !== window && x.view.file.path === '${p2}'); const w2 = l2.getContainer().win; w2.electronWindow.setPosition(b.x - 40, 200); await new Promise((r) => setTimeout(r, 300)); p.dockGo(w2, 'tab'); return 1`); await sleep(900);
    const s = await run(`return app.workspace.getLeavesOfType('markdown').filter((x) => x.getContainer().win !== window).map((x) => x.getContainer().win.electronWindow.getBounds())`);
    const [x, y] = s; return { ok: s.length === 2 && (x.x + x.width <= y.x || y.x + y.width <= x.x), s };
  });
  await T('丙5 删掉停靠着的笔记：便笺关掉，记录清掉', async () => {
    await run(`${P} await app.vault.trash(${F(p1n)}, false); return 1`); await sleep(1500); const s = await run(`${P} return { 窗口: app.workspace.getLeavesOfType('markdown').filter((x) => x.getContainer().win !== window).length, 停靠: Object.keys(p.settings.stickyDock), 置顶: Object.keys(p.settings.stickyTops) }`);
    await run(`app.workspace.getLeavesOfType('markdown').filter((x) => x.getContainer().win !== window).forEach((x) => x.detach()); return 1`); await sleep(800); return { ok: s.窗口 === 1 && !s.停靠.includes(p1n) && !s.置顶.includes(p1n), s };
  });

  // ── 丁：标荧光笔的人 ──
  let markNo = 0;
  const M = async (text, sel, color, whole) => run(`${P} const f = await app.vault.create('${A}/A2/标${++markNo}.md', ${JSON.stringify(text)}); await p.openPage(f); await new Promise((r) => setTimeout(r, 1300)); const e = app.workspace.getMostRecentLeaf().view.editor; e.setSelection(${sel}); p.setMarkColor(e, ${JSON.stringify(color)}, ${!!whole}); return e.getValue()`);
  const code = '前面\n\n```python\nif a == b and c == d:\n    pass\n```\n\n后面';
  await T('丁1 光标在代码 if a == b and c == d 中间按快捷键：代码不变', async () => { const s = await M(code, `{ line: 3, ch: 9 }`, '浅红'); return { ok: s === code, s }; });
  await T('丁2 选中代码块里的一行标色：代码不变', async () => { const s = await M(code, `{ line: 3, ch: 0 }, { line: 3, ch: 21 }`, '深红'); return { ok: s === code, s }; });
  await T('丁3 选中的话里有行内代码 `a == b`：里面的 == 还在', async () => { const s = await M('判断 `a == b` 的时候', `{ line: 0, ch: 0 }, { line: 0, ch: 15 }`, '浅红'); return { ok: s === '=={浅红}判断 `a == b` 的时候==', s }; });
  await T('丁4 正文里有一个落单的 ==（a == b），后面另有一段划线：光标在划线里换色只动划线', async () => { const s = await M('如果 a == b 就停\n重点 =={暗红}记住这个== 完', `{ line: 1, ch: 13 }`, '浅红'); return { ok: s === '如果 a == b 就停\n重点 =={浅红}记住这个== 完', s }; });
  await T('丁5 代码块里的 == 不画成荧光笔', async () => { await M(code, `{ line: 0, ch: 0 }`, null); const s = await run(`return [...document.querySelectorAll('.cm-line .onl-hlw')].filter((x) => x.offsetParent).map((x) => x.textContent)`); return { ok: s.length === 0, s }; });
  await T('丁6 只选中一段划线里的两个字换色：别的字颜色不丢、没有落单的 ==', async () => { const s = await M('=={暗红}一二三四五六==', `{ line: 0, ch: 8 }, { line: 0, ch: 10 }`, '浅红'); return { ok: s === '=={暗红}一二===={浅红}三四===={暗红}五六==' || s === '=={浅红}一二三四五六==', s }; });

  await T('丁7 选中的字一头在划线外、一头在划线里：整段一起换色，不留半截 ==', async () => { const s = await M('前面 =={暗红}一二三== 后面', `{ line: 0, ch: 0 }, { line: 0, ch: 11 }`, '浅红'); return { ok: s === '=={浅红}前面 一二三== 后面', s }; });
  await T('丁8 选中正文里的 a == b 标色再擦掉：回到原来的字', async () => { const s = await M('如果 a == b 就停', `{ line: 0, ch: 0 }, { line: 0, ch: 12 }`, '浅红'); const z = await run(`${P} const e = app.workspace.getMostRecentLeaf().view.editor; e.setCursor(0, 9); p.setMarkColor(e, null); return e.getValue()`); return { ok: z === '如果 a == b 就停', s: { s, z } }; });

  // ── 戊：跟着目录、链接跳着读的人 ──
  const top = () => run(`${V} return { 文件: v.file.basename, 滚到: Math.round(cm.scrollDOM.scrollTop), 光标行: e.getCursor().line }`);
  const cur2 = () => run(`const e = [...document.querySelectorAll('.fo-root .fo-item.is-current')].find((x) => x.offsetParent); return e && e.textContent.trim()`);
  await T('戊1 长笔记末尾点链接去另一篇长笔记：新笔记停在开头', async () => {
    await open(A + '/A2/长甲.md'); await run(`${V} e.setCursor(e.lastLine(), 0); cm.scrollDOM.scrollTop = 1e7; return 1`); await sleep(1200); await run(`${V} cm.scrollDOM.scrollTop = 1e7; return 1`); await sleep(500);
    const ok = await click(`[...document.querySelectorAll('.cm-hmd-internal-link .cm-underline, .cm-hmd-internal-link')].filter((x) => x.offsetParent && x.textContent.includes('长乙'))[0]`); await sleep(2500); const s = await top(); return { ok: ok && s.文件 === '长乙' && s.滚到 < 60, s };
  });
  await run(`${P} await p.openOutlineSide('md'); return 1`); await sleep(2000);
  await T('戊2 点目录跳到最后一题：目录一直亮着它，过一会儿动一下也不变回去', async () => {
    await open(A + '/A2/长乙.md'); await run(`${V} e.setCursor(e.lastLine() - 8, 0); cm.scrollDOM.scrollTop = 1e7; return 1`); await sleep(2000); const items = `[...document.querySelectorAll('.fo-root .fo-item')].filter((x) => x.offsetParent)`;
    await run(`${items}.find((x) => x.textContent.trim() === '长乙第 40 题').scrollIntoView(); return 1`); await sleep(500);
    const hit = await run(`const x = ${items}.find((x) => x.textContent.trim() === '长乙第 40 题'); const b = x.getBoundingClientRect(); const h = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); const sb = document.querySelector('.status-bar').getBoundingClientRect(); return { 项: [b.left, b.top, b.right, b.bottom].map(Math.round), 点到: h && h.className, 是它: x.contains(h), 状态栏: [sb.left, sb.top, sb.right, sb.bottom].map(Math.round), 窗口高: innerHeight, 几项: ${items}.length }`); log('目录最后一项：' + JSON.stringify(hit));
    await click(`${items}.find((x) => x.textContent.trim() === '长乙第 40 题')`); await sleep(2300); const a = await cur2(); await run(`${V} cm.scrollDOM.scrollTop -= 4; return 1`); await sleep(700); const b = await cur2(); return { ok: a === '长乙第 40 题' && b === a, s: { a, b, t: await top() } };
  });
  await T('戊3 点目录跳回第 2 题，再点正文：不跳走，目录跟着', async () => {
    const items = `[...document.querySelectorAll('.fo-root .fo-item')].filter((x) => x.offsetParent)`; await run(`${items}.find((x) => x.textContent.trim() === '长乙第 2 题').scrollIntoView(); return 1`); await sleep(500); await click(`${items}.find((x) => x.textContent.trim() === '长乙第 2 题')`); await sleep(2300); const a = await top(); const c = await cur2();
    await click(`[...document.querySelectorAll('.cm-line')].filter((x) => x.offsetParent && x.textContent.startsWith('长乙答 2-1'))[0]`); await sleep(2000); const b = await top(); return { ok: Math.abs(a.滚到 - b.滚到) < 60 && c === '长乙第 2 题' && (await cur2()) === '长乙第 2 题', s: { a, b, c } };
  });
  log('网页报错：' + (errors.join(' | ') || '没有'));
  log(results.every(Boolean) ? '全部对' : '有不对的');
  fs.writeFileSync(`${out}/多人-结果.txt`, lines.join('\n') + '\n');
  ws.close(); process.exit(0);
})();
