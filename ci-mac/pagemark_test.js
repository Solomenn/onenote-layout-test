// 在 Mac 测试机上用真的鼠标试右栏页的标记：右键页 → 标记 → 红色 → 页名后面出现红点；改名以后红点还在；多选两页 → 标记这 2 页 → 蓝色；不标记 → 圆点没了
// 用法：node pagemark_test.js 输出文件夹；库由 pagemark_test.sh 建：笔记本/面经/算法/ 里 QA-重要题目、hot20题目、字节重点题 三页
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
  await send('Runtime.enable');
  await run(`localStorage.setItem('enable-plugin-' + app.appId, 'true'); await app.plugins.setEnable(true); return 1`);
  await sleep(3000);
  await run(`const b = [...document.querySelectorAll('.modal button')].find((x) => /Trust author|信任/.test(x.textContent)); if (b) b.click(); return 1`);
  await sleep(2000);
  await run(`await app.plugins.enablePluginAndSave('onenote-layout'); app.setting?.close(); return 1`);
  await sleep(4000);
  await run(`const w = window.electron.remote.getCurrentWindow(); w.setBounds({ x: 0, y: 30, width: 1020, height: 700 }); app.workspace.leftSplit.expand(); app.workspace.rightSplit.expand(); return 1`);
  log('Obsidian ' + (await run(`return electron.ipcRenderer.sendSync('version')`)) + '，插件 ' + (await run(`return app.plugins.manifests['onenote-layout'].version`)));
  const results = [];
  const check = (name, ok, s) => { results.push(ok); log(`${ok ? '对' : '不对'}  ${name}：${JSON.stringify(s)}`); };
  const S = '笔记本/面经/算法';
  await run(`await app.workspace.getLeaf().openFile(app.vault.getAbstractFileByPath('${S}/hot20题目.md')); return 1`);
  await sleep(2500);
  // 右栏每一页：名字、后面圆点的颜色（没有圆点 → null）
  const marks = () => run(`return Object.fromEntries([...document.querySelectorAll('.onl-page-item')].map((r) => { const d = r.querySelector('.onl-page-mark'); return [r.querySelector('.onl-page-name').textContent, d ? getComputedStyle(d).backgroundColor : null]; }))`);
  const center = (expr) => run(`const el = ${expr}; if (!el) return null; const b = el.getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]`);
  const mouse = async (pt, button, type = 'click', mods = 0) => {
    if (type === 'move') { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt[0], y: pt[1] }); await sleep(500); return; }
    for (const t of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type: t, x: pt[0], y: pt[1], button, clickCount: 1, modifiers: mods });
    await sleep(700);
  };
  const row = (name) => `[...document.querySelectorAll('.onl-page-item')].find((r) => r.querySelector('.onl-page-name').textContent === ${JSON.stringify(name)})`;
  const item = (title) => `[...document.querySelectorAll('.menu .menu-item')].reverse().find((x) => x.querySelector('.menu-item-title') && x.querySelector('.menu-item-title').textContent === ${JSON.stringify(title)})`;
  // 右键 name 那一页 → 鼠标移到 menuTitle 上（打开二级菜单）→ 点 color
  const markVia = async (name, menuTitle, color) => {
    await mouse(await center(row(name)), 'right');
    const a = await center(item(menuTitle));
    if (!a) return `菜单里没有"${menuTitle}"`;
    await mouse(a, 'left', 'move');
    await mouse(a, 'left');
    await sleep(500);
    const b = await center(item(color));
    if (!b) return `二级菜单里没有"${color}"`;
    if (color === '红色') execSync(`screencapture -x "${out}/标记-1-菜单.png"`);
    await mouse(b, 'left');
    await sleep(800);
    return true;
  };
  const RED = 'rgb(209, 52, 56)', BLUE = 'rgb(1, 102, 172)';

  // 1. 右键"QA-重要题目" → 标记 → 红色
  log('标红：' + (await markVia('QA-重要题目', '标记', '红色')));
  let m = await marks();
  check('1. 右键"QA-重要题目" → 标记 → 红色：名字后面一个红点，别的页没有', m['QA-重要题目'] === RED && m['hot20题目'] === null && m['字节重点题'] === null, m);
  execSync(`screencapture -x "${out}/标记-2-红点.png"`);
  // 2. 改名成"QA-重要题目2" → 红点还在
  await run(`await app.fileManager.renameFile(app.vault.getAbstractFileByPath('${S}/QA-重要题目.md'), '${S}/QA-重要题目2.md'); return 1`);
  await sleep(1500);
  m = await marks();
  check('2. 改名成"QA-重要题目2"：红点跟着', m['QA-重要题目2'] === RED, m);
  // 3. ⌘ 点"hot20题目""字节重点题"选两页 → 右键 → 标记这 2 页 → 蓝色
  await mouse(await center(row('hot20题目')), 'left', 'click', 4);
  await mouse(await center(row('字节重点题')), 'left', 'click', 4);
  log('标蓝：' + (await markVia('字节重点题', '标记这 2 页', '蓝色')));
  m = await marks();
  check('3. 多选两页 → 标记这 2 页 → 蓝色：两页都是蓝点，红点不变', m['hot20题目'] === BLUE && m['字节重点题'] === BLUE && m['QA-重要题目2'] === RED, m);
  execSync(`screencapture -x "${out}/标记-3-蓝点.png"`);
  await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await sleep(300);
  // 4. 右键"QA-重要题目2" → 标记 → 不标记
  log('去掉：' + (await markVia('QA-重要题目2', '标记', '不标记')));
  m = await marks();
  check('4. 右键"QA-重要题目2" → 标记 → 不标记：红点没了', m['QA-重要题目2'] === null, m);
  check('没有报错', errors.length === 0, errors);
  const ok = results.filter(Boolean).length;
  log(`\n${ok}/${results.length} 项对`);
  fs.writeFileSync(`${out}/标记-结果.txt`, lines.join('\n'));
  ws.close();
  process.exit(ok === results.length ? 0 : 1);
})();
