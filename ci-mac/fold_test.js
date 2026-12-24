// 折叠选中的一段字：右键折叠、点小符号展开收起、阅读模式、导出 Markdown 和 PDF（库由 fold_test.sh 建）
// 用法：node fold_test.js 输出文件夹；库由 fold_test.sh 建；Obsidian 以 --remote-debugging-port=9222 启动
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
  // 选中 → 右键 → 折叠
  await run(`SEL('藏起来', '藏起来'); return 1`); await sleep(300);
  const p = await run(`const c = CM().coordsAtPos(CM().state.selection.main.from + 1), b = electron.remote.getCurrentWindow().getContentBounds(); return [b.x + c.left, b.y + (c.top + c.bottom) / 2]`);
  hid('right', ...p); await sleep(900); shot('1-右键');
  let m = await run(`const e = [...document.querySelectorAll('.menu .menu-item')].find((x) => x.textContent.trim() === '折叠'); if (!e) return [...document.querySelectorAll('.menu .menu-item')].map((x) => x.textContent); const r = e.getBoundingClientRect(), b = electron.remote.getCurrentWindow().getContentBounds(); return { at: [b.x + r.left + 40, b.y + r.top + r.height / 2] }`);
  if (m && m.at) hid('click', ...m.at); await sleep(700);
  let v = await val(), t = await shown(), k = await marks();
  check('1. 选中一行里的几个字，右键"折叠"：收成一个小符号，两边的字还在', v.includes(`前面${O}藏起来${C}后面`) && !t.includes('藏起来') && t.includes('前面') && t.includes('后面') && k.join() === 'false', { 菜单: m, k, 第三行: v.split('\n')[2] }); shot('1-折了几个字');
  // 好几行：标题、图片、代码块一起折
  await cmd('### 答案标题', 'y = 2\n```'); v = await val(); t = await shown(); k = await marks();
  check('2. 选中标题到代码块好几行：都收成一个小符号，记号另起一行', v.includes(`${O}\n### 答案标题`) && v.includes('```\n' + C + '\n') && !/答案标题|ANSWERONE|ANSWERCODE/.test(t) && k.length === 2, { k }); shot('2-折了好几行');
  // 点符号展开、改字、再收起
  await mark(1); t = await shown(); k = await marks(); m = await run(`return { 标题: !!CM().contentDOM.querySelector('.cm-header-3'), 图: !!CM().contentDOM.querySelector('img[src*="app://"], .internal-embed img'), 代码: !!CM().contentDOM.querySelector('.HyperMD-codeblock .onl-py-n'), 露出记号: SHOWN().includes('折叠--') }`);
  check('3. 点小符号展开：标题、图片、代码照常显示，不露出记号', /答案标题/.test(t) && /ANSWERONE/.test(t) && /ANSWERCODE/.test(t) && k.join() === 'false,true' && m.标题 && m.图 && m.代码 && !m.露出记号, { k, ...m }); shot('3-展开');
  await run(`const i = ED().getValue().indexOf('ANSWERONE') + 9; CM().dispatch({ selection: { anchor: i } }); CM().focus(); return 1`); hid('type', 'ZZ'); await sleep(400); k = await marks(); v = await val();
  check('4. 展开着照常能改字，改的时候不会自己收起', v.includes('ANSWERONEZZ') && k.join() === 'false,true', k);
  await mark(1); t = await shown(); k = await marks(); check('5. 再点一下收起', !t.includes('ANSWERONE') && k.join() === 'false,false', k);
  // 光标跳进收着的折叠（点目录、搜索）→ 展开
  await run(`const i = ED().getValue().indexOf('ANSWERCODE'); ED().setCursor(ED().offsetToPos(i)); return 1`); await sleep(400); k = await marks(); check('6. 光标被放进收着的折叠里：自己展开', k.join() === 'false,true', k); await mark(1);
  // 列表里的一项；代码块、表格里的一部分 → 整块
  await cmd('- 乙 ANSWERLIST', '- 乙 ANSWERLIST'); t = await shown(); check('7. 折叠列表里的一项：上下两项还在', !t.includes('ANSWERLIST') && t.includes('甲') && t.includes('丙'), (await val()).split('\n').slice(-12)); shot('7-全部收着');
  // 退格
  await run(`electron.remote.getCurrentWindow().focus(); return 1`); await sleep(700);
  await run(`const i = ED().getValue().indexOf('${C}后面') + ${C.length}; CM().dispatch({ selection: { anchor: i } }); CM().focus(); return 1`); hid('key', 'back', '-'); await sleep(400); k = await marks(); v = await val();
  check('11. 光标紧挨着小符号按退格：展开，不删看不见的字', v.includes('藏起来') && k[0] === true, k);
  hid('key', 'back', '-'); await sleep(400); v = await val(); check('12. 展开以后再按退格：取消折叠，字都在', v.includes('前面藏起来后面'), v.split('\n')[2]);
  await cmd('藏起来', '藏起来');
  // 阅读模式
  const read = () => run(`return [...L.view.containerEl.querySelectorAll('.markdown-preview-sizer > div')].map((x) => x.innerText).join('\\n')`);
  await run(`await new Promise((r) => setTimeout(r, 2500)); const s = L.getViewState(); s.state.mode = 'preview'; await L.setViewState(s); return 1`); await sleep(2000); t = await read(); shot('8-阅读模式');
  check('8b. 阅读模式：折掉中间一项以后，列表上下两项挨着', (await run(`return [...L.view.containerEl.querySelectorAll('.markdown-preview-sizer li')].map((x) => x.querySelector('p') ? '有空行' : x.innerText.trim()).join()`)) === '甲,丙', 1);
  check('8. 阅读模式：折叠的都不显示，也没有小符号，别的都在', !/藏起来|答案标题|ANSWERONE|ANSWERCODE|ANSWERLIST|折叠--/.test(t) && /前面后面/.test(t) && /甲/.test(t) && /丙/.test(t) && /ANSWERCELL/.test(t) && /LASTLINE/.test(t) && !(await run(`return L.view.containerEl.querySelectorAll('.markdown-preview-view .onl-fold').length`)), t.slice(0, 300));
  // 导出为 Markdown
  const dir = out + '/导出'; fs.mkdirSync(dir, { recursive: true });
  await run(`await P.exportMarkdown([L.view.file], ${JSON.stringify(dir)}); return 1`); t = fs.readFileSync(dir + '/折叠.md', 'utf8');
  check('9. 导出为 Markdown：没有折叠的字，也没有记号、没有折叠里的图片', !/藏起来|答案标题|ANSWERONE|ANSWERCODE|ANSWERLIST|折叠--/.test(t) && t.includes('前面后面') && /ANSWERCELL/.test(t) && t.includes('- 甲\n- 丙') && !fs.existsSync(dir + '/附件/图甲.png'), t);
  // 导出为 PDF：换掉最后存 PDF 的那一步（不弹存储对话框），看交给打印的内容
  //   存储对话框换成直接回答一个路径，别的都是 Obsidian 真的导出那一套
  const pdf = require('path').resolve(out, '折叠.pdf'); fs.rmSync(pdf, { force: true });
  await run(`const real = window.electron, remote = real.remote; window.electron = new Proxy(real, { get: (t, k) => (k === 'remote' ? new Proxy({}, { get: (_, q) => (q === 'dialog' ? { showSaveDialog: async () => ({ canceled: false, filePath: ${JSON.stringify(pdf)} }) } : remote[q]) }) : t[k]) }); window.ELBACK = () => { window.electron = real; }; app.commands.executeCommandById('workspace:export-pdf'); return 1`); await sleep(1200);
  await run(`document.querySelector('.modal .mod-cta').click(); return 1`);
  for (let i = 0; i < 30 && !fs.existsSync(pdf); i++) await sleep(500);
  await sleep(1500); await run(`ELBACK(); return 1`);
  check('10. 导出为 PDF：存好了（里面的字由 fold_test.sh 接着查）', fs.existsSync(pdf), pdf);
  check('10b. 导出 PDF 以后，笔记原文没被改', (await run(`return app.vault.cachedRead(L.view.file)`)).includes('ANSWERCODE'), 1);
  // 回到编辑模式：取消折叠、撤销
  await run(`const s = L.getViewState(); s.state.mode = 'source'; await L.setViewState(s); return 1`); await sleep(1200);
  await cmd('藏起来', '藏起来');
  await run(`SEL('### 答案标题', '### 答案标题'); return 1`); await sleep(300); await run(`app.commands.executeCommandById('onenote-layout:fold-selection'); return 1`); await sleep(400);
  await run(`SEL('- 乙 ANSWERLIST', '- 乙 ANSWERLIST'); app.commands.executeCommandById('onenote-layout:fold-selection'); return 1`); await sleep(400);
  v = await val(); check('13. 全部取消折叠：原文和折叠之前一字不差（除了刚打的 ZZ）', v === SRC.replace('ANSWERONE', 'ANSWERONEZZ'), v === SRC.replace('ANSWERONE', 'ANSWERONEZZ') ? 1 : v);
  await cmd('x = 1', 'x = 1'); v = await val(); check('14. 只选了代码块里的一行：整个代码块一起折', v.includes(O + '\n```python') && v.includes('```\n' + C), 1);
  await cmd('| 1 | ANSWERCELL |', 'LASTLINE'); v = await val(); check('15. 从表格中间选到下面一段：整个表格一起折', v.includes(O + '\n| a | b |') && v.endsWith('LASTLINE\n' + C), 1);
  await run(`ED().undo(); return 1`); await sleep(300); v = await val(); check('16. 撤销：回到折叠之前', !v.includes(O + '\n| a'), 1);
  check('没有报错', errors.length === 0, errors);
  const ok = results.filter(Boolean).length;
  log(`\n${ok}/${results.length} 项对`);
  fs.writeFileSync(`${out}/照微软便笺-结果.txt`, lines.join('\n'));
  ws.close();
  process.exit(ok === results.length ? 0 : 1);
})();
