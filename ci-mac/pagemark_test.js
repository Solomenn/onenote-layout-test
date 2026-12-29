// 在 Mac 测试机上用真的鼠标试右栏页的标记（照 Things：红旗、黄星，挂在页名左边）：
//   1. 右键"QA-重要题目"：菜单里"置顶"后面紧跟着"标红旗""标黄星"；点"标红旗" → 名字左边一面红旗；标了的和没标的页，名字左边缘对齐
//   2. 改名以后红旗还在
//   3. 把"字节重点题"设成"hot20题目"的子页（hot20题目 前面出现折叠箭头），多选 hot20题目、算法-RL公式汇总 → 右键"给这 2 页标黄星"：
//      两页都是黄星；hot20题目 的黄星在折叠箭头右边、名字左边，谁也不压着谁；子页的名字还是比它往右缩进一截
//   4. 右键标了红旗的页：那一项变成"取消红旗"，点它 → 红旗没了
// 用法：node pagemark_test.js 输出文件夹；库由 pagemark_test.sh 建：笔记本/面经/算法/ 里四页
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
  const P = `const p = app.plugins.plugins['onenote-layout'];`;
  await run(`await app.workspace.getLeaf().openFile(app.vault.getAbstractFileByPath('${S}/算法-RL公式汇总.md')); return 1`);
  await sleep(2500);
  // 右栏每一页：标记是哪个图标、什么颜色，名字左边缘、标记左右边缘、折叠箭头右边缘的横坐标
  const look = () => run(`return Object.fromEntries([...document.querySelectorAll('.onl-page-item')].map((r) => {
    const nm = r.querySelector('.onl-page-name'), mk = r.querySelector('.onl-page-mark'), ch = r.querySelector('.onl-page-chev');
    const svg = mk && mk.querySelector('svg');
    return [nm.textContent, { 标记: svg ? [...svg.classList].find((c) => c.startsWith('lucide-') && c !== 'lucide') : null, 颜色: mk ? getComputedStyle(mk).color : null,
      名字左: Math.round(nm.getBoundingClientRect().left), 标记左: mk ? Math.round(mk.getBoundingClientRect().left) : null, 标记右: mk ? Math.round(mk.getBoundingClientRect().right) : null, 箭头右: ch ? Math.round(ch.getBoundingClientRect().right) : null }];
  }))`);
  const center = (expr) => run(`const el = ${expr}; if (!el) return null; const b = el.getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]`);
  const mouse = async (pt, button, type = 'click', mods = 0) => {
    if (type === 'move') { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt[0], y: pt[1] }); await sleep(500); return; }
    for (const t of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type: t, x: pt[0], y: pt[1], button, clickCount: 1, modifiers: mods });
    await sleep(700);
  };
  const row = (name) => `[...document.querySelectorAll('.onl-page-item')].find((r) => r.querySelector('.onl-page-name').textContent === ${JSON.stringify(name)})`;
  const item = (title) => `[...document.querySelectorAll('.menu .menu-item')].reverse().find((x) => x.querySelector('.menu-item-title') && x.querySelector('.menu-item-title').textContent === ${JSON.stringify(title)})`;
  // 右键 name 那一页 → 记下菜单里每一项的名字 → 点 title 那一项
  const menuTitles = () => run(`return [...document.querySelectorAll('.menu .menu-item-title')].map((x) => x.textContent)`);
  const markVia = async (name, title, shotName) => {
    await mouse(await center(row(name)), 'right');
    const titles = await menuTitles();
    const a = await center(item(title));
    if (!a) return { 点了: false, 菜单: titles };
    if (shotName) execSync(`screencapture -x "${out}/${shotName}.png"`);
    await mouse(a, 'left');
    await sleep(800);
    return { 点了: true, 菜单: titles };
  };
  const RED = 'rgb(229, 56, 59)', YELLOW = 'rgb(242, 182, 0)';

  // 1. 红旗
  const r1 = await markVia('QA-重要题目', '标红旗', '标记-1-菜单');
  const ip = r1.菜单.indexOf('置顶');
  check('1. 右键一页：菜单里"置顶"后面紧跟着"标红旗""标黄星"', ip >= 0 && r1.菜单[ip + 1] === '标红旗' && r1.菜单[ip + 2] === '标黄星', r1.菜单);
  let m = await look();
  check('1. 右键"QA-重要题目" → 标红旗：名字左边一面红旗（lucide-flag），别的页没有', m['QA-重要题目'].标记 === 'lucide-flag' && m['QA-重要题目'].颜色 === RED && !m['hot20题目'].标记 && !m['字节重点题'].标记, m);
  check('1. 标了红旗的页和没标的页，名字左边缘对齐；红旗在名字左边', m['QA-重要题目'].名字左 === m['hot20题目'].名字左 && m['QA-重要题目'].标记右 <= m['QA-重要题目'].名字左, m);
  // 2. 改名
  await run(`await app.fileManager.renameFile(app.vault.getAbstractFileByPath('${S}/QA-重要题目.md'), '${S}/QA-重要题目2.md'); return 1`);
  await sleep(1500);
  m = await look();
  check('2. 改名成"QA-重要题目2"：红旗跟着', m['QA-重要题目2'] && m['QA-重要题目2'].标记 === 'lucide-flag', m);
  // 3. 子页 + 多选黄星
  log('设子页：' + (await run(`${P} const f = app.vault.getAbstractFileByPath('${S}/字节重点题.md'); const pages = app.workspace.getLeavesOfType('onl-pages').map((l) => l.view.pages)[0] || []; return JSON.stringify([pages.map((x) => x.basename), p.shiftReason(f, 1) || '可以'])`)));
  // 先把"字节重点题"拖到"hot20题目"下面：用 pageOrder 排成 hot20题目、字节重点题 挨着，再设成子页
  await run(`${P} const order = ['hot20题目', '字节重点题', 'QA-重要题目2', '算法-RL公式汇总'].map((x) => '${S}/' + x + '.md'); p.settings.pageOrder['${S}'] = order; p.settings.sectionSort = p.settings.sectionSort || {}; p.settings.sectionSort['${S}'] = 'manual'; await p.save(); p.refresh(); return 1`);
  await sleep(1000);
  log('设子页结果：' + (await run(`${P} await p.shiftPage(app.vault.getAbstractFileByPath('${S}/字节重点题.md'), 1); return 1`)));
  await sleep(1200);
  await mouse(await center(row('hot20题目')), 'left', 'click', 4);
  await mouse(await center(row('算法-RL公式汇总')), 'left', 'click', 4);
  log('标黄星：' + JSON.stringify(await markVia('算法-RL公式汇总', '给这 2 页标黄星')));
  m = await look();
  execSync(`screencapture -x "${out}/标记-2-红旗黄星.png"`);
  check('3. 多选两页 → 给这 2 页标黄星：两页都是黄星（lucide-star），红旗不变', m['hot20题目'].标记 === 'lucide-star' && m['hot20题目'].颜色 === YELLOW && m['算法-RL公式汇总'].标记 === 'lucide-star' && m['QA-重要题目2'].标记 === 'lucide-flag', m);
  const h = m['hot20题目'];
  check('3. "hot20题目"有折叠箭头：黄星在箭头右边、名字左边，谁也不压着谁', h.箭头右 !== null && h.标记左 >= h.箭头右 - 1 && h.标记右 <= h.名字左, h);
  check('3. 子页"字节重点题"的名字比标了黄星的父页"hot20题目"往右缩进 10 像素以上，看得出层级', m['字节重点题'].名字左 - h.名字左 >= 10, { 父页名字左: h.名字左, 子页名字左: m['字节重点题'].名字左 });
  await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await sleep(300);
  // 4. 不标记
  const r4 = await markVia('QA-重要题目2', '取消红旗');
  m = await look();
  check('4. 右键标了红旗的"QA-重要题目2"：菜单里是"取消红旗"、"标黄星"，点"取消红旗" → 红旗没了', r4.点了 && r4.菜单.includes('标黄星') && !r4.菜单.includes('标红旗') && !m['QA-重要题目2'].标记, { 菜单: r4.菜单, 这一页: m['QA-重要题目2'] });
  check('没有报错', errors.length === 0, errors);
  const ok = results.filter(Boolean).length;
  log(`\n${ok}/${results.length} 项对`);
  fs.writeFileSync(`${out}/标记-结果.txt`, lines.join('\n'));
  ws.close();
  process.exit(ok === results.length ? 0 : 1);
})();
