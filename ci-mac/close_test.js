// 在 Mac 测试机上：别的软件盖着 Obsidian 主窗口时关便笺，用 zorder.py 看主窗口有没有跳到前面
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
    // 从现在起每一帧记一次，取的时候（rec）停：上栏上边在哪、菜单下边在哪、看不看得见上栏
    window.REC = (w) => { const d = w.document, t0 = performance.now(); w.onlRec = []; w.onlRecOn = t0; const f = () => { const b = d.querySelector('.onl-sticky-bar'), m = d.querySelector('.onl-sticky-menu'); const vis = w.getComputedStyle(b).opacity === '1'; w.onlRec.push([Math.round(performance.now() - t0), vis ? Math.round(b.getBoundingClientRect().bottom * 10) / 10 : 0, m ? Math.round(m.getBoundingClientRect().bottom * 10) / 10 : null, m ? m.offsetHeight : null, d.body.style.getPropertyValue('--onl-paper')]); if (w.onlRecOn === t0) w.requestAnimationFrame(f); }; w.requestAnimationFrame(f); };
    electron.remote.getCurrentWindow().setBounds({ x: 0, y: 40, width: 310, height: 700 }); return 1`);
  // 便笺里一个元素的中心在屏幕上的位置；sel 里的第 i 个
  const at = async (path, sel, i = 0) => run(`const w = ${path === '列表' ? 'LIST()' : `W('${path}')`}; if (!w) return null; const e = [...w.document.querySelectorAll(${JSON.stringify(sel)})][${i}]; if (!e) return null; const r = e.getBoundingClientRect(), b = w.electronWindow.getContentBounds(); return { x: b.x + r.left + r.width / 2, y: b.y + r.top + r.height / 2 }`);
  // 切到某个窗口：测试机上合成的鼠标点击有时只送到网页、系统不把窗口换成当前窗口（1.44.1、1.44.2 也一样，和插件无关），所以先请系统切过去再点
  const front = async (path) => { const ch = await run(`const w = ${path === '主窗口' ? 'window' : path === '列表' ? 'LIST()' : `W('${path}')`}; const e = w === window ? electron.remote.getCurrentWindow() : w.electronWindow; if (e.isFocused()) return false; e.focus(); return true`); if (ch) await sleep(400); };
  const click = async (path, sel, i = 0, how = 'click') => { const p = await at(path, sel, i); if (!p) { log(`没找到 ${path} ${sel}`); return null; } await front(path); hid(how, p.x, p.y); await sleep(250); return p; };
  const text = (path) => run(`const w = W('${path}'); const l = P.leavesOfWindow(w)[0]; return l.view.editor.getValue()`);
  // 一段动画：从第一次变的那一帧到最后一次变的那一帧
  const span = (rec, k) => { let a = -1, z = -1; for (let i = 1; i < rec.length; i++) if (rec[i][k] !== rec[i - 1][k]) { if (a < 0) a = i - 1; z = i; } return a < 0 ? null : { 毫秒: rec[z][0] - rec[a][0], 数: rec.slice(a, z + 1).map((r) => r[k]) }; };
  // 菜单从藏着的位置（-10）开始动，到停下：只算这一段
  const move = (r) => { const s = span(r.filter((x) => x[2] !== null), 2); return s; };
  const rec = async (path) => { const r = await run(`const w = W('${path}'); w.onlRecOn = 0; return w.onlRec`); if (!Array.isArray(r) || r.length < 5) log('录到的帧太少：' + JSON.stringify(r)); return Array.isArray(r) ? r : []; };

  const A = '笔记本/面经/算法/ACM输入输出.md', B = '笔记本/面经/算法/算法面经题目.md';
  const z = () => execFileSync(`${__dirname}/py/bin/python3`, [`${__dirname}/zorder.py`]).toString().trim();
  await run(`electron.remote.getCurrentWindow().setBounds({ x: 0, y: 40, width: 700, height: 660 }); return 1`);
  await run(`window.EV = []; addEventListener('focus', () => EV.push('主窗口变成当前窗口')); return 1`);
  // how：怎么关；n：开几张便笺
  const go = async (name, how, n) => {
    await run(`P.openDesktopCard(app.vault.getAbstractFileByPath('${A}'), 330, 80); return 1`); await sleep(2500);
    if (n === 2) { await run(`P.openDesktopCard(app.vault.getAbstractFileByPath('${B}'), 660, 80); return 1`); await sleep(2500); }
    execFileSync('open', ['-a', 'Calculator']); execFileSync('open', ['/tmp']); await sleep(2500);
    log(name + '\n  别的软件在前面：' + z());
    await front(A); await click(A, '.cm-content'); await sleep(500); log('  点了便笺：' + z());
    await run(`EV.length = 0; return 1`);
    if (how === '×') await click(A, '.onl-sticky-btn.is-close'); else hid('key', how, 'cmd');
    await sleep(1500); const a = z(); log('  关了便笺：' + a + '\n  主窗口：' + JSON.stringify(await run(`return EV`)).slice(0, 1500)); shot(name);
    await run(`for (const w of [...P._barWins]) if (w !== window && !w.closed) w.electronWindow.close(); return 1`); await sleep(1500);
    return a;
  };
  // 主窗口排在第几个窗口（最前面是 1）；没有 → 0
  const mainAt = (a) => a.split(' ‖ ')[0].split(' | ').findIndex((x) => x === 'Obsidian 0,40 700x660') + 1;
  for (const [name, how, n] of [['一张-点×', '×', 1], ['一张-⌘W', 'w', 1], ['两张-点×', '×', 2], ['一张-再点×', '×', 1], ['一张-第三次点×', '×', 1]]) {
    const a = await go(name, how, n); check(`${name}：便笺关掉了，别的软件的窗口还在主窗口前面`, mainAt(a) >= 3 && !a.includes('Obsidian 330,80 '), a);
  }
  // 关完以后主窗口还能照常用：点它、打开一页、打字
  await front('主窗口'); await sleep(500); const f = await run(`return [electron.remote.getCurrentWindow().isFocused(), electron.remote.getCurrentWindow().isFocusable()]`);
  check('关完以后主窗口还能当当前窗口', f[0] && f[1], f);
  check('没有报错', errors.length === 0, errors);
  const ok = results.filter(Boolean).length;
  log(`\n${ok}/${results.length} 项对`);
  fs.writeFileSync(`${out}/照微软便笺-结果.txt`, lines.join('\n'));
  ws.close();
  process.exit(ok === results.length ? 0 : 1);
})();
