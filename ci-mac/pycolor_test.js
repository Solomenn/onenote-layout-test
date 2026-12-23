// 在 Mac 测试机上看 python 代码块的颜色和 claude.ai 渲染的代码页是不是一个字一个字都一样（编辑模式、阅读模式各看一遍，各截一张图）
// 用法：node pycolor_test.js 输出文件夹 pycolor_ref.json；库由 pycolor_test.sh 建（笔记本/测试笔记本/代码/代码.md 是一篇空笔记）
// pycolor_ref.json：参考页里的 13 段代码，每段 { text: 代码, want: 每个字该是什么颜色（k 紫、f 蓝、o 橙、n 青、- 黑），和 text 一样长 }
const { execSync } = require('child_process');
const fs = require('fs');
const WebSocket = require('ws');
const [out, refPath] = process.argv.slice(2);
const ref = JSON.parse(fs.readFileSync(refPath, 'utf8'));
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
  await run(`app.changeTheme && app.changeTheme('moonstone'); const w = window.electron.remote.getCurrentWindow(); w.setBounds({ x: 0, y: 30, width: 1020, height: 700 }); return 1`);
  log('Obsidian ' + (await run(`return electron.ipcRenderer.sendSync('version')`)) + '，插件 ' + (await run(`return app.plugins.manifests['onenote-layout'].version`)));
  const results = [];
  const check = (name, ok, s) => { results.push(ok); log(`${ok ? '对' : '不对'}  ${name}：${JSON.stringify(s)}`); };
  const shot = (name) => execSync(`screencapture -x "${out}/颜色-${name}.png"`);

  // 笔记写成：标题，然后 13 段 python 代码块
  const md = '# 代码\n\n' + ref.map((b) => '```python\n' + b.text + '\n```\n').join('\n');
  await run(`await app.vault.modify(app.vault.getAbstractFileByPath('笔记本/测试笔记本/代码/代码.md'), ${JSON.stringify(md)}); return 1`);
  await run(`await app.workspace.getLeaf().openFile(app.vault.getAbstractFileByPath('笔记本/测试笔记本/代码/代码.md')); return 1`);
  await sleep(2500);
  const setMode = (mode) => run(`const v = app.workspace.getActiveViewOfType(require('obsidian').MarkdownView); const st = v.getState(); st.mode = ${JSON.stringify(mode)}; st.source = false; await v.setState(st, {}); return 1`);

  // 浏览器里一个元素下面每个字显示出来的颜色：返回 [[这个字, 颜色]]（颜色是 rgb(…) 文字）
  const COLORS = `{ 'rgb(129, 1, 193)': 'k', 'rgb(0, 80, 194)': 'f', 'rgb(184, 80, 4)': 'o', 'rgb(0, 128, 127)': 'n', 'rgb(21, 24, 31)': '-' }`;
  // 比一行（或一整块）：got 是屏幕上的 [[字, 颜色字母]]，text、want 是参考的；空格不比
  const compare = (got, text, want, where, bad) => {
    if (got.map((x) => x[0]).join('') !== text) { bad.push(`${where} 字对不上：${JSON.stringify(got.map((x) => x[0]).join('').slice(0, 60))}`); return 0; }
    let k = 0;
    for (let i = 0; i < text.length; i++) {
      if (/\s/.test(text[i])) continue;
      k++;
      if (got[i][1] !== want[i]) bad.push(`${where} ${JSON.stringify(text.slice(Math.max(0, i - 8), i + 8))} 里的 "${text[i]}"：该是 ${want[i]}，显示的是 ${got[i][1]}`);
    }
    return k;
  };

  // 1. 编辑模式（实时预览）：光标放在标题上，屏幕上看得见的代码行一行行比
  await setMode('source');
  await sleep(1500);
  await run(`const ed = app.workspace.activeEditor.editor; ed.setCursor({ line: 0, ch: 0 }); ed.scrollTo(0, 0); return 1`);
  await sleep(1500);
  shot('1-编辑模式');
  const edLines = await run(`const C = ${COLORS}; return [...document.querySelectorAll('.workspace-leaf.mod-active .cm-line.onl-py-line')].map((line) => {
    const got = []; const w = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    while (w.nextNode()) { const c = C[getComputedStyle(w.currentNode.parentElement).color] || getComputedStyle(w.currentNode.parentElement).color; for (const ch of w.currentNode.textContent) got.push([ch, c]); }
    return got; })`);
  {
    const refLines = ref.flatMap((b) => { const t = b.text.split('\n'), wv = b.want.split('\n'); return t.map((x, i) => [x, wv[i]]); });
    const bad = []; let chars = 0;
    const m = Array.isArray(edLines) ? edLines.length : 0;
    for (let i = 0; i < m; i++) chars += compare(edLines[i].filter((x) => x[0] !== '\u200b'), refLines[i][0], refLines[i][1], `编辑模式第 ${i + 1} 行代码`, bad);
    check(`编辑模式：屏幕上 ${m} 行代码、${chars} 个字的颜色和参考一样`, m >= 10 && bad.length === 0, bad.slice(0, 8));
  }

  // 2. 阅读模式：每个代码块整块比
  await run(`app.commands.executeCommandById('markdown:toggle-preview'); return 1`);
  await sleep(2500);
  log('现在是：' + (await run(`return app.workspace.getActiveViewOfType(require('obsidian').MarkdownView).getMode()`)));
  shot('2-阅读模式');
  const rdBlocks = await run(`const C = ${COLORS}; return [...document.querySelectorAll('.workspace-leaf.mod-active .markdown-reading-view pre > code')].map((code) => {
    const got = []; const w = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
    while (w.nextNode()) { const c = C[getComputedStyle(w.currentNode.parentElement).color] || getComputedStyle(w.currentNode.parentElement).color; for (const ch of w.currentNode.textContent) got.push([ch, c]); }
    return got; })`);
  {
    const bad = []; let chars = 0;
    const m = Array.isArray(rdBlocks) ? rdBlocks.length : 0;
    for (let i = 0; i < m; i++) { let g = rdBlocks[i]; if (g.length && g[g.length - 1][0] === '\n') g = g.slice(0, -1); chars += compare(g, ref[i].text, ref[i].want, `阅读模式第 ${i + 1} 段`, bad); }
    check(`阅读模式：${m} 段代码、${chars} 个字的颜色和参考一样`, m >= 3 && bad.length === 0, bad.slice(0, 8));
  }

  check('没有报错', errors.length === 0, errors);
  const ok = results.filter(Boolean).length;
  log(`\n${ok}/${results.length} 项对`);
  fs.writeFileSync(`${out}/颜色-结果.txt`, lines.join('\n'));
  ws.close();
  process.exit(ok === results.length ? 0 : 1);
})();
