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
  // 下面几条来自操作逻辑检查：引用框、在符号上右键、表格格子、再折更大一段、目录、展开的边界
  const open = async (text) => { await run(`const p = '笔记本/面经/算法/折叠二.md'; let f = app.vault.getAbstractFileByPath(p); if (f) await app.vault.delete(f); f = await app.vault.create(p, ${JSON.stringify(text)}); await L.openFile(f, { state: { mode: 'source' } }); return 1`); await sleep(1800); };
  const at = (e) => run(`const e = ${e}; if (!e) return null; const r = e.getBoundingClientRect(), b = electron.remote.getCurrentWindow().getContentBounds(); return [b.x + r.left + r.width / 2, b.y + r.top + r.height / 2]`);
  const items = () => run(`return [...document.querySelectorAll('.menu .menu-item-title')].map((x) => x.textContent).filter((x) => /^(折叠|取消折叠)$/.test(x))`);
  const away = async () => { await run(`ED().setCursor({ line: 0, ch: 0 }); return 1`); await sleep(900); };
  // 前面导出 PDF 弹出了访达，盖在 Obsidian 上 → 先把 Obsidian 调回最前面
  await run(`electron.remote.app.focus({ steal: true }); electron.remote.getCurrentWindow().moveTop(); electron.remote.getCurrentWindow().focus(); app.workspace.rightSplit.expand(); if (!P.outlineWinHost('md')) await P.openOutlineSide('md'); return 1`); await sleep(1000);
  // 引用框
  const Q = '开头\n\n> [!note] 提示\n> 框里第一行\n> 框里答案**粗**\n> 框里第三行\n\n末尾';
  await open(Q); await cmd('框里答案**粗**', '框里答案**粗**'); await away();
  const box = () => run(`const e = CM().contentDOM.querySelector('.cm-callout'); return e && { 字: e.innerText, 符号: e.querySelectorAll('.onl-fold').length, 看得见: getComputedStyle(e.querySelector('.markdown-rendered')).visibility }`);
  m = await box(); check('17. 引用框里折叠：光标离开以后也看不见，有小符号', m && !/答案/.test(m.字) && /第一行/.test(m.字) && /第三行/.test(m.字) && m.符号 === 1 && m.看得见 === 'visible', m); shot('17-引用框');
  hid('click', ...await at(`CM().contentDOM.querySelector('.cm-callout .onl-fold')`)); await sleep(900); m = await box(); check('17b. 点引用框里的小符号：展开', /框里答案粗/.test(m.字) && m.符号 === 1, m); shot('17b-引用框展开');
  hid('click', ...await at(`CM().contentDOM.querySelector('.cm-callout .onl-fold')`)); await sleep(900); m = await box(); check('17c. 再点：收起', !/答案/.test(m.字), m);
  await open(Q); await cmd('> 框里第一行', '框里答案**粗**'); v = await val(); await away(); m = await box(); check('17d. 引用框里从行首选两行：引用框没断开，第三行还在框里', v.includes(`> ${O}框里第一行\n> 框里答案**粗**${C}\n> 框里第三行`) && !/答案|第一行/.test(m.字) && /第三行/.test(m.字), v);
  await open(Q); await cmd('> [!note]', '框里第三行'); v = await val(); check('17e. 选中整个引用框：整个折起来', v === '开头\n\n' + O + '\n> [!note] 提示\n> 框里第一行\n> 框里答案**粗**\n> 框里第三行\n' + C + '\n\n末尾' && (await marks()).join() === 'false', v);
  // 在符号上右键
  const T = `题一\n\n${O}\n### 小标题一\n\n答案一\n${C}\n\n中间\n\n${O}\n答案二\n${C}\n\n末尾`;
  await open(T); await away(); hid('right', ...await at(`CM().contentDOM.querySelectorAll('.onl-fold')[1]`)); await sleep(900); m = await items(); shot('18-在符号上右键');
  hid('click', ...await at(`[...document.querySelectorAll('.menu .menu-item')].find((x) => x.textContent.trim() === '取消折叠')`)); await sleep(600); v = await val();
  check('18. 在第二个"···"上右键：只有"取消折叠"，点了只取消第二个', m.join() === '取消折叠' && v === T.replace(`${O}\n答案二\n${C}`, '答案二'), { m, v });
  // 目录
  const toc = () => run(`return [...document.querySelectorAll('.fo-item')].filter((x) => x.getBoundingClientRect().width).map((x) => x.textContent.trim())`);
  await open('## 甲\n\n' + O + '\n### 甲的答案\n\n字\n' + C + '\n\n## 乙\n\n字'); await sleep(800); let t1 = await toc(); await mark(0); await sleep(500); let t2 = await toc(); shot('19-展开-竖线'); m = await run(`const e = CM().scrollDOM.querySelector('.onl-fold-bar'); if (!e) return null; const r = e.getBoundingClientRect(), y = (t) => [...CM().contentDOM.querySelectorAll('.cm-line')].filter((x) => x.textContent.includes(t)).map((x) => x.getBoundingClientRect()); return { 上: Math.round(r.top - y('甲的答案')[0].top), 下: Math.round(r.bottom - y('字')[0].bottom), 在字左边: r.right < y('字')[0].left + 1 }`);
  await mark(0); await sleep(500); let t3 = await toc();
  check('19. 收着的折叠里的标题目录里不列，展开就列，再收起又不列', t1.join() === '甲,乙' && t2.join() === '甲,甲的答案,乙' && t3.join() === '甲,乙', [t1, t2, t3]);
  check('20. 展开以后左边有一条竖线，从第一行到最后一行', m && Math.abs(m.上) <= 12 && Math.abs(m.下) <= 3 && m.在字左边, m);
  // 再折更大一段
  await open(`前面一段\n\n${O}\n答案一\n${C}\n\n后面一段\n\n末尾`); await run(`SEL('前面一段', '后面一段'); return 1`); await sleep(300);
  hid('right', ...await run(`const c = CM().coordsAtPos(CM().state.selection.main.from + 1), b = electron.remote.getCurrentWindow().getContentBounds(); return [b.x + c.left, b.y + (c.top + c.bottom) / 2]`)); await sleep(900); m = await items();
  hid('click', ...await at(`[...document.querySelectorAll('.menu .menu-item')].find((x) => x.textContent.trim() === '折叠')`)); await sleep(600); v = await val();
  check('21. 选中的一段里已经有折叠：有"折叠"也有"取消折叠"，点"折叠"合成一个', m.join() === '折叠,取消折叠' && v === `${O}\n前面一段\n\n答案一\n\n后面一段\n${C}\n\n末尾` && (await marks()).join() === 'false', { m, v });
  // 表格格子
  await open('开头\n\n| 题 | 答 |\n|---|---|\n| 一 | cellword |\n\n末尾'); const cell = `[...CM().contentDOM.querySelectorAll('.table-cell-wrapper')].reverse().find((x) => x.getBoundingClientRect().width && (x.textContent.includes('cellword') || x.querySelector('.onl-fold')))`;
  hid('dbl', ...await at(cell)); await sleep(800); hid('right', ...await at(cell)); await sleep(900); hid('click', ...await at(`[...document.querySelectorAll('.menu .menu-item')].find((x) => x.textContent.trim() === '折叠')`)); await sleep(900); v = await val();
  check('22. 折叠整个表格格子：不多出换行', v.includes(`${O}cellword${C}`) && !v.includes('<br>'), v); shot('22-表格格子');
  // 第二次操作逻辑检查：光标不在的格子、删掉一半、引用框里右键、收起、搜索、删空
  const pick = async (t) => { const p = await at(`[...document.querySelectorAll('.menu .menu-item')].find((x) => x.textContent.trim() === '${t}')`); if (p) hid('click', ...p); else hid('key', 'esc', '-'); await sleep(700); return !!p; };
  const cells = () => run(`return [...CM().contentDOM.querySelectorAll('.cm-table-widget td')].map((x) => x.innerText.replace(/\\s/g, '') + '/' + [...x.querySelectorAll('.onl-fold')].filter((y) => y.getBoundingClientRect().width).map((y) => (y.classList.contains('is-open') ? '开' : '收')).join('')).join(' ')`);
  const tdAt = (n, sel = '') => at(`CM().contentDOM.querySelectorAll('.cm-table-widget td')[${n}]${sel}`);
  const TB = `开头\n\n| 题 | 答 |\n|---|---|\n| 一\\|1 | 前${O}cell**word**${C} |\n| 二 | other |\n\n末尾`;
  await open(TB); m = [await cells()]; shot('23-表格'); hid('click', ...await tdAt(1, `.querySelector('.onl-fold')`)); await sleep(700); m.push(await cells()); hid('click', ...await tdAt(1, `.querySelector('.onl-fold')`)); await sleep(700); m.push(await cells());
  check('23. 光标不在表格里：折叠的字也看不见；点小符号展开、再点收起', m.join('；') === '一|1/ 前/收 二/ other/；一|1/ 前cellword/开 二/ other/；一|1/ 前/收 二/ other/', m);
  hid('click', ...await tdAt(1, `.querySelector('.onl-fold')`)); await sleep(500); shot('23b-格子展开'); const c0 = await at(`(() => { const r = CM().contentDOM.querySelectorAll('.cm-table-widget td')[1].getBoundingClientRect(); return { getBoundingClientRect: () => ({ left: r.right - 8, top: r.top, width: 4, height: r.height }) }; })()`); hid('click', ...c0); await sleep(700); m = [await cells()]; hid('click', ...await tdAt(3)); await sleep(700); m.push(await cells());
  check('23b. 展开着点进格子、再点到别的格子：一直展开着', m.every((x) => x === '一|1/ 前cellword/开 二/ other/'), m);
  await open(TB); hid('right', ...await tdAt(1, `.querySelector('.onl-fold')`)); await sleep(900); m = await items(); shot('23c-格子右键'); await pick('取消折叠'); v = await val(); t = await cells(); check('23c. 在格子里的"···"上右键：取消折叠', m.join() === '取消折叠' && v.replace(/ +/g, ' ').includes('| 前cell**word** |') && t.includes('前cellword/ '), { m, v, t });
  await open('开头\n\n| 题 | 答 |\n|---|---|\n| 一 | cellword |\n| 二 | other |\n\n末尾'); hid('dbl', ...await tdAt(1)); await sleep(800); hid('right', ...await tdAt(1)); await sleep(900); await pick('折叠'); m = [await cells()]; hid('click', ...await tdAt(3)); await sleep(800); m.push(await cells()); check('23d. 折完格子、点到别的格子：还是收着', m.every((x) => x === '一/ /收 二/ other/'), m);
  // 删掉一半
  const del = async (text, a, b, i = 0) => { await open(text); await mark(i); await run(`SEL(${JSON.stringify(a)}, ${JSON.stringify(b)}); return 1`); await sleep(200); hid('key', 'back', '-'); await sleep(500); return val(); };
  const TWO = `问一 ${O}答一的字${C} 后面\n\n中间一段\n\n问二 ${O}答二${C}\n\n末尾`;
  v = await del(TWO, '的字', ' 后'); check('24. 展开，从答案中间选到折叠外面，删掉：折叠只剩没删的字，后面的折叠不受影响', v === TWO.replace(`的字${C} 后`, C) && (await marks()).join() === 'true,false', v); hid('key', 'z', 'cmd'); await sleep(500); check('24b. ⌘Z：全回来', (await val()) === TWO, await val());
  v = await del(TWO, '一 ', '答一'); check('24c. 从外面选到答案中间，删掉', v === TWO.replace(`一 ${O}答一`, O), v);
  const M = `前面\n\n${O}\n第一行\n第二行\n${C}\n\n后面的字\n\n${O}\n别的\n${C}`; v = await del(M, '二行', '后面'); check('24d. 好几行的折叠，从里面删到外面', v === M.replace(`二行\n${C}\n\n后面`, `\n${C}\n`), v);
  v = await del(TWO, '答一的字', '答一的字'); check('24e. 答案全删空：小箭头也没了', v === TWO.replace(`${O}答一的字${C}`, ''), v); hid('key', 'z', 'cmd'); await sleep(500); check('24f. ⌘Z：答案和折叠都回来', (await val()) === TWO, await val());
  await open(TWO); await mark(0); await run(`const i = ED().getValue().indexOf('的字') + 2; CM().dispatch({ selection: { anchor: i } }); CM().focus(); return 1`); hid('key', 'left', '-'); hid('key', 'back', '-'); await sleep(400); v = await val(); check('24j. 一行里的答案展开以后，光标能在里面走，退格一次只删一个字', v === TWO.replace('答一的字', '答一字'), v);
  v = await del(M, '第一行', '第二行'); check('24g. 好几行的答案删空', !v.slice(0, 12).includes('折叠') && v.endsWith(`后面的字\n\n${O}\n别的\n${C}`), v);
  await open(TWO); await mark(0); await run(`SEL('的字', ' 后'); return 1`); hid('key', 'c', 'cmd'); await sleep(300); await run(`ED().setCursor(ED().offsetToPos(ED().getValue().length)); return 1`); hid('key', 'v', 'cmd'); await sleep(500); v = await val(); check('24h. 复制半个折叠再粘贴：不带进半个记号', v === TWO + '的字 后', v);
  await open(TWO); await run(`SEL('一 ', ' 后'); return 1`); hid('key', 'back', '-'); await sleep(400); v = await val(); check('24i. 整个折叠都选中了，删掉：照删', v === '问' + TWO.slice(TWO.indexOf('面\n\n中间')), v);
  // 引用框里右键
  await open(`开头\n\n> [!note] 提示\n> 框里${O}答案${C}第一行\n\n末尾`); hid('right', ...await at(`CM().contentDOM.querySelector('.cm-callout .onl-fold')`)); await sleep(900); m = await run(`return [...document.querySelectorAll('.menu .menu-item-title')].map((x) => x.textContent)`); shot('25-引用框右键'); await pick('取消折叠'); v = await val(); check('25. 在引用框里的"···"上右键：原来的项都在，多了"取消折叠"，点了就取消', m.filter((x) => x === '取消折叠').length === 1 && m.length > 2 && v.includes('> 框里答案第一行'), { m, v });
  // 收起
  await open(`开头\n\n${O}\n${Array.from({ length: 60 }, (_, i) => `第${i + 1}行答案`).join('\n\n')}\n${C}\n\n末尾`); await sleep(2500); await mark(0); await sleep(1800); await run(`CM().scrollDOM.scrollTop = 1500; return 1`); await sleep(900); const mid = await at(`[...CM().contentDOM.querySelectorAll('.cm-line')].find((x) => /第2[67]行/.test(x.textContent) && x.getBoundingClientRect().top > 100)`), left = [mid[0] - 200, mid[1]]; hid('right', ...left); await sleep(900); m = await run(`return [...document.querySelectorAll('.menu .menu-item-title')].map((x) => x.textContent).filter((x) => /^(折叠|取消折叠|收起)$/.test(x))`); shot('26-收起'); await pick('收起'); k = await marks(); const seen = await run(`const e = CM().contentDOM.querySelector('.onl-fold'), b = CM().scrollDOM.getBoundingClientRect(); return !!e && e.getBoundingClientRect().top >= b.top && e.getBoundingClientRect().bottom <= b.bottom`); hid('type', 'zz'); await sleep(500); v = await val(); check('26. 在展开的长答案中间右键"收起"：收起了，"···"看得见，接着打的字在折叠后面', m.join() === '收起,取消折叠' && k.join() === 'false' && seen && v.includes(C + 'zz') && (await marks()).join() === 'false', { m, k, seen, 末尾: v.slice(-30) });
  // 搜索
  await open(`搜 ${O}一行里的答案${C} 后面\n\n${O}\n别的\n${C}\n\n末尾`); await sleep(2300); hid('key', 'f', 'cmd'); await sleep(1000);
  const find = async (q) => { await run(`const i = document.querySelector('.onl-search-input'); i.focus(); i.value = ${JSON.stringify(q)}; i.dispatchEvent(new Event('input', { bubbles: true })); return 1`); hid('key', 'enter', '-'); await sleep(1500); return run(`return [...document.querySelectorAll('.onl-search-item')].map((x) => x.innerText)`); };
  const s1 = await find('折叠'), s2 = await find('搜 一行里的答案 后面'), s3 = await find('一行里的答案'); shot('27-搜索'); hid('key', 'enter', '-'); await sleep(1800); m = await run(`return [ED().getSelection(), MARKS()]`);
  check('27. 搜索：结果里没有记号，搜"折叠"不算记号；回车跳过去会展开', !JSON.stringify([s1, s2, s3]).includes('<!--') && s1.every((x) => x.includes('面经 › 算法')) && s3.some((x) => x.includes('搜 一行里的答案 后面')) && m[0] === '一行里的答案' && m[1][0] === true, { s1, s2, s3, m });
  // 第三次操作逻辑检查：格式里的字、标颜色、引用框里打勾、屏幕底下展开
  const readAll = async () => { await sleep(2300); await run(`const s = L.getViewState(); s.state.mode = 'preview'; await L.setViewState(s); return 1`); await sleep(1300); const r = await run(`const e = L.view.containerEl.querySelector('.markdown-preview-sizer'); return [e.innerText.split('\\n').map((x) => x.trim()).filter(Boolean).slice(3).join('/'), [...e.querySelectorAll('strong')].map((x) => x.textContent).join()]`); await run(`const s = L.getViewState(); s.state.mode = 'source'; await L.setViewState(s); return 1`); await sleep(900); return r; };
  for (const [name, text, a1, b1, want, seen, bold] of [
    ['28. 双击粗体词折叠：连 ** 一起折', '前 **重点** 后', '重点', '重点', `前 ${O}**重点**${C} 后`, '前 后/末尾', ''],
    ['28b. 从粗体中间选到外面：没折的那截还是粗体', '前 **重点两字** 后面的字', '两字', '后面', `前 **重点**${O}**两字** 后面${C}的字`, '前 重点的字/末尾', '重点'],
    ['28c. 断开的地方有空格', '前 **重点 两字** 后面的字', '两字', '后面', `前 **重点** ${O}**两字** 后面${C}的字`, '前 重点 的字/末尾', '重点'],
    ['28d. 行内代码', '前 `code` 后', 'code', 'code', `前 ${O}\`code\`${C} 后`, '前 后/末尾', ''],
    ['28e. 公式里选一部分：整个公式一起折', '前 $a+b=c$ 后', 'b=c', 'b=c', `前 ${O}$a+b=c$${C} 后`, '前 后/末尾', '']]) {
    const src = `首行\n\n${text}\n\n末尾`; await open(src); await cmd(a1, b1); v = await val(); await away(); const ed = await run(`return [SHOWN().includes('折叠'), MARKS().length]`), r = await readAll(); await run(`CM().dispatch({ selection: { anchor: ED().getValue().indexOf('${O}') } }); app.commands.executeCommandById('onenote-layout:fold-selection'); return 1`); await sleep(500); const back = await val();
    check(name + '；取消折叠以后和原来一样', v === src.replace(text, want) && !ed[0] && ed[1] === 1 && r[0] === '首行/' + seen && r[1] === bold && back === src, { v, ed, r, back });
  }
  await open(`首行\n\n前面\n\n${O}\n答案一\n\n答案二\n${C}\n\n后面`); await run(`SEL('前面', '后面'); P.setMarkColor(ED(), '黄'); return 1`); await sleep(400); v = await val(); m = await readAll(); check('29. 选中的一段里有折叠，标颜色：记号不标，阅读模式没有多出来的 ==', v === `首行\n\n==前面==\n\n${O}\n==答案一==\n\n==答案二==\n${C}\n\n==后面==` && m[0] === '首行/前面/后面', { v, m });
  for (const [c, x] of [['toggle-bold', '**'], ['toggle-highlight', '=='], ['toggle-strikethrough', '~~']]) {
    const src = `首行\n\n前面\n\n${O}\n答案一\n\n答案二\n${C}\n\n后面`; await open(src); await run(`SEL('前面', '后面'); app.commands.executeCommandById('editor:${c}'); return 1`); await sleep(400); v = await val(); m = await readAll(); await run(`SEL('${x}前面', '后面${x}'); app.commands.executeCommandById('editor:${c}'); return 1`); await sleep(400); const back = await val();
    check('29b. 选中一大段用 ' + c + '：记号不包，再按一次回到原来', v === `首行\n\n${x}前面${x}\n\n${O}\n${x}答案一${x}\n\n${x}答案二${x}\n${C}\n\n${x}后面${x}` && m[0] === '首行/前面/后面' && back === src, { v, m, back });
  }
  await open(`首行\n\n> [!note] 提示\n> 字${O}答案\n> 答案第二行${C}后 [[没有的页]] [[题]]\n> - [ ] 第一件事\n> - [ ] 第二件事\n\n末尾`); m = [await run(`return [...CM().contentDOM.querySelectorAll('.cm-callout a.internal-link')].map((x) => x.classList.contains('is-unresolved'))`)]; hid('click', ...await at(`CM().contentDOM.querySelectorAll('.cm-callout .task-list-item-checkbox')[1]`)); await sleep(900); v = await val(); m.push(await run(`return [...CM().contentDOM.querySelectorAll('.cm-callout .task-list-item-checkbox')].map((x) => x.checked)`));
  check('30. 引用框里有折叠时打勾：写进笔记，勾的是点的那一个；没有的页还是淡的', v.includes('> - [ ] 第一件事\n> - [x] 第二件事') && JSON.stringify(m) === '[[true,false],[false,true]]' && (await run(`return CM().contentDOM.querySelectorAll('.cm-callout .onl-fold').length`)) === 1, { v, m });
  const pad = (n, t) => Array.from({ length: n }, (_, i) => t + (i + 1)).join('\n\n'), low = async (body, name) => {
    await open(`${pad(9, '上面')}\n\n${O}\n${body}\n${C}\n\n${pad(30, '下面')}`); await sleep(3000); const d = await run(`const b = CM().scrollDOM.getBoundingClientRect(), r = CM().contentDOM.querySelector('.onl-fold').getBoundingClientRect(); return b.bottom - r.bottom`); await run(`CM().scrollDOM.scrollTop += ${15 - d}; return 1`); await sleep(300); await mark(0); await sleep(1900); shot(name);
    return run(`const b = CM().scrollDOM.getBoundingClientRect(), y = (t) => { const e = [...CM().contentDOM.querySelectorAll('.cm-line')].find((x) => x.textContent === t); if (!e) return null; const r = e.getBoundingClientRect(); return r.top >= b.top && r.bottom <= b.bottom + 1; }, r = CM().contentDOM.querySelector('.onl-fold').getBoundingClientRect(); return { 开头看得见: y('答案1'), 结尾看得见: y('答案3'), 符号看得见: r.top >= b.top }`); };
  m = await low(pad(3, '答案'), '31-底下展开'); check('31. "···"在屏幕最底下，点了：页面滚上去，整个答案看得见', m.开头看得见 && m.结尾看得见 && m.符号看得见, m);
  m = await low(pad(60, '答案'), '31b-底下展开长答案'); check('31b. 答案很长：滚到小符号在上面，答案开头看得见', m.开头看得见 && m.符号看得见, m);
  await open(`开头\n\n${O}\n${pad(3, '答案')}\n${C}\n\n${pad(30, '下面')}`); await sleep(2500); const y0 = await run(`return CM().scrollDOM.scrollTop`); await mark(0); await sleep(1200); check('31c. "···"不在底下：点了页面不滚', (await run(`return CM().scrollDOM.scrollTop`)) === y0, y0);
  check('没有报错', errors.length === 0, errors);
  const ok = results.filter(Boolean).length;
  log(`\n${ok}/${results.length} 项对`);
  fs.writeFileSync(`${out}/照微软便笺-结果.txt`, lines.join('\n'));
  ws.close();
  process.exit(ok === results.length ? 0 : 1);
})();
