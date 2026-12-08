// 在 Chrome（无界面）里打开 Game Life 主页，像人点"在桌面小窗口里打开"一样调 openDesktopCard；窗口是 GameLife.app 真的开出来的 Mac 窗口
// 用法：node gl_sticky.js 输出文件夹 后台网址 日志.txt 的路径
const { execSync } = require('child_process');
const fs = require('fs');
const WebSocket = require('ws');
const [out, base, logPath] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const ok = (cond, what, detail) => { results.push(`${cond ? '通过' : '没通过'} ${what}${detail !== undefined ? '：' + detail : ''}`); console.log(results[results.length - 1]); };
const log = () => { try { return fs.readFileSync(logPath, 'utf8'); } catch (e) { return ''; } };
const winsOpened = () => [...log().matchAll(/开小窗口 (w\d+)（card）/g)].map((m) => m[1]);
// 等日志里出现 re，最多 ms 毫秒；返回等了多久（毫秒），没等到 → -1
const waitLog = async (re, ms) => { const t = Date.now(); while (Date.now() - t < ms) { if (re.test(log())) return Date.now() - t; await sleep(100); } return -1; };
const shotScreen = (name) => { try { execSync(`screencapture -x "${out}/${name}.png"`); } catch (e) { /* 截不了就算了 */ } };

(async () => {
  const tabs = await (await fetch('http://127.0.0.1:9334/json')).json();
  const page = tabs.find((p) => p.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => ws.on('open', r));
  let n = 0; const wait = {}; const errors = [];
  ws.on('message', (m) => {
    const d = JSON.parse(m);
    if (d.id && wait[d.id]) { wait[d.id](d); delete wait[d.id]; }
    if (d.method === 'Runtime.exceptionThrown') errors.push(JSON.stringify(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text));
  });
  const send = (method, params = {}) => new Promise((r) => { const id = ++n; wait[id] = r; ws.send(JSON.stringify({ id, method, params })); });
  const run = async (expr) => { const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) errors.push(JSON.stringify(r.result.exceptionDetails.exception?.description)); return r.result?.result?.value; };
  await send('Runtime.enable'); await send('Page.enable');
  await send('Page.navigate', { url: base });
  await sleep(6000);
  ok(await run(`return !!document.querySelector('#gl-main .onl-game')`), '主页画出来了');

  // 1. 连着开 4 张不同的便笺（每张之间隔 0.3 秒，像人连着点）
  const notes = ['随记/甲.md', '随记/乙.md', '随记/丙.md', '项目/项目一.md'];
  for (const [i, p] of notes.entries()) {
    const before = winsOpened().length;
    const t = Date.now();
    await run(`await glPlugin.openDesktopCard(app.vault.getFileByPath(${JSON.stringify(p)}), ${80 + i * 240}, 120); return 1`);
    ok(true, `点"在桌面小窗口里打开" ${p}，openDesktopCard 返回用了`, `${Date.now() - t} 毫秒`);
    await sleep(300);
    ok(winsOpened().length === before + 1, `${p} 后台开了一个新窗口`, winsOpened().slice(-1)[0]);
  }
  // 每张都画好了吗、各用了多久
  for (const wid of winsOpened()) {
    const ms = await waitLog(new RegExp(`card 窗口画好了（${wid}）`), 30000);
    const m = new RegExp(`小窗口 ${wid} 网页加载完：从开始开窗口算起 (\\d+) 毫秒`).exec(log());
    const d = new RegExp(`card 窗口画好了（${wid}）：页面从开始加载到现在 (\\d+) 毫秒`).exec(log());
    ok(ms >= 0, `便笺窗口 ${wid} 画好了`, `网页加载完 ${m ? m[1] : '?'} 毫秒；页面自己算的画好用了 ${d ? d[1] : '?'} 毫秒`);
  }
  shotScreen('便笺-开了4张');

  // 2. 再开一次已经开着的"甲"（放在屏幕外面的位置）→ 不该多开，应该拉回来
  const before = winsOpened().length;
  await run(`await glPlugin.openDesktopCard(app.vault.getFileByPath('随记/甲.md'), 5000, 120); return 1`);
  await sleep(1500);
  ok(winsOpened().length === before, '再开一次已经开着的"甲"，没有多开一张', winsOpened().join(','));

  // 3. 每个窗口现在在哪（后台问系统）
  for (const wid of winsOpened()) {
    const t = Date.now();
    const r = await run(`return (await glApi('win', { id: ${JSON.stringify(wid)}, m: 'rect' })).r`);
    ok(!!r, `问 ${wid} 在哪`, `${JSON.stringify(r)}，问了 ${Date.now() - t} 毫秒`);
  }

  // 4. 在一张便笺（这里用 Chrome 开的便笺页）上点 + → 后台开一个新窗口，新窗口里光标在标题框
  await send('Page.navigate', { url: base + '?win=card&wid=pop-test&path=' + encodeURIComponent('随记/甲.md') });
  await sleep(4000);
  const b4 = winsOpened().length;
  await run(`document.querySelector(".onl-sticky-btn[aria-label='新建']").click(); return 1`);
  const msNew = await waitLog(new RegExp(`card 窗口画好了（w${b4 + 1 + (log().match(/开小窗口 w\d+（focus）/g) || []).length}）`), 20000);
  ok(winsOpened().length === b4 + 1, '点 + 开出了一个新便笺窗口', `${winsOpened().slice(-1)[0]}，画好用了 ${msNew} 毫秒`);
  const fresh = fs.readdirSync(logPath.replace(/日志\.txt$/, '数据/笔记/随记')).filter((f) => /^未命名/.test(f));
  ok(fresh.length === 1, '+ 新建的笔记在随记里，叫"未命名"', fresh.join(','));
  shotScreen('便笺-点了加号');

  // 4b. 笔记已经不在了的便笺窗口（程序重开时照旧记录开出来的那种）：窗口自己关掉，桌面小窗口.json 里也不再记着它
  const gone = await run(`return (await glApi('winOpen', { kind: 'card', url: '/?win=card&path=' + encodeURIComponent('随记/没有这篇.md'), w: 222, h: 300, x: 300, y: 300 })).id`);
  await sleep(2500);
  const goneRect = await run(`try { return (await glApi('win', { id: ${JSON.stringify(gone)}, m: 'rect' })).r || null; } catch (e) { return 'err ' + e.message; }`);
  const saved = (() => { try { return fs.readFileSync(logPath.replace(/日志\.txt$/, '数据/桌面小窗口.json'), 'utf8'); } catch (e) { return ''; } })();
  ok(!saved.includes('没有这篇'), `笔记不在了的窗口 ${gone} 自己关了，不再记着它`, `问它在哪：${JSON.stringify(goneRect)}`);
  shotScreen('便笺-不在了的窗口关了');

  // 4c. 同一个地址开着一个旧窗口，这时 + 新建（new: 1）的又是这个地址 → 关掉旧的、开一个新的（以前是把旧的拉到前面，看起来就像 + 没反应）
  const oldId = winsOpened()[1];
  const b5 = winsOpened().length;
  const newId = await run(`return (await glApi('winOpen', { kind: 'card', url: '/?win=card&path=' + encodeURIComponent('随记/乙.md'), w: 222, h: 300, x: 400, y: 200, new: 1 })).id`);
  await sleep(2500);
  ok(newId !== oldId && winsOpened().length === b5 + 1, '+ 新建时同一个地址的旧窗口不顶替，开了新的', `旧 ${oldId}，新 ${newId}`);

  // 4d. 在 GameLife.app 真开出来的便笺窗口（不是 Chrome 里的页）上点 + → 要开出新窗口
  const realId = winsOpened()[0];
  const b6 = winsOpened().length;
  const files6 = fs.readdirSync(logPath.replace(/日志\.txt$/, '数据/笔记/随记')).filter((f) => /^未命名/.test(f)).length;
  const clickCode = `(function(){try{var b=document.querySelector(".onl-sticky-btn[aria-label='新建']");if(!b)return 'no button: '+document.body.className;b.click();return 'clicked';}catch(e){return 'err '+e.message}})()`;
  const clickRes = await run(`return (await glApi('win', { id: ${JSON.stringify(realId)}, m: 'eval', a: [${JSON.stringify(clickCode)}] })).r`);
  await sleep(4000);
  const files6b = fs.readdirSync(logPath.replace(/日志\.txt$/, '数据/笔记/随记')).filter((f) => /^未命名/.test(f)).length;
  ok(winsOpened().length === b6 + 1, `在真便笺窗口 ${realId} 上点 +：开出了新窗口`, `点击：${clickRes}；新建了 ${files6b - files6} 篇；窗口 ${winsOpened().slice(b6).join(',')}`);
  const newW = winsOpened().slice(b6)[0];
  const drew = await waitLog(new RegExp(`card 窗口画好了（${newW}）`), 8000);
  ok(drew >= 0 && !new RegExp(`card 窗口（${newW}）找不到笔记`).test(log()), `新窗口 ${newW} 画出了新便笺（不是"笔记不在了"）`, (log().match(new RegExp(`card 窗口（${newW}）[^\n]*`)) || [''])[0]);
  shotScreen('便笺-真窗口上点加号');

  // 4e. 项目看板里的便笺（项目/项目一.md，有 status）真窗口上点 + → 新便笺在项目文件夹里、开出新窗口、画出来
  const projId = winsOpened()[3];
  const b7 = winsOpened().length;
  const pf = () => fs.readdirSync(logPath.replace(/日志\.txt$/, '数据/笔记/项目')).filter((f) => /^未命名/.test(f));
  const pf0 = pf().length;
  const click2 = await run(`return (await glApi('win', { id: ${JSON.stringify(projId)}, m: 'eval', a: [${JSON.stringify(clickCode)}] })).r`);
  await sleep(4000);
  const newP = winsOpened().slice(b7)[0];
  const drewP = await waitLog(new RegExp(`card 窗口画好了（${newP}）`), 8000);
  ok(!!newP && drewP >= 0 && pf().length === pf0 + 1 && !new RegExp(`card 窗口（${newP}）找不到笔记`).test(log()), `项目便笺 ${projId} 上点 +：项目文件夹里多一篇、开出 ${newP} 并画出来`, `点击 ${click2}；项目里 ${pf().join(',')}`);
  shotScreen('便笺-项目便笺上点加号');
  // 查原因：新窗口在不在、在哪、网页在哪个地址；同样的位置从 Chrome 这边开一个能不能加载
  for (const id of [newW, newP]) {
    const rect = await run(`try { return (await glApi('win', { id: ${JSON.stringify(id)}, m: 'rect' })).r; } catch (e) { return 'err ' + e.message; }`);
    const href = await run(`try { return (await glApi('win', { id: ${JSON.stringify(id)}, m: 'eval', a: ['location.href + " " + document.readyState'] })).r; } catch (e) { return 'err ' + e.message; }`);
    ok(true, `查 ${id}`, `rect ${JSON.stringify(rect)}；网页 ${JSON.stringify(href)}`);
  }
  const scr1 = await run(`return (await glApi('win', { id: ${JSON.stringify(realId)}, m: 'eval', a: ['JSON.stringify([screenX, screenY, screen.availLeft, screen.availTop, screen.availWidth, screen.availHeight])'] })).r`);
  ok(true, '真便笺窗口里的 screenX/screenY/屏幕范围', scr1);
  const same = await run(`return (await glApi('winOpen', { kind: 'card', url: '/?win=card&path=' + encodeURIComponent('随记/丙.md') + '&x=1', w: 222, h: 482, x: 0, y: 286, top: true, frameless: true, new: 1 })).id`);
  const drewS = await waitLog(new RegExp(`小窗口 ${same} 网页加载完`), 8000);
  ok(true, `Chrome 这边在 (0, 286) 开 ${same}`, `加载完 ${drewS}`);
  fs.writeFileSync(`${out}/日志尾巴.txt`, log().split('\n').slice(-60).join('\n'));

  // 5. 主窗口还能动吗（拖窗口、开窗口时不能卡住）：问后台 5 次，每次多久
  const times = [];
  for (let i = 0; i < 5; i++) { const t = Date.now(); await run(`await glApi('settings'); return 1`); times.push(Date.now() - t); }
  ok(Math.max(...times) < 1000, '开完窗口后后台照常回话', times.join(',') + ' 毫秒');

  ok(errors.length === 0, '网页没有报错', errors.join(' | '));
  fs.writeFileSync(`${out}/便笺测试结果.txt`, results.join('\n') + '\n');
  ws.close();
  process.exit(results.some((r) => r.startsWith('没通过')) ? 1 : 0);
})();
