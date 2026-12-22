// 在 Mac 测试机上试三件事：右键菜单变短了没有、笔记本收叠栏、关掉的文件列表/搜索/书签重启后还关着
// 用法：node ui3_test.js 输出文件夹 第几次（1：右键、收叠栏、关掉搜索；2：重启后看搜索还关着没有）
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
      空白页: cover ? cover.querySelector('.onl-blank-text').textContent : null, 光标在正文里: el.contains(document.activeElement) && !!document.activeElement.closest('.cm-editor'),
      右栏: [...document.querySelectorAll('.onl-pages .onl-page-item')].map((x) => x.textContent.trim()) }`);
  const shot = (name) => execSync(`screencapture -x "${out}/三项-${name}.png"`);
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
  const phase = process.argv[3] || '1';
  const sideTabs = () => run(`return ['file-explorer', 'search', 'bookmarks'].filter((t) => app.workspace.getLeavesOfType(t).length)`);
  if (phase === '2') {
    await sleep(4000);
    const now = await sideTabs();
    log('重启后左栏开着的 Obsidian 自带标签：' + JSON.stringify(now) + '，插件记着关掉的：' + JSON.stringify(await run(`return app.plugins.plugins['onenote-layout'].settings.closedSideTabs`)));
    check('3b. 重启后：搜索还关着，文件列表、书签照常', !now.includes('search') && now.includes('file-explorer'), now);
    shot('3-重启后');
  } else {
    await run(`app.workspace.leftSplit.expand(); app.workspace.rightSplit.expand(); return 1`);
    // 1. 右键右栏的一页，读菜单
    await run(`${P} await p.openPage(${F(NB + '/第一章/甲/甲的页.md')}); return 1`); await sleep(1500);
    const r1 = await at(`[...document.querySelectorAll('.onl-page-item')].find((x) => x.textContent.includes('甲的页'))`);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r1.x, y: r1.y });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: r1.x, y: r1.y, button: 'right', buttons: 2, clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: r1.x, y: r1.y, button: 'right', buttons: 0, clickCount: 1 });
    await sleep(800);
    const items = await run(`return [...document.querySelectorAll('.menu .menu-item')].map((x) => x.textContent.trim() + (x.classList.contains('is-disabled') ? '(灰)' : ''))`);
    log('右键页的菜单：' + JSON.stringify(items));
    shot('1-右键页');
    const moreR = await at(`[...document.querySelectorAll('.menu .menu-item')].find((x) => x.textContent.trim() === '更多')`);
    if (moreR) { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: moreR.x - 20, y: moreR.y }); await sleep(300); await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: moreR.x, y: moreR.y }); await sleep(1500); if ((await run(`return document.querySelectorAll('.menu').length`)) < 2) await press(moreR, 1); await sleep(900); }
    const sub = await run(`const ms = [...document.querySelectorAll('.menu')]; return ms.length > 1 ? [...ms[ms.length - 1].querySelectorAll('.menu-item')].map((x) => x.textContent.trim()) : []`);
    log('"更多"里：' + JSON.stringify(sub));
    shot('1-更多');
    check('1. 右键页：没有灰色项，有"更多"，导出、复制链接在"更多"里', !items.some((x) => x.endsWith('(灰)')) && items.includes('更多') && sub.includes('复制页面链接') && !items.includes('复制页面链接'), { 外面几项: items.length, 更多里几项: sub.length });
    await key('Escape', 'Escape', 27); await sleep(300); await key('Escape', 'Escape', 27);
    // 2. 收叠栏：右键笔记本"乙本" → 收进收叠栏；再点收叠栏里的图标放回
    const nbRow = await at(`[...document.querySelectorAll('.onl-nb')].find((x) => x.textContent.trim() === '乙本')`);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: nbRow.x, y: nbRow.y });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: nbRow.x, y: nbRow.y, button: 'right', buttons: 2, clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: nbRow.x, y: nbRow.y, button: 'right', buttons: 0, clickCount: 1 });
    await sleep(800);
    const nbItems = await run(`return [...document.querySelectorAll('.menu .menu-item')].map((x) => x.textContent.trim())`);
    log('右键笔记本的菜单：' + JSON.stringify(nbItems));
    shot('2-右键笔记本');
    await press(await at(`[...document.querySelectorAll('.menu .menu-item')].find((x) => x.textContent.trim() === '收起')`), 1);
    await sleep(1200);
    const s2 = await run(`return { 列表里有乙本: [...document.querySelectorAll('.onl-nb')].some((x) => x.textContent.trim() === '乙本'), 小标题: (document.querySelector('.onl-stash-head') || {}).textContent, 折着: !document.querySelector('.onl-stash-list'),
      离底: (() => { const h = document.querySelector('.onl-stash-head'), c = h && h.closest('.view-content'); return h && c ? Math.round(c.getBoundingClientRect().bottom - h.getBoundingClientRect().bottom) : null; })() }`);
    shot('2-收起');
    check('2a. 收起：列表里没了"乙本"，这一栏最底下一个收纳盒图标加"1"，默认折着', !s2.列表里有乙本 && s2.小标题 === '1' && s2.折着 && s2.离底 != null && s2.离底 < 20, s2);
    await press(await at(`document.querySelector('.onl-stash-head')`), 1);
    await sleep(800);
    const s2b = await run(`return [...document.querySelectorAll('.onl-stash-list .onl-nb .onl-name')].map((x) => x.textContent.trim())`);
    shot('2-已收起展开');
    check('2a2. 点"已收起"：展开，下面是"乙本"那一行（和列表里的笔记本一样）', JSON.stringify(s2b) === '["乙本"]', s2b);
    // 点"乙本"那一行 → 展开它的分区；点分区"乙一" → 打开；乙本还在"已收起"里，不回到列表
    await press(await at(`document.querySelector('.onl-stash-list .onl-nb')`), 1);
    await sleep(800);
    await press(await at(`[...document.querySelectorAll('.onl-stash-list .onl-name')].find((x) => x.textContent.trim() === '乙一')`), 1);
    await sleep(1500);
    const s3 = await run(`${P} return { 列表里有乙本: [...document.querySelectorAll('.onl-nb')].filter((x) => !x.closest('.onl-stash')).some((x) => x.textContent.trim() === '乙本'), 还在已收起里: [...document.querySelectorAll('.onl-stash-list .onl-nb .onl-name')].map((x) => x.textContent.trim()), 当前分区: p.settings.currentSection }`);
    shot('2-打开收起的笔记本');
    check('2b. 在"已收起"里打开乙本的分区乙一：打开了，乙本还留在"已收起"里', !s3.列表里有乙本 && JSON.stringify(s3.还在已收起里) === '["乙本"]' && s3.当前分区 === '笔记本/乙本/乙一', s3);
    // 右键乙本 → "放回列表" → 回到列表，"已收起"没了
    const nbr = await at(`document.querySelector('.onl-stash-list .onl-nb')`);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: nbr.x, y: nbr.y, button: 'right', buttons: 2, clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: nbr.x, y: nbr.y, button: 'right', buttons: 0, clickCount: 1 });
    await sleep(800);
    await press(await at(`[...document.querySelectorAll('.menu .menu-item')].find((x) => x.textContent.trim() === '放回列表')`), 1);
    await sleep(1200);
    const s4 = await run(`return { 列表里有乙本: [...document.querySelectorAll('.onl-nb')].some((x) => x.textContent.trim() === '乙本'), 已收起: !!document.querySelector('.onl-stash') }`);
    check('2c. 右键乙本选"放回列表"：回到列表，"已收起"没了', s4.列表里有乙本 && !s4.已收起, s4);
    // 4. 右栏的一页拖到窗口外面松手 → 开出一张便笺（单独的小窗口）
    const drag = await run(`const row = document.querySelector('.onl-page-item'); if (!row) return '没有页';
      const pops = () => app.workspace.getLeavesOfType('markdown').filter((l) => l.getContainer().win !== window).length;
      const before = pops(); const dt = new DataTransfer();
      row.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
      // 照 Mac 的样子：dragend 自己带的位置是 0, 0，dropEffect 被别的程序说成 move；鼠标真实位置在窗口左边 300 点
      const p = app.plugins.plugins['onenote-layout']; const b = electronWindow.getBounds(); const real = p.cursorPoint;
      p.cursorPoint = () => ({ x: Math.max(0, b.x - 300), y: b.y + 200 });
      if (b.x < 320) p.cursorPoint = () => ({ x: b.x + b.width + 200, y: b.y + 200 });
      dt.dropEffect = 'move';
      row.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt, screenX: 0, screenY: 0 }));
      p.cursorPoint = real;
      await new Promise((r) => setTimeout(r, 2500));
      return { 页: row.textContent.trim(), 能拖: row.draggable, 拖之前便笺: before, 拖之后便笺: pops() }`);
    check('4. 右栏的页拖到窗口外面松手：开出一张便笺', drag && drag.能拖 && drag.拖之后便笺 === drag.拖之前便笺 + 1, drag);
    // 5. 右键右栏的一页 → "在桌面便笺打开" → 开出一张便笺
    const pops0 = await run(`return app.workspace.getLeavesOfType('markdown').filter((l) => l.getContainer().win !== window).length`);
    const pr = await at(`[...document.querySelectorAll('.onl-page-item')].pop()`);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pr.x, y: pr.y, button: 'right', buttons: 2, clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pr.x, y: pr.y, button: 'right', buttons: 0, clickCount: 1 });
    await sleep(800);
    await press(await at(`[...document.querySelectorAll('.menu .menu-item')].find((x) => x.textContent.trim() === '在桌面便笺打开')`), 1);
    await sleep(2500);
    const pops1 = await run(`return app.workspace.getLeavesOfType('markdown').filter((l) => l.getContainer().win !== window).length`);
    check('5. 右键页选"在桌面便笺打开"：开出一张便笺', pops1 === pops0 + 1, { 之前: pops0, 之后: pops1 });
    // 3. 关掉 Obsidian 自带的"搜索"标签
    log('开始时左栏开着的 Obsidian 自带标签：' + JSON.stringify(await sideTabs()));
    await run(`app.workspace.getLeavesOfType('search').forEach((l) => l.detach()); return 1`); await sleep(1500);
    const cl = await run(`return app.plugins.plugins['onenote-layout'].settings.closedSideTabs`);
    check('3a. 关掉搜索：插件记下了', JSON.stringify(cl) === '["search"]', cl);
    await sleep(1500);
  }
  log('网页报错：' + (errors.join(' | ') || '没有'));
  log(results.every(Boolean) ? '全部对' : '有不对的');
  fs.appendFileSync(`${out}/三项-结果.txt`, lines.join('\n') + '\n');
  ws.close(); process.exit(0);
})();
