// 在 Mac 测试机上用真的键鼠（hid.py）操作桌面便笺，和 Windows 测试机上量到的真 Microsoft 便笺（6.1.4.0）一项项对
// 用法：node sticky_ms_test.js 输出文件夹；库由 sticky_ms_test.sh 建；Obsidian 以 --remote-debugging-port=9222 启动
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
  await run(`window.P = app.plugins.plugins['onenote-layout'];
    window.W = (path) => [...P._barWins].find((w) => w !== window && !w.closed && w.document.body.hasClass('onl-sticky') && P.stickyPath(w) === path);
    window.LIST = () => { const l = app.workspace.getLeavesOfType('onenote-sticky-list')[0]; return l && l.getContainer().win; };
    window.HERE = () => [...P._barWins].filter((w) => w !== window && !w.closed).map((w) => { const b = w.electronWindow.getBounds(); return { path: P.stickyPath(w) || '列表', x: b.x, y: b.y, w: b.width, h: b.height, on: w.document.body.dataset.onlActive === '1' }; });
    // 从现在起每一帧记一次：上栏上边在哪、菜单下边在哪、看不看得见上栏
    window.REC = (w, ms) => { const d = w.document, t0 = performance.now(); w.onlRec = []; const f = () => { const b = d.querySelector('.onl-sticky-bar'), m = d.querySelector('.onl-sticky-menu'); const vis = w.getComputedStyle(b).opacity === '1'; w.onlRec.push([Math.round(performance.now() - t0), vis ? Math.round(b.getBoundingClientRect().bottom * 10) / 10 : 0, m ? Math.round(m.getBoundingClientRect().bottom * 10) / 10 : null, m ? m.offsetHeight : null]); if (performance.now() - t0 < ms) w.requestAnimationFrame(f); }; w.requestAnimationFrame(f); };
    electron.remote.getCurrentWindow().setBounds({ x: 0, y: 40, width: 310, height: 700 }); return 1`);
  // 便笺里一个元素的中心在屏幕上的位置；sel 里的第 i 个
  const at = async (path, sel, i = 0) => run(`const w = ${path === '列表' ? 'LIST()' : `W('${path}')`}; if (!w) return null; const e = [...w.document.querySelectorAll(${JSON.stringify(sel)})][${i}]; if (!e) return null; const r = e.getBoundingClientRect(), b = w.electronWindow.getContentBounds(); return { x: b.x + r.left + r.width / 2, y: b.y + r.top + r.height / 2 }`);
  const click = async (path, sel, i = 0, how = 'click') => { const p = await at(path, sel, i); if (!p) { log(`没找到 ${path} ${sel}`); return null; } hid(how, p.x, p.y); await sleep(250); return p; };
  const text = (path) => run(`const w = W('${path}'); const l = P.leavesOfWindow(w)[0]; return l.view.editor.getValue()`);
  // 一段动画：从第一次变的那一帧到最后一次变的那一帧
  const span = (rec, k) => { let a = -1, z = -1; for (let i = 1; i < rec.length; i++) if (rec[i][k] !== rec[i - 1][k]) { if (a < 0) a = i - 1; z = i; } return a < 0 ? null : { 毫秒: rec[z][0] - rec[a][0], 数: rec.slice(a, z + 1).map((r) => r[k]) }; };
  const rec = async (path) => { const r = await run(`return W('${path}').onlRec`); if (!Array.isArray(r) || r.length < 5) log('录到的帧太少：' + JSON.stringify(r)); return Array.isArray(r) ? r : []; };

  const A = '笔记本/面经/算法/ACM输入输出.md', DIR = '笔记本/面经/算法/';
  await run(`P.openDesktopCard(app.vault.getAbstractFileByPath('${A}'), 330, 60); return 1`);
  await sleep(3500);
  let h = await run(`return HERE()`);
  check('1. 没调过大小的便笺开出来是 304×311', h[0] && h[0].w === 304 && h[0].h === 311, h);
  shot('1-刚开');
  const foc = async (n) => { const r = []; for (let i = 0; i < 8; i++) { r.push(await run(`const c = electron.remote.BrowserWindow.getFocusedWindow(); return c ? c.getTitle().slice(0, 8) + c.id : null`)); await sleep(120); } log(n + ' ' + r.join(' | ') + ' 点的地方：' + await run(`return JSON.stringify([electron.remote.getCurrentWindow().getBounds(), HERE()])`)); };
  await run(`window.EV = []; const t0 = performance.now(); const add = (w, n) => { for (const t of ['focus', 'blur', 'mousedown', 'mouseup', 'click']) w.addEventListener(t, (e) => { if (e.target === w || /mouse|click/.test(t)) EV.push(Math.round(performance.now() - t0) + n + t); }, true); const of = w.focus.bind(w); w.focus = (...a) => { EV.push(Math.round(performance.now() - t0) + n + 'focus()' + new Error().stack.split('\\n').slice(2, 5).join(' ').slice(0, 300)); return of(...a); }; }; add(window, '主'); add(W('${A}'), '便笺'); return 1`);
  const ev = async (n) => log(n + ' 事件：' + JSON.stringify(await run(`const r = EV; window.EV = []; EV = window.EV; return r`)));
  hid('click', 200, 600); await foc('点主窗口'); await ev('点主窗口'); shot('p1');
  hid('move', 100, 400, 'wait', 0.5, 'click', 100, 400); await foc('慢慢点主窗口'); await ev('慢慢点');
  await run(`electron.remote.getCurrentWindow().focus(); return 1`); await foc('程序里切到主窗口'); await ev('程序切');
  hid('click', 480, 280); await foc('点便笺'); await ev('点便笺');
  hid('click', 200, 600); await foc('再点主窗口'); await ev('再点主窗口'); shot('p2');
  check('没有报错', errors.length === 0, errors);
  const ok = results.filter(Boolean).length;
  log(`\n${ok}/${results.length} 项对`);
  fs.writeFileSync(`${out}/照微软便笺-结果.txt`, lines.join('\n'));
  ws.close();
  process.exit(ok === results.length ? 0 : 1);
})();
