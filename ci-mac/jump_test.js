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
  // 情况 1：右栏单击另一篇（没看过），在正文中间点一下、打字
  await run(`${P} await p.openPage(${F(NB + '/第二章/甲文.md')}); return 1`); await sleep(1500);
  await press(await at(`[...document.querySelectorAll('.onl-page-item')].find((x) => x.textContent.includes('乙文'))`), 1); await sleep(1500);
  log('点开乙文后：' + JSON.stringify(await state()));
  await press(await lineAt(6), 1); log('点第 6 行后：' + JSON.stringify(await state())); shot('1-点击后');
  await typeX(); const s1 = await state(); log('打字后：' + JSON.stringify(s1)); shot('1-打字后');
  check('1. 点开没看过的一篇，点第 6 行打字：光标在第 6 行，页面还在开头', s1 && s1.光标行 === 6 && s1.屏幕最上面是第几行 < 5, s1);
  // 情况 2：看过的一篇（记过位置在第 40 段），点开后点它屏幕上的一段，打字
  await run(`${P} p.settings.readPos['${NB}/第二章/甲文.md'] = { scroll: 40, t: Date.now() }; return 1`);
  await press(await at(`[...document.querySelectorAll('.onl-page-item')].find((x) => x.textContent.includes('甲文'))`), 1); await sleep(1800);
  log('点开甲文后：' + JSON.stringify(await state()));
  const before2 = await state(); const r2 = await lineAt(before2.屏幕最上面是第几行 + 6);
 await press(r2, 1); log('点之后：' + JSON.stringify(await state())); shot('2-点击后');
  await typeX(); const s2 = await state(); log('打字后：' + JSON.stringify(s2)); shot('2-打字后');
  check('2. 点开看过的一篇：马上翻回第 40 行、光标也在那里；点屏幕上的一行打字，页面不跳', before2.屏幕最上面是第几行 >= 38 && before2.光标行 >= 38 && s2 && Math.abs(s2.屏幕最上面是第几行 - before2.屏幕最上面是第几行) <= 2 && Math.abs(s2.光标行 - (before2.屏幕最上面是第几行 + 6)) <= 1, { 点之前: before2, 打字后: s2 });
  // 情况 4：每一帧记一下屏幕最上面是第几行：从右栏点开看过的"乙文"（记过第 40 行）后 1.2 秒里，有没有先显示开头再跳
  await run(`${P} p.settings.readPos['${NB}/第二章/乙文.md'] = { scroll: 40, t: Date.now() }; window.__frames = []; const t0 = performance.now();
    const tick = () => { try { const v = app.workspace.getMostRecentLeaf().view; const cm = v.editor && v.editor.cm; if (cm) { const top = cm.lineBlockAtHeight(cm.scrollDOM.getBoundingClientRect().top - cm.documentTop); window.__frames.push([Math.round(performance.now() - t0), v.file.basename, cm.state.doc.lineAt(top.from).number - 1, v.editor.getCursor().line]); } } catch (e) {} if (performance.now() - t0 < 2500) requestAnimationFrame(tick); };
    requestAnimationFrame(tick); return 1`);
  await press(await at(`[...document.querySelectorAll('.onl-page-item')].find((x) => x.textContent.includes('乙文'))`), 1); await sleep(2700);
  const fr = await run(`return window.__frames`);
  // 只看换成乙文以后的帧：[毫秒, 文件, 屏幕最上面第几行, 光标行]
  const after = fr.filter((x) => x[1] === '乙文');
  log('换成乙文以后每一帧（毫秒, 屏幕最上面第几行, 光标行）：' + after.map((x) => x[0] + ',' + x[2] + ',' + x[3]).join(' | '));
  check('4. 点开看过的一篇：换成它以后，没有一帧先显示开头', after.length > 0 && after.every((x) => x[2] >= 35), { 帧数: after.length, 先显示开头的帧: after.filter((x) => x[2] < 35).length });
  // 情况 5：点开看过的"甲文"（记过第 40 行），0.3 秒时就点正文（屏幕上看到的那几行里往下第 3 行）→ 0.7 秒那次不能再把你拽走，也不能拉出选区
  await run(`${P} p.settings.readPos['${NB}/第二章/甲文.md'] = { scroll: 40, t: Date.now() }; return 1`);
  await run(`window.__frames = []; const t0 = performance.now(); window.__t0 = Date.now();
    const tick = () => { try { const v = app.workspace.getMostRecentLeaf().view; const cm = v.editor && v.editor.cm; if (cm) { const top = cm.lineBlockAtHeight(cm.scrollDOM.getBoundingClientRect().top - cm.documentTop); window.__frames.push([Math.round(performance.now() - t0), v.file.basename, cm.state.doc.lineAt(top.from).number - 1, v.editor.getCursor().line]); } } catch (e) {} if (performance.now() - t0 < 2200) requestAnimationFrame(tick); };
    requestAnimationFrame(tick); return 1`);
  await press(await at(`[...document.querySelectorAll('.onl-page-item')].find((x) => x.textContent.includes('甲文'))`), 1); await sleep(300);
  const top5 = (await state()).屏幕最上面是第几行; await press(await lineAt(top5 + 3), 1); await sleep(1500);
  const s5 = await state(); const sel5 = await run(`${V} return v.editor.getSelection().length`);
  log('情况 5 每一帧（毫秒, 文件, 屏幕最上面第几行, 光标行）：' + (await run(`return window.__frames`)).map((x) => x.join(',')).join(' | '));
  log('情况 5 记下的时间（相对点开）：' + JSON.stringify(await run(`${V} return { 动过: (v._onlTouchedAt || 0) - window.__t0, 打开: (v._onlOpenedAt || 0) - window.__t0, 跳过: (v._onlJumpAt || 0) - window.__t0 }`)));
  check('5. 打开后 0.3 秒就点正文：1.5 秒后光标还在点的那一行，没有选区', Math.abs(s5.光标行 - (top5 + 3)) <= 1 && sel5 === 0, { 点的是第几行: top5 + 3, 之后: s5, 选中几个字: sel5 });
  // 情况 3：新建一页，标题选中后按回车进正文、打字
  await run(`${P} await p.addPage(${F(NB + '/第二章')}); return 1`); await sleep(1800);
  log('新建页后：' + JSON.stringify(await state()) + ' 选中：' + (await run(`return window.getSelection().toString()`)));
  await key('Enter', 'Enter', 13); await sleep(600); await typeX(); log('新建页回车打字后：' + JSON.stringify(await state())); shot('3-新建页');
  log('网页报错：' + (errors.join(' | ') || '没有'));
  log(results.every(Boolean) ? '全部对' : '有不对的');
  fs.writeFileSync(`${out}/跳动-结果.txt`, lines.join('\n') + '\n');
  ws.close(); process.exit(0);
})();
