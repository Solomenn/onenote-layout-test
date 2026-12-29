// 在 Mac 测试机上用真的键鼠（hid.py）操作桌面便笺，和 Windows 测试机上量到的真 Microsoft 便笺（6.1.4.0）一项项对
// 用法：node sticky_ms_test.js 输出文件夹；库由 sticky_ms_test.sh 建；Obsidian 以 --remote-debugging-port=9222 启动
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
  await run(`window.P = app.plugins.plugins['onenote-layout'];
    window.W = (path) => [...P._barWins].find((w) => w !== window && !w.closed && w.document.body.hasClass('onl-sticky') && P.stickyPath(w) === path);
    window.LIST = () => { const l = app.workspace.getLeavesOfType('onenote-sticky-list')[0]; return l && l.getContainer().win; };
    window.HERE = () => [...P._barWins].filter((w) => w !== window && !w.closed).map((w) => { const b = w.electronWindow.getBounds(); return { path: P.stickyPath(w) || '列表', x: b.x, y: b.y, w: b.width, h: b.height, on: w.document.body.dataset.onlActive === '1' }; });
    // 从现在起每一帧记一次，取的时候（rec）停：上栏上边在哪、菜单下边在哪、看不看得见上栏
    window.REC = (w) => { const d = w.document, t0 = performance.now(); w.onlRec = []; w.onlRecOn = t0; const f = () => { const b = d.querySelector('.onl-sticky-bar'), m = d.querySelector('.onl-sticky-menu'); const vis = w.getComputedStyle(b).opacity === '1'; w.onlRec.push([Math.round(performance.now() - t0), vis ? Math.round(b.getBoundingClientRect().bottom * 10) / 10 : 0, m ? Math.round(m.getBoundingClientRect().bottom * 10) / 10 : null, m ? m.offsetHeight : null, d.body.style.getPropertyValue('--onl-paper')]); if (w.onlRecOn === t0) w.requestAnimationFrame(f); }; w.requestAnimationFrame(f); };
    electron.remote.getCurrentWindow().setBounds({ x: 0, y: 40, width: 310, height: 700 }); return 1`);
  // 便笺里一个元素的中心在屏幕上的位置；sel 里的第 i 个
  const at = async (path, sel, i = 0) => run(`const w = ${path === '列表' ? 'LIST()' : `W('${path}')`}; if (!w) return null; const e = [...w.document.querySelectorAll(${JSON.stringify(sel)})][${i}]; if (!e) return null; const r = e.getBoundingClientRect(), b = w.electronWindow.getContentBounds(); return { x: b.x + r.left + r.width / 2, y: b.y + r.top + r.height / 2 }`);
  // 切到某个窗口：测试机上合成的鼠标点击有时只送到网页、系统不把窗口换成当前窗口（1.44.1、1.44.2 也一样，和插件无关），所以先请系统切过去再点
  const front = async (path) => { const ch = await run(`const w = ${path === '主窗口' ? 'window' : path === '列表' ? 'LIST()' : `W('${path}')`}; const e = w === window ? electron.remote.getCurrentWindow() : w.electronWindow; if (e.isFocused()) return false; e.focus(); return true`); if (ch) await sleep(400); };
  const click = async (path, sel, i = 0, how = 'click') => { const p = await at(path, sel, i); if (!p) { log(`没找到 ${path} ${sel}`); return null; } await front(path); hid(how, p.x, p.y); await sleep(250); return p; };
  const text = (path) => run(`const w = W('${path}'); const l = P.leavesOfWindow(w)[0]; return l.view.editor.getValue()`);
  // 一段动画：从第一次变的那一帧到最后一次变的那一帧
  const span = (rec, k) => { let a = -1, z = -1; for (let i = 1; i < rec.length; i++) if (rec[i][k] !== rec[i - 1][k]) { if (a < 0) a = i - 1; z = i; } return a < 0 ? null : { 毫秒: rec[z][0] - rec[a][0], 数: rec.slice(a, z + 1).map((r) => r[k]) }; };
  // 菜单从藏着的位置（-10）开始动，到停下：只算这一段
  const move = (r) => { const s = span(r.filter((x) => x[2] !== null), 2); return s; };
  const rec = async (path) => { const r = await run(`const w = W('${path}'); w.onlRecOn = 0; return w.onlRec`); if (!Array.isArray(r) || r.length < 5) log('录到的帧太少：' + JSON.stringify(r)); return Array.isArray(r) ? r : []; };

  const A = '笔记本/面经/算法/ACM输入输出.md', DIR = '笔记本/面经/算法/';
  await run(`P.openDesktopCard(app.vault.getAbstractFileByPath('${A}'), 330, 60); return 1`);
  await sleep(3500);
  let h = await run(`return HERE()`);
  check('1. 没调过大小的便笺开出来是 304×311', h[0] && h[0].w === 304 && h[0].h === 311, h);
  shot('1-刚开');
  // 测试机的系统设置是"减弱动态效果"，动画全没有 → 让便笺窗口当作没开这一项（连着调试协议才有效，所以这条连接一直不断）
  for (const p of (await (await fetch('http://127.0.0.1:9222/json')).json()).filter((x) => x.type === 'page' && x.id !== page.id)) {
    log('接上：' + p.title + ' ' + p.url.slice(0, 40));
    const w2 = new WebSocket(p.webSocketDebuggerUrl); await new Promise((r) => w2.on('open', r));
    w2.send(JSON.stringify({ id: 1, method: 'Emulation.setEmulatedMedia', params: { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] } }));
  }
  await sleep(500);
  log('便笺窗口里"减弱动态效果"：' + (await run(`return W('${A}').matchMedia('(prefers-reduced-motion: reduce)').matches`)));
  // 切到主窗口 → 上栏、底部按钮马上没有；鼠标移进便笺、移到最上面 → 还是没有
  await front('主窗口'); await sleep(600);
  const look = (path) => run(`const w = W('${path}'), d = w.document, v = (s) => { const e = d.querySelector(s); return !!e && w.getComputedStyle(e).display !== 'none' && w.getComputedStyle(e).opacity !== '0'; }; return { 上栏: v('.onl-sticky-bar'), 底部: v('.onl-sticky-format'), hasFocus: d.hasFocus(), 窗口有焦点: w.electronWindow.isFocused(), 主窗口有焦点: electron.remote.getCurrentWindow().isFocused() }`);
  let l = await look(A); check('2. 不是当前窗口：上栏、底部按钮都没有', !l.上栏 && !l.底部, l);
  hid('move', 480, 300, 'wait', 0.3, 'move', 480, 66, 'wait', 0.8);
  l = await look(A); check('3. 鼠标移进来、移到最上面：还是没有', !l.上栏 && !l.底部, l); shot('3-不是当前窗口');
  // 点一下写字的地方 → 上栏 190 毫秒从 8 滑到 32，底部按钮出来
  await run(`REC(W('${A}')); return 1`); await front(A); hid('click', 480, 280); await sleep(1500);
  let s = span((await rec(A)).filter((r) => r[1] > 0), 1); l = await look(A);
  check('4. 点一下：上栏从露出 8 滑到 32，190 毫秒左右；底部按钮出来', s && s.毫秒 >= 140 && s.毫秒 <= 230 && s.数[0] <= 16 && s.数[s.数.length - 1] === 32 && l.底部, s); shot('4-点了一下');
  // 不是当前窗口时按住最上面拖
  await front('主窗口'); await sleep(500); hid('drag', 480, 70, 470, 110); await sleep(600);
  h = await run(`return HERE()`); check('5. 不是当前窗口时按住最上面直接拖得动', Math.abs(h[0].x - 320) <= 3 && Math.abs(h[0].y - 100) <= 3, h);
  // 菜单
  await run(`REC(W('${A}')); return 1`); await click(A, '.onl-sticky-btn.is-more'); await sleep(1500);
  const r6 = await rec(A); s = move(r6); check('6. ⋯ 菜单 170 毫秒左右滑出', s && s.毫秒 >= 120 && s.毫秒 <= 220, s); shot('6-菜单');
  let m = await run(`const w = W('${A}'); const e = w.document.querySelector('.onl-sticky-menu'); return { 高: e.offsetHeight, 全高: e.scrollHeight, 窗口高: w.innerHeight, 项: [...e.querySelectorAll('.onl-sticky-item')].map((x) => x.textContent) }`);
  check('7. 菜单整块放得下，有便笺列表、删除笔记', m.全高 <= m.高 + 1 && m.项.includes('便笺列表') && m.项.includes('删除笔记'), m);
  await run(`REC(W('${A}')); return 1`); hid('key', 'esc', '-'); await sleep(1500);
  const r8 = await rec(A); s = move(r8); const s8 = span(r8, 1); check('8. 按 Esc：菜单 170 毫秒左右收回，上栏同时重新滑下来', s && s.毫秒 >= 120 && s.毫秒 <= 240 && s8 && s8.数.includes(32), { 菜单: s, 上栏: s8 });
  // 点绿色：颜色马上变，停一会儿再收
  await click(A, '.onl-sticky-btn.is-more'); await sleep(400); await run(`REC(W('${A}')); return 1`); await click(A, '.onl-sticky-color', 1); await sleep(1500);
  const r9 = await rec(A), i9 = r9.findIndex((r, i) => i && r[2] !== r9[i - 1][2]), i8 = r9.findIndex((r) => r[4] === '#E4F9E0');
  m = await run(`return { 色: P.settings.stickyColors['${A}'], 纸: W('${A}').document.body.style.getPropertyValue('--onl-paper'), 菜单: !!W('${A}').document.querySelector('.onl-sticky-menu') }`);
  check('9. 点绿色：换成绿色，停 0.33 秒后菜单收回', m.色 === 1 && m.纸 === '#E4F9E0' && !m.菜单 && i9 > 0 && r9[i9][0] - r9[i8][0] >= 280 && r9[i9][0] - r9[i8][0] <= 420, { ...m, 换色到开始收的毫秒: i9 > 0 ? r9[i9][0] - r9[i8][0] : null }); shot('9-绿色');
  // ⋯ 里重命名：回车改；Esc 不改；重名不改、输入框留着；点菜单外面改
  const names = () => run(`const w = [...P._barWins].find((w) => w !== window && !w.closed && w.document.body.hasClass('onl-sticky')); return { 路径: P.stickyPath(w), 标题: w.getComputedStyle(w.document.querySelector('.inline-title')).display, 菜单: !!w.document.querySelector('.onl-sticky-menu'), 输入框: (w.document.querySelector('.onl-sticky-name') || {}).value, 色: P.settings.stickyColors[P.stickyPath(w)] }`);
  const ren = async (path, name, end) => { await click(path, '.onl-sticky-btn.is-more'); await sleep(500); await click(path, '.is-rename'); await sleep(300); if (name === '新名字') shot('9b-重命名'); hid('type', name, ...end); await sleep(1200); return names(); };
  m = await ren(A, '新名字', ['key', 'enter', '-']); const A2 = DIR + '新名字.md';
  check('9b. ⋯ 重命名，打字、回车：文件名变了，便笺里还是只有正文、没有标题，颜色还在，菜单收回', m.路径 === A2 && m.标题 === 'none' && !m.菜单 && m.色 === 1, m);
  m = await ren(A2, '不要了', ['key', 'esc', '-']); check('9c. 按 Esc 不改', m.路径 === A2 && !m.菜单, m);
  m = await ren(A2, '算法面经题目', ['key', 'enter', '-']); check('9d. 重名：不改，输入框留着', m.路径 === A2 && m.菜单 && m.输入框 === '算法面经题目', m); shot('9d-重名');
  hid('key', 'a', 'cmd', 'type', 'ACM输入输出'); const out9 = (await run(`const b = W('${A2}').electronWindow.getBounds(); return [b.x + 150, b.y + b.height - 9]`)); hid('click', ...out9); await sleep(1200); m = await names();
  check('9e. 点菜单外面：改名，菜单收回', m.路径 === A && !m.菜单, m);
  await click(A, '.onl-sticky-btn.is-more'); await sleep(500); await click(A, '.is-rename'); hid('type', 'name2'); await click(A, '.onl-sticky-item.is-danger'); await sleep(1200); m = await names();
  check('9f. 改名时点菜单里"删除笔记"：只改名，不删', m.路径 === DIR + 'name2.md' && !m.菜单, m);
  await ren(DIR + 'name2.md', 'ACM输入输出', ['key', 'enter', '-']);
  // + 新建：同样大小、同样颜色、开在右边隔 10、上边对齐、光标在写字的地方、没有标题
  const before = (await run(`return HERE()`))[0];
  await click(A, '.onl-sticky-btn.is-add'); await sleep(2200);
  h = await run(`return HERE()`); let N = h.find((x) => x.path.includes('未命名'));
  m = await run(`const w = W('${DIR}未命名.md'); return { 色: P.settings.stickyColors['${DIR}未命名.md'], 光标: w.document.activeElement.className, 标题: w.getComputedStyle(w.document.querySelector('.inline-title')).display, 提示: w.getComputedStyle(w.document.querySelector('.cm-line'), '::before').content }`);
  check('10. + 新建：右边隔 10、上边对齐、一样大、一样绿', N && N.x === before.x + before.w + 10 && N.y === before.y && N.w === before.w && N.h === before.h && m.色 === 1, { 原来: before, 新的: N, ...m });
  check('11. 新便笺没有标题，光标在写字的地方，没有提示字', /cm-content/.test(m.光标) && m.标题 === 'none' && !/记笔记/.test(m.提示), m); shot('10-新建');
  // 格式
  const U = DIR + '未命名.md';
  hid('type', 'ab', 'key', 'b', 'cmd', 'type', 'cd'); await sleep(300);
  let st = await run(`return [...W('${U}').document.querySelectorAll('.onl-sticky-fmt')].map((x) => x.classList.contains('is-on'))`);
  hid('key', 'b', 'cmd', 'type', 'ef', 'key', 'i', 'cmd', 'type', 'gh', 'key', 'i', 'cmd', 'key', 'u', 'cmd', 'type', 'ij', 'key', 'u', 'cmd', 'key', 't', 'cmd', 'type', 'kl', 'key', 't', 'cmd'); await sleep(500);
  let t = await text(U); check('12. ⌘B、⌘I（删除线）、⌘U、⌘T（删除线）：接着打的字是那种格式，再按一次就停；加粗时"加粗"按钮是按下的', t === 'ab**cd**ef~~gh~~<u>ij</u>~~kl~~' && st[0] && !st[1], { 字: t, 按钮: st });
  hid('key', 'enter', '-', 'key', 'l', 'cmd+shift', 'type', 'mn'); await sleep(400);
  st = await run(`return [...W('${U}').document.querySelectorAll('.onl-sticky-fmt')].map((x) => x.classList.contains('is-on'))`);
  t = await text(U); check('13. ⇧⌘L 项目符号', t.endsWith('\n- mn') && st[4], { 字: t, 按钮: st }); shot('13-格式');
  await run(`const l = P.leavesOfWindow(W('${U}'))[0]; l.view.editor.setValue('周末 买菜'); l.view.editor.setSelection({ line: 0, ch: 3 }, { line: 0, ch: 5 }); return 1`);
  await click(U, '.onl-sticky-fmt.is-strikethrough'); t = await text(U); await click(U, '.onl-sticky-fmt.is-strikethrough'); let t2 = await text(U);
  check('14. 选中字点删除线按钮加上，再点去掉', t === '周末 ~~买菜~~' && t2 === '周末 买菜', [t, t2]);
  // ⌘N：右边放不放得下由屏幕宽决定；空着 ⌘W 关掉 → 笔记删掉
  hid('key', 'n', 'cmd'); await sleep(2200);
  h = await run(`return HERE()`); const scr = await run(`return electron.remote.screen.getPrimaryDisplay().workArea`);
  const N2 = h.find((x) => x.path.includes('未命名 2')); check('15. ⌘N 又新建一张，不和别的叠在一起，在屏幕里', N2 && N2.x + N2.w <= scr.width && !h.some((x) => x !== N2 && x.x === N2.x && x.y === N2.y), { 屏幕: scr, 窗口: h }); shot('15-又新建');
  hid('key', 'w', 'cmd'); await sleep(2500);
  m = await run(`return { 文件: !!app.vault.getAbstractFileByPath('${DIR}未命名 2.md'), 窗口: HERE().map((x) => x.path) }`);
  check('16. 空便笺 ⌘W 关掉：窗口没了，空笔记还在', m.文件 && !m.窗口.some((x) => x.includes('未命名 2')), m);
  await run(`await app.vault.delete(app.vault.getAbstractFileByPath('${DIR}未命名 2.md')); return 1`); // 后面的卡片张数按两张算
  // 写了字的关掉 → 笔记还在，名字不变；再在便笺外面改成"周末 买菜"给后面用
  await click(U, '.cm-content'); hid('key', 'w', 'cmd'); await sleep(2800);
  m = await run(`return { 在: !!app.vault.getAbstractFileByPath('${U}'), 窗口: HERE().map((x) => x.path) }`);
  check('17. 写了字的 ⌘W 关掉：窗口没了，笔记还在，名字不变', m.在 && m.窗口.length === 1, m);
  await run(`await app.fileManager.renameFile(app.vault.getAbstractFileByPath('${U}'), '${DIR}周末 买菜.md'); return 1`); await sleep(500);
  // 便笺列表
  await click(A, '.cm-content'); await click(A, '.onl-sticky-btn.is-more'); await sleep(400); await click(A, '.onl-sticky-item', 0); await sleep(2500);
  m = await run(`const w = LIST(); if (!w) return null; const b = w.electronWindow.getBounds(); return { 大小: [b.width, b.height], 位置: [b.x, b.y], 卡片: [...w.document.querySelectorAll('.onl-slist-card')].map((c) => [c.querySelector('.onl-slist-text').innerText.slice(0, 20), c.classList.contains('is-open'), c.offsetHeight]) }`);
  check('18. 便笺列表 320×611，列着两张，最近改过的在前，只显示正文，开着的有折角', m && m.卡片[0][0].trim() === '周末 买菜' && m.大小[0] === 320 && m.卡片.length === 2 && m.卡片[0][0].startsWith('周末') && !m.卡片[0][1] && m.卡片[1][1], m); shot('18-列表');
  await click('列表', '.onl-slist-card', 0, 'dbl'); await sleep(2500);
  h = await run(`return HERE().map((x) => x.path)`); check('19. 双击卡片打开那张便笺', h.includes(DIR + '周末 买菜.md'), h);
  await run(`const w = W('${DIR}周末 买菜.md'); if (w) w.electronWindow.setPosition(320, 100); return 1`); await sleep(300); // 两边都有便笺时它开在列表上面，挪开才点得到列表
  await click('列表', '.onl-slist-search input'); await click('列表', '.onl-slist-search input'); hid('type', 'map('); await sleep(700);
  m = await run(`const d = LIST().document; return { 卡片: d.querySelectorAll('.onl-slist-card').length, 黄: [...d.querySelectorAll('mark')].map((x) => x.textContent) }`);
  check('20. 搜 map( 只剩一张，搜到的字涂黄', m.卡片 === 1 && m.黄[0] === 'map(', m); shot('20-搜索');
  await click('列表', '.onl-slist-clear'); await sleep(400); await click('列表', '.onl-slist-card', 0, 'right'); await sleep(400); shot('21-卡片菜单');
  m = await run(`return [...LIST().document.querySelectorAll('.onl-slist-item')].map((x) => x.textContent)`); check('21. 右键卡片：关闭便笺、删除笔记', Array.isArray(m) && m.join() === '关闭便笺,删除笔记', m);
  hid('key', 'esc', '-'); await sleep(300);
  // 搜笔记名字也搜得到，卡片上不显示名字
  await click('列表', '.onl-slist-search input'); hid('type', 'ACM'); await sleep(700);
  m = await run(`return [...LIST().document.querySelectorAll('.onl-slist-card')].map((c) => c.querySelector('.onl-slist-text').innerText.slice(0, 8))`); check('21b. 搜笔记名字里的 ACM：搜得到，卡片上只有正文', m.length === 1 && m[0].startsWith('正文第一段'), m);
  hid('key', 'esc', '-'); await sleep(500); m = await run(`return [LIST().document.querySelector('.onl-slist-search input').value, LIST().document.querySelectorAll('.onl-slist-card').length]`); check('21c. 搜索框里按 Esc：清空', m[0] === '' && m[1] === 2, m);
  // 单击选中、方向键、回车；关掉再开回到原来的位置
  const B = DIR + '周末 买菜.md', C = DIR + '算法面经题目.md';
  await run(`W('${B}').electronWindow.setPosition(340, 330); return 1`); await sleep(300); await click(B, '.onl-sticky-btn.is-close'); await sleep(1200);
  const sel = () => run(`return [...LIST().document.querySelectorAll('.onl-slist-card')].map((c) => c.classList.contains('is-sel'))`);
  await click('列表', '.onl-slist-card', 1); let s1 = await sel(); shot('21d-选中'); hid('key', 'up', '-'); await sleep(200); let s2 = await sel(); check('21d. 单击选中第二张，按 ↑ 选中第一张', !s1[0] && s1[1] && s2[0] && !s2[1], [s1, s2]);
  hid('key', 'enter', '-'); await sleep(2500); m = await run(`return HERE().find((x) => x.path === '${B}')`); check('21e. 回车打开选中的便笺，回到上次关掉时的位置', m && Math.abs(m.x - 340) <= 1 && Math.abs(m.y - 330) <= 1, m);
  // 删除：⌘D 不删；菜单里的"删除笔记"不问，马上删
  const left = () => run(`return { 笔记: ['${B}', '${C}'].map((x) => !!app.vault.getAbstractFileByPath(x)), 窗口: HERE().map((x) => x.path), 卡片: LIST().document.querySelectorAll('.onl-slist-card').length }`);
  await click(B, '.cm-content'); hid('key', 'd', 'cmd'); await sleep(1200); m = await left(); check('22. ⌘D 不删笔记', m.笔记[0] && m.窗口.includes(B), m);
  await click('列表', '.onl-slist-card', 0, 'right'); await sleep(400); await click('列表', '.onl-slist-item', 1); await sleep(2000); m = await left();
  check('22b. 列表里右键"删除笔记"：便笺窗口、笔记、卡片马上都没了', !m.笔记[0] && !m.窗口.includes(B) && m.卡片 === 1, m);
  await run(`P.openDesktopCard(app.vault.getAbstractFileByPath('${C}'), 20, 300); return 1`); await sleep(2500);
  await click(C, '.onl-sticky-btn.is-more'); await sleep(400); await click(C, '.onl-sticky-item.is-danger'); await sleep(2000); m = await left();
  check('23. 菜单里"删除笔记"：一样马上删', !m.笔记[1] && !m.窗口.includes(C) && m.卡片 === 1, m);
  // 很长的便笺滚动：右边细线出来，停下 2.5 秒后没有
  await run(`P.leavesOfWindow(W('${A}'))[0].view.editor.setValue(Array.from({ length: 80 }, (_, i) => '第' + i + '行').join('\\n')); return 1`); await sleep(500);
  const line = `const w = W('${A}'), e = w.document.querySelector('.onl-sticky-thumb'); return { 看得见: w.getComputedStyle(e).display !== 'none', 宽: e.getBoundingClientRect().width, 离右边: w.innerWidth - e.getBoundingClientRect().right }`;
  await run(`W('${A}').document.querySelector('.cm-scroller').scrollTop = 300; return 1`); await sleep(200); m = await run(line); shot('24-滚动'); await sleep(2600); const m2 = await run(line);
  check('24. 滚动时右边 2 像素宽的细线，停下 2.5 秒后没有', m.看得见 && m.宽 === 2 && m.离右边 === 2 && !m2.看得见, [m, m2]);
  // 小到放不下 → 底部按钮不显示
  await click(A, '.cm-content'); const small = async (w, hh) => { await run(`W('${A}').electronWindow.setSize(${w}, ${hh}); return 1`); await sleep(700); return (await look(A)).底部; };
  m = [await small(240, 311), await small(260, 311), await small(304, 190), await small(304, 311)]; check('25. 宽 240 或高 190 时没有底部按钮，宽 260、304×311 有', !m[0] && m[1] && !m[2] && m[3], m);
  // 便笺矮：菜单每一行都看得见；更矮：有滚动条
  const rows = async (hh) => { await run(`W('${A}').electronWindow.setSize(304, ${hh}); return 1`); await sleep(700); await click(A, '.onl-sticky-btn.is-more'); await sleep(500); const r = await run(`const d = W('${A}').document, q = d.querySelector('.onl-sticky-menu'), b = q.getBoundingClientRect().bottom; return { 看不全的: [...d.querySelectorAll('.onl-sticky-item')].filter((x) => x.getBoundingClientRect().bottom > b + 1).map((x) => x.textContent), 滚动条宽: q.offsetWidth - q.clientWidth }`); shot('25b-高' + hh); hid('key', 'esc', '-'); await sleep(400); return r; };
  m = [await rows(220), await rows(170)]; check('25b. 高 220：菜单每一行都看得见；高 170：放不下，显示滚动条', !m[0].看不全的.length && !m[0].滚动条宽 && m[1].看不全的.length && m[1].滚动条宽 > 0, m);
  await run(`W('${A}').electronWindow.setSize(304, 311); return 1`); await sleep(500);
  // 阅读模式：没有底部按钮；换回编辑模式又有
  const mode = async (x) => { await run(`const l = P.leavesOfWindow(W('${A}'))[0], st = l.getViewState(); st.state.mode = '${x}'; await l.setViewState(st); return 1`); await sleep(1200); await front(A); return (await look(A)).底部; };
  m = [await mode('preview'), await mode('source')]; check('25c. 阅读模式没有底部按钮，编辑模式有', !m[0] && m[1], m);
  // 停靠：拉下来时底部按钮不盖住短横条；取消停靠后菜单还开得了
  await click(A, '.onl-sticky-btn.is-more'); await sleep(400); await click(A, '.onl-sticky-item', 3); await sleep(1200); let d1 = await run(`return HERE().find((x) => x.path === '${A}')`);
  await click(A, '.onl-dock-tab'); await sleep(700); shot('26-停靠拉下来'); let d2 = await run(`return HERE().find((x) => x.path === '${A}')`);
  await click(A, '.onl-dock-grip'); await sleep(900); let d3 = await run(`return HERE().find((x) => x.path === '${A}')`);
  check('26. 停靠：收成便笺口、点开、点短横条收起', d1.h <= 40 && d2.h > 200 && d3.h <= 40, [d1, d2, d3]);
  await click(A, '.onl-dock-tab'); await sleep(700); await click(A, '.onl-sticky-btn.is-more'); await sleep(500); await click(A, '.onl-sticky-item', 3); await sleep(1000);
  d1 = await run(`return HERE().find((x) => x.path === '${A}')`); check('27. ⋯ 里取消停靠，回到原来大小', d1.h === 311 && d1.w === 304, d1);
  // 全关掉以后，主窗口最左边的图标打开便笺列表
  await run(`for (const w of [...P._barWins]) if (w !== window && !w.closed) P.closeSmallWindow(w); return 1`); await sleep(1500); await front('主窗口');
  m = await run(`const e = [...document.querySelectorAll('.side-dock-ribbon-action')].find((x) => x.getAttribute('aria-label') === '便笺列表'); if (!e) return null; const r = e.getBoundingClientRect(), b = electron.remote.getCurrentWindow().getContentBounds(); return [b.x + r.left + r.width / 2, b.y + r.top + r.height / 2]`);
  if (m) { hid('move', ...m, 'wait', 0.4); shot('28-图标'); hid('click', ...m); } await sleep(2500);
  m = await run(`return { 命令: !!app.commands.commands['onenote-layout:sticky-list'], 列表: HERE().map((x) => [x.path, x.w, x.h]) }`); check('28. 便笺全关掉以后，点主窗口最左边的图标打开便笺列表', m.命令 && m.列表.length === 1 && m.列表[0][0] === '列表' && m.列表[0][1] === 320, m); shot('28-列表');
  check('没有报错', errors.length === 0, errors);
  const ok = results.filter(Boolean).length;
  log(`\n${ok}/${results.length} 项对`);
  fs.writeFileSync(`${out}/照微软便笺-结果.txt`, lines.join('\n'));
  ws.close();
  process.exit(ok === results.length ? 0 : 1);
})();
