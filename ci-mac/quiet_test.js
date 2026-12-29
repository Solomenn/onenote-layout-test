// 在 Mac 测试机上试"图标平时藏着，鼠标移到那一块才显示"：
//   1. 鼠标停在正文的字上：屏幕上看得见的图标只能在笔记本、分区、页、正文上方的标签页、红旗黄星、表示层级的小箭头里
//   2. 鼠标移到每一块（右栏最上面、标签页那一行、右栏页列表、目录、代码块、左栏最底下、状态栏）→ 那一块的图标显示出来
// 用法：node quiet_test.js 输出文件夹；库由 quiet_test.sh 建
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
  const P = `const p = app.plugins.plugins['onenote-layout'];`;
  const S = '笔记本/面经/算法';
  await run(`${P} p.settings.pageMark['${S}/ACM输入输出.md'] = 'flag'; await app.workspace.getLeaf().openFile(app.vault.getAbstractFileByPath('${S}/ACM输入输出.md')); return 1`);
  await sleep(2000);
  await run(`await app.workspace.getLeaf('tab').openFile(app.vault.getAbstractFileByPath('${S}/算法面经题目.md')); return 1`);
  await sleep(1500);
  await run(`${P} const l = app.workspace.getLeavesOfType('markdown').find((x) => x.view.file && x.view.file.basename === 'ACM输入输出'); app.workspace.setActiveLeaf(l, { focus: true }); await p.openOutlineSide('md'); return 1`);
  await sleep(2500);
  const move = async (pt) => { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt[0], y: pt[1] }); await sleep(600); };
  const center = (expr) => run(`const el = ${expr}; if (!el) return null; const b = el.getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]`);
  // 屏幕上每个图标（svg）：看得见吗（自己和外面每一层的透明度乘起来 > 0.05、没有 visibility:hidden、在屏幕里）；在不在"照常显示"的那几种东西里
  const icons = () => run(`const keep = '.onl-nb, .onl-sec, .onl-page-item, .onl-pin-item, .onl-shelf-head, .fo-item, .mod-root .workspace-tab-header:not(.workspace-tab-header-new-tab)';
    const vis = (el) => { let o = 1; for (let e = el; e && e !== document.documentElement; e = e.parentElement) { const cs = getComputedStyle(e); if (cs.visibility === 'hidden' || cs.display === 'none') return 0; o *= parseFloat(cs.opacity); } return o; };
    return [...document.querySelectorAll('svg')].filter((s) => { const r = s.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight && vis(s) > 0.05; })
      .map((s) => { const e = s.closest('[class]') && s.parentElement; const k = !!s.closest(keep); return { 类: (s.getAttribute('class') || '') + ' ← ' + (s.parentElement.className || '') + ' ← ' + (s.parentElement.parentElement && s.parentElement.parentElement.className || ''), 照常显示: k }; })`);
  // 1. 鼠标停在正文第一段字上
  const text = await center(`[...document.querySelectorAll('.workspace-split.mod-root .cm-line')].find((x) => x.textContent.includes('正文第一段'))`);
  await move(text || [500, 400]);
  const all = await icons();
  const extra = Array.isArray(all) ? all.filter((x) => !x.照常显示) : all;
  execSync(`screencapture -x "${out}/安静-1-平时.png"`);
  check('1. 鼠标停在正文的字上：看得见的图标只有笔记本、分区、页、标签页、红旗、层级箭头', Array.isArray(extra) && extra.length === 0, { 多出来的: extra, 照常显示的个数: Array.isArray(all) ? all.length - extra.length : null });
  // 2. 鼠标移到每一块 → 那一块的图标显示出来（透明度 1）
  const shown = (sel) => run(`const vis = (el) => { let o = 1; for (let e = el; e && e !== document.documentElement; e = e.parentElement) o *= parseFloat(getComputedStyle(e).opacity); return o; }; const el = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => x.getBoundingClientRect().width > 0); return el ? Math.round(vis(el) * 100) / 100 : null`);
  const areas = [
    ['右栏最上面那一排', '.mod-right-split .workspace-tab-header-container', '.mod-right-split .workspace-tab-header-container .workspace-tab-header'],
    ['标签页那一行的 +', '.mod-root .workspace-tab-header-container', '.mod-root .workspace-tab-header-new-tab'],
    ['右栏页列表的 + 添加页', '.onl-page-add', '.onl-page-add'],
    ['目录顶上的 1 2 3 4、专注按钮', '.fo-head', '.fo-recite'],
    ['左栏最底下库名那一行', '.workspace-sidedock-vault-profile', '.workspace-sidedock-vault-profile > *'],
    ['状态栏', '.status-bar', '.status-bar > *'],
  ];
  for (const [name, region, target] of areas) {
    const before = await shown(target);
    const c = await center(`[...document.querySelectorAll(${JSON.stringify(region)})].find((x) => x.getBoundingClientRect().width > 0)`);
    if (c) await move(c);
    const after = await shown(target);
    check(`2. ${name}：平时藏着，鼠标移过去显示`, before === 0 && after === 1, { 平时: before, 鼠标在那一块: after });
    if (name.startsWith('目录')) execSync(`screencapture -x "${out}/安静-2-鼠标在目录上.png"`);
    await move(text || [500, 400]);
  }
  // 鼠标在右栏某一页上 → "+ 添加页"还是藏着
  await move(await center(`[...document.querySelectorAll('.onl-pages .onl-page-item')].find((x) => x.getBoundingClientRect().width > 0)`));
  const onPage = await shown('.onl-page-add');
  execSync(`screencapture -x "${out}/安静-3-鼠标在某一页上.png"`);
  check('2. 鼠标在右栏某一页上："+ 添加页"还是藏着', onPage === 0, { 透明度: onPage });
  await move(text || [500, 400]);
  // 鼠标在目录的某个标题上 → 目录顶上那一排还是藏着
  await move(await center(`[...document.querySelectorAll('.fo-item')].find((x) => x.getBoundingClientRect().width > 0)`));
  const onHead = [await shown('.fo-head > *'), await shown('.fo-recite')];
  execSync(`screencapture -x "${out}/安静-4-鼠标在目录标题上.png"`);
  check('2. 鼠标在目录的某个标题上：顶上那一排还是藏着', onHead.every((x) => x === 0), { 透明度: onHead });
  await move(text || [500, 400]);
  // 代码块：鼠标移到代码块上 → 复制按钮（或编辑模式里代码块右上角的语言名、复制按钮）显示
  const codeBefore = await shown('.markdown-source-view.mod-cm6 .code-block-flair');
  // 编辑模式里复制按钮在代码块第一行（```python 那一行）的右边：鼠标移到那一行
  const cc = await center(`[...document.querySelectorAll('.workspace-split.mod-root .HyperMD-codeblock-begin')][0]`);
  if (cc) await move(cc);
  const codeAfter = await shown('.markdown-source-view.mod-cm6 .code-block-flair');
  check('2. 代码块右上角的复制按钮：平时藏着，鼠标移到代码块第一行（按钮在的那一行）显示', codeBefore === 0 && codeAfter === 1, { 平时: codeBefore, 鼠标在代码块第一行: codeAfter });
  check('没有报错', errors.length === 0, errors);
  const ok = results.filter(Boolean).length;
  log(`\n${ok}/${results.length} 项对`);
  fs.writeFileSync(`${out}/安静-结果.txt`, lines.join('\n'));
  ws.close();
  process.exit(ok === results.length ? 0 : 1);
})();
