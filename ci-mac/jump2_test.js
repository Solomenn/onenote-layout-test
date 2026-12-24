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
      空白页: cover ? '「' + cover.dataset.path.split('/').pop() + '」里还没有页' : null, 光标在正文里: el.contains(document.activeElement) && !!document.activeElement.closest('.cm-editor'),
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
  const V = `const v = app.workspace.getMostRecentLeaf().view; const cm = v.editor.cm;`;
  // 现在的样子：正文开着哪篇、光标在第几行、屏幕最上面是第几行、焦点在哪
  const state = () => run(`${V} const top = cm.lineBlockAtHeight(cm.scrollDOM.getBoundingClientRect().top - cm.documentTop);
    return { 文件: v.file.basename, 光标行: v.editor.getCursor().line, 屏幕最上面是第几行: cm.state.doc.lineAt(top.from).number - 1, 滚到: Math.round(cm.scrollDOM.scrollTop), 焦点: document.activeElement && document.activeElement.className, 新写法可用: !!cm.constructor.scrollIntoView }`);
  const typeX = async () => { await send('Input.insertText', { text: 'X' }); await sleep(800); };
  // 点屏幕上正文里的第 line 行（这一行要在屏幕上）
  const lineAt = (line) => run(`${V} const pos = v.editor.posToOffset({ line: ${line}, ch: 2 }); const c = cm.coordsAtPos(pos); return c ? { x: c.left + 2, y: (c.top + c.bottom) / 2 } : null`);
  await run(`app.workspace.leftSplit.expand(); app.workspace.rightSplit.expand(); return 1`);
  const Q = NB + '/第二章/QA长文.md';
  // 每一帧记：[毫秒, 文件, 滚到哪(像素), 光标行, 文档总高]
  const startFrames = () => run(`window.__frames = []; const t0 = performance.now();
    const tick = () => { try { const v = app.workspace.getMostRecentLeaf().view; const cm = v.editor && v.editor.cm; if (cm) window.__frames.push([Math.round(performance.now() - t0), v.file && v.file.basename, Math.round(cm.scrollDOM.scrollTop), v.editor.getCursor().line, Math.round(cm.contentHeight)]); } catch (e) {} if (performance.now() - t0 < 6000) requestAnimationFrame(tick); };
    requestAnimationFrame(tick); return 1`);
  const frames = async () => (await run(`return window.__frames`)).filter((x) => x[1] === 'QA长文');
  // 屏幕上第 k 个看得见的正文行（"答…"开头的），返回这一行的行号和中心点
  const visAnswer = (k) => run(`${V} const r = cm.scrollDOM.getBoundingClientRect(); const ls = [...cm.contentDOM.querySelectorAll('.cm-line')].filter((l) => { const b = l.getBoundingClientRect(); return b.top > r.top + 40 && b.bottom < r.bottom - 40 && l.textContent.startsWith('答'); });
    const l = ls[${k}] || ls[0]; if (!l) return null; const b = l.getBoundingClientRect(); return { 行: cm.state.doc.lineAt(cm.posAtDOM(l)).number - 1, x: b.left + 30, y: (b.top + b.bottom) / 2, 字: l.textContent.slice(0, 8) }`);
  // 点完以后 3 秒：被点的那一行还在不在原来的屏幕位置
  const whereNow = (line) => run(`${V} const c = cm.coordsAtPos(v.editor.posToOffset({ line: ${line}, ch: 0 })); return c ? Math.round((c.top + c.bottom) / 2) : null`);
  const scenario = async (name, setup, delay) => {
    await run(`${P} await p.openPage(${F(NB + '/第二章/甲文.md')}); return 1`); await sleep(1500);
    await run(`${P} ${setup} return 1`);
    await startFrames();
    const it = await at(`[...document.querySelectorAll('.onl-page-item')].find((x) => x.textContent.includes('QA长文'))`);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: it.x, y: it.y });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: it.x, y: it.y, button: 'left', buttons: 1, clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: it.x, y: it.y, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(400 + delay);
    const t = await visAnswer(2);
    if (!t) { check(name, false, '屏幕上找不到答案行'); return; }
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: t.x, y: t.y });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: t.x, y: t.y, button: 'left', buttons: 1, clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: t.x, y: t.y, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(3000);
    const s = await state(); const y2 = await whereNow(t.行); const fr = await frames();
    log(name + ' 每一帧（毫秒, 滚到, 光标行, 总高）：' + fr.map((x) => x[0] + ',' + x[2] + ',' + x[3] + ',' + x[4]).join(' | '));
    shot(name.slice(0, 2));
    check(name, s.光标行 === t.行 && y2 != null && Math.abs(y2 - t.y) < 30, { 点的是: t, 点完3秒后光标行: s.光标行, 那一行现在在屏幕的y: y2, 之后: s });
  };
  await scenario('A. 点开没看过的 QA长文，0.4 秒时点屏幕上的一行', `delete p.settings.readPos['${Q}'];`, 0);
  await scenario('B. 点开看过的 QA长文（记过第 300 行），0.4 秒时点屏幕上的一行', `p.settings.readPos['${Q}'] = { scroll: 300, t: Date.now() };`, 0);
  await scenario('C. 点开看过的 QA长文（记过第 300 行），等 3 秒再点', `p.settings.readPos['${Q}'] = { scroll: 300, t: Date.now() };`, 3000);
  // D. 故意制造跳动：点正文 0.15 秒后，有东西把页面拽到第 300 行（模拟你那边不知道是什么原因的跳动）→ 插件要把被点的那一行拉回原处
  await run(`document.addEventListener('mousedown', function f(e) { if (!e.target.closest || !e.target.closest('.cm-content')) return; document.removeEventListener('mousedown', f, true);
    setTimeout(() => { const v = app.workspace.getMostRecentLeaf().view; const cm = v.editor.cm; cm.dispatch({ effects: cm.constructor.scrollIntoView(v.editor.posToOffset({ line: 300, ch: 0 }), { y: 'start' }) }); }, 150); }, true); return 1`);
  await scenario('D. 点正文 0.15 秒后页面被拽到第 300 行：被点的那一行回到原处', `delete p.settings.readPos['${Q}'];`, 1500);
  log('网页报错：' + (errors.join(' | ') || '没有'));
  log(results.every(Boolean) ? '全部对' : '有不对的');
  fs.writeFileSync(`${out}/跳动2-结果.txt`, lines.join('\n') + '\n');
  ws.close(); process.exit(0);
})();
