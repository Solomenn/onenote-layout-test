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
  const M = `第一题\n\n${O}\n### 思路\n\n答案第一段，**重点**在这里\n\n- 要点一\n- 要点二\n\n![[图甲.png|100]]\n\n答案最后一段\n${C}\n\n后面的字\n\n第二题 ${O}一行里的答案${C} 接着的字\n\n末尾`;
  await open(M);
  let a = await film('1-展开', 'CLICK(0)'); check('1. 展开好几行：后面的字从原来的位置出发，移到新位置', a.n > 5 && near(y(a.before, '后面'), y(a.start, '后面')) && (y(a.end, '后面') === null || y(a.end, '后面') > y(a.before, '后面') + 100), a); check('1b. 放完不留东西', a.left.join() === '0,0,0', a.left);
  const raw = () => run(`return CM().contentDOM.innerText.split('\\n').filter((x) => /^###|\\*\\*/.test(x))`); const w1 = await raw(); await sleep(2500); check('1c. 展开以后看不到 ###、** 这些符号', (await raw()).length === 0 && w1.length === 0, [w1, await raw()]);
  a = await film('2-收起', 'CLICK(0)'); check('2. 收起：回到原来的样子，放完不留东西', near(y(a.end, '第二题'), y(a.end, '后面') + 60, 20) && a.left.join() === '0,0,0' && a.n > 3, a);
  const inl = async () => run(`const w = document.createTreeWalker(CM().contentDOM, 4); let n; while ((n = w.nextNode())) if (n.data.includes('接着的字')) { const r = document.createRange(); r.setStart(n, n.data.indexOf('接')); r.setEnd(n, n.data.length); return Math.round(r.getBoundingClientRect().left * 10) / 10; } return null`);
  let x0 = await inl(); a = await film('3-一行里展开', 'CLICK(1); window.X0 = null'); await sleep(100); let x1 = await inl(); check('3. 展开一行里的字：后面的字让开', a.n >= 2 && x1 > x0 + 60 && a.left.join() === '0,0,0', { x0, x1, n: a.n, left: a.left });
  a = await film('4-一行里收起', 'CLICK(1)'); let x2 = await inl(); check('4. 收起一行里的字：回到原来的位置', near(x2, x0, 1) && a.n >= 2 && a.left.join() === '0,0,0', { x2, x0, n: a.n, left: a.left });
  // 刚折起来、取消折叠
  const N = '开头\n\n要折的第一段\n\n要折的第二段\n\n要折的第三段\n\n后面的字\n\n末尾';
  await open(N); a = await film('5-折起来', `SEL('要折的第一段', '要折的第三段'); app.commands.executeCommandById('onenote-layout:fold-selection')`); check('5. 选中三段折起来：后面的字平滑移上来', near(y(a.before, '后面'), y(a.start, '后面')) && y(a.end, '后面') < y(a.before, '后面') - 60 && a.left.join() === '0,0,0', a);
  a = await film('6-取消折叠', `CM().dispatch({ selection: { anchor: ED().getValue().indexOf('${O}') } }); app.commands.executeCommandById('onenote-layout:fold-selection')`); check('6. 取消折叠：字露出来，后面的字移下去', near(y(a.before, '后面'), y(a.start, '后面')) && (await val()) === N && a.n > 3 && a.left.join() === '0,0,0', a);
  // 引用框、表格
  await open(`开头\n\n> [!note] 提示\n> 框里 ${O}答案**粗**${C} 第一行\n\n| 题 | 答 |\n|---|---|\n| 一 | ${O}cellword${C} |\n| 二 | other |\n\n末尾`);
  a = await film('7-引用框展开', 'CLICK(0)', 1); check('7. 引用框里展开', a.n >= 2 && a.left[0] === 0, { n: a.n, left: a.left }); a = await film('7b-引用框收起', 'CLICK(0)', 1); check('7b. 引用框里收起', a.n >= 2 && a.left[0] === 0, { n: a.n, left: a.left });
  a = await film('8-格子展开', 'CLICK(1)', 1); check('8. 表格格子里展开', a.n >= 2 && a.left[0] === 0, { n: a.n, left: a.left }); a = await film('8b-格子收起', 'CLICK(1)', 1); check('8b. 表格格子里收起', a.n >= 2 && a.left[0] === 0, { n: a.n, left: a.left });
  // 很长的答案：滚到中间，右键收起
  await open(`开头\n\n${O}\n${Array.from({ length: 80 }, (_, i) => `第${i + 1}行答案`).join('\n\n')}\n${C}\n\n后面的字\n\n末尾`); await run(`CLICK(0); return 1`); await sleep(1800); await run(`CM().scrollDOM.scrollTop = 1800; return 1`); await sleep(800);
  await run(`const p = ED().getValue().indexOf('第34行'); CM().dispatch({ selection: { anchor: p } }); return 1`); const act = `let it; const m = { addItem(f) { const i = { setTitle(t) { i.t = t; return i; }, setIcon() { return i; }, setSection() { return i; }, onClick(f) { if (i.t === '收起') it = f; return i; } }; f(i); return m; }, addSeparator() { return m; }, setUseNativeMenu() { return m; }, items: [] }; app.workspace.trigger('editor-menu', m, ED(), L.view); it()`;
  a = await film('9-长答案收起', act); check('9. 长答案滚到中间收起："···"和后面的字都在屏幕上，放完不留东西', y(a.end, '后面') != null && a.n > 2 && a.left.join() === '0,0,0', { n: a.n, end: a.end, left: a.left });
  // 连着点：每次间隔 60 毫秒点 7 下
  await open(M); const t0 = await run(`return TOPS()`); await run(`for (let i = 0; i < 6; i++) { CLICK(0); await new Promise((r) => setTimeout(r, 60)); } return 1`); await sleep(700); const t1 = await run(`return [TOPS(), document.querySelectorAll('.onl-fold-ghost').length, PLAY().length]`); check('10. 连着快点 6 下：最后和没点之前一样，不留东西', JSON.stringify(t0) === JSON.stringify(t1[0]) && !t1[1] && !t1[2] && (await val()) === M, { t0, t1 });
  // 真的放一遍，看每一帧隔多久
  const fps = await run(`const out = []; for (const w of [1, 2]) { CLICK(0); const t = []; await new Promise((r) => { const f = (n) => { t.push(n); if (n - t[0] < 320) requestAnimationFrame(f); else r(); }; requestAnimationFrame(f); }); const d = t.slice(1).map((x, i) => x - t[i]); out.push({ 帧数: d.length, 最长一帧毫秒: Math.round(Math.max(...d)) }); await new Promise((r) => setTimeout(r, 200)); } return out`); log('★ 真的放一遍（展开、收起）：' + JSON.stringify(fps));
  // 鼠标真的点一下，也有动画
  await run(`window.SAW = 0; document.addEventListener('click', () => { const t0 = performance.now(), f = () => { window.SAW = Math.max(window.SAW, PLAY().length); if (performance.now() - t0 < 400) requestAnimationFrame(f); }; requestAnimationFrame(f); }, { capture: true, once: true }); return 1`); await mark(0); await sleep(700); check('11. 用鼠标点：有动画，也真的展开了', (await run(`return SAW`)) > 5 && (await marks())[0] === true, await run(`return SAW`));
  await open(Array.from({ length: 9 }, (_, i) => '上面' + (i + 1)).join('\n\n') + `\n\n${O}\n答案1\n\n答案2\n\n答案3\n${C}\n\n` + Array.from({ length: 30 }, (_, i) => '下面' + (i + 1)).join('\n\n')); await sleep(800); const dy = await run(`const b = CM().scrollDOM.getBoundingClientRect(), r = CM().contentDOM.querySelector('.onl-fold').getBoundingClientRect(); return b.bottom - r.bottom`); await run(`CM().scrollDOM.scrollTop += ${'$'}{15 - dy}; return 1`); await sleep(300);
  const roll = await run(`CLICK(0); const t0 = performance.now(), out = []; await new Promise((r) => { const f = () => { out.push(Math.round(CM().scrollDOM.scrollTop)); if (performance.now() - t0 < 900) requestAnimationFrame(f); else r(); }; f(); }); const e = [...CM().contentDOM.querySelectorAll('.cm-line')].find((x) => x.textContent === '答案3').getBoundingClientRect(); return { 滚动经过: [...new Set(out)], 整个答案看得见: e.bottom <= CM().scrollDOM.getBoundingClientRect().bottom }`); check('13. 在屏幕底下展开：平滑滚上去，不是一下跳过去', roll.整个答案看得见 && roll.滚动经过.length > 5, roll); await open(M); await run(`CLICK(0); return 1`);
  await sleep(500); await motion('reduce'); await run(`CLICK(0); window.R = PLAY().length; return 1`); check('12. 系统开着"减弱动态效果"：没有动画，照样收起', (await run(`return R`)) === 0 && (await marks())[0] === false, await run(`return R`)); await motion('');
  check('没有报错', errors.length === 0, errors);
  const ok = results.filter(Boolean).length;
  log(`\n${ok}/${results.length} 项对`);
  fs.writeFileSync(`${out}/照微软便笺-结果.txt`, lines.join('\n'));
  ws.close();
  process.exit(ok === results.length ? 0 : 1);
})();
