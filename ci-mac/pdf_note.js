// PDF 新阅读器里的注释：Obsidian 以 --remote-debugging-port=9222 启动，本脚本通过 Chrome 调试协议操作它
// 用法：node pdf_note.js 输出文件夹 测试库路径 一张 PNG 图片的路径（贴图片用）
const { execSync } = require('child_process');
const fs = require('fs');
const WebSocket = require('ws');
const [out, vault, png] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const ok = (cond, what, detail) => { results.push(`${cond ? '通过' : '没通过'} ${what}${detail !== undefined ? '：' + detail : ''}`); console.log(results[results.length - 1]); };

(async () => {
  const pages = await (await fetch('http://127.0.0.1:9222/json')).json();
  const page = pages.find((p) => p.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => ws.on('open', r));
  let n = 0; const wait = {}; const errors = [];
  ws.on('message', (m) => {
    const d = JSON.parse(m);
    if (d.id && wait[d.id]) { wait[d.id](d); delete wait[d.id]; }
    if (d.method === 'Runtime.exceptionThrown') errors.push(JSON.stringify(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text));
  });
  const send = (method, params = {}) => new Promise((r) => { const id = ++n; wait[id] = r; ws.send(JSON.stringify({ id, method, params })); });
  const run = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) { const msg = '出错：' + r.result.exceptionDetails.exception?.description; console.log(msg); return msg; }
    return r.result?.result?.value;
  };
  const mouse = (type, x, y, button = 'none', buttons = 0, clickCount = 0) => send('Input.dispatchMouseEvent', { type, x, y, button, buttons, clickCount });
  const click = async (x, y, count = 1) => { for (let c = 1; c <= count; c++) { await mouse('mousePressed', x, y, 'left', 1, c); await mouse('mouseReleased', x, y, 'left', 0, c); } };
  const dragBy = async (x, y, dx, dy) => {
    await mouse('mouseMoved', x, y); await mouse('mousePressed', x, y, 'left', 1, 1);
    for (let i = 1; i <= 10; i++) { await mouse('mouseMoved', x + dx * i / 10, y + dy * i / 10, 'left', 1); await sleep(16); }
    await mouse('mouseReleased', x + dx, y + dy, 'left', 0, 1);
  };
  const shot = async (name) => { const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(`${out}/${name}.png`, Buffer.from(r.result.data, 'base64')); };
  await send('Runtime.enable'); await send('Page.enable');
  const V = `const v = app.workspace.getLeavesOfType('onenote-pdfium')[0]?.view;`;
  const notes = async () => run(`return (app.plugins.plugins['onenote-layout'].settings.pdfNotes || {})['资料/测试.pdf'] || []`);

  // 启用插件、关掉信任对话框和设置窗口、窗口放大一点
  await run(`localStorage.setItem('enable-plugin-' + app.appId, 'true'); await app.plugins.setEnable(true); return 1`);
  await sleep(3000);
  await run(`const b = [...document.querySelectorAll('.modal button')].find((x) => /Trust author|信任/.test(x.textContent)); if (b) b.click(); return 1`);
  await sleep(3000);
  await run(`app.setting?.close(); app.vault.setConfig('nativeMenus', false); window.electron.remote.getCurrentWindow().setBounds({ x: 0, y: 40, width: 1100, height: 800 }); return 1`);
  await sleep(1000);

  // 1. 用新阅读器打开 PDF
  await run(`await app.workspace.getLeaf(false).setViewState({ type: 'onenote-pdfium', state: { file: '资料/测试.pdf' }, active: true }); return 1`);
  await sleep(4000);
  ok(await run(`${V} return !!v && v.pages.length === 2`), '新阅读器打开了两页的 PDF');
  await run(`${V} v.fit = false; v.setK(1.333); v.scroller.scrollTop = 0; return 1`);
  await sleep(1500);
  const p1 = await run(`${V} const r = v.pageEls[0].getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width, h: r.height }`);

  // 2. 点工具栏上的注释按钮，在第 1 页右边空白处点一下，打字
  await run(`${V} v.noteBtn.click(); return 1`);
  const ax = p1.l + p1.w * 0.62, ay = p1.t + 150;
  await click(ax, ay);
  await sleep(500);
  ok(await run(`return !!document.activeElement?.closest('.onl-pv-note.is-text')`), '注释工具点空白处 → 出现文字框，光标在里面');
  await send('Input.insertText', { text: '这里是我的注释 note' });
  await sleep(300);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await send('Input.insertText', { text: '第二行 空格 ← →' });
  await sleep(300);
  await shot('pdf注释-1-打字');
  let ns = await notes();
  ok(ns.length === 1 && ns[0].text === '这里是我的注释 note\n第二行 空格 ← →', '打的字记下来了（空格、换行、方向键都是打字，不翻页）', JSON.stringify(ns));
  ok(await run(`${V} return v.curPage === 0`), '打字时没有翻页');

  // 3. Esc 退出，点一下页面别处（选中位置），⌘V 贴图片
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await run(`${V} v.setTool('hand'); return 1`);
  await click(p1.l + p1.w * 0.62, p1.t + 330);
  await sleep(300);
  execSync(`osascript -e 'set the clipboard to (read (POSIX file "${png}") as «class PNGf»)'`);
  await run(`${V} v.scroller.focus(); return 1`);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'v', code: 'KeyV', windowsVirtualKeyCode: 86, modifiers: 4, commands: ['paste'] });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'v', code: 'KeyV', windowsVirtualKeyCode: 86, modifiers: 4 });
  await sleep(2500);
  ns = await notes();
  const im = ns.find((x) => x.kind === 'image');
  ok(!!im, '⌘V 贴进了一张图片', JSON.stringify(im));
  ok(!!im && fs.existsSync(`${vault}/${im.src}`), '图片存进了笔记库', im && im.src);
  await shot('pdf注释-2-贴图');

  // 4. 拖右下角改大小（图片按比例），拖图片挪位置
  if (im) {
    await run(`document.querySelector('.onl-pv-note.is-image').scrollIntoView({ block: 'center' }); return 1`);
    await sleep(800);
    const b = await run(`const r = document.querySelector('.onl-pv-note.is-image').getBoundingClientRect(); return { r: r.right, b: r.bottom, l: r.left, t: r.top, w: r.width, h: r.height }`);
    await mouse('mouseMoved', b.l + 10, b.t + 10);
    await dragBy(b.r - 4, b.b - 4, -80, 0);
    await sleep(400);
    const b2 = await run(`const r = document.querySelector('.onl-pv-note.is-image').getBoundingClientRect(); return { w: r.width, h: r.height }`);
    ok(Math.abs(b2.w - b.w + 80) < 6 && Math.abs(b2.w / b2.h - b.w / b.h) < 0.03, '拖右下角往左 80：宽 −80，高按比例变', `${Math.round(b.w)}×${Math.round(b.h)} → ${Math.round(b2.w)}×${Math.round(b2.h)}`);
    await dragBy(b.l + 20, b.t + 20, -40, 30);
    await sleep(400);
    const b3 = await run(`const r = document.querySelector('.onl-pv-note.is-image').getBoundingClientRect(); return { l: r.left, t: r.top }`);
    ok(Math.abs(b3.l - (b.l - 40)) < 4 && Math.abs(b3.t - (b.t + 30)) < 4, '按住图片拖：位置跟着挪', JSON.stringify(b3));
  }
  // 文字框：鼠标移上去出现 ⠿，按住往下拖 50
  await run(`${V} v.scroller.scrollTop = 0; return 1`);
  await sleep(600);
  const t = await run(`const r = document.querySelector('.onl-pv-note.is-text').getBoundingClientRect(); return { r: r.right, t: r.top, l: r.left, w: r.width }`);
  await mouse('mouseMoved', t.l + 20, t.t + 8);
  await sleep(200);
  await dragBy(t.r - 7, t.t + 10, 0, 50);
  await sleep(300);
  const t2 = await run(`const r = document.querySelector('.onl-pv-note.is-text').getBoundingClientRect(); return { t: r.top }`);
  ok(Math.abs(t2.t - (t.t + 50)) < 4, '按住文字框右上角的 ⠿ 拖：位置跟着挪', `${Math.round(t.t)} → ${Math.round(t2.t)}`);
  await shot('pdf注释-3-改大小和挪');

  // 5. 放大到 1.5 倍：注释跟着页面一起变大，还在页面上同一处
  const before = await run(`${V} const p = v.pageEls[0].getBoundingClientRect(), r = document.querySelector('.onl-pv-note.is-text').getBoundingClientRect(); return { w: r.width, fx: (r.left - p.left) / p.width, fy: (r.top - p.top) / p.height }`);
  await run(`${V} v.setK(v.k * 1.5); return 1`);
  await sleep(1500);
  const after = await run(`${V} const p = v.pageEls[0].getBoundingClientRect(), r = document.querySelector('.onl-pv-note.is-text').getBoundingClientRect(); return { w: r.width, fx: (r.left - p.left) / p.width, fy: (r.top - p.top) / p.height }`);
  ok(Math.abs(after.w / before.w - 1.5) < 0.03 && Math.abs(after.fx - before.fx) < 0.01 && Math.abs(after.fy - before.fy) < 0.01, '放大 1.5 倍：注释跟着变大，还在页面同一处', `${JSON.stringify(before)} → ${JSON.stringify(after)}`);
  await shot('pdf注释-4-放大后');

  // 6. 关掉 PDF 再打开：注释还在
  await run(`app.workspace.getLeavesOfType('onenote-pdfium')[0].detach(); return 1`);
  await sleep(1500);
  await run(`await app.workspace.getLeaf(false).setViewState({ type: 'onenote-pdfium', state: { file: '资料/测试.pdf' }, active: true }); return 1`);
  await sleep(4000);
  ok(await run(`return document.querySelectorAll('.onl-pv-note').length`) === 2, '关掉再打开：两条注释都还在');
  await shot('pdf注释-5-重新打开');

  // 7. 右键文字框 → 删除
  const t3 = await run(`const r = document.querySelector('.onl-pv-note.is-text').getBoundingClientRect(); return { x: r.left + 10, y: r.top + 10 }`);
  await mouse('mousePressed', t3.x, t3.y, 'right', 2, 1); await mouse('mouseReleased', t3.x, t3.y, 'right', 0, 1);
  await sleep(500);
  await run(`const it = [...document.querySelectorAll('.menu .menu-item')].find((x) => x.textContent.includes('删除这条注释')); if (it) it.click(); return !!it`);
  await sleep(500);
  ok((await notes()).length === 1, '右键 → 删除这条注释：只剩图片');

  ok(errors.length === 0, '没有报错', errors.join(' | '));
  fs.writeFileSync(`${out}/pdf注释结果.txt`, results.join('\n') + '\n');
  ws.close();
  process.exit(results.some((r) => r.startsWith('没通过')) ? 1 : 0);
})();
