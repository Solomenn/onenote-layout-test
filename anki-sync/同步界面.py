#!/usr/bin/env python3
# 同步界面：看同步了什么、手动同步、开关自动同步
#
# 用法：
#   双击「Anki 同步.app」         开一个独立的窗口（Mac 系统自带的网页引擎），里面就是界面；关掉窗口程序就退出
#   python3 同步界面.py          不用 App，在默认浏览器里开界面（已经开着 → 只打开浏览器页面）
#   python3 同步界面.py --app    把这个文件夹里的「Anki 同步.app」拷进 ~/Applications（访达的"应用程序"）
#
# 怎么跑：本程序在 127.0.0.1 开一个只给本机用的小网站（端口从 8766 往上找空的）；
#   App 启动时带着环境变量 ANKI_SYNC_NO_BROWSER=1 运行本程序，从它打印的"同步界面：网址"知道去哪里，在自己的窗口里打开
#   页面每 3 秒问一次状态。页面关掉 30 分钟以后，本程序自己退出（App 关窗口时直接让它退出）
# 端口和进程号记在 HOME/ui.json：第二次打开时先看它还活着没有，活着就只打开页面
# 只用 Python 自带的库

import argparse
import glob
import json
import os
import re
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import anki_obsidian_sync as aos  # noqa: E402

UI_FILE = os.path.join(HERE, '同步界面.html')
IDLE_QUIT = 30 * 60
state = {'running': None, 'last_seen': time.time(), 'last_entry': None}


def ui_json():
    return os.path.join(aos.HOME, 'ui.json')


# ---------------------------------------------------------------- 读同步记录

def stamp_order(stamp):
    # 同一秒里第几次同步：20261207-034212 → 1，20261207-034212-2 → 2
    m = re.match(r'^\d{8}-\d{6}-(\d+)$', stamp or '')
    return int(m.group(1)) if m else 1


def read_history(limit=500):
    # 同步记录（history.jsonl），最新的在前；还有以前留下的、history.jsonl 里没有的清单（备份文件夹里的 同步记录.md、HOME 里的 同步预览-时间.md）也列进来
    out, seen = [], set()
    try:
        with open(os.path.join(aos.HOME, aos.HISTORY), encoding='utf-8') as f:
            for line in f:
                try:
                    e = json.loads(line)
                except ValueError:
                    continue
                out.append(e)
                seen.add((e.get('stamp'), bool(e.get('dry'))))
    except OSError:
        pass
    for dry, pattern in ((False, os.path.join(aos.HOME, 'backups', '*', '同步记录.md')), (True, os.path.join(aos.HOME, '同步预览-*.md'))):
        for md in glob.glob(pattern):
            stamp = os.path.basename(os.path.dirname(md)) if not dry else os.path.basename(md)[5:-3]
            # 编号是 年月日-时分秒，同一秒第二次以后后面加 -2、-3（见 anki_obsidian_sync.new_stamp）
            if (stamp, dry) in seen or not re.match(r'^\d{8}-\d{6}(-\d+)?$', stamp):
                continue
            acts = parse_md_report(md)
            counts = {}
            for a in acts:
                counts[a['action']] = counts.get(a['action'], 0) + 1
            t = '%s-%s-%s %s:%s:%s' % (stamp[:4], stamp[4:6], stamp[6:8], stamp[9:11], stamp[11:13], stamp[13:15])
            out.append({'time': t, 'stamp': stamp, 'dry': dry, 'source': '以前', 'result': 'ok', 'counts': counts, 'report': md, 'message': ''})
    # 新的在前：先比时间；同一秒的再比编号后面的 -2、-3（没有就是 1），后跑的在前
    out.sort(key=lambda e: (e.get('time', ''), stamp_order(e.get('stamp'))), reverse=True)
    return out[:limit]


def parse_md_report(md):
    # 以前的 同步记录.md 只有 Markdown 表：取第二张表（动作 | 文件 | 问题 | 原因）的每一行
    acts = []
    try:
        with open(md, encoding='utf-8') as f:
            lines = f.read().split('\n')
    except OSError:
        return acts
    in_table = False
    for line in lines:
        if line.startswith('| 动作 | 文件 |'):
            in_table = True
            continue
        if in_table and line.startswith('| ---'):
            continue
        if in_table and line.startswith('|'):
            cells = [c.strip().replace('\\|', '|') for c in re.split(r'(?<!\\)\|', line.strip()[1:-1])]
            if len(cells) >= 4:
                acts.append({'action': cells[0], 'file': cells[1], 'question': cells[2], 'reason': cells[3]})
        elif in_table and not line.strip():
            in_table = False
    return acts


def read_report(path):
    # 一次同步的逐张清单：.json 就直接读；以前的 .md 就解析表格
    if not path:
        return []
    real = os.path.realpath(path)
    if not real.startswith(os.path.realpath(aos.HOME) + os.sep):
        raise ValueError('不是同步程序的文件')
    if real.endswith('.json'):
        with open(real, encoding='utf-8') as f:
            return json.load(f).get('actions', [])
    return parse_md_report(real)


def anki_status(cfg):
    # Anki 开着吗：问 AnkiConnect 的版本，1 秒内没回 → 没开
    try:
        req = urllib.request.Request(cfg.get('anki') or 'http://127.0.0.1:8765', json.dumps({'action': 'version', 'version': 6}).encode(), {'Content-Type': 'application/json'})
        with urllib.request.urlopen(req, timeout=1.5) as r:
            return {'ok': True, 'version': json.loads(r.read().decode()).get('result')}
    except Exception as e:  # noqa: BLE001
        return {'ok': False, 'error': str(e)}


def tail_log(n=300):
    try:
        with open(os.path.join(aos.HOME, 'sync.log'), encoding='utf-8') as f:
            return f.readlines()[-n:]
    except OSError:
        return []


# ---------------------------------------------------------------- 页面上的按钮

def start_sync(dry):
    # 点了"立即同步"/"预览"：后台线程里跑 run_once，跑完记下结果；已经在跑 → 不再开
    if state['running']:
        return False
    state['running'] = '预览' if dry else '同步'

    def go():
        try:
            state['last_entry'] = aos.run_once(aos.load_config(), dry=dry, source='界面')
        except Exception as e:  # noqa: BLE001
            state['last_entry'] = {'result': 'error', 'message': str(e), 'dry': dry}
        finally:
            state['running'] = None
    threading.Thread(target=go, daemon=True).start()
    return True


def set_auto(on, minutes):
    if sys.platform != 'darwin':
        raise ValueError('自动同步只能在 Mac 上装')
    if on:
        aos.install(max(1, int(minutes or 5)))
    else:
        aos.uninstall()


def pick_folder(current):
    # 弹出 Mac 的"选文件夹"窗口（从现在同步的文件夹开始），返回选好的完整路径；点了"取消" → None
    script = 'POSIX path of (choose folder with prompt "选 Obsidian 里要和 Anki 同步的文件夹"%s)' % (
        ' default location (POSIX file "%s")' % current.replace('"', '\\"') if current and os.path.isdir(current) else '')
    r = subprocess.run(['osascript', '-e', script], capture_output=True, text=True)
    if r.returncode != 0:
        return None
    return r.stdout.strip().rstrip('/') or None


def set_folder(folder):
    # 把同步的文件夹换成 folder（完整路径），记进配置；返回整理过的路径
    folder = os.path.abspath(os.path.expanduser(folder.strip()))
    if not os.path.isdir(folder):
        raise ValueError('找不到这个文件夹：' + folder)
    cfg = aos.load_config()
    cfg['folder'] = folder
    aos.save_config(cfg)
    return folder


def fix_auto_path():
    # 装着自动同步，但 launchd 任务里写的程序路径不是现在这一份（例如把「Anki 同步.app」挪进了"应用程序"，
    #   或者以前是从笔记库里的 Anki同步软件/ 装的）→ 用现在这一份、同样的分钟数重装一次；没装 → 什么都不做
    plist = os.path.expanduser('~/Library/LaunchAgents/%s.plist' % aos.LABEL)
    try:
        with open(plist, encoding='utf-8') as f:
            body = f.read()
    except OSError:
        return
    me = os.path.abspath(aos.__file__)
    if '<string>%s</string>' % me in body:
        return
    minutes = aos.auto_status().get('minutes') or 5
    try:
        aos.install(minutes)
    except Exception as e:  # noqa: BLE001
        aos.log('自动同步的程序路径换不了：%s' % e)


def open_path(path, how):
    # how 是 'finder'（在访达里显示）或 'obsidian'（用 Obsidian 打开这篇笔记）
    if how == 'obsidian':
        url = 'obsidian://open?path=' + urllib.parse.quote(path)
        subprocess.Popen(['open', url] if sys.platform == 'darwin' else ['xdg-open', url])
    else:
        subprocess.Popen(['open', '-R', path] if sys.platform == 'darwin' else ['xdg-open', os.path.dirname(path)])


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def send(self, code, body, ctype='application/json; charset=utf-8'):
        data = body if isinstance(body, bytes) else json.dumps(body, ensure_ascii=False).encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        state['last_seen'] = time.time()
        u = urllib.parse.urlparse(self.path)
        q = urllib.parse.parse_qs(u.query)
        try:
            if u.path == '/':
                with open(UI_FILE, 'rb') as f:
                    return self.send(200, f.read(), 'text/html; charset=utf-8')
            if u.path == '/api/status':
                cfg = aos.load_config()
                hist = read_history(1)
                return self.send(200, {'folder': cfg.get('folder', ''), 'anki': anki_status(cfg), 'auto': aos.auto_status(),
                                       'running': state['running'], 'last': hist[0] if hist else None, 'home': aos.HOME, 'mac': sys.platform == 'darwin'})
            if u.path == '/api/history':
                return self.send(200, {'items': read_history(int(q.get('limit', ['500'])[0]))})
            if u.path == '/api/report':
                return self.send(200, {'actions': read_report(q.get('path', [''])[0])})
            if u.path == '/api/log':
                return self.send(200, {'lines': tail_log()})
            return self.send(404, {'error': '没有这个地址'})
        except Exception as e:  # noqa: BLE001
            return self.send(500, {'error': str(e)})

    def do_POST(self):
        state['last_seen'] = time.time()
        try:
            n = int(self.headers.get('Content-Length') or 0)
            b = json.loads(self.rfile.read(n).decode('utf-8') or '{}')
            if self.path == '/api/sync':
                return self.send(200, {'started': start_sync(bool(b.get('dry')))})
            if self.path == '/api/auto':
                set_auto(bool(b.get('on')), b.get('minutes'))
                return self.send(200, aos.auto_status())
            if self.path == '/api/folder':
                return self.send(200, {'folder': set_folder(b.get('folder', ''))})
            if self.path == '/api/pickFolder':
                # 弹出 Mac 的"选文件夹"窗口；选好了 → 换成它；点了取消 → {"cancelled": true}
                folder = pick_folder(aos.load_config().get('folder', ''))
                if not folder:
                    return self.send(200, {'cancelled': True})
                return self.send(200, {'folder': set_folder(folder)})
            if self.path == '/api/open':
                path = b.get('path', '')
                if b.get('rel'):
                    path = os.path.join(aos.load_config().get('folder', ''), path)
                open_path(path, b.get('how', 'finder'))
                return self.send(200, {})
            return self.send(404, {'error': '没有这个地址'})
        except Exception as e:  # noqa: BLE001
            return self.send(500, {'error': str(e)})


# ---------------------------------------------------------------- 开界面

def open_browser(url):
    if os.environ.get('ANKI_SYNC_NO_BROWSER'):
        return
    subprocess.Popen(['open', url] if sys.platform == 'darwin' else ['xdg-open', url], stderr=subprocess.DEVNULL)


def running_url():
    # 已经有一个界面在跑 → 返回它的地址；没有 → None
    try:
        with open(ui_json(), encoding='utf-8') as f:
            u = json.load(f)
        urllib.request.urlopen('http://127.0.0.1:%d/api/status' % u['port'], timeout=2)
        return 'http://127.0.0.1:%d/' % u['port']
    except Exception:  # noqa: BLE001
        return None


def serve(port=None):
    url = running_url()
    if url and port is None:
        open_browser(url)
        print('界面已经开着：', url, flush=True)
        return
    srv = None
    for p in ([port] if port else range(8766, 8800)):
        try:
            srv = ThreadingHTTPServer(('127.0.0.1', p), Handler)
            break
        except OSError:
            continue
    if srv is None:
        raise SystemExit('找不到空的端口')
    port = srv.server_address[1]
    os.makedirs(aos.HOME, exist_ok=True)
    with open(ui_json(), 'w', encoding='utf-8') as f:
        json.dump({'port': port, 'pid': os.getpid()}, f)
    url = 'http://127.0.0.1:%d/' % port
    print('同步界面：', url, flush=True)
    if sys.platform == 'darwin':
        fix_auto_path()
    open_browser(url)

    def idle():
        # 页面关掉（30 分钟没人来问）、也没在同步 → 退出
        while True:
            time.sleep(60)
            if not state['running'] and time.time() - state['last_seen'] > IDLE_QUIT:
                srv.shutdown()
                return
    threading.Thread(target=idle, daemon=True).start()
    srv.serve_forever()


def make_app():
    # 把这个文件夹里做好的「Anki 同步.app」拷进 ~/Applications（访达的"应用程序"），以后从那里、启动台、程序坞打开
    #   App 由 GitHub Actions 在 Mac 上做好（mac/build.sh），放在本文件夹里
    import shutil
    src = os.path.join(HERE, 'Anki 同步.app')
    if not os.path.isdir(src):
        raise SystemExit('这个文件夹里还没有「Anki 同步.app」')
    dst = os.path.expanduser('~/Applications/Anki 同步.app')
    if os.path.exists(dst):
        shutil.rmtree(dst)
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    shutil.copytree(src, dst, symlinks=True)
    print('拷好了：%s（在访达的「应用程序」里，也可以拖到程序坞）' % dst)


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description='Anki 同步的界面')
    ap.add_argument('--app', action='store_true', help='把「Anki 同步.app」拷进 ~/Applications')
    ap.add_argument('--port', type=int, help='用这个端口（测试用）')
    a = ap.parse_args()
    if a.app:
        make_app()
    else:
        serve(a.port)
