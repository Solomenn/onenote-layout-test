// 目录标题里的公式画出来；界面上没有介绍性的浅色文字，只有图标（库由 walk10_test.sh 建）
// 用法：node walk10_test.js 输出文件夹；库由 walk10_test.sh 建；Obsidian 以 --remote-debugging-port=9222 启动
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

  const see = (k, v) => log('★ ' + k + '：' + JSON.stringify(v)), pos = (e, w = 'window') => run(`const w = ${w}, e = ${e}; if (!e) return null; const r = e.getBoundingClientRect(); return w === window ? [electron.remote.getCurrentWindow().getContentBounds().x + r.left + r.width / 2, electron.remote.getCurrentWindow().getContentBounds().y + r.top + r.height / 2] : [w.screenX + r.left + r.width / 2, w.screenY + (w.outerHeight - w.innerHeight) + r.top + r.height / 2]`);
  const click = async (p, k = 'click') => { if (!p) { log('  （没找到）'); return; } hid(k, ...p); await sleep(700); }, step = async (n, f) => { try { await f(); } catch (e) { log('走不下去 ' + n + '：' + e.message); } };
  const toc = `[...document.querySelectorAll('.fo-item')].filter((x) => x.getBoundingClientRect().width)`;
  await step('目录', async () => {
    const T = ['## 1.09｜Attention为什么除以$\\boldsymbol{\\sqrt{d_k}}$', '', ...Array(20).fill('字\n'), '## 分式 $\\frac{\\partial L}{\\partial w}$ 和求和 $\\sum_{i=1}^{n} x_i$', '', '字', '', '## 很长的公式 $\\mathbb{E}_{x\\sim p}[-\\log q(x)] = H(p) + D_{KL}(p\\|q) \\ge H(p)$', '', '字', '', '## 写错的公式 $\\frac{a$', '', '字', '', '## $$x^2$$ 两个美元', '', '## 代码 `$HOME` 和 `$PATH`', '', '## [[题|链接字]] 和 `code`', '', '## 文字 \\$5 转义', '', '字'].join('\n');
    await open('公式二', T); see('目录每一条', await run(`return ${toc}.map((x) => { const t = x.querySelector('.fo-text'), c = t.cloneNode(true); c.querySelectorAll('mjx-assistive-mml').forEach((y) => y.remove()); const m = t.querySelector('mjx-container'), b = t.getBoundingClientRect(); return [c.textContent, m ? [Math.round(m.getBoundingClientRect().width), Math.round(m.getBoundingClientRect().height), Math.round(m.getBoundingClientRect().right - b.right), Math.round(m.getBoundingClientRect().bottom - b.bottom)] : 0, Math.round(b.width), Math.round(b.height), !!t.querySelector('mjx-merror')]; })`)); shot('1-目录');
    await click(await pos(`${toc}[1].querySelector('mjx-container') || ${toc}[1]`)); await sleep(700); see('点目录里的公式，正文滚了多少', await run(`return CM().scrollDOM.scrollTop`)); 
    await run(`app.commands.executeCommandById('onenote-layout:global-search'); return 1`); await sleep(700); await run(`const i = document.querySelector('.onl-search-input'); i.focus(); i.value = '分式'; i.dispatchEvent(new Event('input', { bubbles: true })); return 1`); hid('key', 'enter', '-'); await sleep(1500); shot('2-搜索标题'); see('搜索结果里带公式的标题', await run(`return [...document.querySelectorAll('.onl-search-hit')].map((x) => x.innerText)`));
    // 改了搜索的字、还没按回车
    await run(`const i = document.querySelector('.onl-search-input'); i.focus(); i.select(); return 1`); hid('type', 'abc'); await sleep(700); see('改了字还没按回车', await run(`return [document.querySelector('.onl-search-results').innerText, document.querySelectorAll('.onl-search-results *').length]`)); shot('3-打完字还没回车'); hid('key', 'esc', '-'); await sleep(400);
  });
  await step('图标', async () => {
    await run(`document.querySelector('.onl-page-list').parentElement.scrollTop = 0; return 1`); await click(await pos(`document.querySelector('.onl-page-add')`), 'move'); await sleep(1300); shot('4-停在加号'); see('右栏加号', await run(`const a = document.querySelector('.onl-page-add'), t = document.querySelector('.tooltip'); return { 透明度: getComputedStyle(a).opacity, 提示: t && t.innerText, 按钮宽: Math.round(a.getBoundingClientRect().width) }`));
    // 新建分区输入框长什么样
    await run(`P.askNameInline({ host: document.querySelector('.onl-nav'), cls: 'onl-sec', parentPath: '笔记本/面经', word: '分区' }); return 1`); await sleep(500); shot('5-新建输入框'); see('新建输入框', await run(`const i = document.querySelector('.onl-inline-input'), c = getComputedStyle(i); return { 边框: c.border, 底: c.backgroundColor, 宽: Math.round(i.getBoundingClientRect().width) }`)); hid('key', 'esc', '-'); await sleep(400);
    // 移动到
    await run(`await app.vault.createFolder('笔记本/面经/别的分区').catch(() => 0); const f = app.vault.getAbstractFileByPath('笔记本/面经/算法/公式二.md'); const m = { addItem(g) { const i = { setTitle(t) { i.t = t; return i; }, setIcon() { return i; }, setSection() { return i; }, setSubmenu() { return m; }, setWarning() { return i; }, onClick(h) { (window.MI = window.MI || {})[i.t] = h; return i; } }; g(i); return m; }, addSeparator() { return m; }, items: [] }; P.itemMenu(null, 'page', f, null, m); window.MK = Object.keys(window.MI || {}); const k = MK.find((x) => /移动到/.test(x)); if (k) MI[k](); return 1`); await sleep(1000); shot('6-移动到'); see('点移动到以后', await run(`const e = document.querySelector('.prompt'); return e ? [e.innerText.slice(0, 200), e.querySelector('input').placeholder] : MK`)); hid('key', 'esc', '-'); await sleep(400);
  });
  await step('设置', async () => {
    await run(`P.settings.editorMenuSeen = ['折叠', '标记颜色']; P.settings.hidden.page['笔记本/面经/算法/题.md'] = true; app.setting.open(); app.setting.openTabById('onenote-layout'); return 1`); await sleep(1500);
    const S = `app.setting.activeTab.containerEl`, rows = () => run(`return [...${S}.querySelectorAll('.setting-item:not(.setting-item-heading)')].map((r) => { const c = r.querySelector('.setting-item-control'); return [r.querySelector('.setting-item-name').textContent, r.querySelector('.onl-set-icon svg') ? [...r.querySelector('.onl-set-icon svg').classList].join(' ').replace(/svg-icon /, '') : '—', c.querySelector('.checkbox-container') ? (c.querySelector('.checkbox-container').classList.contains('is-enabled') ? '开' : '关') : c.innerText.replace(/\\n/g, ' ') || (c.querySelector('input') || {}).value || '']; })`);
    const r0 = await rows(); see('设置每一行', r0); await run(`${S}.querySelectorAll('.setting-item')[0].scrollIntoView(); return 1`); await sleep(300); shot('7-设置最上面');
    const tog = (n) => run(`const r = [...${S}.querySelectorAll('.setting-item')].find((x) => x.querySelector('.setting-item-name').textContent === '${n}'); r.querySelector('.checkbox-container').click(); return 1`), st = () => run(`return ['听雨来信主题', '头图主题', '阅读样式', 'Tufte 样式'].map((n) => { const r = [...${S}.querySelectorAll('.setting-item')].find((x) => x.querySelector('.setting-item-name').textContent === n); return n + (r.querySelector('.checkbox-container').classList.contains('is-enabled') ? '开' : '关'); }).join(' ')`);
    await tog('阅读样式'); await sleep(1200); const a = await st(); await tog('Tufte 样式'); await sleep(1500); see('先开阅读样式，再开 Tufte 样式', [a, await st()]); await tog('Tufte 样式'); await sleep(1000);
    // 根文件夹打错
    see('根文件夹打一个没有的名字', await run(`const i = ${S}.querySelector('input[type=text]'); i.value = '没有这个'; i.dispatchEvent(new Event('input')); await new Promise((r) => setTimeout(r, 1200)); const out = [document.querySelector('.onl-nav').innerText.slice(0, 80), [...document.querySelectorAll('.notice')].map((x) => x.innerText)]; i.value = '笔记本'; i.dispatchEvent(new Event('input')); await new Promise((r) => setTimeout(r, 800)); return out`));
    // 快捷键：撞了别的
    see('快捷键设成已经有人用的 ⌘B', await run(`const f = [...${S}.querySelectorAll('.onl-key-field')].find((x) => !x.textContent); f.click(); f.dispatchEvent(new f.ownerDocument.defaultView.KeyboardEvent('keydown', { key: 'b', code: 'KeyB', metaKey: true, ctrlKey: ${process.platform !== 'darwin'}, bubbles: true })); await new Promise((r) => setTimeout(r, 500)); const out = [f.innerText, [...document.querySelectorAll('.notice')].map((x) => x.innerText)]; f.closest('.setting-item').querySelector('.extra-setting-button').click(); return out`));
    await run(`app.setting.close(); return 1`); await sleep(500);
  });
  await step('目录小窗口', async () => {
    await open('公式二', '## 标题 $\\sqrt{d_k}$ 甲\n\n字'); await run(`const c = Object.values(app.commands.commands).filter((x) => /onenote-layout/.test(x.id) && /目录/.test(x.name)).map((x) => [x.id, x.name]); window.CC = c; return 1`); see('目录命令', await run(`return CC`)); const f = await run(`return typeof P.openOutlineWindow`); if (f === 'function') { await run(`await P.openOutlineWindow('md'); return 1`); await sleep(3000); shot('8-目录小窗口'); see('目录小窗口里的公式', await run(`const w = [...P._barWins].find((x) => x !== window && !x.closed && x.document.querySelector('.fo-item')); if (!w) return null; const m = w.document.querySelector('.fo-item mjx-container'); return m && [Math.round(m.getBoundingClientRect().width), Math.round(m.getBoundingClientRect().height), w.getComputedStyle(m.querySelector('mjx-c') || m, '::before').content, w.getComputedStyle(m.querySelector('mjx-c') || m).fontFamily, [...w.document.styleSheets].length]`)); }
  });
  check('没有报错', errors.length === 0, errors);
  const ok = results.filter(Boolean).length;
  log(`\n${ok}/${results.length} 项对`);
  fs.writeFileSync(`${out}/照微软便笺-结果.txt`, lines.join('\n'));
  ws.close();
  process.exit(ok === results.length ? 0 : 1);
})();
