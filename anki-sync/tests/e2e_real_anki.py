# 对着真的 Anki（装了 AnkiConnect、开着的）跑一遍各种情况
# 运行：python3 tests/e2e_real_anki.py [AnkiConnect 地址，默认 http://127.0.0.1:8765]
# 会在 Anki 里建一个"同步测试-时间戳"牌组，测完删掉
import os
import shutil
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
import anki_obsidian_sync as aos  # noqa: E402

URL = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8765'
A = aos.Anki(URL)
TOP = '同步测试-%d' % int(time.time())
DECK = TOP + '::Linux00 文件系统'
REL = 'Linux00 文件系统.md'
MODEL = '问答题' if '问答题' in A('modelNames') else 'Basic'
F = A('modelFieldNames', modelName=MODEL)

tmp = tempfile.mkdtemp()
vault = os.path.join(tmp, 'vault')
folder = os.path.join(vault, 'Anki同步')
os.makedirs(os.path.join(vault, '.obsidian'))
os.makedirs(folder)
aos.HOME = os.path.join(tmp, 'home')


def add(deck, q, a):
    A('createDeck', deck=deck)
    return A('addNote', note={'deckName': deck, 'modelName': MODEL, 'fields': {F[0]: q, F[1]: a}, 'options': {'allowDuplicate': True}})


def back(nid):
    return A('notesInfo', notes=[nid])[0]['fields'][F[1]]['value']


def write(text, bump=2):
    p = os.path.join(folder, REL)
    with open(p, 'w', encoding='utf-8') as f:
        f.write(text)
    t = time.time() + bump
    os.utime(p, (t, t))


def read(rel=REL):
    with open(os.path.join(folder, rel), encoding='utf-8') as f:
        return f.read()


def sync():
    return dict(aos.Sync(folder, A).run())


def check(cond, msg):
    if not cond:
        raise AssertionError(msg)
    print('  ✓', msg if isinstance(msg, str) else '')


try:
    print('Anki 版本信息：AnkiConnect', A('version'), '，笔记类型', MODEL, F)
    a = add(DECK, 'ls 列出什么？', '当前目录里的文件')
    b = add(DECK, '公式 \\(x^2\\) 怎么读？', '<div>x 的平方</div>')
    c = add(TOP + '::Linux00 文件系统', 'Anki 里新加的', '答案 C')
    with open(os.path.join(vault, 'pic.png'), 'wb') as f:
        f.write(b'\x89PNG\r\n\x1a\nfake')
    write('# Linux00\n\n#### ls 列出什么？\n当前目录里的文件\n<!--ID:%d-->\n\n#### 公式 $x^2$ 怎么读？\nx 的平方\n<!--ID:%d-->\n\n'
          '#### 新卡片\n新答案 ![[pic.png]]\n' % (a, b))

    print('1. 第一次同步')
    cnt = sync()
    check(cnt == {'Obsidian → Anki 新增': 1, 'Anki → Obsidian 新增': 1}, '新卡片加到 Anki、Anki 新笔记写进 Obsidian：%s' % cnt)
    new = [n for n in A('findNotes', query='"deck:%s"' % TOP) if n not in (a, b, c)][0]
    check(back(new) == '新答案 <img src="pic.png">', 'Anki 里新卡片的答案对')
    check(A('getMediaFilesNames', pattern='pic.png') == ['pic.png'], '图片传到了 Anki')
    check('#### 新卡片\n新答案 ![[pic.png]]\n<!--ID:%d-->' % new in read(), 'ID 写回了 Obsidian')
    check('#### Anki 里新加的\n答案 C\n<!--ID:%d-->' % c in read(), 'Anki 新笔记写进了同一个文件')
    check(sync() == {}, '马上再同步一次：没有变化')

    print('2. Obsidian 改 → Anki')
    write(read().replace('当前目录里的文件', '当前目录里的文件，`ls -a` 含隐藏文件'))
    check(sync() == {'Obsidian → Anki 改': 1}, '推到 Anki')
    check(back(a) == '当前目录里的文件，<code>ls -a</code> 含隐藏文件', 'Anki 里改好了')
    check(sync() == {}, '再同步没有变化')

    print('3. Anki 改 → Obsidian')
    time.sleep(1.1)
    A('updateNoteFields', note={'id': b, 'fields': {F[1]: 'x 的平方<br><b>读作</b> x squared'}})
    before = read()
    check(sync() == {'Anki → Obsidian 改': 1}, '拉回 Obsidian')
    check('#### 公式 $x^2$ 怎么读？\nx 的平方\n**读作** x squared\n<!--ID:%d-->' % b in read(), 'Obsidian 里改好了')
    check(read().replace('x 的平方\n**读作** x squared', 'x 的平方') == before, '文件别的地方没动')
    check(sync() == {}, '再同步没有变化')

    print('4. 两边都改，Anki 更新 → Anki 为准')
    write(read().replace('答案 C', 'Obsidian 改的 C'), bump=-100)
    time.sleep(1.1)
    A('updateNoteFields', note={'id': c, 'fields': {F[1]: 'Anki 改的 C'}})
    cnt = sync()
    check(cnt == {'两边都改了，按时间': 1, 'Anki → Obsidian 改': 1}, 'Anki 为准：%s' % cnt)
    check('Anki 改的 C' in read() and 'Obsidian 改的 C' not in read(), 'Obsidian 里是 Anki 的版本')

    print('5. 两边都改，Obsidian 更新 → Obsidian 为准')
    A('updateNoteFields', note={'id': c, 'fields': {F[1]: 'Anki 又改'}})
    write(read().replace('Anki 改的 C', 'Obsidian 最新'), bump=100)
    cnt = sync()
    check(cnt == {'两边都改了，按时间': 1, 'Obsidian → Anki 改': 1}, 'Obsidian 为准：%s' % cnt)
    check(back(c) == 'Obsidian 最新', 'Anki 里是 Obsidian 的版本')

    print('6. Anki 里删 → Obsidian 挪进回收站')
    A('deleteNotes', notes=[b])
    check(sync() == {'Anki 删了 → 挪进回收站': 1}, '挪进回收站')
    check('ID:%d' % b not in read() and 'ID:%d' % b in read(aos.TRASH), '卡片从文件挪到了 _回收站.md')

    print('7. Obsidian 里删 → Anki 也删')
    t = read()
    s = t.index('#### ls 列出什么？')
    e = t.index('-->', s) + 4
    write(t[:s] + t[e:].lstrip('\n'))
    check(sync() == {'Obsidian 删了 → Anki 也删': 1}, 'Anki 删掉')
    check(A('notesInfo', notes=[a]) == [{}], 'Anki 里查不到这条笔记了')

    print('8. Anki 加带图片的笔记到新子牌组 → 新文件、图片取回')
    A('storeMediaFile', filename='anki-pic.jpg', data='SlBHREFUQQ==')
    d = add(TOP + '::新子牌组', '新图', '<img src="anki-pic.jpg">')
    check(sync() == {'Anki → Obsidian 新增': 1}, '写进 Obsidian')
    check('#### 新图\n![[anki-pic.jpg]]\n<!--ID:%d-->' % d in read('%s/新子牌组.md' % TOP), '新文件 %s/新子牌组.md' % TOP)
    with open(os.path.join(vault, 'anki-pic.jpg'), 'rb') as f:
        check(f.read() == b'JPGDATA', '图片存进了笔记库')
    check(sync() == {}, '最后再同步：没有变化')
    print('全部通过')
finally:
    for n in A('findNotes', query='"deck:%s"' % TOP):
        A('deleteNotes', notes=[n])
    A('deleteDecks', decks=[TOP], cardsToo=True)
    shutil.rmtree(tmp)
