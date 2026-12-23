// 在 Mac 测试机上试：两页在不同笔记本、不同分区，各开一个标签页，点标签页来回切换 → 左栏（目录）选中的分区、右栏（页目录）选中的页跟着换
// 用法：node tabsync_test.js 输出文件夹；库由 tabsync_test.sh 建：
//   笔记本/手写代码/模型结构/手写代码-模型结构.md、笔记本/面经/算法/算法面经题目.md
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
  await run(`const w = window.electron.remote.getCurrentWindow(); w.setBounds({ x: 0, y: 30, width: 1020, height: 700 }); return 1`);
  log('Obsidian ' + (await run(`return electron.ipcRenderer.sendSync('version')`)) + '，插件 ' + (await run(`return app.plugins.manifests['onenote-layout'].version`)));
  const results = [];
  const check = (name, ok, s) => { results.push(ok); log(`${ok ? '对' : '不对'}  ${name}：${JSON.stringify(s)}`); };
  const A = '笔记本/手写代码/模型结构/手写代码-模型结构.md', B = '笔记本/面经/算法/算法面经题目.md';
  // 现在：插件记的当前分区、左栏选中的分区、右栏选中的页、正文开着的页
  const look = () => run(`const p = app.plugins.plugins['onenote-layout'];
    const nav = document.querySelector('.onl-sec.is-active'); const pg = document.querySelector('.onl-page-item.is-active');
    return { 当前分区: p.settings.currentSection, 左栏选中: nav && nav.dataset.path, 右栏选中: pg && pg.dataset.path, 正文: app.workspace.getActiveFile() && app.workspace.getActiveFile().path }`);
  // 点标签页的头（真的用鼠标点）
  const clickTab = async (title) => {
    const r = await run(`const h = [...document.querySelectorAll('.workspace-tab-header')].find((x) => x.getAttribute('aria-label') === ${JSON.stringify(title)} || x.textContent.trim() === ${JSON.stringify(title)}); if (!h) return null; const b = h.getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]`);
    if (!r) return false;
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: r[0], y: r[1], button: 'left', clickCount: 1 });
    await sleep(1200);
    return true;
  };
  // 先开 A，再在新标签页里开 B
  await run(`await app.workspace.getLeaf().openFile(app.vault.getAbstractFileByPath(${JSON.stringify(A)})); return 1`);
  await sleep(1500);
  await run(`await app.workspace.getLeaf('tab').openFile(app.vault.getAbstractFileByPath(${JSON.stringify(B)})); return 1`);
  await sleep(1500);
  let s = await look();
  check('开 B 以后：左栏是面经/算法，右栏是 B', s.左栏选中 === '笔记本/面经/算法' && s.右栏选中 === B, s);
  execSync(`screencapture -x "${out}/标签页-1-开着B.png"`);
  for (let k = 0; k < 2; k++) {
    log('点 A 的标签页：' + (await clickTab('手写代码-模型结构')));
    s = await look();
    check(`第 ${k + 1} 次点回 A：左栏是手写代码/模型结构，右栏是 A`, s.正文 === A && s.左栏选中 === '笔记本/手写代码/模型结构' && s.右栏选中 === A, s);
    if (k === 0) execSync(`screencapture -x "${out}/标签页-2-点回A.png"`);
    log('点 B 的标签页：' + (await clickTab('算法面经题目')));
    s = await look();
    check(`第 ${k + 1} 次点回 B：左栏是面经/算法，右栏是 B`, s.正文 === B && s.左栏选中 === '笔记本/面经/算法' && s.右栏选中 === B, s);
  }
  check('没有报错', errors.length === 0, errors);
  const ok = results.filter(Boolean).length;
  log(`\n${ok}/${results.length} 项对`);
  fs.writeFileSync(`${out}/标签页-结果.txt`, lines.join('\n'));
  ws.close();
  process.exit(ok === results.length ? 0 : 1);
})();
