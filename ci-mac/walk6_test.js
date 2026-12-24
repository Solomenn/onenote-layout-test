// 折叠选中的一段字：右键折叠、点小符号展开收起、阅读模式、导出 Markdown 和 PDF（库由 walk5_test.sh 建）
// 用法：node walk5_test.js 输出文件夹；库由 walk5_test.sh 建；Obsidian 以 --remote-debugging-port=9222 启动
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
  const D = '笔记本/面经/算法/', see = (k, v) => log('★ ' + k + '：' + JSON.stringify(v));
  await run(`window.P = app.plugins.plugins['onenote-layout']; electron.remote.getCurrentWindow().setBounds({ x: 0, y: 40, width: 1010, height: 660 }); window.ED = () => L.view.editor; window.CM = () => L.view.editor.cm;
    window.SEL = (a, b) => { const t = ED().getValue(), i = t.indexOf(a), j = t.indexOf(b, i) + b.length; CM().dispatch({ selection: { anchor: i, head: j } }); CM().focus(); };
    window.SHOWN = () => CM().contentDOM.innerText.replace(/[\u200b\ufeff]/g, ''); window.MARKS = () => [...CM().contentDOM.querySelectorAll('.onl-fold')].map((x) => x.classList.contains('is-open'));
    window.OPEN = async (n, t) => { let f = app.vault.getAbstractFileByPath('${D}' + n + '.md'); if (f) await app.vault.modify(f, t); else f = await app.vault.create('${D}' + n + '.md', t); window.L = app.workspace.getLeaf(false); const st = L.getViewState(); await L.openFile(f, { state: { mode: 'source' } }); await new Promise((r) => setTimeout(r, 1500)); }; app.workspace.rightSplit.expand(); if (!P.outlineWinHost('md')) await P.openOutlineSide('md'); return 1`);
  const O = '<!--折叠-->', C = '<!--/折叠-->', W = (x) => O + '\n' + x + '\n' + C;
  const open = async (n, t) => { await run(`await OPEN(${JSON.stringify(n)}, ${JSON.stringify(t)}); return 1`); await sleep(600); };
  const st = () => run(`return { 屏幕上的字: SHOWN(), 符号: MARKS() }`), val = () => run(`return ED().getValue()`);
  const pos = (expr) => run(`const e = ${expr}; if (!e) return null; const r = e.getBoundingClientRect(), b = electron.remote.getCurrentWindow().getContentBounds(); return [b.x + r.left + r.width / 2, b.y + r.top + r.height / 2]`);
  const menu = () => run(`return [...document.querySelectorAll('.menu .menu-item-title')].map((x) => x.textContent).filter((x) => /折/.test(x))`);
  const cmd = async (a, b) => { await run(`SEL(${JSON.stringify(a)}, ${JSON.stringify(b)}); app.commands.executeCommandById('onenote-layout:fold-selection'); return 1`); await sleep(500); };
  const read = async (m) => { await run(`await new Promise((r) => setTimeout(r, 2300)); const s = L.getViewState(); s.state.mode = '${m}'; await L.setViewState(s); return 1`); await sleep(1300); };

  const MOD = process.platform === 'darwin' ? 'cmd' : 'cmd', cur = () => run(`const h = CM().state.selection.main; return [h.from, h.to, ED().getValue().slice(Math.max(0, h.from - 6), h.from) + '|' + ED().getValue().slice(h.from, h.from + 6)]`);
  const caret = (t, after = false) => run(`const i = ED().getValue().indexOf(${JSON.stringify(t)}) + ${after ? t.length : 0}; CM().dispatch({ selection: { anchor: i } }); CM().focus(); return 1`);
  const mk = (i = 0) => pos(`CM().contentDOM.querySelectorAll('.onl-fold')[${i}]`);
  const click = async (p, k = 'click') => { if (!p) { log('  （没找到要点的地方）'); return false; } hid(k, ...p); await sleep(700); return true; };
  const esc = async () => { hid('key', 'esc', '-'); await sleep(300); };
  const step = async (name, f) => { try { await f(); } catch (e) { log('走不下去 ' + name + '：' + e.message); } };
  const QA = ['## 第一题', '', '第一题的问法', '', W('### 思路甲\n\n答案甲，**重点**'), '', '第二题的问法 ' + O + '一行里的答案' + C + ' 后面的字', '', '- 要点一', '- 要点' + O + '二的答案' + C, '- 要点三', '', '末尾'].join('\n');

  let k = 0; const fresh = async (t) => { await open('新' + (++k), t); await sleep(300); }, items = () => run(`return [...document.querySelectorAll('.menu .menu-item-title')].map((x) => x.textContent).filter(Boolean)`), marks = () => run(`return MARKS()`);
  const L1 = '问题 ' + O + '答案' + C + ' 后面';
  const at = (n) => run(`CM().dispatch({ selection: { anchor: ${n} } }); CM().focus(); return 1`), textAt = (t) => run(`const p = ED().getValue().indexOf(${JSON.stringify(t)}), c = CM().coordsAtPos(p + 1), b = electron.remote.getCurrentWindow().getContentBounds(); return [b.x + c.left, b.y + (c.top + c.bottom) / 2]`);
  await run(`electron.remote.app.focus({ steal: true }); electron.remote.getCurrentWindow().focus(); return 1`);

  const wheel = (n) => { for (let q = 0; q < n; q++) execFileSync('xdotool', ['mousemove', '400', '400', 'click', '5']); };
  const body = Array.from({ length: 60 }, (_, i) => '第' + (i + 1) + '行答案').join('\n\n'), pl = () => run(`const b = CM().scrollDOM; return { 滚了: b.scrollTop, 全高: b.scrollHeight, 框高: b.clientHeight }`);
  await step('滚', async () => {
    for (const [n, t] of [['没有折叠', '开头\n\n' + body], ['有折叠', '开头\n\n' + W(body) + '\n\n末尾']]) {
      await fresh(t); if (n === '有折叠') await click(await mk(0)); see(n + ' 开始', await pl()); wheel(15); await sleep(900); see(n + ' 滚轮 15 格', await pl()); await sleep(2500); see(n + ' 再过 2.5 秒', await pl());
      await run(`CM().scrollDOM.scrollTop = 0; return 1`); await sleep(500); await run(`CM().scrollDOM.scrollTop = 1500; return 1`); await sleep(100); const a = await pl(); await sleep(1500); see(n + ' 程序滚到 1500', [a, await pl()]); shot('滚-' + n);
    }
  });
  check('没有报错', errors.length === 0, errors);
  const ok = results.filter(Boolean).length;
  log(`\n${ok}/${results.length} 项对`);
  fs.writeFileSync(`${out}/照微软便笺-结果.txt`, lines.join('\n'));
  ws.close();
  process.exit(ok === results.length ? 0 : 1);
})();
