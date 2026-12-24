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
  const look0 = () => run(`const w = W('${A}'), d = w.document, v = (s) => { const e = d.querySelector(s); return !!e && w.getComputedStyle(e).display !== 'none'; }; return { 底部: v('.onl-sticky-format') }`);
  const see = (k, v) => log(k + '：' + JSON.stringify(v));
  const D = '笔记本/面经/算法/', C = D + '算法面经题目.md'; let m;
  const has = (p) => run(`return !!app.vault.getAbstractFileByPath('${p}')`);
  const here = () => run(`return HERE().map((x) => x.path + (x.on ? '(当前)' : ''))`);
  const list = () => run(`const w = LIST(); return w && { 搜索框: w.document.querySelector('input').value, 卡片: [...w.document.querySelectorAll('.onl-slist-card')].map((c) => c.innerText.replace(/\\n+/g, ' / ').slice(0, 60)), 焦点: w.document.activeElement.className || w.document.activeElement.tagName }`);
  await run(`electron.remote.getCurrentWindow().setBounds({ x: 0, y: 40, width: 1000, height: 660 }); await app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath('${A}')); return 1`); await sleep(2500);
  // 一、第一次：没有便笺时，在主窗口怎么找便笺
  see('命令面板里带"便笺"的命令', await run(`return Object.values(app.commands.commands).filter((c) => /便笺|sticky/i.test(c.name + c.id)).map((c) => c.name)`));
  const pg = await run(`const e = [...document.querySelectorAll('.onl-pages .onl-page-item')].find((x) => x.textContent.includes('算法面经题目')); const r = e.getBoundingClientRect(), b = electron.remote.getCurrentWindow().getContentBounds(); return [b.x + r.left + 60, b.y + r.top + r.height / 2]`);
  hid('right', ...pg); await sleep(700); shot('一-右键页');
  see('右键页的菜单', await run(`return [...document.querySelectorAll('.menu .menu-item-title')].map((x) => x.textContent)`));
  hid('key', 'esc', '-'); await sleep(300);
  await run(`electron.remote.getCurrentWindow().setBounds({ x: 0, y: 40, width: 310, height: 660 }); return 1`);
  // 二、打开一页，便笺里改名，再到便笺列表里搜新名字
  await run(`P.openDesktopCard(app.vault.getAbstractFileByPath('${C}'), 330, 60); return 1`); await sleep(3000);
  await click(C, '.onl-sticky-btn.is-more'); await sleep(500); await click(C, '.is-rename'); await sleep(200); hid('type', 'myname', 'key', 'enter', '-'); await sleep(1500); shot('二-改名以后');
  const N = D + 'myname.md'; see('改名成了吗', await has(N));
  await click(N, '.onl-sticky-btn.is-more'); await sleep(500); await click(N, '.onl-sticky-item', 0); await sleep(2500); see('列表刚打开', await list());
  await click('列表', '.onl-slist-search input'); await click('列表', '.onl-slist-search input'); hid('type', 'myname'); await sleep(900); see('在列表里搜新名字 myname', await list()); shot('二-搜新名字');
  hid('key', 'esc', '-'); await sleep(400); see('搜索框里按 Esc', await list());
  await click('列表', '.onl-slist-clear'); await sleep(300);
  // 三、列表里单击卡片、按方向键和回车
  await click('列表', '.onl-slist-card', 0); await sleep(500); shot('三-单击卡片'); see('单击卡片以后', await here());
  hid('key', 'down', '-', 'key', 'enter', '-'); await sleep(1500); see('按下方向键、回车以后', await here());
  // 四、删错了想找回来：列表里右键 → 删除便笺（myname 本来是主窗口右栏里的一页笔记）
  await click('列表', '.onl-slist-card', 0, 'right'); await sleep(400); shot('四-右键卡片'); await click('列表', '.onl-slist-item', 1); await sleep(700);
  see('点"删除便笺"以后，这篇笔记还在吗', await has(N)); see('屏幕上有什么提示', await run(`return [...P._barWins].filter((w) => !w.closed).flatMap((w) => [...w.document.querySelectorAll('.notice')].map((x) => x.textContent))`)); shot('四-删除以后');
  hid('key', 'z', 'cmd'); await sleep(1500); see('按 ⌘Z 以后，这篇笔记还在吗', await has(N));
  see('列表一张都没有时', await list()); shot('四-空列表');
  // 五、便笺里 ⌘D（Mac 上多数软件是"复制一份"）
  await run(`P.openDesktopCard(app.vault.getAbstractFileByPath('${A}'), 330, 60); return 1`); await sleep(3000);
  await run(`await app.vault.create('${D}dd.md', '字'); P.openDesktopCard(app.vault.getAbstractFileByPath('${D}dd.md'), 330, 390); return 1`); await sleep(3000);
  await click(D + 'dd.md', '.cm-content'); hid('key', 'd', 'cmd'); await sleep(1200); see('便笺里按 ⌘D 以后，dd 还在吗', await has(D + 'dd.md'));
  hid('key', 'z', 'cmd'); await sleep(1200); see('再按 ⌘Z，dd 还在吗', await has(D + 'dd.md'));
  // 六、便笺拉矮：菜单放不下
  await run(`W('${A}').electronWindow.setSize(304, 220); return 1`); await sleep(600); await click(A, '.onl-sticky-btn.is-more'); await sleep(600); shot('六-便笺矮时的菜单');
  see('便笺高 220 时菜单里看得全的行', await run(`const w = W('${A}'), q = w.document.querySelector('.onl-sticky-menu').getBoundingClientRect(); return [...w.document.querySelectorAll('.onl-sticky-item')].map((x) => [x.textContent, x.getBoundingClientRect().bottom <= q.bottom + 1])`));
  hid('key', 'esc', '-'); await sleep(400); await run(`W('${A}').electronWindow.setSize(304, 311); return 1`); await sleep(400);
  // 七、阅读模式的便笺，点加粗
  await run(`const l = P.leavesOfWindow(W('${A}'))[0]; const st = l.getViewState(); st.state.mode = 'preview'; await l.setViewState(st); return 1`); await sleep(1200); await front(A); shot('七-阅读模式');
  const t0 = await run(`return app.vault.read(app.vault.getAbstractFileByPath('${A}'))`); await click(A, '.onl-sticky-fmt.is-bold'); await sleep(500);
  see('阅读模式：底部按钮看得见吗', (await look0()).底部); see('阅读模式点加粗，字变了吗', t0 !== await run(`return app.vault.read(app.vault.getAbstractFileByPath('${A}'))`));
  await run(`const l = P.leavesOfWindow(W('${A}'))[0]; const st = l.getViewState(); st.state.mode = 'source'; await l.setViewState(st); return 1`); await sleep(800);
  // 八、便笺里 ⌘F
  await click(A, '.cm-content'); hid('key', 'f', 'cmd'); await sleep(900); shot('八-便笺里查找'); hid('key', 'esc', '-'); await sleep(400);
  // 九、挪个位置、关掉、再打开：回到原来的位置吗
  await run(`W('${A}').electronWindow.setPosition(500, 300); return 1`); await sleep(700);
  await run(`await P.openStickyList(W('${A}')); return 1`); await sleep(1500);
  see('关之前', await run(`return HERE()`)); await click(A, '.onl-sticky-btn.is-close'); await sleep(1500);
  await click('列表', '.onl-slist-card', 0, 'dbl'); await sleep(2500); see('从列表再打开', await run(`return HERE()`));
  // 十、便笺和列表都关掉以后
  await click(A, '.onl-sticky-btn.is-close'); await sleep(900); await click('列表', '.onl-slist-btn.is-close'); await sleep(1500);
  see('都关掉以后，Obsidian 哪个窗口是当前窗口', await run(`const c = electron.remote.BrowserWindow.getFocusedWindow(); return c ? c.getTitle() : '没有'`)); shot('十-都关掉以后');
  check('没有报错', errors.length === 0, errors);
  const ok = results.filter(Boolean).length;
  log(`\n${ok}/${results.length} 项对`);
  fs.writeFileSync(`${out}/照微软便笺-结果.txt`, lines.join('\n'));
  ws.close();
  process.exit(ok === results.length ? 0 : 1);
})();
