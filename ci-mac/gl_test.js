// Game Life 的右键图片"复制原图"：在 Chrome（无界面）里打开 Game Life 后台的便笺页，右键图片，点"复制原图"，看剪贴板
// 用法：node gl_test.js 输出文件夹 Game Life 后台的网址（例 http://127.0.0.1:49518/）
const { execSync } = require('child_process');
const fs = require('fs');
const WebSocket = require('ws');
const [out, base] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const ok = (cond, what, detail) => { results.push(`${cond ? '通过' : '没通过'} ${what}${detail ? '：' + detail : ''}`); console.log(results[results.length - 1]); };

(async () => {
  const tabs = await (await fetch('http://127.0.0.1:9333/json')).json();
  const page = tabs.find((p) => p.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => ws.on('open', r));
  let n = 0; const wait = {}; const errors = [];
  ws.on('message', (m) => {
    const d = JSON.parse(m);
    if (d.id && wait[d.id]) { wait[d.id](d); delete wait[d.id]; }
    if (d.method === 'Runtime.exceptionThrown') errors.push(JSON.stringify(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text));
  });
  const send = (method, params = {}) => new Promise((r) => { const id = ++n; wait[id] = r; ws.send(JSON.stringify({ id, method, params })); });
  const run = async (expr) => (await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true })).result?.result?.value;
  const shot = async (name) => { const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(`${out}/${name}.png`, Buffer.from(r.result.data, 'base64')); };
  await send('Runtime.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 420, height: 640, deviceScaleFactor: 2, mobile: false });
  await send('Page.navigate', { url: base + '?win=card&path=' + encodeURIComponent('随记/图片测试.md') });
  await sleep(6000);
  const c = await run(`const img = document.querySelector('img.cm-image-embed') || [...document.querySelectorAll('img')].find((i) => i.src.includes('/file/'));
    if (!img) return null; const r = img.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + Math.min(r.height / 2, 200), src: img.src }`);
  await shot('gamelife-便笺-有图');
  ok(!!c, 'Game Life 便笺里显示出了图片', JSON.stringify(c));
  if (c) {
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: c.x, y: c.y, button: 'right', buttons: 2, clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: c.x, y: c.y, button: 'right', buttons: 0, clickCount: 1 });
    await sleep(800);
    const items = await run(`return [...document.querySelectorAll('.menu .menu-item-title')].map((x) => x.textContent)`);
    await shot('gamelife-右键图片菜单');
    ok(Array.isArray(items) && items.includes('复制原图'), 'Game Life 右键图片菜单里有"复制原图"', JSON.stringify(items));
    execSync('osascript -e \'set the clipboard to "空"\'');
    await run(`const it = [...document.querySelectorAll('.menu .menu-item')].find((x) => x.textContent.includes('复制原图')); if (it) it.click(); return !!it`);
    await sleep(2000);
    await shot('gamelife-复制原图后');
    const info = execSync("osascript -e 'clipboard info'").toString();
    ok(/PNGf|TIFF/.test(info), 'Game Life 复制原图以后剪贴板里是图片', info.trim().slice(0, 160));
    const notice = await run(`return [...document.querySelectorAll('.notice')].map((x) => x.textContent).join(' | ')`);
    ok(/已复制原图 图\.png（1024×1024）/.test(notice || ''), 'Game Life 提示"已复制原图 图.png（1024×1024）"', notice);
  }
  // ---- 公式和快捷键（Mac 上的 ⌘）----
  await send('Page.navigate', { url: base + '?win=card&path=' + encodeURIComponent('随记/公式.md') });
  await sleep(5000);
  await run(`const v = document.querySelector('.cm-content'); v.focus(); return 1`);
  const end = await run(`const r = document.querySelector('.cm-content').getBoundingClientRect(); return { x: r.left + 20, y: r.bottom - 6 }`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: end.x, y: end.y, button: 'left', buttons: 1, clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: end.x, y: end.y, button: 'left', buttons: 0, clickCount: 1 });
  await sleep(600);
  await shot('gamelife-公式');
  const nMath = await run(`return document.querySelectorAll('.cm-math .katex').length`);
  ok(nMath === 3, 'Game Life 便笺里 3 个公式都排好了', nMath);
  ok(await run(`return [...document.querySelectorAll('.cm-line')].some((l) => l.textContent.includes('$5 和 $6'))`), 'Game Life "$5 和 $6" 没被当成公式');
  // 按键：key 是键名，code 是键位，mods：4 = ⌘，8 = Shift
  const press = async (key, code, mods = 0) => {
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, modifiers: mods, windowsVirtualKeyCode: key.length === 1 ? key.toUpperCase().charCodeAt(0) : { End: 35, Enter: 13, ArrowLeft: 37 }[key] || 0 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, modifiers: mods });
  };
  const typeAndWrap = async (word, key, code) => {
    await send('Input.insertText', { text: word });
    for (const _ of word) await press('ArrowLeft', 'ArrowLeft', 8);
    await press(key, code, 4);
    await press('End', 'End');
    await press('Enter', 'Enter');
  };
  await typeAndWrap('加粗', 'b', 'KeyB');
  await typeAndWrap('斜体', 'i', 'KeyI');
  await typeAndWrap('高亮', 'r', 'KeyR');
  await typeAndWrap('x^2', 'y', 'KeyY');
  await sleep(2500);
  await shot('gamelife-快捷键');
  const text = (await (await fetch(base + 'api/read', { method: 'POST', body: JSON.stringify({ path: '随记/公式.md' }) })).json()).text || '';
  const tail = text.slice(text.indexOf('快捷键测试'));
  console.log('快捷键以后的正文：', JSON.stringify(tail));
  for (const [want, what] of [['**加粗**', '⌘B 加粗'], ['*斜体*', '⌘I 斜体'], ['==高亮==', '⌘R 高亮'], ['$x^2$', '⌘Y 行内公式']]) ok(tail.includes(want), `Game Life ${what}`, want);
  ok(!errors.length, 'Game Life 便笺页没有报错', errors.slice(0, 3).join(' | '));
  fs.writeFileSync(out + '/gamelife结果.txt', results.join('\n') + '\n');
  ws.close();
  process.exit(results.some((r) => r.startsWith('没通过')) ? 1 : 0);
})();
