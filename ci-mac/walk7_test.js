// 折叠选中的一段字：右键折叠、点小符号展开收起、阅读模式、导出 Markdown 和 PDF（库由 walk7_test.sh 建）
// 用法：node walk7_test.js 输出文件夹；库由 walk7_test.sh 建；Obsidian 以 --remote-debugging-port=9222 启动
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

  let k = 0; const fresh = async (t) => { await open('新' + (++k), t); await sleep(300); }, items = () => run(`return [...document.querySelectorAll('.menu .menu-item-title')].map((x) => x.textContent).filter(Boolean)`), marks = () => run(`return MARKS()`);
  const L1 = '问题 ' + O + '答案' + C + ' 后面';
  const at = (n) => run(`CM().dispatch({ selection: { anchor: ${n} } }); CM().focus(); return 1`), textAt = (t) => run(`const p = ED().getValue().indexOf(${JSON.stringify(t)}), c = CM().coordsAtPos(p + 1), b = electron.remote.getCurrentWindow().getContentBounds(); return [b.x + c.left, b.y + (c.top + c.bottom) / 2]`);
  await run(`electron.remote.app.focus({ steal: true }); electron.remote.getCurrentWindow().focus(); return 1`);

  const go = async (mode) => { await sleep(2300); await run(`const s = L.getViewState(); s.state.mode = '${mode}'; await L.setViewState(s); return 1`); await sleep(1400); };
  const readText = async () => { await go('preview'); const t = await run(`return L.view.containerEl.querySelector('.markdown-preview-sizer').innerText.split('\\n').filter((x) => x.trim()).slice(2)`); await go('source'); return t; };
  const foldIt = async (a, b) => { await run(`SEL(${JSON.stringify(a)}, ${JSON.stringify(b)}); app.commands.executeCommandById('onenote-layout:fold-selection'); return 1`); await sleep(600); await run(`ED().setCursor({ line: 0, ch: 0 }); return 1`); await sleep(500); };
  const line2 = () => run(`return SHOWN().split('\\n').filter((x) => x.trim())`);
  await step('格式', async () => {
    for (const [n, t, a, b] of [['粗体里的字', '前 **重点两字** 后', '重点', '重点'], ['粗体全选中', '前 **重点两字** 后', '重点两字', '重点两字'], ['从粗体中间到外面', '前 **重点两字** 后面的字', '两字', '后面'], ['行内代码里的字', '前 `code word` 后', 'word', 'word'], ['行内代码全选中', '前 `code word` 后', 'code word', 'code word'], ['公式里的字', '前 $a+b=c$ 后', 'b=c', 'b=c'], ['链接显示的字', '前 [[题|显示名]] 后', '显示名', '显示名'], ['网址链接', '前 [百度](https://www.baidu.com) 后', '百度', '百度'], ['标记颜色的字', '前 =={浅红}标记的字== 后', '标记的字', '标记的字'], ['打勾任务整行', '- [ ] 任务一\n- [x] 任务二\n- [ ] 任务三', '- [x] 任务二', '- [x] 任务二'], ['打勾任务只选字', '- [ ] 任务一\n- [x] 任务二\n- [ ] 任务三', '任务二', '任务二'], ['编号第二条整行', '1. 甲\n2. 乙\n3. 丙', '2. 乙', '2. 乙'], ['标题里全部的字', '## 标题甲\n\n字', '标题甲', '标题甲']]) {
      await fresh('首行\n\n' + t + '\n\n末尾'); await foldIt(a, b); const v = (await val()).slice(4, -4), ed = await line2(), mk0 = await marks(); shot('格式-' + n); const rd = await readText(); see(n, { 原文: v, 编辑: ed, 符号: mk0, 阅读: rd });
    }
    // 折好以后，选中跨过折叠的一段加粗、标颜色
    await fresh('首行\n\n前面 ' + O + '答案' + C + ' 后面\n\n末尾'); await run(`SEL('前面', '后面'); app.commands.executeCommandById('editor:toggle-bold'); return 1`); await sleep(400); await run(`ED().setCursor({ line: 0, ch: 0 }); return 1`); await sleep(400); see('跨过折叠加粗', { 原文: await val(), 编辑: await line2(), 阅读: await readText() });
    await fresh('首行\n\n前面\n\n' + W('答案一\n\n答案二') + '\n\n后面'); await run(`SEL('前面', '后面'); P.setMarkColor(ED(), '黄'); return 1`); await sleep(400); see('跨过好几行的折叠标黄', { 原文: await val(), 符号: await marks() });
  });
  await step('引用框', async () => {
    const Q = (f) => '首行\n\n> [!note] 提示\n> ' + f + ' 看 [[题]] 和 [[没有的页]]\n> - [ ] 要做的事\n>\n> ![[图甲.png|100]]\n> $x^2$ `code`\n\n末尾';
    const info = () => run(`const b = CM().contentDOM.querySelector('.cm-callout'); if (!b) return null; const l = [...b.querySelectorAll('a.internal-link')].map((x) => x.className + ':' + x.textContent); return { 链接: l, 图: [...b.querySelectorAll('img')].map((x) => x.naturalWidth), 公式: b.querySelectorAll('mjx-container, .math').length, 代码: b.querySelectorAll('code').length, 打勾框: [...b.querySelectorAll('.task-list-item-checkbox')].map((x) => [x.checked, x.getAttribute('data-line')]), 高: Math.round(b.getBoundingClientRect().height) }`);
    for (const [n, f] of [['没有折叠', '字'], ['有折叠', '字' + O + '答案' + C]]) {
      await fresh(Q(f)); await sleep(800); see(n + '的引用框', await info()); shot('引用框-' + n); await click(await pos(`CM().contentDOM.querySelector('.cm-callout .task-list-item-checkbox')`)); await sleep(500); see(n + '，点打勾框以后', { 原文: (await val()).split('\n').find((x) => x.includes('要做的事')), 现在: await info() });
      await click(await pos(`CM().contentDOM.querySelector('.cm-callout a.internal-link')`)); await sleep(900); see(n + '，点链接以后打开的是', await run(`return app.workspace.getActiveFile().basename`));
    }
    await fresh('首行\n\n| 题 | 答 |\n|---|---|\n| 看 [[题]] | ' + O + '甲' + C + ' ![[图甲.png\\|60]] [[题]] |\n\n末尾'); await sleep(800); see('格子里的链接和图', await run(`const b = CM().contentDOM.querySelector('.cm-table-widget'); return { 链接: [...b.querySelectorAll('a.internal-link')].map((x) => x.className + ':' + x.textContent), 图: [...b.querySelectorAll('img')].map((x) => x.naturalWidth) }`)); shot('格子里的链接和图');
  });
  await step('位置', async () => {
    // 屏幕底部的···
    const pad = Array.from({ length: 9 }, (_, i) => '上面第' + (i + 1) + '行').join('\n\n'); await fresh(pad + '\n\n' + W('底部答案一\n\n底部答案二\n\n底部答案三') + '\n\n后面\n\n' + Array.from({ length: 30 }, (_, i) => '下面第' + (i + 1) + '行').join('\n\n')); await sleep(2300);
    const where = () => run(`const b = CM().scrollDOM.getBoundingClientRect(), l = (t) => { const e = [...CM().contentDOM.querySelectorAll('.cm-line')].find((x) => x.textContent.includes(t)); return e ? Math.round(b.bottom - e.getBoundingClientRect().bottom) : null; }, m = CM().contentDOM.querySelector('.onl-fold').getBoundingClientRect(); return { 滚了: Math.round(CM().scrollDOM.scrollTop), 符号离底: Math.round(b.bottom - m.bottom), 答案一离底: l('底部答案一'), 答案三离底: l('底部答案三') }`);
    await run(`CM().scrollDOM.scrollTop = 0; return 1`); await sleep(300); const w0 = await where(); await run(`CM().scrollDOM.scrollTop = Math.max(0, 15 - ${w0.符号离底}); return 1`); await sleep(400); see('底部，点之前', await where()); await click(await mk(0)); await sleep(700); see('底部，展开以后', await where()); shot('底部展开');
    // 标题自己的收起箭头和竖线挤不挤
    await fresh('首行\n\n' + W('### 小标题\n\n字一\n\n- 甲\n    - 乙\n- 丙') + '\n\n末尾'); await click(await mk(0)); await sleep(400); hid('move', ...await textAt('小标题')); await sleep(700); shot('竖线和标题箭头'); see('竖线和标题左边的箭头', await run(`const r = (e) => { if (!e) return null; const x = e.getBoundingClientRect(); return [Math.round(x.left), Math.round(x.right)]; }; return { 竖线: r(CM().scrollDOM.querySelector('.onl-fold-bar')), 标题箭头: r(CM().contentDOM.querySelector('.HyperMD-header .collapse-indicator, .HyperMD-header .cm-fold-indicator')), 列表箭头: r(CM().contentDOM.querySelector('.HyperMD-list-line .collapse-indicator, .HyperMD-list-line .cm-fold-indicator')) }`));
    // 按下再拖开松手 → 反悔
    await fresh('首行\n\n' + W('字') + '\n\n末尾'); const p = await mk(0); hid('drag', ...p, p[0] + 200, p[1] + 60); await sleep(500); see('按住···再拖开松手', { 符号: await marks(), 选中: await run(`return ED().getSelection()`) });
    // 动画放到一半打字
    await fresh('首行\n\n' + W('字一\n\n字二\n\n字三') + '\n\n末尾'); await click(await mk(0)); await sleep(500); await run(`SEL('末尾', '末尾'); CM().dispatch({ selection: { anchor: ED().getValue().length } }); CM().focus(); return 1`); hid('click', ...await mk(0)); hid('type', 'abc'); await sleep(600); see('收起的动画没放完就打 abc', { 原文: await val(), 影子: await run(`return document.querySelectorAll('.onl-fold-ghost').length`), 符号: await marks() });
    // 代码块、公式块、图
    await fresh('首行\n\n' + W('```python\ndef f(x):\n    return x + 1\n```\n\n$$\na^2+b^2=c^2\n$$\n\n![[图甲.png|200]]\n\n最后一行') + '\n\n后面'); await sleep(500); await click(await mk(0)); await sleep(900); shot('代码公式图'); see('代码块、公式块、图展开以后', await run(`return { 图: [...CM().contentDOM.querySelectorAll('img')].map((x) => x.naturalWidth), 公式: CM().contentDOM.querySelectorAll('mjx-container').length, 屏幕: SHOWN().split('\\n').filter((x) => x.trim()) }`));
  });
  await step('长笔记', async () => {
    const big = Array.from({ length: 300 }, (_, i) => `## 第${i + 1}题\n\n问题的说明文字，写得长一点，这样更像真的笔记\n\n` + W(`### 思路${i + 1}\n\n答案第一段 **重点**\n\n- 要点一\n- 要点二\n\n答案最后一段`)).join('\n\n'); await fresh(big); await sleep(2500);
    const t = await run(`const v = CM(), out = {}; v.dispatch({ selection: { anchor: 12 } }); let a = performance.now(); for (let i = 0; i < 40; i++) v.dispatch({ changes: { from: 12 + i, insert: 'x' }, selection: { anchor: 13 + i }, userEvent: 'input.type' }); out.每个字毫秒 = Math.round((performance.now() - a) / 40 * 10) / 10; a = performance.now(); v.contentDOM.querySelectorAll('.onl-fold')[0].click(); out.展开毫秒 = Math.round(performance.now() - a); await new Promise((r) => setTimeout(r, 500)); a = performance.now(); v.contentDOM.querySelectorAll('.onl-fold')[0].click(); out.收起毫秒 = Math.round(performance.now() - a); await new Promise((r) => setTimeout(r, 500)); out.字数 = v.state.doc.length; const t = []; await new Promise((r) => { v.contentDOM.querySelectorAll('.onl-fold')[0].click(); const f = (n) => { t.push(n); if (n - t[0] < 400) requestAnimationFrame(f); else r(); }; requestAnimationFrame(f); }); out.展开时最长一帧 = Math.round(Math.max(...t.slice(1).map((x, i) => x - t[i]))); return out`); see('300 道题的笔记', t); shot('长笔记');
    const base = await run(`return 1`); await fresh(big.split(O).join('').split(C).join('')); await sleep(2500); see('同样长、没有折叠', await run(`const v = CM(); v.dispatch({ selection: { anchor: 12 } }); let a = performance.now(); for (let i = 0; i < 40; i++) v.dispatch({ changes: { from: 12 + i, insert: 'x' }, selection: { anchor: 13 + i }, userEvent: 'input.type' }); return Math.round((performance.now() - a) / 40 * 10) / 10`));
  });
  await step('源码', async () => { await fresh('首行\n\n前 ' + O + '答案' + C + ' 后\n\n末尾'); await sleep(2300); await run(`const s = L.getViewState(); s.state.source = true; await L.setViewState(s); return 1`); await sleep(1000); see('源码模式', await line2()); shot('源码模式'); });
  check('没有报错', errors.length === 0, errors);
  const ok = results.filter(Boolean).length;
  log(`\n${ok}/${results.length} 项对`);
  fs.writeFileSync(`${out}/照微软便笺-结果.txt`, lines.join('\n'));
  ws.close();
  process.exit(ok === results.length ? 0 : 1);
})();
