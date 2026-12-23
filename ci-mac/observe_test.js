// 在 Mac 测试机上走一遍"新建小节、点进空小节"：
//   分区"第一章"里散落着"第一页""第二页"两页（没有小节），右栏顺序手动排成 第二页、第一页
//   1. 新建小节"你" → 两页都搬进"你"，顺序不变，标签栏只有"你"，没有"总述"
//   2. 点"+"新建小节"项目" → 空的：选中"项目"，正文是空白页"「项目」里还没有页"
//   3. 点"你" → 空白页拿掉；4. 再点"项目" → 又是空白页；5. 点空白页上的"添加页" → 在"项目"里建一页并打开
// 用法：node observe_test.js 输出文件夹；Obsidian 以 --remote-debugging-port=9222 启动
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
  await run(`const w = window.electron.remote.getCurrentWindow(); w.setBounds({ x: 0, y: 40, width: 1200, height: 750 }); return 1`);
  log('Obsidian ' + (await run(`return electron.ipcRenderer.sendSync('version')`)) + '，插件 ' + (await run(`return app.plugins.manifests['onenote-layout'].version`)));
  const P = `const p = app.plugins.plugins['onenote-layout'];`;
  // 现在的样子：正文开着哪一页、选中哪个标签、有没有空白页（写的什么）、右栏列着哪些页、目录藏没藏
  const look = () => run(`const leaf = app.workspace.getMostRecentLeaf(); const el = leaf.view.containerEl;
    const cover = el.querySelector('.onl-blank-cover');
    return { 开着: leaf.view.file && leaf.view.file.path, 标签: [...el.querySelectorAll('.onl-tab[data-path]')].map((t) => t.textContent + (t.classList.contains('is-active') ? '(选中)' : '')),
      空白页: cover ? cover.querySelector('.onl-blank-text').textContent : null, 光标在正文里: el.contains(document.activeElement) && !!document.activeElement.closest('.cm-editor'),
      右栏: [...document.querySelectorAll('.onl-pages .onl-page-item')].map((x) => x.textContent.trim()) }`);
  const shot = (name) => execSync(`screencapture -x "${out}/删除-${name}.png"`);
  const results = [];
  const check = (name, ok, s) => { results.push(ok); log(`${ok ? '对' : '不对'}  ${name}：${JSON.stringify(s)}`); };

  const SEC = '笔记本/测试笔记本/第一章';
  const notices = () => run(`return [...document.querySelectorAll('.notice')].map((n) => n.textContent)`);
  const kids = (path) => run(`const f = app.vault.getAbstractFileByPath(${JSON.stringify(path)}); return f ? f.children.map((c) => c.name).sort() : null`);
  const undo = async () => { const ok = await click(`[...document.querySelectorAll('.notice .onl-undo')].pop()`); await sleep(3500); return ok; };
  // 分区"第一章"：小节"甲"有 第一页、第二页、第三页；小节"乙"有一页
  await run(`${P} await p.openPage(app.vault.getAbstractFileByPath('${SEC}/甲/第二页.md')); return 1`);
  await sleep(2500);
  // 甲里页的顺序手动排成 第三页、第二页、第一页；小节顺序 甲、乙 —— 看撤销后顺序还在不在
  await run(`${P} p.settings.sectionSort['${SEC}/甲'] = 'manual'; p.settings.pageOrder['${SEC}/甲'] = ['${SEC}/甲/第三页.md', '${SEC}/甲/第二页.md', '${SEC}/甲/第一页.md']; p.settings.order['${SEC}'] = ['${SEC}/甲', '${SEC}/乙']; await p.save(); return 1`);
  const order = () => run(`${P} const sec = app.vault.getAbstractFileByPath('${SEC}'); const j = app.vault.getAbstractFileByPath('${SEC}/甲'); return { 小节顺序: p.shownSubs(sec).map((x) => x.name), 甲的页顺序: j ? p.shownPages(j).map((x) => x.basename) : null, 选中的小节: p.settings.currentSub['${SEC}'] }`);
  log('开始的顺序：' + JSON.stringify(await order()));
  // 1. 删掉正开着的"第二页" → 开着"第三页"，提示里有"撤销"
  await run(`${P} await p.remove(app.vault.getAbstractFileByPath('${SEC}/甲/第二页.md'), '页'); return 1`);
  await sleep(1500);
  let s = await look(); let nt = await notices(); shot('1-删开着的页');
  check('1. 删掉正开着的页：换成右栏里它下面那一页（第一页），提示里有撤销', /甲\/第一页\.md$/.test(s.开着) && nt.some((x) => x.includes('已删除页"第二页"') && x.includes('撤销')) && JSON.stringify(await kids(SEC + '/甲')) === '["第一页.md","第三页.md"]', { ...s, 提示: nt });
  // 2. 点撤销 → 第二页回来并打开
  await undo();
  s = await look();
  let o = await order();
  check('2. 点撤销：第二页回到"甲"里原来的位置并重新打开', /甲\/第二页\.md$/.test(s.开着) && JSON.stringify(o.甲的页顺序) === '["第三页","第二页","第一页"]', { ...s, ...o });
  // 3. 开着"第一页"，删掉整个小节"甲" → 换到小节"乙"
  await run(`${P} await p.openPage(app.vault.getAbstractFileByPath('${SEC}/甲/第一页.md')); return 1`);
  await sleep(1500);
  await run(`${P} await p.remove(app.vault.getAbstractFileByPath('${SEC}/甲'), '小节'); return 1`);
  await sleep(2000);
  s = await look(); shot('3-删开着的小节');
  check('3. 删掉正开着的小节：换到旁边的小节"乙"', /乙\/乙的页\.md$/.test(s.开着) && JSON.stringify(s.标签) === '["乙(选中)"]', s);
  // 4. 撤销 → "甲"连同三页回来，开着第一页
  await undo();
  s = await look();
  o = await order();
  check('4. 撤销删小节：甲和三页回来、顺序不变，选中甲、重新打开第一页', /甲\/第一页\.md$/.test(s.开着) && JSON.stringify(s.标签) === '["甲(选中)","乙"]' && JSON.stringify(o.小节顺序) === '["甲","乙"]' && JSON.stringify(o.甲的页顺序) === '["第三页","第二页","第一页"]' && /甲$/.test(o.选中的小节), { ...s, ...o });
  // 5. 开着"乙的页"（乙里只有这一页），删掉它 → 正文是空白页"「乙」里还没有页"，不是 Obsidian 的空标签页
  await run(`${P} await p.openPage(app.vault.getAbstractFileByPath('${SEC}/乙/乙的页.md')); return 1`);
  await sleep(1500);
  await run(`${P} await p.remove(app.vault.getAbstractFileByPath('${SEC}/乙/乙的页.md'), '页'); return 1`);
  await sleep(2000);
  const cover = await run(`const c = document.querySelector('.onl-blank-cover .onl-blank-text'); return c && c.textContent`);
  shot('5-删掉小节里最后一页');
  check('5. 删掉小节里最后一页：正文是空白页', cover === '「乙」里还没有页', { 空白页: cover, 标签: (await look()).标签 });
  // 6. 10 秒没撤销 → .trash 里不留（设置是系统废纸篓）
  await sleep(10000);
  const left6 = await run(`const a = app.vault.adapter; return (await a.exists('.trash')) ? (await a.list('.trash')).files : []`);
  check('6. 10 秒没撤销：照设置挪进系统废纸篓，.trash 里不留', left6.length === 0, { '.trash 里': left6, 设置: await run(`return app.vault.getConfig('trashOption')`) });
  // 7. 把小节"甲"改名成"乙"（"乙"已经有了）
  await run(`${P} p.rename(app.vault.getAbstractFileByPath('${SEC}/甲')); return 1`);
  await sleep(800);
  await run(`const i = document.querySelector('.modal .onl-input'); i.value = '乙'; return 1`);
  await key('Enter', 'Enter', 13);
  await sleep(1200);
  const m7 = { 提示: await notices(), 改名框还在: await run(`const i = document.querySelector('.modal .onl-input'); return i ? i.value : null`), 分区里: await kids(SEC) };
  shot('7-改名重名');
  check('7. 改名成已有的名字：提示、改名框留着', m7.提示.some((x) => x.includes('这里已经有叫"乙"的小节了')) && m7.改名框还在 === '乙' && JSON.stringify(m7.分区里) === '["乙","甲"]', m7);
  log('网页报错：' + (errors.join(' | ') || '没有'));
  log(results.every(Boolean) ? '全部对' : '有不对的');
  fs.writeFileSync(`${out}/删除-结果.txt`, lines.join('\n') + '\n');
  ws.close(); process.exit(0);
})();
