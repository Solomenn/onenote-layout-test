// 点开隐藏的字时页面和光标不跳到最下面；右键图片剪切、粘贴
// 用法：node fold_open_test.js 输出文件夹；库由 fold_open_test.sh 建；Obsidian 以 --remote-debugging-port=9222 启动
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
  const O = '<!--折叠-->', C = '<!--/折叠-->', J = JSON.stringify, D = '笔记本/面经/算法';
  await run(`window.P = app.plugins.plugins['onenote-layout']; electron.remote.getCurrentWindow().setBounds({ x: 0, y: 40, width: 1000, height: 660 }); window.L = app.workspace.getLeaf(false); window.CM = () => L.view.editor.cm; return 1`);
  const long = (a, n) => Array.from({ length: n }, (_, i) => `${a}第${i + 1}行。`).join('\n\n');
  const openDoc = async (name, text) => { const r = await run(`const p = '${D}/${name}.md'; let f = app.vault.getAbstractFileByPath(p); if (f) await app.vault.modify(f, ${J(text)}); else f = await app.vault.create(p, ${J(text)}); await L.openFile(f); return 1`); if (r !== 1) log('打不开 ' + r); await sleep(2500); };
  const at = (js) => run(`${js}; if (!e) return null; const r = e.getBoundingClientRect(), b = electron.remote.getCurrentWindow().getContentBounds(); return { x: b.x + r.left, y: b.y + r.top + r.height / 2, w: r.width }`);
  // 点 js 找到的东西，side：0.2 左边、0.8 右边；看点之前、点之后 2 秒：标题"## 题"在屏幕上的位置、光标在第几行、滚动
  const state = () => run(`const s = CM().state, h = s.selection.main.head, t = s.doc.toString().indexOf('## 题'), c = CM().coordsAtPos(t); return { 题的位置: c ? Math.round(c.top) : null, 滚到: Math.round(CM().scrollDOM.scrollTop), 光标行: s.doc.lineAt(h).number, 共几行: s.doc.lines, 光标处: s.doc.lineAt(h).text.slice(0, 14) }`);
  const poke = async (js, side) => { const p = await at(js); if (!p || !p.x) return null; const a = await state(); hid('click', p.x + p.w * side, p.y); await sleep(2200); return { a, b: await state() }; };
  const still = (r) => !!r && r.a.题的位置 !== null && r.b.题的位置 !== null && Math.abs(r.a.题的位置 - r.b.题的位置) < 6;
  const caret = (find, off = 0) => run(`const i = CM().state.doc.toString().indexOf(${J(find)}); CM().dispatch({ selection: { anchor: i + ${off} } }); CM().focus(); return 1`);
  const T = `${long('前面', 4)}\n\n## 题\n\n${O}\n### 答案\n\n${long('答案', 40)}\n${C}\n\n${long('后面', 30)}`;
  const F1 = `const e = CM().contentDOM.querySelector('.onl-fold')`;
  for (const [n, side] of [['左半边', 0.2], ['右半边', 0.85]]) {
    await openDoc('长答案' + n, T); await caret('前面第1行'); await sleep(300);
    const r = await poke(F1, side); shot('点开-' + n);
    check(`1. 点"···"的${n}：题目留在原处，光标不动`, still(r) && r.b.光标行 === r.a.光标行, r);
    const k = await poke(F1, 0.5); check(`2. 再点小箭头收起（${n}）：题目留在原处`, still(k), k);
  }
  await openDoc('刚折好', T); await caret(C, C.length); await sleep(300);
  let r = await poke(F1, 0.5); shot('点开-光标原来在后面');
  check('3. 光标原来紧挨在"···"后面，点开：光标留在点的地方，不到答案最下面', still(r) && r.b.光标行 < 15, r);
  await openDoc('一行里', `${long('前面', 4)}\n\n## 题\n\n开头${O}${'很长的一段字，'.repeat(120)}${C}结尾\n\n${long('后面', 30)}`); await caret('结尾'); await sleep(300);
  r = await poke(F1, 0.85); check('4. 一行里折了很长一段，点开', still(r) && r.b.光标行 === r.a.光标行, r);
  // Obsidian 自己的折叠：标题左边的小三角、标题后面的省略号
  await openDoc('自带折叠', T.replace(O + '\n', '').replace('\n' + C, '').replace('### 答案', '答案').replace('后面第1行', '## 下一题\n\n后面第1行')); await caret('前面第1行');
  await run(`const n = CM().state.doc.toString().split('\\n').indexOf('## 题'); L.view.currentMode.applyFoldInfo({ folds: [{ from: n, to: CM().state.doc.toString().split('\\n').indexOf('## 下一题') - 1 }], lines: CM().state.doc.lines }); return 1`); await sleep(900); shot('自带-收着');
  const E = `const e = CM().contentDOM.querySelector('.cm-foldPlaceholder')`;
  r = await poke(E, 0.85); shot('自带-点省略号'); check('5. Obsidian 自带折叠，点标题后面的省略号', still(r) && r.b.光标行 < 15, r);
  await run(`const n = CM().state.doc.toString().split('\\n').indexOf('## 题'); L.view.currentMode.applyFoldInfo({ folds: [{ from: n, to: CM().state.doc.toString().split('\\n').indexOf('## 下一题') - 1 }], lines: CM().state.doc.lines }); return 1`); await sleep(900);
  r = await poke(`const e = [...CM().contentDOM.querySelectorAll('.cm-line')].find((x) => x.textContent.includes('题')).querySelector('.collapse-indicator, .cm-fold-indicator .collapse-icon, .cm-fold-indicator')`, 0.5); check('6. Obsidian 自带折叠，点标题左边的小三角', still(r) && r.b.光标行 < 15, r);
  // 右键图片剪切、粘贴
  const IMG = '甲段\n\n![[图甲.png|200]]\n\n乙段 ![说明](tu%20yi.png) 尾巴\n\n> [!note] 框\n> 里面 ![[图甲.png|100]] 字\n\n| a | b |\n|---|---|\n| ![[图甲.png\\|50]] | 格 |\n\n丙段\n';
  const text = () => run(`return CM().state.doc.toString()`);
  const menuAt = async (js) => { await run(`${js}; if (e) e.scrollIntoView({ block: 'center' }); return 1`); await sleep(700); const p = await at(js); if (!p || !p.x) return null; hid('right', p.x + p.w / 2, p.y); await sleep(900); return run(`return [...document.querySelectorAll('.menu .menu-item')].map((x) => x.textContent.trim())`); };
  const pick = async (t) => { const p = await at(`const e = [...document.querySelectorAll('.menu .menu-item')].find((x) => x.textContent.trim() === '${t}')`); if (p) hid('click', p.x + 40, p.y); await sleep(900); };
  const img = (i) => `const e = [...CM().contentDOM.querySelectorAll('img:not(.cm-widgetBuffer)')][${i}]`;
  await openDoc('图片', IMG); await caret('丙段'); await sleep(500);
  let m = await menuAt(img(0)); shot('图片-右键'); await pick('剪切'); let v = await text();
  check('7. 右键独占一行的图：剪切后这一行没了，别的都在', m && m[0] === '剪切' && v === IMG.replace('![[图甲.png|200]]\n', ''), { m, v });
  await caret('丙段', 2); await run(`electron.remote.getCurrentWindow().focus(); return 1`); const files = await run(`return app.vault.getFiles().length`);
  await run(`electron.remote.getCurrentWebContents().paste(); return 1`); await sleep(1200); v = await text(); shot('图片-粘贴后');
  check('8. 点到别处 ⌘V：同一张图带着原来的宽度到了新位置，没有多出图片文件', v.includes('丙段![[图甲.png|200]]') && files === await run(`return app.vault.getFiles().length`), v);
  await openDoc('图片2', IMG); await caret('丙段'); await menuAt(img(1)); await pick('剪切'); v = await text(); check('9. 夹在一行字里的图：只拿走图，字都在', v === IMG.replace('![说明](tu%20yi.png)', ''), v);
  await run(`app.commands.executeCommandById('editor:undo'); CM().focus(); return 1`); hid('key', 'z', 'cmd'); await sleep(700); v = await text(); check('10. 剪切以后 ⌘Z：图回来', v === IMG, v === IMG ? 1 : v);
  await openDoc('图片3', IMG); await caret('丙段'); m = await menuAt(img(2)); shot('图片-右键2'); await pick('剪切'); v = await text(); check('11. 引用框里的图：剪切的是框里那张', v === IMG.replace('![[图甲.png|100]]', ''), { m, v });
  await openDoc('图片4', IMG); await caret('丙段'); m = await menuAt(img(3)); shot('图片-右键3'); await pick('剪切'); v = await text(); check('12. 表格格子里的图', v.replace(/ +/g, ' ') === IMG.replace('![[图甲.png\\|50]]', '').replace(/ +/g, ' '), { m, v });
  await run(`const s = L.getViewState(); s.state.mode = 'preview'; await L.setViewState(s); return 1`); await sleep(1500);
  m = await menuAt(`const e = L.view.containerEl.querySelector('.markdown-preview-view img')`); check('13. 阅读模式：没有"剪切"', m && m.length > 0 && !m.includes('剪切'), m);
  log(errors.length ? '网页报错：' + errors.join('\n') : '网页报错：没有');
  log(results.every(Boolean) ? '全部对' : '有不对的');
  fs.writeFileSync(`${out}/点开-结果.txt`, lines.join('\n'));
  process.exit(results.every(Boolean) ? 0 : 1);
})().catch((e) => { log('测试出错 ' + e.stack); fs.writeFileSync(`${out}/点开-结果.txt`, lines.join('\n')); process.exit(1); });
