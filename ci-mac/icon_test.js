// 目录标题里的公式画出来；界面上没有介绍性的浅色文字，只有图标（库由 icon_test.sh 建）
// 用法：node icon_test.js 输出文件夹；库由 icon_test.sh 建；Obsidian 以 --remote-debugging-port=9222 启动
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
  const open = async (name, text) => { await run(`const p = '笔记本/面经/算法/${name}.md'; let f = app.vault.getAbstractFileByPath(p); if (f) await app.vault.delete(f); f = await app.vault.create(p, ${JSON.stringify(text)}); await L.openFile(f, { state: { mode: 'source' } }); return 1`); await sleep(2200); };
  const seen = (sel, root = 'document') => run(`return [...${root}.querySelectorAll(${JSON.stringify(sel)})].filter((x) => x.getBoundingClientRect().width).map((x) => x.textContent.trim()).filter(Boolean)`);
  await run(`electron.remote.app.focus({ steal: true }); electron.remote.getCurrentWindow().focus(); app.workspace.rightSplit.expand(); if (!P.outlineWinHost('md')) await P.openOutlineSide('md'); return 1`); await sleep(1200);
  // 一、目录里的公式：第一条就是用户截图里的标题
  await open('公式', ['## ==1.09｜Attention为什么除以$\\boldsymbol{\\sqrt{d_k}}$，而不是$\\boldsymbol{d_k}$？==', '', '字', '', '## 1.10｜**粗的$a*b*c$字**', '', '## =={浅红}红的$x==y$==', '', '## 价格 $5 到 $10', '', '## 没有公式', '', '### $\\frac{a}{b}$'].join('\n'));
  let m = await run(`return [...document.querySelectorAll('.fo-item')].filter((x) => x.getBoundingClientRect().width).map((x) => { const t = x.querySelector('.fo-text') || x, c = t.cloneNode(true); c.querySelectorAll('mjx-assistive-mml').forEach((y) => y.remove()); return { 公式: t.querySelectorAll('mjx-container').length, 高: Math.round((t.querySelector('mjx-container') || t).getBoundingClientRect().height), 露出原文: /\\$\\\\|boldsymbol|sqrt|frac/.test(c.textContent), 高亮: !!t.querySelector('mark mjx-container'), 粗: !!t.querySelector('strong mjx-container'), 字: c.textContent } })`);
  check('1. 目录标题里的公式画出来了，高亮、加粗里的也画', m.length === 6 && m.map((x) => x.公式).join() === '2,1,1,0,0,1' && !m.some((x) => x.露出原文) && m[0].高亮 && m[1].粗 && m[2].高亮 && m[3].字 === '价格 $5 到 $10', m); shot('1-目录公式');
  // 二、没有标题的笔记：目录空着，没有字
  await open('没标题', '只有正文'); m = await run(`const e = [...document.querySelectorAll('.fo-pop-empty')].filter((x) => x.getBoundingClientRect().width); return e.map((x) => x.innerText.trim())`); check('2. 笔记没有标题：目录空着，没有说明文字', m.every((x) => !x), m); shot('2-空目录');
  // 三、右栏最下面只有 +；空的分区只有图标
  m = await run(`const a = document.querySelector('.onl-page-add'); return { 字: a.textContent.trim(), 图标: a.querySelectorAll('svg').length }`); check('3. 页列表最下面只有"+"', m.字 === '' && m.图标 === 1, m);
  await run(`await app.vault.createFolder('笔记本/面经/空分区'); await new Promise((r) => setTimeout(r, 1200)); await P.openSection(app.vault.getAbstractFileByPath('笔记本/面经/空分区')); return 1`); await sleep(2000); m = await run(`const c = document.querySelector('.onl-blank-cover'); return c && { 字: c.innerText.trim(), 图标: c.querySelectorAll('svg').length }`); check('4. 空分区：只有一个新建的图标', m && m.字 === '' && m.图标 === 1, m); shot('4-空分区'); await run(`document.querySelector('.onl-blank-cover .onl-add').click(); return 1`); await sleep(2500); m = await run(`return app.vault.getAbstractFileByPath('笔记本/面经/空分区').children.length`); check('4b. 点那个图标：新建了一页', m === 1, m);
  // 五、搜索
  await run(`app.commands.executeCommandById('onenote-layout:global-search'); return 1`); await sleep(800); m = [await run(`const i = document.querySelector('.onl-search-input'); return [i.placeholder, document.querySelector('.onl-search-results').innerText.trim()]`)]; shot('5-搜索空着'); await run(`const i = document.querySelector('.onl-search-input'); i.focus(); i.value = '绝对没有的字zzz'; i.dispatchEvent(new Event('input', { bubbles: true })); return 1`); hid('key', 'enter', '-'); await sleep(1500); m.push(await run(`const e = document.querySelector('.onl-search-results'); return [e.innerText.trim(), e.querySelectorAll('svg').length]`)); shot('5b-没找到'); check('5. 搜索：空着时没有提示；没找到时是一个图标', JSON.stringify(m) === '[["",""],["",1]]', m); hid('key', 'esc', '-'); await sleep(500);
  // 六、设置页
  await run(`app.setting.open(); app.setting.openTabById('onenote-layout'); return 1`); await sleep(1500);
  m = await run(`const c = app.setting.activeTab.containerEl, rows = [...c.querySelectorAll('.setting-item:not(.setting-item-heading)')]; return { 灰字: [...c.querySelectorAll('.setting-item-description')].map((x) => x.innerText.trim()).filter(Boolean), 行数: rows.length, 图标没画出来: [...c.querySelectorAll('.onl-set-icon')].filter((x) => !x.querySelector('svg')).map((x) => x.parentElement.textContent), 没图标的: rows.filter((r) => !r.querySelector('.onl-set-icon, .onl-key-dot') && !r.closest('.onl-sound-vols')).map((r) => r.querySelector('.setting-item-name').textContent), 快捷键框: [...c.querySelectorAll('.onl-key-field')].map((x) => x.textContent || (x.querySelector('svg') ? '键盘图标' : '空的')) }`);
  check('6. 设置页：没有灰色说明，每一行前面有图标', !m.灰字.length && !m.图标没画出来.length && !m.没图标的.length && !m.快捷键框.includes('空的'), m); shot('6-设置'); await run(`const c = app.setting.activeTab.containerEl; c.scrollTop = 700; c.parentElement.scrollTop = 700; return 1`); await sleep(500); shot('6b-设置下半'); await run(`const c = app.setting.activeTab.containerEl; c.scrollTop = 5000; c.parentElement.scrollTop = 5000; return 1`); await sleep(500); shot('6c-设置最下面');
  m = [await run(`const f = [...app.setting.activeTab.containerEl.querySelectorAll('.onl-key-field')].find((x) => !x.textContent); f.scrollIntoView(); f.click(); return [f.classList.contains('is-recording'), f.querySelectorAll('svg').length]`)]; shot('6d-等按键'); await run(`window.KF = app.setting.activeTab.containerEl.querySelector('.onl-key-field.is-recording'); KF.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return 1`); m.push(await run(`return [KF.classList.contains('is-recording'), KF.querySelectorAll('svg').length]`)); check('7. 设快捷键：点一下变蓝等按键，Esc 回到键盘图标', JSON.stringify(m) === '[[true,1],[false,1]]', m); await run(`app.setting.close(); return 1`); await sleep(400);
  // 八、左栏新建分区的输入框没有提示字；空便笺没有字
  await run(`P.askNameInline({ host: document.querySelector('.onl-nav'), cls: 'onl-sec', parentPath: '笔记本/面经', word: '分区' }); return 1`); await sleep(400); m = await run(`const i = document.querySelector('.onl-inline-input'); return [i.placeholder, document.activeElement === i]`); check('8. 新建时输入框里没有提示字，光标已经在里面', JSON.stringify(m) === '["",true]', m); await run(`document.querySelector('.onl-inline-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return 1`);
  await run(`await P.newStickyNote(window); return 1`); await sleep(3500); m = await run(`const w = [...P._barWins].find((x) => x !== window && !x.closed), l = w.document.querySelector('.cm-content > .cm-line'); return [w.getComputedStyle(l, '::before').content, l.innerText.trim()]`); check('9. 新便笺里没有提示字', m[0] === 'none' && !m[1], m); shot('9-新便笺');
  await run(`await P.openStickyList(window); return 1`); await sleep(2500); m = await run(`const w = [...P._barWins].find((x) => x !== window && !x.closed && x.document.querySelector('.onl-slist-search')); return w && [w.document.querySelector('.onl-slist-search input').placeholder, w.document.body.innerText.includes('记笔记')]`); check('10. 便笺列表：搜索框没有提示字，空便笺没有提示字', JSON.stringify(m) === '["",false]', m); shot('10-便笺列表');
  check('没有报错', errors.length === 0, errors);
  const ok = results.filter(Boolean).length;
  log(`\n${ok}/${results.length} 项对`);
  fs.writeFileSync(`${out}/照微软便笺-结果.txt`, lines.join('\n'));
  ws.close();
  process.exit(ok === results.length ? 0 : 1);
})();
