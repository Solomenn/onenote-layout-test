// 正文里的 [ ] 显示成平常的字，真链接照旧
// 用法：node bracket_test.js 输出文件夹；库由 bracket_test.sh 建；Obsidian 以 --remote-debugging-port=9222 启动
const { execFileSync } = require('child_process');
const fs = require('fs');
const WebSocket = require('ws');
const [out] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lines = [];
const log = (s) => { lines.push(s); console.log(s); };
const hid = (...a) => execFileSync(`${__dirname}/py/bin/python3`, [`${__dirname}/hid.py`, ...a.map(String)]);
(async () => {
  const page = (await (await fetch('http://127.0.0.1:9222/json')).json()).find((p) => p.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => ws.on('open', r));
  let n = 0; const wait = {}; const errors = [];
  ws.on('message', (m) => { const d = JSON.parse(m); if (d.id && wait[d.id]) { wait[d.id](d); delete wait[d.id]; } if (d.method === 'Runtime.exceptionThrown') errors.push(JSON.stringify(d.params.exceptionDetails.exception?.description)); });
  const send = (method, params = {}) => new Promise((r) => { const id = ++n; wait[id] = r; ws.send(JSON.stringify({ id, method, params })); });
  const run = async (expr) => { const r = await Promise.race([sleep(30000).then(() => ({ result: { exceptionDetails: { exception: { description: '等了 30 秒没回来' } } } })), send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true })]); return r.result?.exceptionDetails ? '出错：' + r.result.exceptionDetails.exception?.description : r.result?.result?.value; };
  await send('Runtime.enable');
  await run(`localStorage.setItem('enable-plugin-' + app.appId, 'true'); await app.plugins.setEnable(true); return 1`);
  await sleep(3000);
  await run(`const b = [...document.querySelectorAll('.modal button')].find((x) => /Trust author|信任/.test(x.textContent)); if (b) b.click(); return 1`);
  await sleep(2000);
  await run(`await app.plugins.enablePluginAndSave('onenote-layout'); app.setting?.close(); return 1`);
  await sleep(4000);
  log('Obsidian ' + (await run(`return electron.ipcRenderer.sendSync('version')`)) + '，插件 ' + (await run(`return app.plugins.manifests['onenote-layout'].version`)));
  const results = [];
  const check = (name, ok, s) => { results.push(ok); log(`${ok ? '对' : '不对'}  ${name}：${JSON.stringify(s)}`); };
  const shot = (name) => { try { execFileSync('screencapture', ['-x', `${out}/${name}.png`]); } catch (e) { log('截图失败 ' + name); } };
  const SRC = ['首行', '', '#### [ [ 0 ]* 2 for i in range(3) ]', '', '#### [[0] * 2 for i in range(3)]', '', '正文 dp[i][j] = a[0] 和 [ 0 ] 完', '', '- 列表 [x, y] 完', '', '真链接 [[题]] 和 [网站](https://example.com) 和 https://example.com 完', '', '脚注[^1] 引用 [文字][ref] 完', '', '- [ ] 待办', '', '[^1]: 脚注内容', '[ref]: https://example.com', '', '末尾'].join('\n');
  await run(`window.L = app.workspace.getLeaf(false); electron.remote.getCurrentWindow().setBounds({ x: 0, y: 40, width: 1000, height: 700 }); const f = await app.vault.create('笔记本/面经/算法/方括号.md', ${JSON.stringify(SRC)}); await L.openFile(f); window.CM = () => L.view.editor.cm; return 1`); await sleep(2500);
  // 每一行里每一小段字：字、class、颜色、有没有下划线、鼠标样子
  const look = () => run(`const out = {}; for (const l of CM().contentDOM.querySelectorAll('.cm-line')) { const w = document.createTreeWalker(l, 4), a = []; while (w.nextNode()) { const e = w.currentNode.parentElement, c = getComputedStyle(e); let u = false; for (let x = e; x && x !== l; x = x.parentElement) if (getComputedStyle(x).textDecorationLine.includes('underline')) u = true; a.push([w.currentNode.data, e.className.replace(/cm-formatting-header\\S*/g, ''), c.color, u, c.cursor]); } if (a.length) out[l.textContent] = { 行色: getComputedStyle(l).color, a }; } return out`);
  const caret = (t) => run(`CM().dispatch({ selection: { anchor: CM().state.doc.toString().indexOf(${JSON.stringify(t)}) } }); CM().focus(); return 1`);
  const res = {};
  await caret('首行'); await sleep(600); res.离开 = await look(); shot('方括号-光标在别处');
  await caret('[ [ 0'); await sleep(600); res.标题上 = await look(); shot('方括号-光标在标题上');
  for (const k in res) { log('—— ' + k); for (const l in res[k]) log(JSON.stringify([l, res[k][l].行色, res[k][l].a])); }
  const all = Object.values(res).flatMap((r) => Object.entries(r)), find = (t) => all.filter(([l]) => l.includes(t)).flatMap(([l, x]) => x.a.map((y) => ({ t: y[0], c: y[1], color: y[2], u: y[3], cur: y[4] })));
  const bad = ['range(3)', 'dp[i]', '列表'].flatMap((t) => find(t)).filter((x) => x.u || /link/.test(x.c) && x.cur === 'pointer');
  check('1. 方括号里的字：没有下划线，不像链接', bad.length === 0, bad);
  const colors = ['range(3)'].flatMap((t) => find(t)).filter((x) => /[a-z0-9]/.test(x.t)).map((x) => x.color); check('2. 标题里方括号内外同一个颜色', new Set(colors).size === 1, [...new Set(colors)]);
  const real = find('真链接').filter((x) => ['题', '网站', 'https://example.com'].includes(x.t)); check('3. 真链接照旧有链接的样子', real.length >= 3 && real.every((x) => x.color !== colors[0]), real);
  // 真鼠标停上去
  const seg = async (line, t) => run(`const l = [...CM().contentDOM.querySelectorAll('.cm-line')].find((x) => x.textContent.includes(${JSON.stringify(line)})); if (!l) return null; const w = document.createTreeWalker(l, 4); while (w.nextNode()) { const i = w.currentNode.data.indexOf(${JSON.stringify(t)}); if (i < 0) continue; const r = document.createRange(); r.setStart(w.currentNode, i); r.setEnd(w.currentNode, i + ${t.length}); const b = r.getBoundingClientRect(), g = electron.remote.getCurrentWindow().getContentBounds(), c = getComputedStyle(w.currentNode.parentElement); let u = false; for (let x = w.currentNode.parentElement; x && x !== l; x = x.parentElement) if (getComputedStyle(x).textDecorationLine.includes('underline')) u = true; return { x: g.x + b.left + b.width / 2, y: g.y + b.top + b.height / 2, 颜色: c.color, 下划线: u, 正文色: getComputedStyle(l).color }; } return null`);
  await run(`electron.remote.getCurrentWindow().focus(); return 1`); await caret('首行'); await sleep(500);
  for (const [n, line, t] of [['标题里 [ [ 0 ]* 2 … ]', '[ [ 0', 'for i'], ['a[0]', '正文 dp', '0'], ['dp[i][j] 的 j', '正文 dp', 'j']]) {
    const a = await seg(line, t); if (!a) { check('4. 鼠标停在 ' + n, false, '找不到'); continue; }
    hid('move', a.x, a.y); await sleep(700); const b = await seg(line, t); shot('方括号-停在' + t.replace(/\W/g, '')); check('4. 鼠标停在 ' + n + '：颜色不变、没有下划线', b.颜色 === b.正文色 && !b.下划线, b);
  }
  const lines2 = () => run(`return [...CM().contentDOM.querySelectorAll('.cm-line')].map((x) => x.textContent.replace(/[\u200b\ufeff]/g, ''))`);
  let l2 = await lines2(); check('5. dp[i][j] 全部显示；真的引用链接 [文字][ref] 还是链接', l2.some((x) => x.startsWith('正文 dp[i][j] = a[0]')) && l2.some((x) => x.includes('引用 文字 完')), l2);
  let a = await seg('正文 dp', 'i'); hid('click', a.x, a.y); await sleep(1200); check('6. 点 dp[i][j] 里的 i：不跳走，光标就在那里', await run(`return L.view.file.path.endsWith('方括号.md') && CM().state.doc.lineAt(CM().state.selection.main.head).text.startsWith('正文')`), await run(`return CM().state.selection.main.head`));
  await run(`const v = CM(); v.dispatch({ changes: { from: v.state.doc.length, insert: '\\n\\n#### 新写 ' }, selection: { anchor: v.state.doc.length + 9 }, userEvent: 'input' }); v.dispatch({ selection: { anchor: v.state.doc.length } }); v.focus(); return 1`); hid('type', 'g[x][y][z] h'); await sleep(700); await caret('首行'); await sleep(600);
  l2 = await lines2(); const src = await run(`return CM().state.doc.toString()`); shot('方括号-新打的'); check('7. 现打的 g[x][y][z]：光标走开以后也全部显示，原文没被改', l2.some((x) => x.startsWith('新写 g[x][y][z]')) && src.startsWith(SRC) && src.includes('#### 新写 g[x][y][z]'), l2.slice(-3));
  await run(`const v = CM(); v.dispatch({ changes: { from: v.state.doc.length, insert: '\\n\\n[y]: https://example.com\\n' } }); return 1`); await sleep(800); l2 = await lines2(); check('8. 给 y 写了网址以后：又是链接', !l2.some((x) => x.startsWith('新写 g[x][y][z]')), l2.slice(-5));
  // 方括号的各种写法：光标在别处时，看到的字和原文一样
  const MANY = ['dp [ i - 1 ] [ j ], dp [ i ] [j - 1]', 'dp[i - 1] [j]', 'a[i] [j] [k]', 'a[b[i]][j]', 'a[][i]', 'a[i]: b', '[k]: 3', 'a[i][j](k)', '> a[i] [j]', '- a[i] [j]'];
  await run(`const f = await app.vault.create('笔记本/面经/算法/方括号多.md', ${JSON.stringify(MANY.join('\n\n') + '\n\nnums[i] [[题]] [网站](https://x.com) ![a][b]\n\n末尾')}); await L.openFile(f); const c = CM(); c.dispatch({ selection: { anchor: c.state.doc.length } }); return 1`); await sleep(2000);
  const got = await run(`return [...CM().contentDOM.querySelectorAll('.cm-line')].map((x) => x.innerText.replace(/\\u200b/g, '')).filter((x) => x.trim())`); shot('方括号-各种写法');
  check('9. 隔着空格、套着、空的、后面有冒号的方括号都照原样显示', MANY.every((x) => got.includes(x)), got);
  check('10. 同一行里的双链、[文字](网址) 还是链接', got.some((x) => x.startsWith('nums[i] 题 网站')), got.at(-2));
  log(errors.length ? '网页报错：' + errors.join('\n') : '网页报错：没有');
  log(results.every(Boolean) ? '全部对' : '有不对的');
  fs.writeFileSync(`${out}/方括号-结果.txt`, lines.join('\n'));
  process.exit(results.every(Boolean) ? 0 : 1);
})().catch((e) => { log('测试出错 ' + e.stack); fs.writeFileSync(`${out}/方括号-结果.txt`, lines.join('\n')); process.exit(1); });
