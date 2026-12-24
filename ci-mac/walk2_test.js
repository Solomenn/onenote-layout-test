// 折叠选中的一段字：右键折叠、点小符号展开收起、阅读模式、导出 Markdown 和 PDF（库由 walk2_test.sh 建）
// 用法：node walk2_test.js 输出文件夹；库由 walk2_test.sh 建；Obsidian 以 --remote-debugging-port=9222 启动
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
  // 一、背题：三道题的答案都折着
  const QA = ['## 第一题', '', W('### 思路甲\n\n答案甲，**重点**'), '', '## 第二题', '', W('答案乙第一段\n\n答案乙第二段'), '', '收起以后接着看的字', '', '## 第三题', '', W('答案丙')].join('\n');
  await open('背题', QA); shot('1-三题都收着'); see('打开时', await st());
  see('目录里列着', await run(`return [...document.querySelectorAll('.fo-item')].filter((x) => x.getBoundingClientRect().width).map((x) => x.textContent)`));
  hid('right', ...await pos(`CM().contentDOM.querySelectorAll('.onl-fold')[1]`)); await sleep(800); see('在收着的···上右键', await menu()); shot('2-在符号上右键'); hid('key', 'esc', '-'); await sleep(300);
  hid('move', ...await pos(`CM().contentDOM.querySelectorAll('.onl-fold')[1]`)); await sleep(1300); shot('3-鼠标停在符号上');
  hid('click', ...await pos(`CM().contentDOM.querySelectorAll('.onl-fold')[1]`)); await sleep(500); hid('move', 700, 640); await sleep(400); shot('4-展开第二题'); see('展开第二题', await st());
  // 点目录里折叠着的标题
  await open('背题', QA); const it = await pos(`[...document.querySelectorAll('.fo-item')].find((x) => /思路甲/.test(x.textContent))`); if (it) { hid('click', ...it); await sleep(1500); see('点目录里的"思路甲"（折着的）', await st()); shot('5-点目录里折着的标题'); }
  // 点目录里的第二题，再看有没有误展开
  await open('背题', QA); hid('click', ...await pos(`[...document.querySelectorAll('.fo-item')].find((x) => /第二题/.test(x.textContent))`)); await sleep(1500); see('点目录里的"第二题"', (await run(`return MARKS()`)));
  // 键盘：光标往下一行行走、点符号后面
  await run(`const i = ED().getValue().indexOf('第二题') + 3; CM().dispatch({ selection: { anchor: i } }); CM().focus(); return 1`); hid('key', 'down', '-', 'key', 'down', '-', 'key', 'down', '-'); await sleep(400); see('光标往下走三行', await run(`return [MARKS(), ED().getValue().slice(CM().state.selection.main.head, CM().state.selection.main.head + 8)]`));
  // 剪切含折叠的一段
  await run(`SEL('## 第二题', '接着看'); return 1`); hid('key', 'c', 'cmd'); await sleep(400); see('选中带···的一段按⌘C，剪贴板里', await run(`return electron.remote.clipboard ? await navigator.clipboard.readText() : null`));
  // 选中的字盖住一个折叠、想折更大一段
  await run(`SEL('第二题', '接着看'); return 1`); hid('right', ...await run(`const c = CM().coordsAtPos(CM().state.selection.main.from + 1), b = electron.remote.getCurrentWindow().getContentBounds(); return [b.x + c.left, b.y + (c.top + c.bottom) / 2]`)); await sleep(800); see('选中的一段里已经有折叠，右键', await menu()); hid('key', 'esc', '-'); await sleep(300);
  // 二、特别的地方：表格格子、引用框、行首、标题里
  await open('特别', ['前面一行', '', '| 题 | 答 |', '|---|---|', '| 一 | 格子答案 |', '', '> [!note] 提示', '> 框里第一行', '> 框里答案', '', '行首答案 后面**粗**的字', '', '## 标题里的答案', '', '末尾'].join('\n'));
  await cmd('框里答案', '框里答案'); await cmd('行首答案', '行首答案'); await cmd('里的答案', '里的答案'); await cmd('格子答案', '格子答案');
  await run(`ED().setCursor(ED().offsetToPos(ED().getValue().length)); return 1`); await sleep(900); see('原文', await val()); see('编辑模式', await st()); shot('6-特别的地方');
  see('目录', await run(`return [...document.querySelectorAll('.fo-item')].filter((x) => x.getBoundingClientRect().width).map((x) => x.textContent)`));
  await read('preview'); see('阅读模式', await run(`return L.view.containerEl.querySelector('.markdown-preview-sizer').innerText`)); shot('7-特别的地方-阅读'); await read('source');
  // 真的用鼠标在表格格子里选字
  await open('表格', ['开头', '', '| 题 | 答 |', '|---|---|', '| 一 | cellword |', '', '末尾'].join('\n')); hid('dbl', ...await pos(`[...CM().contentDOM.querySelectorAll('td, .table-cell-wrapper')].reverse().find((x) => x.textContent.trim() === 'cellword')`)); await sleep(700);
  hid('right', ...await pos(`[...CM().contentDOM.querySelectorAll('td, .table-cell-wrapper')].reverse().find((x) => x.textContent.trim() === 'cellword')`)); await sleep(900); see('在表格格子里双击选字、右键', await menu()); shot('8-表格里右键');
  const it2 = await pos(`[...document.querySelectorAll('.menu .menu-item')].find((x) => x.textContent.trim() === '折叠')`); if (it2) { hid('click', ...it2); await sleep(900); } else hid('key', 'esc', '-'); see('表格折了以后的原文', await val()); shot('9-表格折了以后');
  // 三、没选字时用命令；便笺里；搜索
  await open('背题', QA); await run(`ED().setCursor({ line: 0, ch: 0 }); app.commands.executeCommandById('onenote-layout:fold-selection'); return 1`); await sleep(400); see('没选字用命令', await run(`return [...document.querySelectorAll('.notice')].map((x) => x.textContent)`));
  await run(`app.commands.executeCommandById('onenote-layout:global-search'); return 1`); await sleep(900); hid('type', 'abc', 'key', 'a', 'cmd'); await run(`const i = document.querySelector('.modal input, .onl-search input'); i.value = '答案乙'; i.dispatchEvent(new Event('input', { bubbles: true })); return 1`); await sleep(2500); shot('10-搜索'); see('搜索结果的字', await run(`return (document.querySelector('.modal') || document.body).innerText.slice(0, 700)`)); hid('key', 'esc', '-'); await sleep(500);
  await run(`await OPEN('引用', '上面\\n\\n![[背题]]\\n\\n下面'); return 1`); await read('preview'); await sleep(1500); see('别的笔记里嵌入这一篇（阅读模式）', await run(`return L.view.containerEl.querySelector('.markdown-preview-sizer').innerText`)); shot('11-嵌入'); await read('source');
  // 四、便笺里折叠
  await run(`P.openDesktopCard(app.vault.getAbstractFileByPath('${D}背题.md'), 500, 200); return 1`); await sleep(3000); shot('12-便笺');
  // 五、目录图片：按住不动、键盘
  await run(`[...P._barWins].forEach((w) => { if (w !== window && !w.closed) P.closeSmallWindow(w); }); electron.remote.getCurrentWindow().focus(); await OPEN('图', '## 有图 ![[图甲.png]]\\n\\n字\\n\\n## 没图\\n\\n字'); return 1`); await sleep(1500); shot('13-目录看得出哪个有图吗');
  check('没有报错', errors.length === 0, errors);
  const ok = results.filter(Boolean).length;
  log(`\n${ok}/${results.length} 项对`);
  fs.writeFileSync(`${out}/照微软便笺-结果.txt`, lines.join('\n'));
  ws.close();
  process.exit(ok === results.length ? 0 : 1);
})();
