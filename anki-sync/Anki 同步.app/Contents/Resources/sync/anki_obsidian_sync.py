#!/usr/bin/env python3
# Obsidian ↔ Anki 双向同步：Obsidian 指定文件夹里每个 "#### 问题" 是一张卡片，和 Anki 里的一条笔记对应
#
# 卡片在 Obsidian 里的样子：
#   #### 泰勒公式和方向导数的关系是？        ← 问题（Anki 笔记的第 1 个字段）
#   泰勒展开一阶项基本上就是方向导数          ← 答案（第 2 个字段），到下一个 # 到 #### 标题、或者 ID 那一行为止
#   <!--ID:1795321684240-->                  ← 这张卡片在 Anki 里的笔记编号；新卡片第一次同步后由本程序写上
#
# 每次运行做的事（按顺序）：
#   1. 连 Anki（AnkiConnect 插件，http://127.0.0.1:8765）；Anki 没开 → 什么都不做，直接结束
#   2. 读 Obsidian 文件夹里所有 .md（以 _回收站 开头的 md 和以 . 开头的文件夹除外），找出全部卡片
#   3. 读 Anki 里相关牌组的全部笔记
#   4. 和上一次同步完记下的样子（同步记录 state.json）比，看每张卡片哪一边改过：
#        只有 Obsidian 改了 → 写到 Anki
#        只有 Anki 改了 → 写回 Obsidian
#        两边都改了 → 看修改时间，新的那边为准（Obsidian 用文件的修改时间，Anki 用笔记的修改时间）
#        Obsidian 里删了、Anki 没改 → Anki 里也删掉
#        Anki 里删了、Obsidian 没改 → Obsidian 里这张卡片挪进 _回收站.md
#        一边删了、另一边改了 → 改过的那边为准，把卡片补回删掉的那边
#        Obsidian 里没有 ID 的新卡片 → 加到 Anki，把 ID 写回去
#        Anki 里新加的笔记 → 写进 Obsidian（和同一牌组的卡片放在同一个文件里）
#   5. 写之前，要改的 Obsidian 文件先复制一份、要改的 Anki 笔记先把原来的内容存一份，放在备份文件夹里
#
# 用法：
#   python3 anki_obsidian_sync.py --folder "/Users/me/笔记库/Anki同步"     第一次：指定文件夹，记进配置，然后同步一次
#   python3 anki_obsidian_sync.py                                         以后：按配置同步一次
#   python3 anki_obsidian_sync.py --dry-run                              只打印要做的事，两边都不改
#   python3 anki_obsidian_sync.py --install 5                             装成每 5 分钟自动同步一次（macOS 的 launchd）
#   python3 anki_obsidian_sync.py --uninstall                             去掉自动同步

import argparse
import base64
import collections
import datetime
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from convert import escape_tags, html_to_md, md_to_html, plain_html, plain_md  # noqa: E402

LABEL = 'com.solomenn.anki-obsidian-sync'
HERE = os.path.dirname(os.path.abspath(__file__))
TRASH = '_回收站.md'
TRASH_STEM = os.path.splitext(TRASH)[0]
# 程序自己的文件放在哪：配置 config.json、同步记录 state.json、备份 backups/、日志 sync.log
# 环境变量 ANKI_SYNC_HOME 设了就用它（测试时用），没设就用 macOS 的 ~/Library/Application Support/anki-obsidian-sync
HOME = os.environ.get('ANKI_SYNC_HOME') or os.path.expanduser('~/Library/Application Support/anki-obsidian-sync')


def log(msg):
    line = '%s %s' % (datetime.datetime.now().strftime('%Y-%m-%d %H:%M:%S'), msg)
    print(line)
    try:
        os.makedirs(HOME, exist_ok=True)
        with open(os.path.join(HOME, 'sync.log'), 'a', encoding='utf-8') as f:
            f.write(line + '\n')
    except OSError:
        pass


def sha(*parts):
    return hashlib.sha1('\x1f'.join(parts).encode('utf-8')).hexdigest()


# ---------------------------------------------------------------- AnkiConnect

class AnkiDown(Exception):
    pass


class Anki:
    # 调 AnkiConnect：action 是动作名（例 'notesInfo'），params 是参数；返回 result，出错就抛异常
    def __init__(self, url):
        self.url = url

    def __call__(self, action, **params):
        body = json.dumps({'action': action, 'version': 6, 'params': params}).encode('utf-8')
        req = urllib.request.Request(self.url, body, {'Content-Type': 'application/json'})
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                res = json.loads(r.read().decode('utf-8'))
        except (urllib.error.URLError, ConnectionError, OSError) as e:
            raise AnkiDown(str(e))
        if res.get('error'):
            raise RuntimeError('AnkiConnect %s 出错：%s' % (action, res['error']))
        return res.get('result')


# ---------------------------------------------------------------- 读 Obsidian 卡片

_HEAD = re.compile(r'^(#{1,6})\s')
_ID = re.compile(r'^\s*<!--\s*ID:\s*(\d+)\s*-->\s*$')
_FENCE = re.compile(r'^\s*(```|~~~)')
# Anki 字段里夹着的 ID 文字：转义后的 &lt;!--ID: 数字--&gt;，或者原样的 <!--ID: 数字-->，连同它前面的 <br>
_EMBED_ID = re.compile(r'(?:<br\s*/?>|\s)*(?:&lt;|<)!--\s*ID:\s*\d+\s*--(?:&gt;|>)', re.I)


class Card:
    # 一张卡片在文件里的位置和内容
    #   start, end：卡片占的行号范围 [start, end)，从 "#### " 那一行到 ID 那一行（没有 ID 就到答案最后一个非空行）
    #   q, a：问题、答案（Markdown）；nid：笔记编号，没有就是 None；id_line：ID 那一行原文（照原样写回）
    #   lead、tail：问题和答案之间、答案和 ID 之间原来各有几个空行；q_line："#### " 那一行原文。卡片重写时照原样保留
    def __init__(self, path, start, end, q, a, nid, id_line, lead=0, tail=0, q_line=None):
        self.path, self.start, self.end, self.q, self.a, self.nid, self.id_line = path, start, end, q, a, nid, id_line
        self.lead, self.tail, self.q_line = lead, tail, q_line
        #   ids：这张卡片后面连着的全部 ID（多数卡片只有一个）；有几个时由 Sync.run 挑 Anki 里存在的那个，重写时只留它
        self.ids = [nid] if nid is not None else []

    def md_hash(self):
        return sha(self.q, self.a)


def parse_cards(path, text):
    # 传入：文件路径 path（相对文件夹）、文件内容 text；返回这个文件里的卡片列表
    # 代码块（``` 或 ~~~ 围起来的）里的 # 开头的行不算标题
    lines = text.split('\n')
    cards = []
    fence = None
    i = 0
    while i < len(lines):
        line = lines[i]
        fm = _FENCE.match(line)
        if fence:
            if fm and fm.group(1) == fence:
                fence = None
            i += 1
            continue
        if fm:
            fence = fm.group(1)
            i += 1
            continue
        if not line.startswith('#### '):
            i += 1
            continue
        q = line[5:].strip()
        j = i + 1
        body_fence = None
        nid, id_line, end = None, None, None
        while j < len(lines):
            l2 = lines[j]
            f2 = _FENCE.match(l2)
            if body_fence:
                if f2 and f2.group(1) == body_fence:
                    body_fence = None
                j += 1
                continue
            if f2:
                body_fence = f2.group(1)
                j += 1
                continue
            mid = _ID.match(l2)
            if mid:
                nid, id_line, end = int(mid.group(1)), l2, j + 1
                break
            mh = _HEAD.match(l2)
            if mh and len(mh.group(1)) <= 4:
                break
            j += 1
        body = lines[i + 1:(end - 1 if nid else j)]
        # ID 那一行后面（下一个 # 到 #### 标题之前）还有 ID 行吗？
        #   有 → 都算这张卡片的 ID，卡片的范围延到最后一个 ID 行；中间夹着的文字（导出时重复的答案）重写时去掉
        #   没有 → 照常执行
        # 例：'#### 问\n答\n<!--ID: 1767671326541-->\n<!--ID:1794062969793-->' → ids = [1767671326541, 1794062969793]
        ids = [nid] if nid is not None else []
        if nid is not None:
            k = end
            while k < len(lines):
                mh = _HEAD.match(lines[k])
                if (mh and len(mh.group(1)) <= 4) or _FENCE.match(lines[k]):
                    break
                m2 = _ID.match(lines[k])
                if m2:
                    ids.append(int(m2.group(1)))
                    end = k + 1
                k += 1
        tail = 0
        while body and not body[-1].strip():
            body.pop()
            tail += 1
        if end is None:
            end = i + 1 + len(body)
            tail = 0
        lead = 0
        while body and not body[0].strip():
            body.pop(0)
            lead += 1
        card = Card(path, i, end, q, '\n'.join(body), nid, id_line, lead, tail, line)
        card.ids = ids
        cards.append(card)
        i = end
    return cards


def safe_answer(a):
    # 从 Anki 取回的答案写进文件前调：
    #   答案里代码块外有一行是 "# "到"#### " 开头的标题、或者长得像 ID 那一行 → 前面加一个反斜杠，免得读文件时把卡片截断
    #   开头、结尾的空行去掉（和读文件时的处理一致）
    # 例：'第一行\n## 小结' → '第一行\n\\## 小结'
    out, fence = [], None
    for line in a.split('\n'):
        fm = _FENCE.match(line)
        if fence:
            if fm and fm.group(1) == fence:
                fence = None
        elif fm:
            fence = fm.group(1)
        else:
            mh = _HEAD.match(line)
            if (mh and len(mh.group(1)) <= 4) or _ID.match(line):
                line = '\\' + line
        out.append(line)
    while out and not out[-1].strip():
        out.pop()
    while out and not out[0].strip():
        out.pop(0)
    return '\n'.join(out)


def render(card_q, card_a, nid, old=None):
    # 一张卡片写进文件时的样子
    #   old 是这张卡片原来的样子（Card），给了就照原样保留：ID 那一行的写法（例 "<!--ID: 123-->" 带空格）、
    #   问题和答案之间、答案和 ID 之间的空行，问题没变时 "#### " 那一行的原文
    id_line = old.id_line if old else None
    idl = id_line if (id_line and _ID.match(id_line) and int(_ID.match(id_line).group(1)) == nid) else '<!--ID:%d-->' % nid
    head = old.q_line if (old and old.q_line and old.q_line[5:].strip() == card_q) else '#### ' + card_q
    lines = [head]
    if card_a:
        lines += [''] * (old.lead if old else 0)
        lines.append(card_a)
    lines += [''] * (old.tail if old else 0)
    lines.append(idl)
    return '\n'.join(lines)


def scan(folder):
    # 读文件夹里全部 .md；返回 {相对路径: (内容, 修改时间)}
    out = {}
    for root, dirs, files in os.walk(folder):
        # 这些文件夹不看：
        #   以 . 开头的
        #   本程序自己所在的文件夹
        #   里面有 anki_obsidian_sync.py 的（本程序的另一份，例如程序搬出笔记库以后，笔记库里留着的旧的 Anki同步软件/）
        dirs[:] = sorted(d for d in dirs if not d.startswith('.') and os.path.abspath(os.path.join(root, d)) != HERE
                         and not os.path.exists(os.path.join(root, d, 'anki_obsidian_sync.py')))
        for fn in sorted(files):
            if not fn.endswith('.md') or fn.startswith(TRASH_STEM):
                continue
            full = os.path.join(root, fn)
            rel = os.path.relpath(full, folder).replace(os.sep, '/')
            with open(full, encoding='utf-8') as f:
                out[rel] = (f.read(), os.path.getmtime(full))
    return out


def find_vault(folder):
    # 往上找带 .obsidian 文件夹的那一层，就是笔记库根目录；找不到就用 folder 自己
    d = os.path.abspath(folder)
    while True:
        if os.path.isdir(os.path.join(d, '.obsidian')):
            return d
        up = os.path.dirname(d)
        if up == d:
            return os.path.abspath(folder)
        d = up


# ---------------------------------------------------------------- 牌组和文件的对应

def deck_from_path(rel):
    # 一个文件没有任何已知牌组的卡片时，用路径定牌组：文件夹之间用 :: 连起来；
    # 文件名和它所在的文件夹同名时只算一层（例 "2026选修-linux/Linux00 文件系统/Linux00 文件系统.md" → "2026选修-linux::Linux00 文件系统"）
    parts = rel[:-3].split('/')
    if len(parts) >= 2 and parts[-1] == parts[-2]:
        parts.pop()
    return '::'.join(parts)


def path_from_deck(deck):
    # Anki 里新牌组的笔记要写进哪个文件：牌组名里的 :: 换成文件夹（例 "A::B" → "A/B.md"）
    return '/'.join(p.replace('/', '／') for p in deck.split('::')) + '.md'


# ---------------------------------------------------------------- 图片

class Media:
    # 笔记库里的图片按文件名找；Anki 缺的图片传过去，Obsidian 缺的图片取回来存进附件文件夹
    def __init__(self, anki, vault, dry):
        self.anki, self.vault, self.dry = anki, vault, dry
        self._index = None
        self._anki_has = {}

    def index(self):
        if self._index is None:
            self._index = {}
            for root, dirs, files in os.walk(self.vault):
                dirs[:] = [d for d in dirs if not d.startswith('.')]
                for fn in files:
                    self._index.setdefault(fn, os.path.join(root, fn))
        return self._index

    def attach_dir(self, note_dir):
        # Obsidian 设置里"附件默认存放路径"：./ 开头 → 和笔记同一个文件夹；没设或 / → 笔记库根目录；别的 → 笔记库里那个文件夹
        try:
            with open(os.path.join(self.vault, '.obsidian', 'app.json'), encoding='utf-8') as f:
                p = json.load(f).get('attachmentFolderPath', '/') or '/'
        except (OSError, ValueError):
            p = '/'
        if p.startswith('./'):
            return os.path.join(note_dir, p[2:])
        return os.path.join(self.vault, p.strip('/'))

    def missing(self, md):
        # md 里的 ![[名字]]，Anki 里没有、笔记库里也找不到的那些名字；空的 ![[]] 算找不到
        out = []
        for name in re.findall(r'!\[\[([^\]|\n]*)', md):
            name = name.strip()
            if not name:
                out.append('![[]]')
                continue
            if self._anki_has.get(name) is None:
                self._anki_has[name] = bool(self.anki('getMediaFilesNames', pattern=name))
            if not self._anki_has[name] and os.path.basename(name) not in self.index():
                out.append(name)
        return out

    def push(self, md):
        # 卡片要写到 Anki 前调：md 里每个 ![[名字]]，Anki 里没有这张图就把笔记库里的传过去
        for name in re.findall(r'!\[\[([^\]|\n]+)', md):
            name = name.strip()
            if self._anki_has.get(name) is None:
                self._anki_has[name] = bool(self.anki('getMediaFilesNames', pattern=name))
            if self._anki_has[name]:
                continue
            src = self.index().get(os.path.basename(name))
            if not src:
                continue
            if not self.dry:
                self.anki('storeMediaFile', filename=os.path.basename(name), path=src)
            self._anki_has[name] = True

    def pull(self, md, note_dir):
        # 卡片要写回 Obsidian 前调：md 里每个 ![[名字]]，笔记库里没有就从 Anki 取回来，存进附件文件夹
        for name in re.findall(r'!\[\[([^\]|\n]+)', md):
            name = os.path.basename(name.strip())
            if name in self.index():
                continue
            data = self.anki('retrieveMediaFile', filename=name)
            if not data:
                continue
            d = self.attach_dir(note_dir)
            if not self.dry:
                os.makedirs(d, exist_ok=True)
                with open(os.path.join(d, name), 'wb') as f:
                    f.write(base64.b64decode(data))
            self.index()[name] = os.path.join(d, name)


# ---------------------------------------------------------------- 同步

def new_stamp():
    # 这次同步的时间编号，备份文件夹 backups/编号/ 和预览文件 同步预览-编号.md 都用它
    #   这一秒还没有同步过 → 年月日-时分秒，例 20261207-034212
    #   这一秒已经同步过（backups/20261207-034212/ 或 同步预览-20261207-034212.md 已经有了）→ 后面加 -2、-3……
    #   例：03:42:12 命令行同步完，launchd 的自动同步同一秒又跑 → 第二次是 20261207-034212-2，备份和清单不和第一次混在一起
    base = datetime.datetime.now().strftime('%Y%m%d-%H%M%S')
    stamp, n = base, 2
    while os.path.exists(os.path.join(HOME, 'backups', stamp)) or os.path.exists(os.path.join(HOME, '同步预览-%s.md' % stamp)):
        stamp, n = '%s-%d' % (base, n), n + 1
    return stamp


class Sync:
    def __init__(self, folder, anki, dry=False):
        self.folder = os.path.abspath(folder)
        self.vault = find_vault(self.folder)
        self.anki = anki
        self.dry = dry
        self.state_path = os.path.join(HOME, 'state-%s.json' % sha(self.folder)[:10])
        self.stamp = new_stamp()
        self.backup_dir = os.path.join(HOME, 'backups', self.stamp)
        self.count = collections.Counter()
        self.media = Media(anki, self.vault, dry)

    # ---- 同步记录：上一次同步完时每张卡片的样子
    #   {"folder": …, "decks": [牌组…], "model": 笔记类型, "notes": {"笔记编号": {"file": 相对路径, "md": md 的哈希, "anki": Anki 两个字段的哈希}}}
    def load_state(self):
        try:
            with open(self.state_path, encoding='utf-8') as f:
                return json.load(f)
        except (OSError, ValueError):
            return None

    def save_state(self, st):
        if self.dry:
            return
        os.makedirs(HOME, exist_ok=True)
        tmp = self.state_path + '.tmp'
        with open(tmp, 'w', encoding='utf-8') as f:
            json.dump(st, f, ensure_ascii=False, indent=1)
        os.replace(tmp, self.state_path)

    def backup_file(self, rel):
        src = os.path.join(self.folder, rel)
        if self.dry or not os.path.exists(src):
            return
        dst = os.path.join(self.backup_dir, 'obsidian', rel)
        if not os.path.exists(dst):
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            shutil.copy2(src, dst)

    def backup_note(self, note):
        if self.dry:
            return
        os.makedirs(self.backup_dir, exist_ok=True)
        with open(os.path.join(self.backup_dir, 'anki-notes.jsonl'), 'a', encoding='utf-8') as f:
            f.write(json.dumps(note, ensure_ascii=False) + '\n')

    @staticmethod
    def fields(note):
        # Anki 笔记的问题、答案：不管字段叫 Front/Back 还是 正面/背面，按顺序取第 1、第 2 个字段
        fs = sorted(note['fields'].items(), key=lambda kv: kv[1]['order'])
        q = fs[0][1]['value'] if fs else ''
        a = fs[1][1]['value'] if len(fs) > 1 else ''
        return q, a, [k for k, _ in fs]

    @staticmethod
    def syncable(note):
        # 只同步两个字段的问答类笔记：笔记类型名字以"问答题"或"Basic"开头（问答题、问答题（附翻转卡片）、Basic (and reversed card) 这些）
        # 填空题、图片遮盖等别的类型 → 两边都不碰（Markdown 里存不下 {{c1::…}} 这类标记，推回去会把卡片写坏）
        name = note.get('modelName', '')
        return (name.startswith('问答题') or name.startswith('Basic')) and len(note.get('fields', {})) >= 2

    def git_times(self):
        # 第一次同步时，Obsidian 这边每个文件"什么时候改的"：
        #   文件夹在 git 里、文件提交后没再改过 → 用最后一次提交这个文件的时间
        #   文件在 git 里、工作区里改过还没提交 → 用文件自己的修改时间（这是真改动）
        #   不在 git 里、git 历史只有一个提交（浅克隆）、或者没装 git → 0，也就是"比 Anki 旧"，Anki 为准
        #     （刚复制、刚克隆的文件，修改时间都是复制那一刻，不能拿来比新旧）
        # 返回 {相对路径: 时间}
        out = {}
        try:
            top = subprocess.check_output(['git', '-C', self.folder, 'rev-parse', '--show-toplevel'],
                                          stderr=subprocess.DEVNULL).decode().strip()
            shallow = subprocess.check_output(['git', '-C', top, 'rev-parse', '--is-shallow-repository'],
                                              stderr=subprocess.DEVNULL).decode().strip()
            if shallow == 'true':
                log('笔记文件夹是浅克隆（git 历史不全），第一次同步时两边不一样的卡片一律 Anki 为准')
                return out
            raw = subprocess.check_output(['git', '-C', top, '-c', 'core.quotepath=false', 'log', '--format=\x01%ct', '--name-only'],
                                          stderr=subprocess.DEVNULL).decode('utf-8')
            dirty = subprocess.check_output(['git', '-C', top, '-c', 'core.quotepath=false', 'status', '--porcelain', '-z'],
                                            stderr=subprocess.DEVNULL).decode('utf-8')
        except (OSError, subprocess.CalledProcessError):
            return out
        prefix = os.path.relpath(os.path.realpath(self.folder), top).replace(os.sep, '/')
        prefix = '' if prefix == '.' else prefix + '/'
        when = 0
        for line in raw.split('\n'):
            if line.startswith('\x01'):
                when = int(line[1:])
            elif line.startswith(prefix) and line[len(prefix):] not in out:
                out[line[len(prefix):]] = when
        for item in dirty.split('\x00'):
            path = item[3:]
            if path.startswith(prefix):
                full = os.path.join(top, path)
                if os.path.exists(full):
                    out[path[len(prefix):]] = os.path.getmtime(full)
        return out

    def note(self, action, rel, q, why=''):
        # 记一行到这次的同步报告：动作、文件、问题（只留前 40 个字）、原因
        self.actions.append((action, rel, (q[:40] + '…') if len(q) > 40 else q, why))

    def run(self):
        anki = self.anki
        anki('version')
        self.actions = []
        files = scan(self.folder)
        # 文件里没写在代码里的 <think>、<answer> 这种（Obsidian 会把它当成 HTML 标签，后面的 Markdown 都不显示）→ 改成 \<think>
        #   写进 Anki 的样子不变（都是 &lt;think&gt;）；改之前先备份文件
        # 例：'模板以 step.\n<think> 结尾' → '模板以 step.\n\\<think> 结尾'
        for rel, (text, mt) in list(files.items()):
            fixed = escape_tags(text)
            if fixed == text:
                continue
            n = sum(1 for a, b in zip(text.split('\n'), fixed.split('\n')) if a != b)
            self.note('改写尖括号', rel, '', '%d 行里的 <标签> 前面加了反斜杠，Obsidian 才能显示后面的内容' % n)
            self.count['改写尖括号'] += 1
            if self.dry:
                continue
            self.backup_file(rel)
            with open(os.path.join(self.folder, rel), 'w', encoding='utf-8') as f:
                f.write(fixed)
            files[rel] = (fixed, os.path.getmtime(os.path.join(self.folder, rel)))
        cards = []
        for rel, (text, _) in files.items():
            cards.extend(parse_cards(rel, text))
        st = self.load_state()
        first = st is None
        if first:
            st = {'folder': self.folder, 'decks': [], 'model': None, 'notes': {}}
        known = st['notes']
        first_time = self.git_times() if first else {}

        # 读 Anki：相关牌组里的全部笔记 + Obsidian 里出现的、同步记录里有的笔记编号
        ids = {i for c in cards for i in c.ids} | {int(k) for k in known}
        if st['decks']:
            q = ' OR '.join('"deck:%s"' % d.replace('"', '\\"') for d in st['decks'])
            ids |= set(anki('findNotes', query=q))
        infos = anki('notesInfo', notes=sorted(ids)) if ids else []
        notes = {n['noteId']: n for n in infos if n and n.get('noteId')}
        # 每条笔记在哪个牌组：取它第一张卡片的牌组
        first_cards = [n['cards'][0] for n in notes.values() if n.get('cards')]
        deck_of_card = {}
        for i in range(0, len(first_cards), 500):
            for ci in anki('cardsInfo', cards=first_cards[i:i + 500]):
                deck_of_card[ci['cardId']] = ci['deckName']
        deck_of = {nid: deck_of_card.get(n['cards'][0]) for nid, n in notes.items() if n.get('cards')}

        # 一张卡片后面连着几个 ID 时，用第一个在 Anki 里存在的；一个都不存在 → 用第一个（照常按"Anki 里删了"处理）
        # 这样的卡片记进 multi，最后重写成只有一个 ID 行
        multi = set()
        for c in cards:
            if len(c.ids) > 1:
                c.nid = next((i for i in c.ids if i in notes), c.ids[0])
                multi.add(id(c))
        # 同一个 ID 在 Obsidian 里出现了两次 → 第二张这次不同步，写进报告（不新建重复的笔记）
        seen = set()
        for c in cards:
            if c.nid is None:
                continue
            if c.nid in seen:
                self.count['同一个 ID 出现两次，第二张没同步'] += 1
                self.note('同一个 ID 出现两次，第二张没同步', c.path, c.q, 'ID %d' % c.nid)
                c.dup = True
            else:
                seen.add(c.nid)
        cards = [c for c in cards if not getattr(c, 'dup', False)]
        by_id = {c.nid: c for c in cards if c.nid is not None}

        # 牌组范围：第一次同步时取 Obsidian 里有 ID、Anki 里也有的问答笔记所在的最上层牌组
        if first:
            tops = sorted({deck_of[nid].split('::')[0] for nid in by_id
                           if nid in deck_of and deck_of[nid] and self.syncable(notes[nid])})
            st['decks'] = tops
            if tops:
                q = ' OR '.join('"deck:%s"' % d.replace('"', '\\"') for d in tops)
                extra = set(anki('findNotes', query=q)) - set(notes)
                if extra:
                    for n in anki('notesInfo', notes=sorted(extra)):
                        if n and n.get('noteId'):
                            notes[n['noteId']] = n
                    fc = [notes[x]['cards'][0] for x in extra if x in notes and notes[x].get('cards')]
                    for i in range(0, len(fc), 500):
                        for ci in anki('cardsInfo', cards=fc[i:i + 500]):
                            deck_of_card[ci['cardId']] = ci['deckName']
                    for x in extra:
                        if x in notes and notes[x].get('cards'):
                            deck_of[x] = deck_of_card.get(notes[x]['cards'][0])
        # 以后每次：对得上的问答笔记所在的最上层牌组也补进范围（只加不减）
        more = {deck_of[nid].split('::')[0] for nid in by_id
                if nid in deck_of and deck_of[nid] and self.syncable(notes[nid])} - set(st['decks'])
        if more and not first:
            st['decks'] = sorted(set(st['decks']) | more)
            q = ' OR '.join('"deck:%s"' % d.replace('"', '\\"') for d in more)
            extra = set(anki('findNotes', query=q)) - set(notes)
            if extra:
                for n in anki('notesInfo', notes=sorted(extra)):
                    if n and n.get('noteId'):
                        notes[n['noteId']] = n
                fc = [notes[x]['cards'][0] for x in extra if x in notes and notes[x].get('cards')]
                for i in range(0, len(fc), 500):
                    for ci in anki('cardsInfo', cards=fc[i:i + 500]):
                        deck_of_card[ci['cardId']] = ci['deckName']
                for x in extra:
                    if x in notes and notes[x].get('cards'):
                        deck_of[x] = deck_of_card.get(notes[x]['cards'][0])
        # 填空题这些别的笔记类型：两边都不碰
        skip = {nid for nid, n in notes.items() if not self.syncable(n)}
        # 新笔记用的笔记类型：已经对上的问答笔记里最常用的那种；一条都没有 → Anki 里有"问答题"用"问答题"，否则用 "Basic"
        if not st.get('model'):
            used = collections.Counter(notes[nid]['modelName'] for nid in by_id if nid in notes and nid not in skip)
            if used:
                st['model'] = used.most_common(1)[0][0]
            else:
                names = anki('modelNames')
                st['model'] = '问答题' if '问答题' in names else 'Basic'

        # Anki 问答笔记的字段里夹着的 ID 文字（导出时留下的，例 '&lt;!--ID: 1767671326541--&gt;'，在 Anki 里看得见）→ 清掉
        for nid, n in notes.items():
            if nid in skip:
                continue
            changed = {}
            for k, f in n['fields'].items():
                v = _EMBED_ID.sub('', f['value'])
                v = re.sub(r'(<br\s*/?>)+$', '', v) if v != f['value'] else v
                if v != f['value']:
                    changed[k] = v
            if changed:
                self.backup_note(n)
                if not self.dry:
                    anki('updateNoteFields', note={'id': nid, 'fields': changed})
                for k, v in changed.items():
                    n['fields'][k]['value'] = v
                self.count['清掉 Anki 字段里夹着的 ID 文字'] += 1
                self.note('清掉 Anki 字段里夹着的 ID 文字', '', html_to_md(self.fields(n)[0]), '笔记 %d' % nid)

        in_scope = {nid for nid, d in deck_of.items()
                    if d and nid not in skip and any(d == t or d.startswith(t + '::') for t in st['decks'])}

        # 新笔记不能放进"容器牌组"（有子牌组、自己不放卡片）。按路径猜牌组时常常猜成中间层或最顶层，
        # 这里把它落到下面具体的叶子牌组：只有一个叶子就用它，多个叶子取卡片最多的那个。
        deck_names = set(anki('deckNames'))
        deck_cards = collections.Counter(d for d in deck_of.values() if d)

        def leaf_deck(cand):
            # cand 下面没有子牌组 → 它本身就是要用的牌组（叶子牌组，或者这次要新建的牌组）
            if not any(d.startswith(cand + '::') for d in deck_names):
                return cand
            leaves = [d for d in deck_names
                      if d.startswith(cand + '::') and not any(o.startswith(d + '::') for o in deck_names)]
            if not leaves:
                return cand
            if len(leaves) == 1:
                return leaves[0]
            return max(leaves, key=lambda d: (deck_cards.get(d, 0), d))

        # 每个文件对应的牌组：文件里已知卡片最多的那个牌组；一张都没有 → 按路径定，再落到叶子牌组
        file_deck = {}
        votes = collections.defaultdict(collections.Counter)
        for c in cards:
            if c.nid in deck_of and deck_of[c.nid]:
                votes[c.path][deck_of[c.nid]] += 1
        for rel in files:
            if votes[rel]:
                file_deck[rel] = votes[rel].most_common(1)[0][0]
            else:
                file_deck[rel] = leaf_deck(deck_from_path(rel))
        deck_file = {}
        for rel, d in file_deck.items():
            if votes[rel]:
                deck_file.setdefault(d, rel)

        edits = collections.defaultdict(list)    # 相对路径 → [(start, end, 新文字)]，新文字是 None 表示删掉这几行
        appends = collections.defaultdict(list)  # 相对路径 → [要加到文件末尾的卡片文字]
        trash = []                               # 挪进 _回收站.md 的卡片文字
        new_known = {}

        def mtime(rel):
            return files[rel][1] if rel in files else 0

        def images_ok(c):
            # 卡片要推到 Anki 前调：引用的图片 Anki 里有、或者笔记库里找得到 → True；有一张两边都没有（包括空的 ![[]]）→ False
            miss = self.media.missing(c.q + '\n' + c.a)
            if miss:
                self.count['缺图片，这次没推'] += 1
                self.note('缺图片，这次没推', c.path, c.q, '找不到：' + '、'.join(miss))
                return False
            return True

        def push_update(c, n, why):
            # Obsidian 的卡片 c 写到 Anki 已有的笔记 n；返回 Anki 字段哈希
            qh, ah = md_to_html(c.q), md_to_html(c.a)
            self.media.push(c.q + '\n' + c.a)
            _, _, names = self.fields(n)
            self.backup_note(n)
            if not self.dry:
                anki('updateNoteFields', note={'id': n['noteId'], 'fields': {names[0]: qh, names[1]: ah}})
            self.count['Obsidian → Anki 改'] += 1
            self.note('Obsidian → Anki 改', c.path, c.q, why)
            return sha(qh, ah)

        def push_add(c, deck, why):
            # Obsidian 的卡片 c 加成 Anki 里的新笔记，放进牌组 deck；返回新笔记编号和字段哈希
            qh, ah = md_to_html(c.q), md_to_html(c.a)
            self.media.push(c.q + '\n' + c.a)
            names = anki('modelFieldNames', modelName=st['model'])
            self.count['Obsidian → Anki 新增'] += 1
            self.note('Obsidian → Anki 新增', c.path, c.q, '%s；牌组 %s' % (why, deck))
            if self.dry:
                return -1, sha(qh, ah)
            anki('createDeck', deck=deck)
            nid = anki('addNote', note={'deckName': deck, 'modelName': st['model'],
                                        'fields': {names[0]: qh, names[1]: ah},
                                        'options': {'allowDuplicate': True}})
            return nid, sha(qh, ah)

        def pull(n, rel):
            # Anki 的笔记 n 变成 Obsidian 里的卡片文字（问题、答案）
            qh, ah, _ = self.fields(n)
            q, a = html_to_md(qh).replace('\n', ' ').strip(), safe_answer(html_to_md(ah))
            self.media.pull(q + '\n' + a, os.path.dirname(os.path.join(self.folder, rel)))
            return q, a, sha(qh, ah)

        def anki_hash(n):
            qh, ah, _ = self.fields(n)
            return sha(qh, ah)

        def stamp(t):
            return datetime.datetime.fromtimestamp(t).strftime('%Y-%m-%d %H:%M') if t else '无'

        handled = set()
        for c in cards:
            if c.nid is None:
                continue
            nid = c.nid
            handled.add(nid)
            if nid in skip:
                self.count['跳过：填空等其它笔记类型'] += 1
                self.note('跳过', c.path, c.q, '笔记类型是 %s，两边都不碰' % notes[nid]['modelName'])
                continue
            n = notes.get(nid)
            s = known.get(str(nid))
            if n is None:
                # Anki 里没有这条笔记
                if s and s['md'] != c.md_hash():
                    # 同步过、Obsidian 之后又改过 → Obsidian 的改动不能丢：重新加到 Anki，换新编号
                    if not images_ok(c):
                        new_known[str(nid)] = s
                        continue
                    new_id, ah = push_add(c, file_deck[c.path], 'Anki 里删了，但 Obsidian 之后改过')
                    edits[c.path].append((c.start, c.end, render(c.q, c.a, new_id, c)))
                    new_known[str(new_id)] = {'file': c.path, 'md': c.md_hash(), 'anki': ah}
                else:
                    # 同步过、Obsidian 没改；或者从没同步过（第一次同步时 Anki 里已经没有）→ 当作在 Anki 里删了，挪进回收站
                    trash.append((c, files[c.path][0]))
                    edits[c.path].append((c.start, c.end, None))
                    self.count['Anki 删了 → 挪进回收站'] += 1
                    self.note('挪进回收站', c.path, c.q, 'Anki 里没有笔记 %d' % nid)
                continue
            ah_now = anki_hash(n)
            if s is None:
                # 第一次见到这一对（第一次同步）：内容实质一样 → 记成已同步；不一样 → 比时间
                #   Obsidian 的时间用 git 最后一次提交这个文件的时间（见 git_times）；拿不到 → 0，Anki 为准
                qh, ah, _ = self.fields(n)
                if plain_html(qh) == plain_md(c.q) and plain_html(ah) == plain_md(c.a):
                    new_known[str(nid)] = {'file': c.path, 'md': c.md_hash(), 'anki': ah_now}
                    continue
                ot = first_time.get(c.path, 0)
                o_changed = ot > n.get('mod', 0)
                a_changed = not o_changed
                self.count['第一次同步时两边不一样'] += 1
                why = '第一次同步两边不一样：Obsidian %s（%s），Anki %s' % (
                    stamp(ot), 'git 提交时间' if c.path in first_time else '不在 git 里，算最旧', stamp(n.get('mod', 0)))
            else:
                o_changed = s['md'] != c.md_hash()
                a_changed = s['anki'] != ah_now
                why = '只有 Obsidian 改了' if o_changed and not a_changed else '只有 Anki 改了'
                if o_changed and a_changed:
                    self.count['两边都改了，按时间'] += 1
                    why = '两边都改了：Obsidian %s，Anki %s' % (stamp(mtime(c.path)), stamp(n.get('mod', 0)))
                    if mtime(c.path) > n.get('mod', 0):
                        a_changed = False
                    else:
                        o_changed = False
            if o_changed:
                if not images_ok(c):
                    if s:
                        new_known[str(nid)] = s
                    continue
                new_known[str(nid)] = {'file': c.path, 'md': c.md_hash(), 'anki': push_update(c, n, why)}
            elif a_changed:
                q, a, h = pull(n, c.path)
                edits[c.path].append((c.start, c.end, render(q, a, nid, c)))
                self.count['Anki → Obsidian 改'] += 1
                self.note('Anki → Obsidian 改', c.path, c.q, why)
                new_known[str(nid)] = {'file': c.path, 'md': sha(q, a), 'anki': h}
            else:
                new_known[str(nid)] = {'file': c.path, 'md': c.md_hash(), 'anki': ah_now}

        # 后面连着几个 ID 的卡片：这次没别的改动 → 重写成只留一个 ID 行（去掉失效的 ID 和中间重复的答案）
        queued = {(rel, e[0]) for rel, es in edits.items() for e in es}
        for c in cards:
            if id(c) in multi and (c.path, c.start) not in queued and str(c.nid) in new_known:
                edits[c.path].append((c.start, c.end, render(c.q, c.a, c.nid, c)))
                self.count['去掉多余的 ID 行'] += 1
                self.note('去掉多余的 ID 行', c.path, c.q, '留 %d，去掉 %s' % (c.nid, '、'.join(str(i) for i in c.ids if i != c.nid)))

        # 同步记录里有、Obsidian 里已经没有的笔记
        for k, s in known.items():
            nid = int(k)
            if nid in handled or nid in skip:
                continue
            handled.add(nid)
            n = notes.get(nid)
            if n is None:
                continue  # 两边都没了
            q0 = html_to_md(self.fields(n)[0])
            if anki_hash(n) == s['anki']:
                # Obsidian 删了、Anki 没改 → Anki 也删
                self.backup_note(n)
                if not self.dry:
                    anki('deleteNotes', notes=[nid])
                self.count['Obsidian 删了 → Anki 也删'] += 1
                self.note('Anki 里删掉', s['file'], q0, 'Obsidian 里删了')
            else:
                # Obsidian 删了、Anki 改过 → 补回 Obsidian 原来那个文件
                rel = s['file'] if s['file'] in files else deck_file.get(deck_of.get(nid), s['file'])
                q, a, h = pull(n, rel)
                appends[rel].append(render(q, a, nid))
                self.count['Anki → Obsidian 补回'] += 1
                self.note('Anki → Obsidian 补回', rel, q, 'Obsidian 里删了，但 Anki 之后改过')
                new_known[k] = {'file': rel, 'md': sha(q, a), 'anki': h}

        # Anki 里新加的笔记（在牌组范围里、两边都没记过）
        for nid in sorted(in_scope - handled):
            n = notes[nid]
            d = deck_of.get(nid)
            rel = deck_file.get(d) or path_from_deck(d)
            q, a, h = pull(n, rel)
            appends[rel].append(render(q, a, nid))
            self.count['Anki → Obsidian 新增'] += 1
            self.note('Anki → Obsidian 新增', rel, q, '牌组 %s%s' % (d, '' if rel in files else '；新建这个文件'))
            new_known[str(nid)] = {'file': rel, 'md': sha(q, a), 'anki': h}

        # Obsidian 里没有 ID 的新卡片
        for c in cards:
            if c.nid is not None:
                continue
            if not images_ok(c):
                continue
            new_id, ah = push_add(c, file_deck[c.path], '新卡片')
            edits[c.path].append((c.start, c.end, render(c.q, c.a, new_id, c)))
            new_known[str(new_id)] = {'file': c.path, 'md': c.md_hash(), 'anki': ah}

        self.write_files(files, edits, appends, trash)
        self.write_report()
        if not self.dry:
            st['notes'] = new_known
            self.save_state(st)
        return self.count

    def write_report(self):
        # 这次同步的逐张清单写成一个 Markdown 表：--dry-run 时写 同步预览-时间.md，真同步时写进这次的备份文件夹
        if not self.actions:
            return
        path = os.path.join(HOME, '同步预览-%s.md' % self.stamp) if self.dry else os.path.join(self.backup_dir, '同步记录.md')
        os.makedirs(os.path.dirname(path), exist_ok=True)
        cell = lambda x: str(x).replace('|', '\\|').replace('\n', ' ')
        lines = ['# %s %s' % ('同步预览（两边都没改）' if self.dry else '同步记录', self.stamp), '',
                 '文件夹：%s' % self.folder, '',
                 '| 动作 | 张数 |', '| --- | --- |']
        lines += ['| %s | %d |' % kv for kv in collections.Counter(a[0] for a in self.actions).most_common()]
        lines += ['', '| 动作 | 文件 | 问题 | 原因 |', '| --- | --- | --- | --- |']
        lines += ['| %s |' % ' | '.join(cell(x) for x in a) for a in sorted(self.actions, key=lambda a: (a[0], a[1]))]
        with open(path, 'w', encoding='utf-8') as f:
            f.write('\n'.join(lines) + '\n')
        self.report_path = path
        # 同样的清单再存一份 JSON（同步界面读它），和 .md 放在一起、同名
        # 例：{"stamp": "20261205-201500", "dry": false, "folder": "…", "actions": [{"action": "Obsidian → Anki 改", "file": "…", "question": "…", "reason": "…"}]}
        with open(path[:-3] + '.json', 'w', encoding='utf-8') as f:
            json.dump({'stamp': self.stamp, 'dry': self.dry, 'folder': self.folder,
                       'actions': [{'action': a[0], 'file': a[1], 'question': a[2], 'reason': a[3]} for a in sorted(self.actions, key=lambda a: (a[0], a[1]))]},
                      f, ensure_ascii=False, indent=1)

    def write_files(self, files, edits, appends, trash):
        # 按行号从后往前改，前面的行号就不会乱；文件读进来以后被别人改过（修改时间变了）→ 这个文件这次不写，下次再同步
        for rel in sorted(set(edits) | set(appends)):
            full = os.path.join(self.folder, rel)
            if rel in files:
                text, mt = files[rel]
                if os.path.exists(full) and os.path.getmtime(full) != mt:
                    log('跳过 %s：同步途中被改过，下次再同步' % rel)
                    continue
            else:
                text = ''
            lines = text.split('\n')
            for start, end, new in sorted(edits.get(rel, []), key=lambda e: -e[0]):
                if new is None:
                    # 删掉这张卡片，连同它后面的空行
                    e2 = end
                    while e2 < len(lines) and not lines[e2].strip():
                        e2 += 1
                    lines[start:e2] = []
                else:
                    lines[start:end] = new.split('\n')
            out = '\n'.join(lines)
            for block in appends.get(rel, []):
                out = out.rstrip('\n') + ('\n\n' if out.strip() else '') + block + '\n'
            if out == text:
                continue
            if self.dry:
                log('（只看不改）会改 %s' % rel)
                continue
            self.backup_file(rel)
            os.makedirs(os.path.dirname(full), exist_ok=True)
            with open(full, 'w', encoding='utf-8') as f:
                f.write(out)
        if trash and not self.dry:
            path = os.path.join(self.folder, TRASH)
            self.backup_file(TRASH)
            now = datetime.datetime.now().strftime('%Y-%m-%d %H:%M')
            with open(path, 'a', encoding='utf-8') as f:
                for c, text in trash:
                    lines = text.split('\n')[c.start:c.end]
                    f.write('\n<!-- 删除于 %s | 原文件=%s -->\n%s\n' % (now, c.path, '\n'.join(lines)))


# ---------------------------------------------------------------- 配置、自动运行

def load_config():
    try:
        with open(os.path.join(HOME, 'config.json'), encoding='utf-8') as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def save_config(cfg):
    os.makedirs(HOME, exist_ok=True)
    with open(os.path.join(HOME, 'config.json'), 'w', encoding='utf-8') as f:
        json.dump(cfg, f, ensure_ascii=False, indent=1)


def install(minutes):
    # 写一个 launchd 任务：每 minutes 分钟运行一次本程序（不带参数，按配置同步）
    #   python3 带 -B：不在程序旁边写 __pycache__（程序在「Anki 同步.app」里时，写了会改动签过名的 App）
    plist = os.path.expanduser('~/Library/LaunchAgents/%s.plist' % LABEL)
    py = sys.executable or '/usr/bin/python3'
    me = os.path.abspath(__file__)
    body = '''<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key><string>%s</string>
	<key>ProgramArguments</key><array><string>%s</string><string>-B</string><string>%s</string><string>--quiet</string></array>
	<key>StartInterval</key><integer>%d</integer>
	<key>RunAtLoad</key><true/>
	<key>StandardOutPath</key><string>/dev/null</string>
	<key>StandardErrorPath</key><string>%s</string>
</dict>
</plist>
''' % (LABEL, py, me, minutes * 60, os.path.join(HOME, 'error.log'))
    os.makedirs(os.path.dirname(plist), exist_ok=True)
    with open(plist, 'w', encoding='utf-8') as f:
        f.write(body)
    uid = str(os.getuid())
    subprocess.call(['launchctl', 'bootout', 'gui/' + uid, plist], stderr=subprocess.DEVNULL)
    subprocess.check_call(['launchctl', 'bootstrap', 'gui/' + uid, plist])
    print('装好了：每 %d 分钟自动同步一次（Anki 没开的时候什么都不做）。日志在 %s' % (minutes, os.path.join(HOME, 'sync.log')))


def uninstall():
    plist = os.path.expanduser('~/Library/LaunchAgents/%s.plist' % LABEL)
    subprocess.call(['launchctl', 'bootout', 'gui/' + str(os.getuid()), plist], stderr=subprocess.DEVNULL)
    if os.path.exists(plist):
        os.remove(plist)
    print('已去掉自动同步')


# ---------------------------------------------------------------- 同步一次（命令行、自动同步、同步界面都走这里）

HISTORY = 'history.jsonl'


def add_history(entry):
    # 每同步一次（或者预览一次）在 HOME/history.jsonl 末尾加一行，同步界面的"同步记录"读它；超过 3000 行时只留最后 2000 行
    # 例：{"time": "2026-12-05 20:15:00", "stamp": "20261205-201500", "dry": false, "source": "自动",
    #      "result": "ok", "counts": {"Obsidian → Anki 改": 1}, "report": "…/backups/20261205-201500/同步记录.json", "message": ""}
    path = os.path.join(HOME, HISTORY)
    os.makedirs(HOME, exist_ok=True)
    with open(path, 'a', encoding='utf-8') as f:
        f.write(json.dumps(entry, ensure_ascii=False) + '\n')
    try:
        with open(path, encoding='utf-8') as f:
            lines = f.readlines()
        if len(lines) > 3000:
            with open(path, 'w', encoding='utf-8') as f:
                f.writelines(lines[-2000:])
    except OSError:
        pass


def run_once(cfg, dry=False, source='命令行', quiet=False):
    # 按配置 cfg 同步一次（dry 为真 → 只预览，两边都不改），记一行同步记录；返回那一行（dict）
    #   同一时间只许一个同步在跑：另一个正在跑（例如自动同步刚好开始）→ result 是 'busy'，什么都不做
    #   result：'ok' 同步完；'anki' 连不上 Anki；'busy' 有别的同步在跑；'error' 出错（message 里写原因）
    import fcntl
    now = datetime.datetime.now()
    entry = {'time': now.strftime('%Y-%m-%d %H:%M:%S'), 'stamp': now.strftime('%Y%m%d-%H%M%S'), 'dry': dry, 'source': source,
             'result': 'ok', 'counts': {}, 'report': None, 'message': ''}
    os.makedirs(HOME, exist_ok=True)
    lock = open(os.path.join(HOME, 'sync.lock'), 'w')
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        lock.close()
        entry['result'] = 'busy'
        # 界面、命令行点的才记（自动同步碰上了就算了，下次再跑）
        if source != '自动':
            add_history(entry)
        return entry
    try:
        if not cfg.get('folder') or not os.path.isdir(cfg['folder']):
            entry['result'], entry['message'] = 'error', '找不到文件夹 %s' % cfg.get('folder')
            log(entry['message'])
        else:
            s = Sync(cfg['folder'], Anki(cfg.get('anki') or 'http://127.0.0.1:8765'), dry=dry)
            entry['stamp'] = s.stamp
            try:
                count = s.run()
                entry['counts'] = dict(count)
                rp = getattr(s, 'report_path', None)
                if rp:
                    entry['report'] = rp[:-3] + '.json'
                    log('逐张清单：%s' % rp)
                if count or not quiet:
                    log(('（只看不改）' if dry else '') + ('同步完：' + '，'.join('%s %d 张' % kv for kv in count.items()) if count else '同步完：两边一样，没有要改的'))
            except AnkiDown:
                entry['result'], entry['message'] = 'anki', '连不上 Anki：先打开 Anki，并确认装了 AnkiConnect 插件（代码 2055492159）'
            except PermissionError as e:
                # macOS 不让后台程序读"文稿""桌面""下载"和 iCloud 云盘里的文件，除非给了"完全磁盘访问权限"
                entry['result'] = 'error'
                entry['message'] = '读不了 %s（%s）：在"系统设置 → 隐私与安全性 → 完全磁盘访问权限"里加上 %s' % (cfg['folder'], e, sys.executable)
                log(entry['message'])
            except Exception as e:  # noqa: BLE001
                entry['result'], entry['message'] = 'error', '%s: %s' % (type(e).__name__, e)
                log('同步出错：' + entry['message'])
        # 自动同步每几分钟一次，Anki 没开时不记（不然记录里全是"连不上"）
        if not (source == '自动' and entry['result'] == 'anki'):
            add_history(entry)
        return entry
    finally:
        fcntl.flock(lock, fcntl.LOCK_UN)
        lock.close()


def auto_status():
    # 自动同步装了没有、每几分钟一次：读 launchd 任务文件；返回 {"installed": 真/假, "minutes": 分钟数或 None}
    plist = os.path.expanduser('~/Library/LaunchAgents/%s.plist' % LABEL)
    if not os.path.exists(plist):
        return {'installed': False, 'minutes': None}
    try:
        with open(plist, encoding='utf-8') as f:
            m = re.search(r'<key>StartInterval</key><integer>(\d+)</integer>', f.read())
        return {'installed': True, 'minutes': int(m.group(1)) // 60 if m else None}
    except OSError:
        return {'installed': True, 'minutes': None}


def main():
    ap = argparse.ArgumentParser(description='Obsidian ↔ Anki 双向同步（#### 卡片）')
    ap.add_argument('--folder', help='Obsidian 里要同步的文件夹（第一次要给，之后记在配置里）')
    ap.add_argument('--anki', help='AnkiConnect 地址，默认 http://127.0.0.1:8765')
    ap.add_argument('--dry-run', action='store_true', help='只打印要做的事，两边都不改')
    ap.add_argument('--install', type=int, metavar='分钟', help='装成每隔几分钟自动同步一次')
    ap.add_argument('--uninstall', action='store_true', help='去掉自动同步')
    ap.add_argument('--quiet', action='store_true', help='Anki 没开时不打印（自动同步用）')
    args = ap.parse_args()
    cfg = load_config()
    if args.folder:
        cfg['folder'] = os.path.abspath(os.path.expanduser(args.folder))
    if args.anki:
        cfg['anki'] = args.anki
    if args.folder or args.anki:
        save_config(cfg)
    if args.uninstall:
        uninstall()
        return 0
    if not cfg.get('folder'):
        print('还没指定文件夹：python3 anki_obsidian_sync.py --folder "笔记库里的 Anki 同步文件夹"')
        return 2
    if args.install:
        install(args.install)
        return 0
    # 自动同步（launchd）运行时带 --quiet
    e = run_once(cfg, dry=args.dry_run, source='自动' if args.quiet else '命令行', quiet=args.quiet)
    if e['result'] == 'anki' and not args.quiet:
        print(e['message'])
    if e['result'] == 'busy' and not args.quiet:
        print('有别的同步正在跑（例如自动同步），这次先不跑')
    return 0 if e['result'] == 'ok' else 1


if __name__ == '__main__':
    sys.exit(main())
