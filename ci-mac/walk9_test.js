// 折叠的动画：展开、收起、折叠、取消折叠时，变化前后接得上、放完不留东西；每个动画停在几个时刻各截一张图
// 用法：node fold_anim_test.js 输出文件夹；库由 fold_anim_test.sh 建；Obsidian 以 --remote-debugging-port=9222 启动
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
  const F = '笔记本/面经/算法/折叠.md', H = process.env.HOME;
  const SRC = ['# 复习', '', '第一问 前面藏起来后面', '', '### 答案标题', '', '答案**粗**正文 ANSWERONE', '', '![[图甲.png|200]]', '', '```python', 'x = 1  # ANSWERCODE', 'y = 2', '```', '', '- 甲', '- 乙 ANSWERLIST', '- 丙', '', '| a | b |', '|---|---|', '| 1 | ANSWERCELL |', '', '最后一段 LASTLINE'].join('\n');
  await run(`window.P = app.plugins.plugins['onenote-layout']; electron.remote.getCurrentWindow().setBounds({ x: 0, y: 40, width: 1000, height: 660 }); const f = await app.vault.create('${F}', ${JSON.stringify(SRC)}); window.L = app.workspace.getLeaf(false); await L.openFile(f); window.ED = () => L.view.editor; window.CM = () => L.view.editor.cm;
    window.SEL = (a, b) => { const t = ED().getValue(), i = t.indexOf(a), j = t.indexOf(b, i) + b.length; CM().dispatch({ selection: { anchor: i, head: j } }); CM().focus(); };
    window.SHOWN = () => CM().contentDOM.innerText.replace(/[\u200b\ufeff]/g, ''); window.MARKS = () => [...CM().contentDOM.querySelectorAll('.onl-fold')].map((x) => x.classList.contains('is-open')); return 1`); await sleep(2500);
  const val = () => run(`return ED().getValue()`), shown = () => run(`return SHOWN()`), marks = () => run(`return MARKS()`);
  const mark = async (i = 0) => { const p = await run(`const e = CM().contentDOM.querySelectorAll('.onl-fold')[${i}]; if (!e) return null; const r = e.getBoundingClientRect(), b = electron.remote.getCurrentWindow().getContentBounds(); return [b.x + r.left + r.width / 2, b.y + r.top + r.height / 2]`); if (p) { hid('click', ...p); await sleep(500); } return !!p; };
  const cmd = async (a, b) => { await run(`SEL(${JSON.stringify(a)}, ${JSON.stringify(b)}); app.commands.executeCommandById('onenote-layout:fold-selection'); return 1`); await sleep(400); };
  const O = '<!--折叠-->', C = '<!--/折叠-->';
  await run(`electron.remote.app.focus({ steal: true }); electron.remote.getCurrentWindow().focus(); return 1`);
  const motion = (v) => send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: v }] });
  await motion('no-preference'); // 测试机的系统开着"减弱动态效果"
  const open = async (text) => { await run(`const p = '笔记本/面经/算法/动画.md'; let f = app.vault.getAbstractFileByPath(p); if (f) await app.vault.delete(f); f = await app.vault.create(p, ${JSON.stringify(text)}); await L.openFile(f, { state: { mode: 'source' } }); return 1`); await sleep(2600); };
  // 点第 i 个小符号（或做 act），马上把动画停住；返回 { 之前, 停在开头, 放完 } 时每一行的位置，并在 T 这几个时刻截图
  const T = [0, 40, 90, 150, 240];
  await run(`window.TOPS = () => [...CM().contentDOM.children].map((x) => { const r = x.getBoundingClientRect(); return [x.textContent.replace(/[\\u200b\\ufeff]/g, '').slice(0, 8), Math.round(r.top * 10) / 10, Math.round(r.bottom * 10) / 10]; }).filter((x) => x[0] && x[2] > 60 && x[1] < 680);
    window.CLICK = (i) => { const e = CM().contentDOM.querySelectorAll('.onl-fold')[i], r = e.getBoundingClientRect(); for (const t of ['pointerdown', 'mousedown', 'mouseup', 'click']) e.dispatchEvent(new (t === 'pointerdown' ? PointerEvent : MouseEvent)(t, { bubbles: true, cancelable: true, button: 0, clientX: r.left + 5, clientY: r.top + 5 })); };
    window.PLAY = () => (CM()._onlFoldPlay || []).filter((a) => a.playState !== 'finished' && a.playState !== 'idle'); return 1`);
  const film = async (name, act, wait = 0) => {
    const a = await run(`const before = TOPS(); ${act}; ${wait ? `await new Promise((r) => { const t0 = performance.now(), f = () => (PLAY().length || performance.now() - t0 > 800 ? r() : requestAnimationFrame(f)); f(); });` : ''} const p = window.HELD = PLAY(); p.forEach((x) => { x.pause(); x.currentTime = 0; }); return { before, n: p.length, start: TOPS() }`);
    const files = [];
    for (const t of T) { await run(`HELD.forEach((x) => { x.currentTime = ${t}; }); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); return 1`); const r = await send('Page.captureScreenshot', { format: 'png', clip: { x: 170, y: 40, width: 560, height: 480, scale: 1 } }); if (r.result) { const f = `${out}/${name}-${String(t).padStart(3, '0')}.png`; fs.writeFileSync(f, Buffer.from(r.result.data, 'base64')); files.push(f); } }
    await run(`HELD.forEach((x) => x.finish()); return 1`); await sleep(200);
    a.end = await run(`return TOPS()`); a.left = await run(`return [PLAY().length, document.querySelectorAll('.onl-fold-ghost').length, [...document.querySelectorAll('.cm-content > *')].filter((x) => x.getAnimations().length).length]`);
    return a;
  };
  const y = (list, t) => { const x = list.find((r) => r[0].startsWith(t)); return x ? x[1] : null; }, near = (a, b, d = 2) => a != null && b != null && Math.abs(a - b) <= d;
  const M = `第一题\n\n${O}\n### 思路\n\n答案第一段，**重点**在这里\n\n- 要点一\n- 要点二\n\n![[图甲.png|200]]\n\n答案最后一段\n${C}\n\n后面的字\n\n第二题 ${O}一行里的答案${C} 接着的字\n\n末尾`;
  await open(M);

  for (let n = 1; n <= 6; n++) {
    await run(`window.SAW = 0; window.EV = []; if (!window.HOOK) { window.HOOK = 1; for (const t of ['mousedown', 'mouseup', 'click']) document.addEventListener(t, (e) => EV.push(t + ':' + (e.target.closest && e.target.closest('.onl-fold') ? '符号' : e.target.className)), true); } const ob = setInterval(() => { window.SAW = Math.max(window.SAW, PLAY().length); }, 10); setTimeout(() => clearInterval(ob), 2500); return 1`);
    const f = await run(`return document.hasFocus()`); await mark(0); console.log('★ 真鼠标第 ' + n + ' 次：', JSON.stringify({ 点之前是当前窗口: f, 动画: await run(`return SAW`), 展开: (await marks())[0], 事件: await run(`return EV`) })); await sleep(600);
    if (n === 1) shot('真鼠标');
  }
  check('没有报错', errors.length === 0, errors);
  const ok = results.filter(Boolean).length;
  log(`\n${ok}/${results.length} 项对`);
  fs.writeFileSync(`${out}/照微软便笺-结果.txt`, lines.join('\n'));
  ws.close();
  process.exit(ok === results.length ? 0 : 1);
})();
