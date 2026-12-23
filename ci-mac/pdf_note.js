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

  // 0. 没有旧阅读器了：点开 PDF → 新阅读器；已经开着的旧阅读器窗口 → 换成新阅读器；工具栏上没有"换回原来的阅读器"
  await run(`await app.workspace.openLinkText('资料/测试.pdf', '', false); return 1`);
  await sleep(3000);
  ok(await run(`return app.workspace.activeLeaf.view.getViewType()`) === 'onenote-pdfium', '点开 PDF：用新阅读器打开');
  ok(await run(`return !document.querySelector('.onl-pv-bar [aria-label*="原来的"]')`), '工具栏上没有"换回原来的 PDF 阅读器"');
  await run(`const l = app.workspace.getLeaf('tab'); await l.setViewState({ type: 'pdf', state: { file: '资料/测试.pdf' } }); return 1`);
  await sleep(3000);   // 等 Obsidian 自带的阅读器把文件读完（读到一半关掉它，它自己会报 Transport destroyed）
  await run(`app.plugins.plugins['onenote-layout'].applyPdfReader(); return 1`);
  await sleep(2500);
  ok(await run(`return app.workspace.getLeavesOfType('pdf').length`) === 0, '开着的旧阅读器窗口换成了新阅读器');
  await run(`app.workspace.getLeavesOfType('onenote-pdfium').forEach((l) => l.detach()); return 1`);
  await sleep(1000);

  // 1. 用新阅读器打开 PDF
  await run(`await app.workspace.getLeaf(false).setViewState({ type: 'onenote-pdfium', state: { file: '资料/测试.pdf' }, active: true }); return 1`);
  await sleep(4000);
  ok(await run(`${V} return !!v && v.pages.length === 3`), '新阅读器打开了三页的 PDF');
  await run(`${V} v.fit = false; v.setK(1.333); v.scroller.scrollTop = 0; return 1`);
  await sleep(1500);
  const p1 = await run(`${V} const r = v.pageEls[0].getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width, h: r.height }`);

  // 右键 (x, y)，点菜单里叫 title 的那一项；返回菜单里有哪些项
  const rightMenu = async (x, y, title) => {
    await mouse('mousePressed', x, y, 'right', 2, 1); await mouse('mouseReleased', x, y, 'right', 0, 1);
    await sleep(600);
    const items = await run(`return [...document.querySelectorAll('.menu .menu-item-title')].map((x) => x.textContent)`);
    if (title) await run(`const it = [...document.querySelectorAll('.menu .menu-item')].find((x) => x.textContent.trim() === ${JSON.stringify(title)}); if (it) it.click(); return !!it`);
    await sleep(500);
    return items;
  };
  ok(await run(`${V} return !v.contentEl.querySelector('[aria-label^="注释"]')`), '工具栏上没有注释按钮（不是一种模式）');

  // 2. 在第 1 页右边空白处右键 → 添加便笺，打字
  const ax = p1.l + p1.w * 0.62, ay = p1.t + 150;
  const items = await rightMenu(ax, ay, '添加便笺');
  ok(items.includes('添加便笺') && items.includes('粘贴图片'), '页面空白处右键：菜单里有"添加便笺""粘贴图片"', JSON.stringify(items));
  ok(await run(`return !!document.activeElement?.closest('.onl-pv-note.is-text')`), '点"添加便笺" → 出现文字框，光标在里面');
  await send('Input.insertText', { text: '这里是我的注释 note' });
  await sleep(300);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await send('Input.insertText', { text: '第二行 空格 ← →' });
  await sleep(300);
  await shot('pdf注释-1-打字');
  // 右键便笺 → 绿色；再右键 → 字号 → 大
  const tb = await run(`const r = document.querySelector('.onl-pv-note.is-text').getBoundingClientRect(); return { x: r.left + 15, y: r.top + 10, h: r.height }`);
  const nItems = await rightMenu(tb.x, tb.y, '绿色');
  ok(nItems.includes('绿色') && nItems.includes('字号') && nItems.includes('删除这张便笺'), '右键便笺：颜色、字号、删除', JSON.stringify(nItems));
  ok(await run(`return getComputedStyle(document.querySelector('.onl-pv-note.is-text')).backgroundColor`) === 'rgb(228, 249, 224)', '换成绿色：底色变绿');
  await mouse('mousePressed', tb.x, tb.y, 'right', 2, 1); await mouse('mouseReleased', tb.x, tb.y, 'right', 0, 1);
  await sleep(600);
  const fz = await run(`return (() => { const r = [...document.querySelectorAll('.menu .menu-item')].find((x) => x.textContent.trim() === '字号').getBoundingClientRect(); return { x: r.left + 20, y: r.top + r.height / 2 }; })()`);
  await mouse('mouseMoved', fz.x, fz.y); await sleep(200);
  await click(fz.x, fz.y); await sleep(700);
  await run(`const it = [...document.querySelectorAll('.menu .menu-item')].find((x) => x.textContent.trim() === '大'); if (it) it.click(); return !!it`);
  await sleep(500);
  const tb2 = await run(`const r = document.querySelector('.onl-pv-note.is-text').getBoundingClientRect(); return { h: r.height }`);
  const nsF = await notes();
  ok(nsF[0].fs === 13 && nsF[0].color === 1 && tb2.h > tb.h, '字号 → 大：字变大、框跟着变高（颜色记成绿色）', `fs ${nsF[0].fs}，color ${nsF[0].color}，高 ${Math.round(tb.h)} → ${Math.round(tb2.h)}`);
  await run(`document.activeElement?.blur?.(); return 1`);
  await shot('pdf注释-1b-绿色大字');
  let ns = await notes();
  ok(ns.length === 1 && ns[0].text === '这里是我的注释 note\n第二行 空格 ← →', '打的字记下来了（空格、换行、方向键都是打字，不翻页）', JSON.stringify(ns));
  ok(await run(`${V} return v.curPage === 0`), '打字时没有翻页');
  // 第 2 页：右键 → 粘贴图片（剪贴板里先放一张图）
  execSync(`osascript -e 'set the clipboard to (read (POSIX file "${png}") as «class PNGf»)'`);
  const p2 = await run(`${V} v.pageEls[1].scrollIntoView(); await new Promise((r) => setTimeout(r, 600)); const r = v.pageEls[1].getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width }`);
  await rightMenu(p2.l + p2.w * 0.6, p2.t + 120, '粘贴图片');
  await sleep(2000);
  ok((await notes()).some((x) => x.kind === 'image' && x.page === 2), '第 2 页右键 → 粘贴图片：贴上了', JSON.stringify((await notes()).filter((x) => x.page === 2)));
  await run(`${V} v.scroller.scrollTop = 0; return 1`);
  await sleep(600);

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
  const t4 = await run(`const r = document.querySelector('.onl-pv-note.is-text').getBoundingClientRect(); return { r: r.right, b: r.bottom, l: r.left, t: r.top, w: r.width, h: r.height }`);
  await mouse('mouseMoved', t4.l + 20, t4.t + 8); await sleep(200);
  await dragBy(t4.r - 4, t4.b - 4, -40, 60);
  await sleep(300);
  const t5 = await run(`const r = document.querySelector('.onl-pv-note.is-text').getBoundingClientRect(); return { w: r.width, h: r.height }`);
  ok(Math.abs(t5.w - t4.w + 40) < 4 && Math.abs(t5.h - t4.h - 60) < 4, '文字框拖右下角：宽和高都能改', `${Math.round(t4.w)}×${Math.round(t4.h)} → ${Math.round(t5.w)}×${Math.round(t5.h)}`);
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
  ok(await run(`return document.querySelectorAll('.onl-pv-note').length`) === 3, '关掉再打开：三张便笺都还在（颜色、字号、大小也在）', await run(`const el = document.querySelector('.onl-pv-note.is-text'); return getComputedStyle(el).backgroundColor + ' ' + el.style.fontSize`));
  await shot('pdf注释-5-重新打开');

  // 7. 右键文字框 → 删除
  const t3 = await run(`const r = document.querySelector('.onl-pv-note.is-text').getBoundingClientRect(); return { x: r.left + 10, y: r.top + 10 }`);
  await mouse('mousePressed', t3.x, t3.y, 'right', 2, 1); await mouse('mouseReleased', t3.x, t3.y, 'right', 0, 1);
  await sleep(500);
  await run(`const it = [...document.querySelectorAll('.menu .menu-item')].find((x) => x.textContent.includes('删除这张便笺')); if (it) it.click(); return !!it`);
  await sleep(500);
  ok((await notes()).filter((x) => x.kind === 'text').length === 0, '右键 → 删除这张便笺：文字框没了，图片还在');

  // 8. 选字、荧光笔（第 3 页：一段折成三行的英文，第二段缩进）
  const PARA = 'Large language models are trained on a very large corpus of text collected from the web, and every training example is a sequence of tokens.\nA new paragraph starts here after a gap and an indent.';
  await run(`${V} v.setK(1.333); return 1`);
  await sleep(800);
  // 刚滚到第 3 页、0.4 秒后就开始拖（以前文字层要等滚动停下 5 秒才铺）
  await run(`${V} v.setTool('marker'); v.pageEls[2].scrollIntoView(); return 1`);
  await sleep(400);
  const p3 = await run(`${V} const r = v.pageEls[2].getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width, k: v.k }`);
  const yOf = (pdfY) => p3.t + (842 - pdfY) * p3.k;   // PDF 的纵坐标（从下往上）→ 屏幕
  await run(`window.__lt = []; try { new PerformanceObserver((l) => l.getEntries().forEach((x) => window.__lt.push(Math.round(x.duration)))).observe({ type: 'longtask' }); } catch (e) {} return 1`);
  // 从左边页边空白处（第 1 行的高度）按下，拖到第 3 行的最后（右边空白处）；中间 30 步
  const sx = p3.l + 20, sy = yOf(760) - 4, ex = p3.l + p3.w * 0.9, ey = yOf(728) - 4;
  await mouse('mouseMoved', sx, sy); await mouse('mousePressed', sx, sy, 'left', 1, 1);
  for (let i = 1; i <= 30; i++) { await mouse('mouseMoved', sx + (ex - sx) * i / 30, sy + (ey - sy) * i / 30, 'left', 1); await sleep(16); }
  await mouse('mouseReleased', ex, ey, 'left', 0, 1);
  await sleep(800);
  const hl = await run(`return ((app.plugins.plugins['onenote-layout'].settings.pdfHighlights || {})['资料/测试.pdf'] || []).map((h) => h.text)`);
  ok(Array.isArray(hl) && hl.length === 1 && hl[0] === PARA.split('\n')[0], '荧光笔：从页边空白处按下、拖过三行 → 整句高亮（滚到这页 0.4 秒后就能选）', JSON.stringify(hl));
  const lt = await run(`return window.__lt`);
  ok(Array.isArray(lt) && !lt.some((x) => x > 100), '拖选时没有卡顿（没有超过 100 毫秒的长任务）', JSON.stringify(lt));
  await shot('pdf选字-1-荧光笔');
  // 选字工具：从第 1、2 行中间的空隙按下，拖到第二段末尾 → ⌘C
  await run(`${V} v.setTool('select'); return 1`);
  const gx = p3.l + 60 * p3.k - 2, gy = yOf(760) + 5;   // 第 1 行字的下面一点（第 1、2 行之间的空隙，离第 1 行更近）
  await mouse('mouseMoved', gx, gy); await mouse('mousePressed', gx, gy, 'left', 1, 1);
  const fx = p3.l + p3.w * 0.95, fy = yOf(702) - 4;
  for (let i = 1; i <= 20; i++) { await mouse('mouseMoved', gx + (fx - gx) * i / 20, gy + (fy - gy) * i / 20, 'left', 1); await sleep(16); }
  await mouse('mouseReleased', fx, fy, 'left', 0, 1);
  await sleep(400);
  await shot('pdf选字-2-选字');
  execSync(`osascript -e 'set the clipboard to "空"'`);
  await run(`${V} v.scroller.focus(); return 1`);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'c', code: 'KeyC', windowsVirtualKeyCode: 67, modifiers: 4, commands: ['copy'] });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'c', code: 'KeyC', windowsVirtualKeyCode: 67, modifiers: 4 });
  await sleep(500);
  const copied = execSync(`osascript -e 'the clipboard as text'`).toString().replace(/\r/g, '\n').replace(/\n$/, '');
  ok(copied === PARA, '从第 1 行下面的空隙开始选、⌘C：折行的句子接回去，exam-ple → example，第二段前面换行', JSON.stringify(copied));
  // 双击一个词：照常选中这个词
  await run(`window.getSelection().removeAllRanges(); return 1`);
  const wx = p3.l + 75 * p3.k, wy = yOf(760) - 4;
  await mouse('mousePressed', wx, wy, 'left', 1, 1); await mouse('mouseReleased', wx, wy, 'left', 0, 1);
  await mouse('mousePressed', wx, wy, 'left', 1, 2); await mouse('mouseReleased', wx, wy, 'left', 0, 2);
  await sleep(300);
  ok(await run(`return window.getSelection().toString().trim()`) === 'Large', '双击一个词：选中这个词', await run(`return window.getSelection().toString()`));

  // 9. 记住看到哪里：PDF 滚到第 2 页中间、关掉、再打开 → 还在第 2 页中间；笔记滚到第 120 行附近、关掉、再打开 → 还在那里
  await run(`app.workspace.getLeavesOfType('onenote-pdfium').forEach((l) => l.detach()); return 1`);
  await sleep(1500);
  await run(`await app.workspace.getLeaf(false).setViewState({ type: 'onenote-pdfium', state: { file: '资料/测试.pdf' }, active: true }); return 1`);
  await sleep(4000);
  const pdfAt = await run(`${V} v.scroller.scrollTop = v.tops[1] + v.pages[1].h * v.k * 0.5; v.scroller.dispatchEvent(new Event('scroll')); await new Promise((r) => setTimeout(r, 1200)); return { top: Math.round(v.scroller.scrollTop), k: v.k, rec: app.plugins.plugins['onenote-layout'].settings.readPos['资料/测试.pdf'] }`);
  await run(`app.workspace.getLeavesOfType('onenote-pdfium').forEach((l) => l.detach()); return 1`);
  await sleep(1500);
  await run(`await app.workspace.getLeaf(false).setViewState({ type: 'onenote-pdfium', state: { file: '资料/测试.pdf' }, active: true }); return 1`);
  await sleep(4000);
  const pdfBack = await run(`${V} return { top: Math.round(v.scroller.scrollTop), k: v.k }`);
  ok(Math.abs(pdfBack.top - pdfAt.top) < 4 && Math.abs(pdfBack.k - pdfAt.k) < 0.001, 'PDF 关掉再打开：回到上次看的第 2 页中间，缩放也一样', `${JSON.stringify(pdfAt)} → ${JSON.stringify(pdfBack)}`);
  await shot('记住位置-pdf');

  const longText = Array.from({ length: 300 }, (_, i) => `第 ${i + 1} 行：一段很长的笔记文字，用来试记住看到哪里。`).join('\n\n');
  await run(`await app.vault.create('长笔记.md', ${JSON.stringify(longText)}); return 1`);
  await run(`const l = app.workspace.getLeaf('tab'); await l.openFile(app.vault.getAbstractFileByPath('长笔记.md')); return 1`);
  await sleep(2000);
  await run(`app.workspace.activeLeaf.view.setEphemeralState({ scroll: 240 }); return 1`);
  await sleep(3500);   // 每 2 秒记一次
  const mdAt = await run(`return { scroll: app.workspace.activeLeaf.view.getEphemeralState().scroll, rec: app.plugins.plugins['onenote-layout'].settings.readPos['长笔记.md'] }`);
  await run(`app.workspace.activeLeaf.detach(); return 1`);
  await sleep(1000);
  await run(`const l = app.workspace.getLeaf('tab'); await l.openFile(app.vault.getAbstractFileByPath('长笔记.md')); return 1`);
  await sleep(1500);
  const mdBack = await run(`return app.workspace.activeLeaf.view.getEphemeralState().scroll`);
  ok(mdAt.rec && Math.abs(mdBack - mdAt.scroll) < 3, '笔记关掉再打开：回到上次看的那一行', `${JSON.stringify(mdAt)} → ${mdBack}`);
  // 同一个标签页里换到别的笔记、再换回来（左栏、右栏点页就是这样）
  await run(`await app.vault.create('短笔记.md', '短短一行'); await app.workspace.activeLeaf.openFile(app.vault.getAbstractFileByPath('短笔记.md')); return 1`);
  await sleep(2500);
  await run(`await app.workspace.activeLeaf.openFile(app.vault.getAbstractFileByPath('长笔记.md')); return 1`);
  await sleep(1500);
  const mdBack2 = await run(`return app.workspace.activeLeaf.view.getEphemeralState().scroll`);
  ok(Math.abs(mdBack2 - mdAt.scroll) < 3, '同一个标签页里换到别的笔记再换回来：回到上次看的那一行', `${mdAt.scroll} → ${mdBack2}`);
  await run(`app.workspace.activeLeaf.view.setEphemeralState({ line: 10 }); return 1`);
  await sleep(1500);
  ok(await run(`return app.workspace.activeLeaf.view.getEphemeralState().scroll`) < 20, '跳到某一行（像点 [[笔记#标题]]）：不会被拉回上次的位置');
  await shot('记住位置-笔记');

  // 10. 把右栏的页拖到正文上方的小节标签上 → 页移进那个小节（以前正文窗格先接住了，变成分开窗格）；拖到左栏的分区上 → 移进那个分区
  await run(`for (const d of ['笔记本', '笔记本/甲本', '笔记本/甲本/分区一', '笔记本/甲本/分区一/小节A', '笔记本/甲本/分区二']) if (!app.vault.getAbstractFileByPath(d)) await app.vault.createFolder(d);
    for (const [f, t] of [['笔记本/甲本/分区一/页一.md', '页一'], ['笔记本/甲本/分区一/页三.md', '页三'], ['笔记本/甲本/分区一/小节A/页二.md', '页二'], ['笔记本/甲本/分区二/页四.md', '页四']]) if (!app.vault.getAbstractFileByPath(f)) await app.vault.create(f, t);
    return 1`);
  await sleep(1500);
  await run(`app.commands.executeCommandById('onenote-layout:open-panels'); return 1`);
  await sleep(2000);
  await run(`await app.plugins.plugins['onenote-layout'].openPage(app.vault.getAbstractFileByPath('笔记本/甲本/分区一/页一.md')); return 1`);
  await sleep(2500);
  const dragTo = (rowPath, targetSel) => `
    const row = [...document.querySelectorAll('.onl-page-item')].find((r) => (r.dataset.path || r.textContent).includes(${JSON.stringify(rowPath)}));
    const tgt = document.querySelector(${JSON.stringify(targetSel)});
    if (!row || !tgt) return 'row ' + !!row + ' target ' + !!tgt + ' rows: ' + [...document.querySelectorAll('.onl-page-item')].map((r) => r.textContent).join(',');
    const dt = new DataTransfer();
    const r = tgt.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
    row.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
    tgt.dispatchEvent(new DragEvent('dragenter', { bubbles: true, dataTransfer: dt, clientX: x, clientY: y }));
    tgt.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: x, clientY: y }));
    const shade = !!document.querySelector('.onl-split-shade'), into = tgt.classList.contains('onl-drop-into');
    tgt.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: x, clientY: y }));
    row.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt }));
    await new Promise((res) => setTimeout(res, 1500));
    return JSON.stringify({ shade, into, leaves: app.workspace.getLeavesOfType('markdown').length });`;
  const navInfo = await run(`const p = app.plugins.plugins['onenote-layout']; p.refresh && p.refresh(); await new Promise((r) => setTimeout(r, 1500));
    return JSON.stringify({ root: p.settings.rootPath, nbs: p.notebooks().map((f) => f.path), navMode: p.settings.navMode, nav: app.workspace.getLeavesOfType('onenote-nav').length, pages: app.workspace.getLeavesOfType('onenote-pages').length, secs: document.querySelectorAll('.onl-sec').length, rows: document.querySelectorAll('.onl-page-item').length, tabs: document.querySelectorAll('.onl-tab').length })`);
  ok(true, '笔记本和页列表', navInfo);
  const r1 = await run(dragTo('页三', '.onl-tab[data-path="笔记本/甲本/分区一/小节A"]'));
  const moved1 = await run(`return !!app.vault.getAbstractFileByPath('笔记本/甲本/分区一/小节A/页三.md')`);
  ok(moved1, '右栏的页拖到小节标签上：移进了那个小节，正文没有分开', r1);
  await shot('拖页到小节');
  const r2 = await run(dragTo('页一', '.onl-sec[data-path="笔记本/甲本/分区二"]'));
  const moved2 = await run(`return !!app.vault.getAbstractFileByPath('笔记本/甲本/分区二/页一.md')`);
  ok(moved2, '右栏的页拖到左栏的分区上：移进了那个分区', r2);

  ok(errors.length === 0, '没有报错', errors.join(' | '));
  fs.writeFileSync(`${out}/pdf注释结果.txt`, results.join('\n') + '\n');
  ws.close();
  process.exit(results.some((r) => r.startsWith('没通过')) ? 1 : 0);
})();
