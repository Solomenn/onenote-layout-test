# 同步规则测试：每个测试建一个临时笔记库 + 一个假 Anki，跑同步，核对两边
# 运行：python3 tests/test_sync.py
import os
import shutil
import subprocess
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
sys.path.insert(0, HERE)
import anki_obsidian_sync as aos  # noqa: E402
from fake_anki import FakeAnki  # noqa: E402

DECK = '2026选修-linux::Linux00 文件系统'
REL = '2026选修-linux/Linux00 文件系统/Linux00 文件系统.md'


class Env:
    def __init__(self):
        self.tmp = tempfile.mkdtemp()
        self.vault = os.path.join(self.tmp, 'vault')
        self.folder = os.path.join(self.vault, 'Anki同步')
        os.makedirs(os.path.join(self.vault, '.obsidian'))
        os.makedirs(self.folder)
        aos.HOME = os.path.join(self.tmp, 'home')
        self.fa = FakeAnki().start()

    def write(self, rel, text, mtime=None):
        p = os.path.join(self.folder, rel)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, 'w', encoding='utf-8') as f:
            f.write(text)
        if mtime:
            os.utime(p, (mtime, mtime))

    def read(self, rel):
        with open(os.path.join(self.folder, rel), encoding='utf-8') as f:
            return f.read()

    def sync(self, dry=False):
        return dict(aos.Sync(self.folder, aos.Anki(self.fa.url), dry=dry).run())

    def close(self):
        self.fa.stop()
        shutil.rmtree(self.tmp)


def check(cond, msg):
    if not cond:
        raise AssertionError(msg)


def basic_env():
    # 两边已经对上的两张卡片 + 文件里一张没 ID 的新卡片 + Anki 里一张 Obsidian 没有的新笔记
    e = Env()
    a = e.fa.add(DECK, 'ls 列出什么？', '当前目录里的文件')
    b = e.fa.add(DECK, '公式 \\(x^2\\) 怎么读？', 'x 的平方<br>![](不是图)')
    c = e.fa.add(DECK, 'Anki 里新加的', '答案 C')
    e.write(REL, '# Linux00\n\n### 小节\n\n#### ls 列出什么？\n当前目录里的文件\n<!--ID:%d-->\n\n'
                 '#### 公式 $x^2$ 怎么读？\nx 的平方\n![](不是图)\n<!--ID:%d-->\n\n#### 新卡片\n新答案\n\n## 结尾\n' % (a, b))
    return e, a, b, c


def test_first_sync_and_idempotent():
    e, a, b, c = basic_env()
    try:
        cnt = e.sync()
        check(cnt.get('Obsidian → Anki 新增') == 1, cnt)
        check(cnt.get('Anki → Obsidian 新增') == 1, cnt)
        check('Obsidian → Anki 改' not in cnt and 'Anki → Obsidian 改' not in cnt, cnt)
        t = e.read(REL)
        new = [i for i, n in e.fa.notes.items() if n['fields']['正面'] == '新卡片'][0]
        check(e.fa.notes[new]['deck'] == DECK, '新卡片放进了同一个牌组')
        check('#### 新卡片\n新答案\n<!--ID:%d-->\n\n## 结尾' % new in t, t)
        check('#### Anki 里新加的\n答案 C\n<!--ID:%d-->' % c in t, t)
        check(t.startswith('# Linux00\n\n### 小节\n\n#### ls 列出什么？\n当前目录里的文件\n<!--ID:%d-->' % a), t)
        cnt2 = e.sync()
        check(cnt2 == {}, '第二次同步应该什么都不改：%s' % cnt2)
        check(e.read(REL) == t, '第二次同步文件不变')
    finally:
        e.close()


def test_edit_each_side_and_conflict():
    e, a, b, c = basic_env()
    try:
        e.sync()
        # Obsidian 改了 → 写到 Anki
        t = e.read(REL).replace('当前目录里的文件', '当前目录里的文件和文件夹，`-a` 含隐藏文件')
        e.write(REL, t, time.time() + 5)
        cnt = e.sync()
        check(cnt == {'Obsidian → Anki 改': 1}, cnt)
        check(e.fa.notes[a]['fields']['背面'] == '当前目录里的文件和文件夹，<code>-a</code> 含隐藏文件', e.fa.notes[a])
        # Anki 改了 → 写回 Obsidian，文件别的地方不动
        before = e.read(REL)
        e.fa.edit(b, a='<div>x 的平方</div><div><b>读作</b> x squared &amp; \\(x\\cdot x\\)</div>')
        cnt = e.sync()
        check(cnt == {'Anki → Obsidian 改': 1}, cnt)
        after = e.read(REL)
        check('#### 公式 $x^2$ 怎么读？\nx 的平方\n**读作** x squared & $x\\cdot x$\n<!--ID:%d-->' % b in after, after)
        check(after.replace('x 的平方\n**读作** x squared & $x\\cdot x$', 'x 的平方\n![](不是图)') == before, '只改了这一张卡片')
        check(e.sync() == {}, '改完再同步不该有变化')
        # 两边都改：Obsidian 文件更新 → Obsidian 为准
        e.fa.edit(a, a='Anki 版', mod=int(time.time()) - 100)
        e.write(REL, e.read(REL).replace('当前目录里的文件和文件夹', 'Obsidian 版'), time.time() + 10)
        cnt = e.sync()
        check(cnt.get('两边都改了，按时间') == 1 and cnt.get('Obsidian → Anki 改') == 1, cnt)
        check('Obsidian 版' in e.fa.notes[a]['fields']['背面'], e.fa.notes[a])
        # 两边都改：Anki 更新 → Anki 为准
        e.write(REL, e.read(REL).replace('Obsidian 版', 'Obsidian 旧'), time.time() - 1000)
        e.fa.edit(a, a='Anki 新', mod=int(time.time()) + 100)
        cnt = e.sync()
        check(cnt.get('两边都改了，按时间') == 1 and cnt.get('Anki → Obsidian 改') == 1, cnt)
        check('#### ls 列出什么？\nAnki 新\n' in e.read(REL), e.read(REL))
    finally:
        e.close()


def test_deletes():
    e, a, b, c = basic_env()
    try:
        e.sync()
        # Obsidian 删了 a → Anki 也删
        t = e.read(REL)
        e.write(REL, t.replace('#### ls 列出什么？\n当前目录里的文件\n<!--ID:%d-->\n\n' % a, ''), time.time() + 5)
        cnt = e.sync()
        check(cnt == {'Obsidian 删了 → Anki 也删': 1}, cnt)
        check(a not in e.fa.notes, 'Anki 里 a 删掉了')
        # Anki 删了 b → Obsidian 里挪进回收站
        del e.fa.notes[b]
        cnt = e.sync()
        check(cnt == {'Anki 删了 → 挪进回收站': 1}, cnt)
        check('ID:%d' % b not in e.read(REL), e.read(REL))
        trash = e.read(aos.TRASH)
        check('<!-- 删除于 ' in trash and '原文件=%s -->\n#### 公式 $x^2$ 怎么读？\nx 的平方\n![](不是图)\n<!--ID:%d-->' % (REL, b) in trash, trash)
        check(e.sync() == {}, '回收站里的卡片不再同步：%s' % e.sync())
    finally:
        e.close()


def test_delete_vs_edit():
    e, a, b, c = basic_env()
    try:
        e.sync()
        # Obsidian 删了 a、Anki 改了 a → 补回 Obsidian
        t = e.read(REL)
        e.write(REL, t.replace('#### ls 列出什么？\n当前目录里的文件\n<!--ID:%d-->\n\n' % a, ''), time.time() + 5)
        e.fa.edit(a, a='Anki 改过')
        cnt = e.sync()
        check(cnt == {'Anki → Obsidian 补回': 1}, cnt)
        check(e.read(REL).endswith('#### ls 列出什么？\nAnki 改过\n<!--ID:%d-->\n' % a), e.read(REL))
        # Anki 删了 b、Obsidian 改了 b → 重新加到 Anki，ID 换成新的
        del e.fa.notes[b]
        e.write(REL, e.read(REL).replace('x 的平方\n', 'x 的平方（改）\n'), time.time() + 20)
        cnt = e.sync()
        check(cnt == {'Obsidian → Anki 新增': 1}, cnt)
        t = e.read(REL)
        check('ID:%d' % b not in t and 'x 的平方（改）' in t, t)
        nb = [i for i, n in e.fa.notes.items() if 'x 的平方（改）' in n['fields']['背面']]
        check(len(nb) == 1 and 'ID:%d' % nb[0] in t, t)
        check(e.sync() == {}, '之后不再有变化')
    finally:
        e.close()


def test_images_and_new_deck():
    e = Env()
    try:
        with open(os.path.join(e.vault, 'pic.png'), 'wb') as f:
            f.write(b'PNGDATA')
        e.write('图.md', '#### 看图\n![[pic.png]]\n![[pic.png|300]]\n')
        e.fa.media['anki.jpg'] = b'JPGDATA'
        a = e.fa.add('图', '旧', '旧')
        e.write('图.md', e.read('图.md') + '\n#### 旧\n旧\n<!--ID:%d-->\n' % a)
        e.sync()
        n = [n for n in e.fa.notes.values() if n['fields']['正面'] == '看图'][0]
        check(n['fields']['背面'] == '<img src="pic.png"><br><img src="pic.png" width="300">', n)
        check(e.fa.media.get('pic.png') == b'PNGDATA', 'Anki 收到了图片')
        # Anki 里加一张带图的新笔记、放在新的子牌组 → 写进新文件，图片取回笔记库
        e.fa.add('图::新子牌组', '新图', '<img src="anki.jpg">')
        cnt = e.sync()
        check(cnt.get('Anki → Obsidian 新增') == 1, cnt)
        check('#### 新图\n![[anki.jpg]]\n' in e.read('图/新子牌组.md'), e.read('图/新子牌组.md'))
        with open(os.path.join(e.vault, 'anki.jpg'), 'rb') as f:
            check(f.read() == b'JPGDATA', '图片存到了笔记库根目录')
        check(e.sync() == {}, '之后不再有变化')
    finally:
        e.close()


def test_baseline_format_only_difference():
    # 第一次同步：Anki 里的格式和本程序转出来的不一样（Anki 编辑器包了 <div>），但文字一样 → 两边都不改
    e = Env()
    try:
        a = e.fa.add(DECK, '问题', '<div>第一行</div><div>第二行 \\(x\\)</div>', mod=int(time.time()) + 999)
        e.write(REL, '#### 问题\n第一行\n第二行 $x$\n<!--ID:%d-->\n' % a)
        t = e.read(REL)
        before = dict(e.fa.notes[a]['fields'])
        cnt = e.sync()
        check(cnt == {}, cnt)
        check(e.read(REL) == t and e.fa.notes[a]['fields'] == before, '两边都没改')
        check(e.sync() == {}, '第二次也没变化')
    finally:
        e.close()


def test_code_and_heading_safety():
    e, a, b, c = basic_env()
    try:
        e.sync()
        e.fa.edit(a, a='<pre><code class="language-bash"># 注释\nls -a &lt;dir&gt;</code></pre>说明<br>## 不是标题')
        e.sync()
        t = e.read(REL)
        check('#### ls 列出什么？\n```bash\n# 注释\nls -a <dir>\n```\n说明\n\\## 不是标题\n<!--ID:%d-->' % a in t, t)
        check(e.sync() == {}, '之后不再有变化')
        cards = aos.parse_cards(REL, t)
        check(len([x for x in cards if x.nid]) == 4, '卡片数没被代码注释打乱')
    finally:
        e.close()


def test_dry_run_changes_nothing():
    e, a, b, c = basic_env()
    try:
        t = e.read(REL)
        before = {k: dict(v['fields']) for k, v in e.fa.notes.items()}
        cnt = e.sync(dry=True)
        check(cnt.get('Obsidian → Anki 新增') == 1, cnt)
        check(e.read(REL) == t, '文件没改')
        check({k: dict(v['fields']) for k, v in e.fa.notes.items()} == before, 'Anki 没改')
        check(not os.path.exists(os.path.join(aos.HOME, 'backups')), '没有备份')
    finally:
        e.close()


def test_backups():
    e, a, b, c = basic_env()
    try:
        t = e.read(REL)
        e.sync()
        bdir = os.path.join(aos.HOME, 'backups')
        stamp = os.listdir(bdir)[0]
        with open(os.path.join(bdir, stamp, 'obsidian', REL), encoding='utf-8') as f:
            check(f.read() == t, '改文件前备份了原文件')
    finally:
        e.close()


def test_two_syncs_in_same_second_keep_own_backups():
    # 同一秒里先后同步两次（例：命令行刚同步完，launchd 的自动同步马上又跑了一次）
    # 第二次要有自己的备份文件夹（时间后面加 -2），里面是第二次改文件之前的原文；
    # 同步界面的记录里，第二次排在第一次前面，各自点开是各自的清单
    import datetime
    import importlib
    real = aos.datetime

    class Frozen(datetime.datetime):
        @classmethod
        def now(cls, tz=None):
            return cls(2026, 12, 7, 3, 42, 12)

    e, a, b, c = basic_env()
    aos.datetime = type('M', (), {'datetime': Frozen})
    try:
        cfg = {'folder': e.folder, 'anki': e.fa.url}
        r1 = aos.run_once(cfg)
        # 第二次：Anki 里改了一张 → 同步要改 Obsidian 文件，改之前先备份
        before2 = e.read(REL)
        e.fa.edit(a, a='当前目录里的文件（Anki 第二次改）')
        r2 = aos.run_once(cfg)
        check('Anki 第二次改' in e.read(REL), '第二次同步把 Anki 的改动写回了 Obsidian')
        check(r1['stamp'] == '20261207-034212' and r2['stamp'] == '20261207-034212-2', (r1['stamp'], r2['stamp']))
        bdir = os.path.join(aos.HOME, 'backups')
        check(sorted(os.listdir(bdir)) == ['20261207-034212', '20261207-034212-2'], os.listdir(bdir))
        with open(os.path.join(bdir, '20261207-034212-2', 'obsidian', REL), encoding='utf-8') as f:
            check(f.read() == before2, '第二次同步的备份是第二次改之前的原文')
        with open(os.path.join(bdir, '20261207-034212', '同步记录.md'), encoding='utf-8') as f:
            check('Obsidian → Anki 新增' in f.read(), '第一次的同步记录没被第二次盖掉')
        ui = importlib.import_module('同步界面')
        hist = ui.read_history()
        check([h['stamp'] for h in hist[:2]] == ['20261207-034212-2', '20261207-034212'], [h['stamp'] for h in hist])
    finally:
        aos.datetime = real
        e.close()


def test_old_program_copy_in_vault_not_scanned():
    # 程序搬出笔记库以后，笔记库里还留着旧的一份（Anki同步/Anki同步软件/，里面有 anki_obsidian_sync.py 和带 #### 的 README）
    # → 这个文件夹整个不看，里面的 md 不会被当成卡片推到 Anki
    e = Env()
    try:
        e.write('Anki同步软件/anki_obsidian_sync.py', '# 旧程序\n')
        e.write('Anki同步软件/README.md', '#### 旧说明里的问题\n旧说明里的答案\n')
        e.write('牌组/牌组.md', '#### 真的问题\n真的答案\n')
        cnt = e.sync()
        check(cnt.get('Obsidian → Anki 新增') == 1, cnt)
        check(all(n['fields']['正面'] != '旧说明里的问题' for n in e.fa.notes.values()), '旧程序文件夹里的 md 不该推到 Anki')
    finally:
        e.close()


def git(e, *args, when=None):
    env = dict(os.environ, GIT_AUTHOR_NAME='t', GIT_AUTHOR_EMAIL='t@t', GIT_COMMITTER_NAME='t', GIT_COMMITTER_EMAIL='t@t')
    if when:
        env['GIT_AUTHOR_DATE'] = env['GIT_COMMITTER_DATE'] = '@%d +0000' % when
    subprocess.check_call(['git', '-C', e.folder] + list(args), env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def test_first_sync_uses_git_commit_time():
    # 文件刚克隆下来（修改时间是现在），按 git 提交时间比：提交得早的 Anki 为准，提交得晚的 Obsidian 为准
    e = Env()
    try:
        now = int(time.time())
        a = e.fa.add('甲', '问 A', 'Anki 版 A', mod=now - 1000)
        b = e.fa.add('乙', '问 B', 'Anki 版 B', mod=now - 1000)
        c = e.fa.add('丙', '问 C', 'Anki 版 C', mod=now - 1000)
        git(e, 'init', '-q')
        e.write('甲.md', '#### 问 A\nObsidian 版 A\n<!--ID:%d-->\n' % a)
        git(e, 'add', '甲.md')
        git(e, 'commit', '-qm', 'old', when=now - 5000)
        e.write('乙.md', '#### 问 B\nObsidian 版 B\n<!--ID:%d-->\n' % b)
        git(e, 'add', '乙.md')
        git(e, 'commit', '-qm', 'new', when=now - 10)
        e.write('丙.md', '#### 问 C\nObsidian 版 C\n<!--ID:%d-->\n' % c)   # 没提交
        for rel in ('甲.md', '乙.md'):
            os.utime(os.path.join(e.folder, rel), (now, now))        # 克隆：修改时间都是现在
        os.utime(os.path.join(e.folder, '丙.md'), (now - 3000, now - 3000))
        cnt = e.sync()
        check('Anki 版 A' in e.read('甲.md'), '甲：git 提交比 Anki 早 → Anki 为准')
        check(e.fa.notes[b]['fields']['背面'] == 'Obsidian 版 B', '乙：git 提交比 Anki 晚 → Obsidian 为准')
        check('Anki 版 C' in e.read('丙.md'), '丙：没提交过、比 Anki 旧 → Anki 为准')
        check(cnt == {'第一次同步时两边不一样': 3, 'Anki → Obsidian 改': 2, 'Obsidian → Anki 改': 1}, cnt)
        check(e.sync() == {}, '第二次没变化')
    finally:
        e.close()


def test_first_sync_not_in_git_anki_wins():
    e = Env()
    try:
        a = e.fa.add('甲', '问 A', 'Anki 版', mod=int(time.time()) - 99999)
        e.write('甲.md', '#### 问 A\nObsidian 版\n<!--ID:%d-->\n' % a, mtime=time.time())
        e.sync()
        check('Anki 版' in e.read('甲.md'), '不在 git 里：文件修改时间再新也按 Anki 为准')
    finally:
        e.close()


def test_cloze_untouched():
    e = Env()
    try:
        cz = e.fa.add(DECK, '{{c1::ls}} 列出文件', '', model='Enhanced Cloze 2.1 v2')
        cz2 = e.fa.add(DECK, '{{c1::cd}} 切换目录', '', model='Enhanced Cloze 2.1 v2')
        a = e.fa.add(DECK, '问', '答')
        e.write(REL, '#### ls 列出文件\n（标记丢了）\n<!--ID:%d-->\n\n#### 问\n答\n<!--ID:%d-->\n' % (cz, a))
        before = {k: dict(v['fields']) for k, v in e.fa.notes.items()}
        t = e.read(REL)
        cnt = e.sync()
        check(cnt == {'跳过：填空等其它笔记类型': 1}, cnt)
        check({k: dict(v['fields']) for k, v in e.fa.notes.items()} == before and e.read(REL) == t, '填空卡两边都没动、Anki 里另一张填空卡也没写进 Obsidian')
        e.write(REL, '#### 问\n答\n<!--ID:%d-->\n' % a, time.time() + 5)
        e.sync()
        check(cz in e.fa.notes and cz2 in e.fa.notes, 'Obsidian 里删了填空卡，Anki 里也不删')
    finally:
        e.close()


def test_first_sync_missing_in_anki_goes_to_trash():
    e = Env()
    try:
        a = e.fa.add(DECK, '还在的', '答')
        e.write(REL, '#### 还在的\n答\n<!--ID:%d-->\n\n#### Anki 里删过的\n答\n<!--ID:1700000000000-->\n' % a)
        cnt = e.sync()
        check(cnt == {'Anki 删了 → 挪进回收站': 1}, cnt)
        check(len(e.fa.notes) == 1, '没有加回 Anki')
        check('ID:1700000000000' in e.read(aos.TRASH) and 'ID:1700000000000' not in e.read(REL), '挪进了回收站')
    finally:
        e.close()


def test_missing_image_not_pushed():
    e = Env()
    try:
        e.write('图.md', '#### 缺图\n![[Pastedimage20260811115501.png]]\n\n#### 空图\n![[]]\n')
        cnt = e.sync()
        check(cnt == {'缺图片，这次没推': 2}, cnt)
        check(not e.fa.notes and 'ID:' not in e.read('图.md'), '两张都没推，也没写 ID')
        with open(os.path.join(e.vault, 'Pastedimage20260811115501.png'), 'wb') as f:
            f.write(b'X')
        cnt = e.sync()
        check(cnt == {'缺图片，这次没推': 1, 'Obsidian → Anki 新增': 1}, '图片补上以后推过去了：%s' % cnt)
    finally:
        e.close()


def test_dry_run_report():
    e, a, b, c = basic_env()
    try:
        s = aos.Sync(e.folder, aos.Anki(e.fa.url), dry=True)
        s.run()
        with open(s.report_path, encoding='utf-8') as f:
            r = f.read()
        check('| Obsidian → Anki 新增 | %s | 新卡片 | 新卡片；牌组 %s |' % (REL, DECK) in r, r)
        check('| Anki → Obsidian 新增 | %s | Anki 里新加的 | 牌组 %s |' % (REL, DECK) in r, r)
    finally:
        e.close()


def test_two_id_lines_keep_card():
    # prompt汇总.md 的真实写法：一张卡片后面连着两个 ID，前一个 Anki 里已经没有、后一个有；
    # 1.1.1.4 那张两个 ID 中间还夹着一段重复的答案；Anki 里新笔记的答案末尾夹着转义的旧 ID 文字
    e = Env()
    try:
        src = os.path.join(os.path.dirname(HERE), '..', 'prompt汇总.md')
        lines = open(src, encoding='utf-8').read().split('\n') if os.path.exists(src) else None
        A1 = '把我当做数学初学者，只有高中数学的知识储备，请帮我详细梳理题目和答案步骤。'
        A4 = '你是一位大学老师。现在我会告诉你期末考的答案：请你帮我尽可能简化我的答案。'
        n1 = e.fa.add('prompt', '1.1.1.1 题目和答案理解', A1 + '<br>&lt;!--ID: 1767671326541--&gt;')
        n4 = e.fa.add('prompt', '1.1.1.4 答案简化', A4 + '<br>&lt;!--ID: 1767671326544--&gt;')
        ok = e.fa.add('prompt', '正常卡片', '答')
        text = ('# 1 ==学习某个领域知识==\n\n#### 1.1.1.1 题目和答案理解\n%s\n<!--ID: 1767671326541-->\n<!--ID:%d-->\n\n\n'
                '#### 1.1.1.4 答案简化\n%s\n<!--ID: 1767671326544-->\n\n%s\n<!--ID:%d-->\n\n\n'
                '#### 正常卡片\n答\n<!--ID:%d-->\n' % (A1, n1, A4, A4, n4, ok))
        e.write('prompt汇总.md', text)
        cnt = e.sync()
        check('Anki 删了 → 挪进回收站' not in cnt, '没有卡片进回收站：%s' % cnt)
        check(cnt.get('清掉 Anki 字段里夹着的 ID 文字') == 2, cnt)
        check(cnt.get('去掉多余的 ID 行') == 2, cnt)
        t = e.read('prompt汇总.md')
        check(t == ('# 1 ==学习某个领域知识==\n\n#### 1.1.1.1 题目和答案理解\n%s\n<!--ID:%d-->\n\n\n'
                    '#### 1.1.1.4 答案简化\n%s\n<!--ID:%d-->\n\n\n#### 正常卡片\n答\n<!--ID:%d-->\n' % (A1, n1, A4, n4, ok)), t)
        check(e.fa.notes[n1]['fields']['背面'] == A1 and e.fa.notes[n4]['fields']['背面'] == A4, 'Anki 答案里的旧 ID 文字清掉了')
        check(not os.path.exists(os.path.join(e.folder, aos.TRASH)), '没有生成回收站')
        check(e.sync() == {}, '第二次没变化')
    finally:
        e.close()


def test_orphan_id_after_card_not_stolen():
    # 一张正常卡片后面跟着一个孤零零的 ID 行（另一张卡片的）：卡片用自己的 ID，孤立的那行去掉，不抢别人的笔记
    e = Env()
    try:
        a = e.fa.add('甲', '问 A', '答 A')
        b = e.fa.add('甲', '问 B', '答 B')
        e.write('甲.md', '#### 问 A\n答 A\n<!--ID:%d-->\n\n<!--ID:%d-->\n\n#### 问 B\n答 B\n<!--ID:%d-->\n' % (a, b, b))
        cnt = e.sync()
        t = e.read('甲.md')
        check(t == '#### 问 A\n答 A\n<!--ID:%d-->\n\n#### 问 B\n答 B\n<!--ID:%d-->\n' % (a, b), t)
        check(len(e.fa.notes) == 2 and cnt == {'去掉多余的 ID 行': 1}, cnt)
        check(e.sync() == {}, '第二次没变化')
    finally:
        e.close()


def test_duplicate_id_not_duplicated_in_anki():
    e = Env()
    try:
        a = e.fa.add('甲', '问', '答')
        e.write('甲.md', '#### 问\n答\n<!--ID:%d-->\n\n#### 问（抄了一份）\n答\n<!--ID:%d-->\n' % (a, a))
        cnt = e.sync()
        check(cnt == {'同一个 ID 出现两次，第二张没同步': 1}, cnt)
        check(len(e.fa.notes) == 1, 'Anki 里没多出重复的笔记')
    finally:
        e.close()



def test_angle_tags_escaped():
    # 已经对上的卡片，答案里有没写在代码里的 <think>（Obsidian 里后面的内容会不显示）
    #   → 文件里改成 \\<think>，Anki 里还是 &lt;think&gt;（显示一样），代码里的 `<answer>` 不动
    #   → Anki 里写了 &lt;answer&gt; → 写回文件是 \\<answer>
    e = Env()
    try:
        a = e.fa.add('甲', '模板怎么写？', '以 step.\\n&lt;think&gt; 结尾，例子 <code>&lt;answer&gt;</code>')
        e.write('甲.md', '#### 模板怎么写？\n以 step.\\n<think> 结尾，例子 `<answer>`\n<!--ID:%d-->\n\n结尾一行 <br> 不动\n' % a)
        before = e.fa.notes[a]['fields']['背面']
        cnt = e.sync()
        t = e.read('甲.md')
        check(t == '#### 模板怎么写？\n以 step.\\n\\<think> 结尾，例子 `<answer>`\n<!--ID:%d-->\n\n结尾一行 <br> 不动\n' % a, t)
        check(e.fa.notes[a]['fields']['背面'] == before, e.fa.notes[a])
        check(cnt.get('改写尖括号') == 1, cnt)
        check(e.sync() == {}, '第二次没变化')
        e.fa.edit(a, a='必须写出 &lt;answer&gt; 标签', mod=int(time.time()) + 100)
        e.sync()
        check('#### 模板怎么写？\n必须写出 \\<answer> 标签\n' in e.read('甲.md'), e.read('甲.md'))
        check(e.sync() == {}, '写回以后再同步没变化')
    finally:
        e.close()

def test_new_card_goes_to_leaf_deck_not_parent():
    # 新文件没有已知卡片时，按路径猜出来的牌组往往是有子牌组、自己没卡片的中间层/最顶层
    #   → 新卡片要落进下面具体的叶子牌组，不能放进中间层或最顶层
    e = Env()
    try:
        real = e.fa.add('A::B::C', '已有的卡片', '答案')
        e.write('A/B/C.md', '#### 已有的卡片\n答案\n<!--ID:%d-->\n' % real)
        e.sync()  # 第一次同步，记下牌组范围
        # 文件名和文件夹同名 → 按路径猜到中间层 A::B；顶层文件 A.md → 猜到最顶层 A
        e.write('A/B/B.md', '#### 新卡片在中间层文件夹里\n新答案\n')
        e.write('A.md', '#### 新卡片在顶层文件里\n新答案\n')
        e.sync()
        for q in ('新卡片在中间层文件夹里', '新卡片在顶层文件里'):
            n = [n for n in e.fa.notes.values() if n['fields']['正面'] == q][0]
            check(n['deck'] == 'A::B::C', '%s 应进叶子牌组 A::B::C，实际 %s' % (q, n['deck']))
    finally:
        e.close()


def test_ambiguous_top_deck_uses_biggest_leaf():
    # 最顶层 T 下面有几个叶子牌组、T 自己没卡片 → 新卡片取卡片最多的叶子牌组
    e = Env()
    try:
        x = e.fa.add('T::X', 'X 里的卡', '答案')
        y1 = e.fa.add('T::Y', 'Y 里的卡 1', '答案')
        y2 = e.fa.add('T::Y', 'Y 里的卡 2', '答案')
        e.write('T/X.md', '#### X 里的卡\n答案\n<!--ID:%d-->\n' % x)
        e.write('T/Y.md', '#### Y 里的卡 1\n答案\n<!--ID:%d-->\n\n#### Y 里的卡 2\n答案\n<!--ID:%d-->\n' % (y1, y2))
        e.sync()
        e.write('T.md', '#### 顶层新卡片\n答案\n')
        e.sync()
        n = [n for n in e.fa.notes.values() if n['fields']['正面'] == '顶层新卡片'][0]
        check(n['deck'] == 'T::Y', '顶层有多个叶子时，应进卡片最多的 T::Y，实际 %s' % n['deck'])
    finally:
        e.close()


if __name__ == '__main__':
    names = [n for n in sorted(globals()) if n.startswith('test_')]
    for n in names:
        globals()[n]()
        print('通过', n)
    print('全部 %d 个测试通过' % len(names))
