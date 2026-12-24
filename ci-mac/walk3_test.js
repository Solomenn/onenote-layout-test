// 折叠选中的一段字：右键折叠、点小符号展开收起、阅读模式、导出 Markdown 和 PDF（库由 walk3_test.sh 建）
// 用法：node walk3_test.js 输出文件夹；库由 walk3_test.sh 建；Obsidian 以 --remote-debugging-port=9222 启动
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
  // 一、打字
  await step('一', async () => {
    await open('打字', QA); shot('a1-打开');
    await caret('第一题的问法', true); hid('key', 'down', '-', 'key', 'down', '-', 'type', 'abc'); await sleep(500); see('一1 光标从问法往下走两行、打 abc', { 光标: await cur(), 符号: await run(`return MARKS()`), 原文: (await val()).slice(0, 90) });
    await open('打字', QA); await caret(C + ' 后面', false); hid('type', 'XY'); await sleep(400); see('一2 光标在一行里的···后面、打 XY', { 符号: await run(`return MARKS()`), 原文: (await val()).split('\n').find((x) => x.includes('第二题')) });
    await open('打字', QA); await caret('第二题的问法 ' + O, false); await caret('第二题的问法 ', true); hid('type', 'XY'); await sleep(400); see('一3 光标在···前面、打 XY', { 符号: await run(`return MARKS()`), 原文: (await val()).split('\n').find((x) => x.includes('第二题')) });
    await open('打字', QA); await caret('第二题的问法 ', true); const a = [await cur()]; hid('key', 'right', '-'); await sleep(200); a.push(await cur()); hid('key', 'right', '-'); await sleep(200); a.push(await cur()); see('一4 光标在···前，按两次右', { a, 符号: await run(`return MARKS()`) });
    await open('打字', QA); await click(await mk(0)); await caret('答案甲，**重点**', true); hid('key', 'enter', '-', 'type', 'new'); await sleep(500); see('一5 展开后在最后一行末尾回车、打 new', (await val()).slice(0, 110)); shot('a5-展开里打字');
    await open('打字', QA); await click(await mk(1)); await run(`SEL('一行里的答案', '一行里的答案'); return 1`); hid('key', 'back', '-'); await sleep(500); see('一6 展开后把里面的字全删掉', { 符号: await run(`return MARKS()`), 原文: (await val()).split('\n').find((x) => x.includes('第二题')) }); await run(`ED().setCursor({ line: 0, ch: 0 }); return 1`); await sleep(500); see('一6b 光标离开以后', await run(`return MARKS()`)); shot('a6-里面删空了');
    await open('打字', QA); await click(await mk(0), 'dbl'); see('一7 双击···', { 符号: await run(`return MARKS()`), 光标: await cur() });
  });
  // 二、复制、剪切、粘贴、撤销
  await step('二', async () => {
    await open('粘贴', QA); await run(`SEL('第二题的问法', '后面的字'); return 1`); hid('key', 'c', MOD); await sleep(400); const clip = () => run(`return require('electron').clipboard.readText()`); see('二1 选中带···的一行按 ⌘C，剪贴板里', await clip()); see('二1b 剪贴板里的网页格式', await run(`return require('electron').clipboard.readHTML()`));
    await run(`ED().setCursor(ED().offsetToPos(ED().getValue().length)); CM().focus(); return 1`); hid('key', 'enter', '-', 'key', 'v', MOD); await sleep(600); see('二2 贴到末尾', { 符号: await run(`return MARKS()`), 末尾: (await val()).slice(-60) });
    await open('粘贴', QA); await run(`SEL('第二题的问法', '第二题的问法'); return 1`); await caret('第二题的问法', false); await click(await mk(1)); const before = await run(`return MARKS()`); await caret('二题的问法'); hid('type', 'Q'); await sleep(800); hid('key', 'z', MOD); await sleep(500); see('二3 展开一个、打字、⌘Z', { 前: before, 后: await run(`return MARKS()`), 原文没变: (await val()) === QA });
    await open('粘贴', QA); await click(await mk(1), 'right'); await click(await pos(`[...document.querySelectorAll('.menu .menu-item')].find((x) => x.textContent.trim() === '取消折叠')`)); const u = await run(`return MARKS()`); hid('key', 'z', MOD); await sleep(500); see('二4 取消折叠、⌘Z', { 取消以后: u, 撤销以后: await run(`return MARKS()`), 原文回来: (await val()) === QA });
    // 一半在折叠里、一半在外面 → 删掉
    await open('粘贴', QA); await click(await mk(1)); await run(`SEL('里的答案', '后面'); return 1`); hid('key', 'back', '-'); await sleep(500); see('二5 展开后，选中折叠里后半截和外面的字，删掉', { 符号: await run(`return MARKS()`), 原文: (await val()).split('\n').find((x) => x.includes('第二题')), 屏幕: await run(`return SHOWN().split('\\n').find((x) => x.includes('第二题'))`) }); shot('b5-删了一半');
  });
  // 三、特别的地方
  await step('三', async () => {
    const T = ['开头', '', '| 题 | 答 |', '|---|---|', `| 一 | ${O}cellword${C} |`, '| 二 | other |', '', '> [!note] 提示', `> 框里${O}答案${C}第一行`, '> 第二行', '', '> 普通引用' + O + '里的答案' + C + '后面', '', '末尾'].join('\n');
    await open('特别二', T); await sleep(600); see('三1 表格、引用框打开时', await st()); shot('c1-表格引用框');
    see('三1b 表格里有没有露出来', await run(`return [...CM().contentDOM.querySelectorAll('.cm-table-widget td, .cm-table-widget .table-cell-wrapper')].map((x) => [x.tagName, x.innerText, x.querySelectorAll('.onl-fold').length])`));
    await click(await pos(`CM().contentDOM.querySelectorAll('.cm-table-widget td')[1]`)); await sleep(500); see('三2 点进那个格子', await run(`return [...CM().contentDOM.querySelectorAll('.cm-table-widget td')].map((x) => [x.innerText, x.querySelectorAll('.onl-fold').length])`)); shot('c2-点进格子');
    await click(await pos(`CM().contentDOM.querySelectorAll('.cm-table-widget td')[3]`)); await sleep(500); see('三3 再点别的格子', await run(`return [...CM().contentDOM.querySelectorAll('.cm-table-widget td')].map((x) => [x.innerText, x.querySelectorAll('.onl-fold').length])`)); shot('c3-点别的格子');
    await open('特别二', T); await click(await pos(`CM().contentDOM.querySelector('.cm-callout .onl-fold')`), 'right'); see('三4 引用框里的···上右键', await run(`return [...document.querySelectorAll('.menu .menu-item-title')].map((x) => x.textContent)`)); shot('c4-引用框里右键'); await esc();
    await open('特别二', T); const c = await pos(`CM().contentDOM.querySelector('.cm-callout .callout-content p')`); await click(c); see('三5 点引用框里的字（进到原文）', await st()); shot('c5-引用框原文');
    await open('背题', QA); await run(`const s = L.getViewState(); s.state.mode = 'preview'; await new Promise((r) => setTimeout(r, 2300)); await L.setViewState(s); return 1`); await sleep(1500); see('三6 阅读模式', await run(`return L.view.containerEl.querySelector('.markdown-preview-sizer').innerText`)); see('三6b 阅读模式目录', await run(`return [...document.querySelectorAll('.fo-item')].filter((x) => x.getBoundingClientRect().width).map((x) => x.textContent.trim())`)); shot('c6-阅读'); await run(`const s = L.getViewState(); s.state.mode = 'source'; await L.setViewState(s); return 1`); await sleep(1000);
  });
  // 四、换走再回来、切换阅读再回来：展开的还展开吗
  await step('四', async () => {
    await open('背题', QA); await click(await mk(0)); const a = await run(`return MARKS()`); await open('别的', '别的'); await run(`await L.openFile(app.vault.getAbstractFileByPath('${D}背题.md')); return 1`); await sleep(1200); see('四1 展开第一个、去别的笔记、再回来', { 前: a, 后: await run(`return MARKS()`) });
    await click(await mk(0)); await read('preview'); await read('source'); see('四2 展开、切到阅读模式、再切回来', await run(`return MARKS()`));
  });
  // 五、搜索（插件自己的 ⌘F）
  await step('五', async () => {
    await open('背题', QA); await sleep(2200); hid('key', 'f', MOD); await sleep(1200);
    const find = async (q) => { await run(`const i = document.querySelector('.onl-search-input'); i.focus(); i.value = ${JSON.stringify(q)}; i.dispatchEvent(new Event('input', { bubbles: true })); return 1`); hid('key', 'enter', '-'); await sleep(2000); return run(`return [...document.querySelectorAll('.onl-search-item')].map((x) => x.innerText)`); };
    see('五1 搜"一行里的答案"', await find('一行里的答案')); shot('e1-搜折叠里的字'); see('五2 搜"折叠"', await find('折叠')); shot('e2-搜折叠'); see('五3 搜"思路甲"', await find('思路甲')); await find('一行里的答案'); hid('key', 'enter', '-'); await sleep(1800); see('五4 回车跳过去', { 开着的: await run(`return app.workspace.getActiveFile().basename`), 符号: await run(`return MARKS()`), 选中: await run(`return ED().getSelection()`) }); shot('e4-跳到折叠里');
  });
  // 六、便笺里
  await step('六', async () => {
    await run(`P.openDesktopCard(app.vault.getAbstractFileByPath('${D}背题.md'), 520, 220); return 1`); await sleep(3500); shot('f1-便笺');
    const W2 = `[...P._barWins].find((w) => w !== window && !w.closed)`;
    see('六1 便笺里', await run(`const w = ${W2}; return w && [...w.document.querySelectorAll('.cm-content .onl-fold')].map((x) => x.classList.contains('is-open'))`));
    const wp = (s) => run(`const w = ${W2}, e = ${s}; if (!e) return null; const r = e.getBoundingClientRect(); return [w.screenX + r.left + r.width / 2, w.screenY + (w.outerHeight - w.innerHeight) + r.top + r.height / 2]`);
    await click(await wp(`w.document.querySelectorAll('.cm-content .onl-fold')[1]`)); await sleep(500); see('六2 点便笺里的第二个', await run(`const w = ${W2}; return [...w.document.querySelectorAll('.cm-content .onl-fold')].map((x) => x.classList.contains('is-open'))`)); shot('f2-便笺展开');
    await click(await wp(`w.document.querySelectorAll('.cm-content .onl-fold')[0]`), 'right'); see('六3 便笺里右键第一个', await run(`const w = ${W2}; return [...w.document.querySelectorAll('.menu .menu-item-title')].map((x) => x.textContent)`)); shot('f3-便笺右键'); await esc();
    await run(`[...P._barWins].forEach((w) => { if (w !== window && !w.closed) P.closeSmallWindow(w); }); return 1`); await sleep(1500);
  });
  // 七、专注背诵 + 折叠；深色；折叠后的光标
  await step('七', async () => {
    await run(`electron.remote.app.focus({ steal: true }); electron.remote.getCurrentWindow().focus(); return 1`); await open('背题', QA); await run(`document.body.classList.replace('theme-light', 'theme-dark'); return 1`); await click(await mk(0)); shot('g1-深色'); await run(`document.body.classList.replace('theme-dark', 'theme-light'); return 1`);
    await open('光标', '问题一\n\n要折的答案\n\n下一段'); await run(`SEL('要折的答案', '要折的答案'); app.commands.executeCommandById('onenote-layout:fold-selection'); return 1`); await sleep(600); see('七1 刚折完，光标在', await cur()); hid('type', 'zz'); await sleep(500); see('七2 刚折完接着打字', { 原文: await val(), 符号: await run(`return MARKS()`) }); shot('g2-折完接着打字');
    await open('光标', '问题一 要折的答案'); await run(`SEL('要折的答案', '要折的答案'); app.commands.executeCommandById('onenote-layout:fold-selection'); return 1`); await sleep(600); hid('key', 'enter', '-', 'type', 'zz'); await sleep(500); see('七3 行内折完按回车接着打字', { 原文: await val(), 符号: await run(`return MARKS()`) });
    see('七4 命令面板里有几条折叠命令、快捷键', await run(`return Object.values(app.commands.commands).filter((c) => /onenote/.test(c.id) && /折/.test(c.name)).map((c) => [c.name, app.hotkeyManager.getHotkeys(c.id) || c.hotkeys || '没有快捷键'])`));
    await open('大', '开头\n\n' + W(Array.from({ length: 60 }, (_, i) => '第' + (i + 1) + '行答案').join('\n\n')) + '\n\n折叠后面的一段'); await click(await mk(0)); await run(`CM().scrollDOM.scrollTop = 1500; return 1`); await sleep(700); shot('g5-很长的折叠滚到中间'); see('七5 很长的折叠展开后滚到中间，看得见收起的箭头吗', await run(`const b = CM().scrollDOM.getBoundingClientRect(); return { 箭头看得见: [...CM().contentDOM.querySelectorAll('.onl-fold')].some((x) => { const r = x.getBoundingClientRect(); return r.bottom > b.top && r.top < b.bottom; }), 竖线: [...CM().scrollDOM.querySelectorAll('.onl-fold-bar')].map((x) => { const r = x.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom)]; }) }`));
  });
  check('没有报错', errors.length === 0, errors);
  const ok = results.filter(Boolean).length;
  log(`\n${ok}/${results.length} 项对`);
  fs.writeFileSync(`${out}/照微软便笺-结果.txt`, lines.join('\n'));
  ws.close();
  process.exit(ok === results.length ? 0 : 1);
})();
