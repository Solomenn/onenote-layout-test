// 在 Mac 测试机上复现：从右栏点开另一篇 md，在正文中间点一下、打字，页面会不会跳到最后
// 用法：node jump_test.js 输出文件夹；库由 jump_test.sh 建；Obsidian 以 --remote-debugging-port=9222 启动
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
  const shot = (name) => execSync(`screencapture -x "${out}/跳动-${name}.png"`);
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
  await send('Page.bringToFront'); await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await run(`const w = window.electron.remote.getCurrentWindow(); w.show(); w.focus(); return 1`);
  log('页面可见：' + (await run(`return document.visibilityState + ' 有焦点 ' + document.hasFocus()`)));
  const state = () => run(`const v = app.workspace.getMostRecentLeaf().view; if (!v) return null; const e = v.editor; const sc = v.containerEl.querySelector('.cm-scroller');
    return { 文件: v.file.basename, 模式: v.getMode(), 光标行: e.getCursor().line, 共几行: e.lineCount(), 滚到: Math.round(sc.scrollTop), 最多滚到: sc.scrollHeight - sc.clientHeight, 焦点: document.activeElement && document.activeElement.className }`);
  const typeX = async () => { await send('Input.insertText', { text: 'X' }); await sleep(800); };
  const clickText = async (word) => {
    const r = await run(`const v = app.workspace.getMostRecentLeaf().view; const el = [...v.containerEl.querySelectorAll('.cm-line')].find((x) => x.textContent.includes(${JSON.stringify(word)})); if (!el) return null; el.scrollIntoView({ block: 'center' }); await new Promise((r) => setTimeout(r, 400)); const b = el.getBoundingClientRect(); return { x: b.left + 30, y: b.top + b.height / 2 }`);
    if (!r) return null; await press(r, 1); return r;
  };
  await run(`app.workspace.leftSplit.expand(); app.workspace.rightSplit.expand(); return 1`);
  // 情况 1：右栏单击另一篇（没看过），在正文中间点一下、打字
  await run(`${P} await p.openPage(${F(NB + '/第二章/甲文.md')}); return 1`); await sleep(1500);
  await press(await at(`[...document.querySelectorAll('.onl-page-item')].find((x) => x.textContent.includes('乙文'))`), 1); await sleep(1500);
  log('点开乙文后：' + JSON.stringify(await state()));
  await clickText('第 20 段'); log('点第 20 段后：' + JSON.stringify(await state())); shot('1-点击后');
  await typeX(); const s1 = await state(); log('打字后：' + JSON.stringify(s1)); shot('1-打字后');
  check('1. 点开没看过的一篇，点第 20 段打字：光标在第 20 段附近，没跳到最后', s1 && s1.光标行 < 30 && s1.滚到 < s1.最多滚到 - 50, s1);
  // 情况 2：看过的一篇（记过位置在第 40 段），点开后点它屏幕上的一段，打字
  await run(`${P} p.settings.readPos['${NB}/第二章/甲文.md'] = { scroll: 40, t: Date.now() }; return 1`);
  await press(await at(`[...document.querySelectorAll('.onl-page-item')].find((x) => x.textContent.includes('甲文'))`), 1); await sleep(1800);
  log('点开甲文后：' + JSON.stringify(await state()));
  const vis = await run(`const v = app.workspace.getMostRecentLeaf().view; const sc = v.containerEl.querySelector('.cm-scroller').getBoundingClientRect(); const el = [...v.containerEl.querySelectorAll('.cm-line')].find((x) => { const b = x.getBoundingClientRect(); return b.top > sc.top + 150 && x.textContent.includes('段'); }); return el ? el.textContent.slice(0, 12) : null`);
  log('屏幕上点的是：' + vis);
  const r2 = await run(`const v = app.workspace.getMostRecentLeaf().view; const sc = v.containerEl.querySelector('.cm-scroller').getBoundingClientRect(); const el = [...v.containerEl.querySelectorAll('.cm-line')].find((x) => { const b = x.getBoundingClientRect(); return b.top > sc.top + 150 && x.textContent.includes('段'); }); const b = el.getBoundingClientRect(); return { x: b.left + 30, y: b.top + b.height / 2 }`);
  const before2 = await state(); await press(r2, 1); log('点之后：' + JSON.stringify(await state())); shot('2-点击后');
  await typeX(); const s2 = await state(); log('打字后：' + JSON.stringify(s2)); shot('2-打字后');
  check('2. 点开看过的一篇：马上翻回上次的地方、光标也在那里；点屏幕上的一段打字，页面不跳', before2.滚到 > 500 && before2.光标行 >= 35 && s2 && Math.abs(s2.滚到 - before2.滚到) < 150 && s2.光标行 > 30, { 点之前: before2, 打字后: s2 });
  // 情况 3：新建一页，标题选中后按回车进正文、打字
  await run(`${P} await p.addPage(${F(NB + '/第二章')}); return 1`); await sleep(1800);
  log('新建页后：' + JSON.stringify(await state()) + ' 选中：' + (await run(`return window.getSelection().toString()`)));
  await key('Enter', 'Enter', 13); await sleep(600); await typeX(); log('新建页回车打字后：' + JSON.stringify(await state())); shot('3-新建页');
  log('网页报错：' + (errors.join(' | ') || '没有'));
  log(results.every(Boolean) ? '全部对' : '有不对的');
  fs.writeFileSync(`${out}/跳动-结果.txt`, lines.join('\n') + '\n');
  ws.close(); process.exit(0);
})();
