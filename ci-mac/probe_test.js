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
  log(JSON.stringify(await run(`const w=W('${A}'), l=P.leavesOfWindow(w)[0], v=l.view; const k=app.keymap; const src=(o)=>{const r={}; for(const n of Object.getOwnPropertyNames(Object.getPrototypeOf(o))) r[n]=String(o[n]).slice(0,900); return r;};
   return { 减弱动画: w.matchMedia('(prefers-reduced-motion: reduce)').matches, 主: matchMedia('(prefers-reduced-motion: reduce)').matches, keymap: src(k), viewScope: v.scope && { n: v.scope.keys.length, p: v.scope.parent===app.scope, k: v.scope.keys.map(x=>x.modifiers+' '+x.key) }, appScope: src(app.scope), top: k.scope===app.scope, appkeys: app.scope.keys.map(x=>[x.modifiers,x.key,String(x.func).slice(0,500)]), T: [app.hotkeyManager.getDefaultHotkeys('workspace:new-tab'), app.hotkeyManager.getDefaultHotkeys('workspace:close')] }`), null, 1));
  check('没有报错', errors.length === 0, errors);
  const ok = results.filter(Boolean).length;
  log(`\n${ok}/${results.length} 项对`);
  fs.writeFileSync(`${out}/照微软便笺-结果.txt`, lines.join('\n'));
  ws.close();
  process.exit(ok === results.length ? 0 : 1);
})();
