"""Game Life 的后台：在 127.0.0.1 上开一个网页服务，给窗口里的页面（web/）读写数据

数据都在程序文件夹里的"数据"文件夹：
  数据/笔记/      项目、日程、随记、项目归档这些 md 文件（以前在 Obsidian 笔记库里，见 迁移.py）
  数据/设置.json   主页每一块的设置、专注记录、热力图记录这些（以前在 onenote-layout 插件的 data.json 里）

接口（都是 POST，收发 JSON；路径都是相对 数据/笔记/ 的，用 / 分隔）：
  /api/list        → 全部文件夹，和全部文件（md 文件连同内容）
  /api/read        {path} → {text}
  /api/write       {path, text, create} → {mtime, ctime}；create 为真时文件已经存在就报错
  /api/writeBinary {path, b64} → 写一个二进制文件（例如另存的头图）
  /api/mkdir       {path}
  /api/rename      {from, to}
  /api/delete      {path}（文件或文件夹，直接删掉）
  /api/trash       {path} → {to}：移到 数据/废纸篓/，to 是它在废纸篓里的完整路径
  /api/untrash     {from, to}：撤销删除，把废纸篓里的 from 搬回笔记里的 to
  /api/trashList   → {items}：废纸篓里有什么（名字、原来在哪、删除时间）；/api/trashRestore {name} → {path}：还原到原来的位置
  /api/trashDelete {names} 或 {all: true}：从废纸篓里彻底删除
  /api/copyPath    {path} → {full, copied}：把笔记在电脑上的完整路径放进剪贴板
  /api/settings    → 读 数据/设置.json；/api/saveSettings {settings} → 写回去
  /api/fetch       {url, method, headers, body} → {status, text, b64}：替网页访问别的网站（AnkiConnect、Unsplash 不让网页直接跨域访问）
  /api/vaults      → {vaults}：第一次打开时，能从哪些 Obsidian 笔记库搬过来；/api/migrate {vault} → 搬（见 迁移.py）
  /api/changes     {since} → {seq, files, settings}：别的窗口改过笔记、设置没有（见下面"几个窗口之间同步"）
  /api/winOpen     {kind, url 或 html, x, y, w, h, top} → {id}：开一个桌面小窗口；/api/win {id, m, a} → 对它做一件事（挪、改大小、关…）
  GET /file/路径    → 数据/笔记/ 里的文件本身（图片）
  GET 别的         → web/ 里的网页文件
"""
import base64
import json
import logging
import mimetypes
import re
import os
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

APP_DIR = Path(__file__).resolve().parent
WEB_DIR = APP_DIR / "web"
DATA_DIR = APP_DIR / "数据"
NOTES_DIR = DATA_DIR / "笔记"
SETTINGS_FILE = DATA_DIR / "设置.json"
TEXT_EXTS = {".md", ".canvas", ".json", ".txt", ".css"}


def safe_path(rel):
    """把网页传来的相对路径 rel 变成 数据/笔记/ 里的完整路径；路径跑到 数据/笔记/ 外面去（例如 ../）→ 报错"""
    rel = str(rel or "").replace("\\", "/").strip("/")
    p = (NOTES_DIR / rel).resolve()
    if p != NOTES_DIR.resolve() and NOTES_DIR.resolve() not in p.parents:
        raise ValueError("路径不在数据文件夹里：" + rel)
    return p


def rel_of(p):
    return p.relative_to(NOTES_DIR).as_posix()


def stat_of(p):
    st = p.stat()
    return {"mtime": int(st.st_mtime * 1000), "ctime": int(getattr(st, "st_birthtime", st.st_ctime) * 1000), "size": st.st_size}


def write_atomic(p, data):
    """先写到 同名.线程号.tmp，写完再改名：中途断电也不会留下写了一半的文件；两个线程同时写同一个文件也不会抢同一个 .tmp"""
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_name("%s.%d.tmp" % (p.name, threading.get_ident()))
    tmp.write_bytes(data)
    os.replace(tmp, p)


def api_list(b):
    """所有文件夹和文件（路径、大小、时间）；文本文件带上全文
    b 里有 keep（便笺窗口）→ 只给 keep 这一篇、和大小等于 size 的（它在别的窗口被改了名，要靠内容认出来）带全文，别的不读：
      便笺窗口只看一篇笔记，把整个笔记库读一遍再解析，开一张便笺要等好几秒"""
    b = b or {}
    keep, keep_size = b.get("keep"), b.get("size")
    # have：网页已经有的文件 → 那时的修改时间；修改时间没变的就不再带全文（主窗口每次别的窗口改了一篇笔记，只取改了的那几篇）
    have = b.get("have") or {}
    folders, files = [], []
    NOTES_DIR.mkdir(parents=True, exist_ok=True)
    for root, dirs, names in os.walk(NOTES_DIR):
        dirs[:] = sorted(d for d in dirs if not d.startswith("."))
        r = Path(root)
        if r != NOTES_DIR:
            folders.append(rel_of(r))
        for n in sorted(names):
            if n.startswith(".") or n.endswith(".tmp"):
                continue
            p = r / n
            item = {"path": rel_of(p), **stat_of(p)}
            if p.suffix.lower() in TEXT_EXTS and (keep is None or item["path"] == keep or item["size"] == keep_size) \
                    and have.get(item["path"]) != item["mtime"]:
                item["text"] = p.read_text("utf-8", errors="replace")
            files.append(item)
    return {"folders": folders, "files": files}


def api_read(b):
    return {"text": safe_path(b["path"]).read_text("utf-8", errors="replace")}


def api_write(b):
    p = safe_path(b["path"])
    if b.get("create") and p.exists():
        raise ValueError("文件已经存在：" + b["path"])
    write_atomic(p, (b.get("text") or "").encode("utf-8"))
    return stat_of(p)


def api_write_binary(b):
    p = safe_path(b["path"])
    write_atomic(p, base64.b64decode(b["b64"]))
    return stat_of(p)


def api_mkdir(b):
    safe_path(b["path"]).mkdir(parents=True, exist_ok=True)
    return {}


def api_rename(b):
    src, dst = safe_path(b["from"]), safe_path(b["to"])
    if dst.exists():
        raise ValueError("已经有同名的了：" + b["to"])
    dst.parent.mkdir(parents=True, exist_ok=True)
    os.replace(src, dst)
    return {}


def api_delete(b):
    p = safe_path(b["path"])
    if p.is_dir():
        shutil.rmtree(p)
    elif p.exists():
        p.unlink()
    return {}


TRASH_DIR = DATA_DIR / "废纸篓"
# 废纸篓里每样东西原来在哪、什么时候删的：数据/废纸篓/.记录.json，{废纸篓里的名字: {"from": 笔记里的相对路径, "at": 删除时间（秒）}}
# 例：{"读书 2.md": {"from": "项目/读书.md", "at": 1796529000}}
TRASH_LOG = TRASH_DIR / ".记录.json"
_trash_lock = threading.Lock()


def trash_log():
    try:
        return json.loads(TRASH_LOG.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def save_trash_log(d):
    TRASH_DIR.mkdir(parents=True, exist_ok=True)
    write_atomic(TRASH_LOG, json.dumps(d, ensure_ascii=False, indent=1).encode("utf-8"))


def free_name(folder, name):
    """folder 里 name 已经有了 → 后面加 " 2"、" 3"…，返回不重名的完整路径  例：已经有"读书.md" → folder/读书 2.md"""
    stem, suf = (name[:-len(Path(name).suffix)], Path(name).suffix) if Path(name).suffix else (name, "")
    dst, n = folder / name, 2
    while dst.exists():
        dst = folder / f"{stem} {n}{suf}"
        n += 1
    return dst


def api_trash(b):
    # 搬到 数据/废纸篓/（不用 Mac 系统的废纸篓：macOS 不让没有"完全磁盘访问权限"的程序从 ~/.Trash 里往回搬，还原会失败）
    # 同名的后面加 " 2"、" 3"…  例：废纸篓里已经有"读书.md" → 这次是"读书 2.md"；记下原来在哪（.记录.json），还原时放回去
    p = safe_path(b["path"])
    if not p.exists():
        return {"to": None}
    with _trash_lock:
        TRASH_DIR.mkdir(parents=True, exist_ok=True)
        dst = free_name(TRASH_DIR, p.name)
        shutil.move(str(p), str(dst))
        d = trash_log()
        d[dst.name] = {"from": rel_of(p), "at": int(time.time())}
        save_trash_log(d)
    return {"to": str(dst)}


def api_untrash(b):
    # 删除后提示里的"撤销"：把废纸篓里的 from（完整路径）搬回笔记里的 to
    src = Path(b["from"]).resolve()
    if TRASH_DIR.resolve() not in src.parents or not src.exists():
        raise ValueError("废纸篓里找不到它了：" + str(b["from"]))
    dst = safe_path(b["to"])
    if dst.exists():
        raise ValueError("原来的位置已经有同名的了：" + b["to"])
    with _trash_lock:
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(src), str(dst))
        d = trash_log()
        d.pop(src.name, None)
        save_trash_log(d)
    return {}


def trash_item(name):
    """废纸篓里叫 name 的东西的完整路径；name 跑到废纸篓外面去（例如 ../）或者不存在 → 报错"""
    p = (TRASH_DIR / name).resolve()
    if p.parent != TRASH_DIR.resolve() or not p.exists() or name == TRASH_LOG.name:
        raise ValueError("废纸篓里没有：" + name)
    return p


def api_trash_list(_):
    # 废纸篓里有什么：[{name 废纸篓里的名字, from 原来在哪（没记下来是 ""）, at 删除时间（秒；没记下来用文件的修改时间）, dir 是不是文件夹, size 字节数}]，最近删的在前
    d = trash_log()
    out = []
    if TRASH_DIR.exists():
        for p in TRASH_DIR.iterdir():
            if p.name == TRASH_LOG.name or p.name.startswith(".tmp"):
                continue
            rec = d.get(p.name) or {}
            size = sum(f.stat().st_size for f in p.rglob("*") if f.is_file()) if p.is_dir() else p.stat().st_size
            out.append({"name": p.name, "from": rec.get("from", ""), "at": rec.get("at") or int(p.stat().st_mtime), "dir": p.is_dir(), "size": size})
    out.sort(key=lambda x: -x["at"])
    return {"items": out}


def api_trash_restore(b):
    # 还原：搬回原来的位置；原来的文件夹没了就新建；那里已经有同名的 → 名字后面加 " 2"…；没记下原来在哪 → 放到笔记最外层
    # 返回 {path 还原到哪（笔记里的相对路径）}
    with _trash_lock:
        src = trash_item(b["name"])
        d = trash_log()
        rel = (d.get(src.name) or {}).get("from") or src.name
        want = safe_path(rel)
        want.parent.mkdir(parents=True, exist_ok=True)
        dst = free_name(want.parent, want.name)
        shutil.move(str(src), str(dst))
        d.pop(src.name, None)
        save_trash_log(d)
    return {"path": rel_of(dst)}


def api_trash_delete(b):
    # 彻底删除：names 里的每一样从废纸篓里删掉（删了就找不回来了）；all 为真 → 清空废纸篓
    with _trash_lock:
        d = trash_log()
        names = [x["name"] for x in api_trash_list(None)["items"]] if b.get("all") else b.get("names", [])
        for name in names:
            p = trash_item(name)
            if p.is_dir():
                shutil.rmtree(p)
            else:
                p.unlink()
            d.pop(name, None)
        save_trash_log(d)
    return {"deleted": len(names)}


def api_copy_path(b):
    """把笔记 b["path"] 在电脑上的完整路径放进剪贴板：Mac 用 pbcopy，Windows 用 clip；都不行 → copied 是 False，网页自己放"""
    full = str(safe_path(b["path"]))
    cmd = ["pbcopy"] if sys.platform == "darwin" else ["clip"] if os.name == "nt" else None
    copied = False
    if cmd:
        try:
            subprocess.run(cmd, input=full.encode("utf-16le" if os.name == "nt" else "utf-8"), check=True, timeout=5)
            copied = True
        except Exception:  # noqa: BLE001
            pass
    return {"full": full, "copied": copied}


def api_clip(b):
    """剪贴板里的字：给了 text → 放进剪贴板（Mac 用 pbcopy）；没给 → 返回剪贴板里现在的字 {text}（Mac 用 pbpaste）
    便笺、笔记窗口里右键菜单的剪切、复制、粘贴用它"""
    if sys.platform != "darwin":
        return {"text": ""}
    if "text" in b:
        subprocess.run(["pbcopy"], input=str(b["text"]).encode("utf-8"), check=False, timeout=5)
        return {}
    r = subprocess.run(["pbpaste"], capture_output=True, check=False, timeout=5)
    return {"text": r.stdout.decode("utf-8", "replace")}


def api_copy_image(b):
    """把 数据/笔记/ 里的图片 b["path"] 原样（原来的大小）放进剪贴板，能贴进微信、Word、预览：{path} → {ok, width, height}
    Mac：用系统的 NSPasteboard，同时放图片（TIFF）和原文件的格式（png → public.png，jpg → public.jpeg）
    例：{"path": "附件/Pasted image 20261207.png"} → {"ok": true, "width": 2400, "height": 1600}"""
    p = safe_path(b["path"])
    if not p.is_file():
        raise ValueError("找不到图片：" + b["path"])
    from AppKit import NSData, NSImage, NSPasteboard  # pywebview 自带 pyobjc
    img = NSImage.alloc().initWithContentsOfFile_(str(p))
    if img is None:
        raise ValueError("这种图片格式放不进剪贴板")
    pb = NSPasteboard.generalPasteboard()
    pb.clearContents()
    pb.writeObjects_([img])
    kind = {".png": "public.png", ".jpg": "public.jpeg", ".jpeg": "public.jpeg"}.get(p.suffix.lower())
    if kind:
        pb.addTypes_owner_([kind], None)
        pb.setData_forType_(NSData.dataWithContentsOfFile_(str(p)), kind)
    rep = img.representations()
    w, h = (int(rep[0].pixelsWide()), int(rep[0].pixelsHigh())) if rep and len(rep) else (int(img.size().width), int(img.size().height))
    return {"ok": True, "width": w, "height": h}


def api_settings(_):
    try:
        return {"settings": json.loads(SETTINGS_FILE.read_text("utf-8"))}
    except (OSError, ValueError):
        return {"settings": {}}


SETTINGS_LOCK = threading.Lock()


def api_save_settings(b):
    """两种存法：
    {settings}         整份换掉
    {patch, drop}      只改这个窗口改过的那几项（patch 里的项换成新的，drop 里的项删掉），别的窗口刚存的项不会被盖掉
    例：便笺窗口只改了便笺颜色 → {patch: {stickyColors: {…}}}，主窗口同时在存的 focusRun 不受影响"""
    with SETTINGS_LOCK:
        if "patch" in b:
            cur = api_settings(None)["settings"]
            cur.update(b["patch"] or {})
            for k in b.get("drop") or []:
                cur.pop(k, None)
        else:
            cur = b["settings"]
        write_atomic(SETTINGS_FILE, json.dumps(cur, ensure_ascii=False, indent=1).encode("utf-8"))
    return {}


def api_fetch(b):
    req = urllib.request.Request(b["url"], method=b.get("method") or "GET", headers=b.get("headers") or {})
    body = b.get("body")
    data = body.encode("utf-8") if isinstance(body, str) else None
    try:
        with urllib.request.urlopen(req, data=data, timeout=30) as r:
            raw, status, headers = r.read(), r.status, dict(r.headers)
    except urllib.error.HTTPError as e:
        raw, status, headers = e.read(), e.code, dict(e.headers or {})
    out = {"status": status, "headers": headers}
    ctype = headers.get("Content-Type", "")
    if ctype.startswith("image/") or ctype == "application/octet-stream":
        out["b64"], out["text"] = base64.b64encode(raw).decode(), ""
    else:
        out["text"] = raw.decode("utf-8", errors="replace")
    return out


def api_reveal(b):
    """在访达里显示 数据/笔记/ 里的这个文件（选中它）"""
    import subprocess
    subprocess.Popen(["open", "-R", str(safe_path(b["path"]))])
    return {}


# ---------- 导出：右键一篇笔记 → 导出为 Markdown / PDF ----------
# 存到哪：GameLife.app 里弹出系统的"存储"窗口让你选（WINDOWS.save_dialog）；只开了后台、在浏览器里测试时存进 ~/Downloads
# 请求里给了 dest（测试用）→ 直接存到 dest，不弹窗口
def pick_dest(b, default_name):
    if b.get("dest"):
        return Path(b["dest"]).expanduser()
    if WINDOWS:
        got = WINDOWS.save_dialog(default_name)
        return Path(got) if got else None
    d = Path.home() / "Downloads"
    d.mkdir(parents=True, exist_ok=True)
    return d / default_name


EMBED = re.compile(r"!\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]")


def api_export_md(b):
    """{path, dest?} → 把这篇笔记复制成一个 .md 文件；笔记里嵌的图片（![[图.png]]）复制进旁边的"附件"文件夹，链接改成 ![](<附件/图.png>)
    例：导出"项目/RSI项目 2.md"到 ~/Desktop/RSI项目 2.md，里面的 ![[架构.png]] → ~/Desktop/附件/架构.png，链接变成 ![](<附件/架构.png>)
    返回 {dest: 存到的完整路径}；你在"存储"窗口点了取消 → {dest: null}"""
    src = safe_path(b["path"])
    dest = pick_dest(b, src.name)
    if not dest:
        return {"dest": None}
    if dest.suffix.lower() != ".md":
        dest = dest.with_name(dest.name + ".md")
    text = src.read_text("utf-8")
    by_name = {}
    for f in NOTES_DIR.rglob("*"):
        if f.is_file():
            by_name.setdefault(f.name, f)

    def embed(m):
        name = m.group(1).strip()
        f = (src.parent / name) if (src.parent / name).is_file() else by_name.get(Path(name).name)
        if not f:
            return m.group(0)
        (dest.parent / "附件").mkdir(parents=True, exist_ok=True)
        shutil.copy2(f, dest.parent / "附件" / f.name)
        return "![](<附件/%s>)" % f.name

    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(EMBED.sub(embed, text), "utf-8")
    return {"dest": str(dest)}


def api_export_pdf(b):
    """{path, dest?} → 把这篇笔记画成 A4 的 PDF：开一个看不见的窗口显示 /?win=print&path=…（标题 + 排好版的正文），再用系统网页引擎存成 PDF（WINDOWS.pdf）
    返回 {dest}；取消 → {dest: null}；只开了后台、在浏览器里测试时 → {print: 打印页的地址}，网页自己打开它、调浏览器的打印"""
    src = safe_path(b["path"])
    url = "/?win=print&path=" + urllib.parse.quote(rel_of(src))
    if not WINDOWS and not b.get("dest"):
        return {"print": url}
    dest = pick_dest(b, src.stem + ".pdf")
    if not dest:
        return {"dest": None}
    if dest.suffix.lower() != ".pdf":
        dest = dest.with_name(dest.name + ".pdf")
    if not WINDOWS:
        raise ValueError("只有在 GameLife.app 里才能直接存成 PDF")
    WINDOWS.pdf(url, dest)
    return {"dest": str(dest)}


def api_open_url(b):
    """用默认浏览器打开网址（任务、随记里的链接）：{url}，只接受 http:// 和 https://"""
    import subprocess
    url = str(b.get("url", ""))
    if not re.match(r"^https?://", url):
        raise ValueError("只能打开 http:// 或 https:// 的网址")
    subprocess.Popen(["open", url])
    return {}


# ---------- 几个窗口之间同步 ----------
# 每个窗口（主窗口、便笺、单看一天）各自在内存里有一份笔记和设置。一个窗口改了笔记或设置 → 这里记一条"谁改了什么"；
# 别的窗口每秒问一次 /api/changes {since: 上次问到的号}，有别的窗口改的 → 重新读一遍笔记或设置
# 例：便笺窗口（窗口号 b7）改了 项目/甲.md → CHANGES 加 (5, "files", "b7")；主窗口问 since=4 → {seq: 5, files: true, settings: false} → 重读笔记、重画主页
CHANGES = []          # (号, "files" 或 "settings", 改的窗口号)，只留最近 200 条
CHANGE_LOCK = threading.Lock()
CURRENT = threading.local()   # 这次请求是哪个窗口发的（请求头 X-GL-Win）


def note_change(kind):
    with CHANGE_LOCK:
        seq = (CHANGES[-1][0] if CHANGES else 0) + 1
        CHANGES.append((seq, kind, getattr(CURRENT, "win", "")))
        del CHANGES[:-200]


def api_changes(b):
    since, me = int(b.get("since") or 0), getattr(CURRENT, "win", "")
    with CHANGE_LOCK:
        seq = CHANGES[-1][0] if CHANGES else 0
        new = [c for c in CHANGES if c[0] > since and c[2] != me]
    return {"seq": seq, "files": any(c[1] == "files" for c in new), "settings": any(c[1] == "settings" for c in new)}


# ---------- 桌面小窗口 ----------
# 真的开窗口要靠 run_gui.py 里的 pywebview：它启动时把 WINDOWS 设成一个有 open、call 两个方法的东西
# 只开了后台、在浏览器里看（测试）时 WINDOWS 是 None → 网页自己用 window.open 开
WINDOWS = None


def api_win_open(b):
    if not WINDOWS:
        return {"id": None}
    return {"id": WINDOWS.open(b)}


def api_win(b):
    """对一个桌面小窗口做一件事：{id, m: 方法名, a: [参数]}，例 {id: "w3", m: "move", a: [100, 80]}"""
    if not WINDOWS:
        return {"r": None}
    return {"r": WINDOWS.call(b["id"], b["m"], b.get("a") or [])}


# ---------- 第一次打开：从 Obsidian 搬过来（迁移.py）----------
def api_vaults(_):
    """还没搬过 → 这台 Mac 上用过 onenote-layout 插件的笔记库列表；已经搬过、或 数据/笔记/ 里已经有笔记 → 空列表（不再问）"""
    import importlib
    mig = importlib.import_module("迁移")
    s = api_settings(None)["settings"]
    if s.get("migratedFrom") or s.get("noMigrate") or any(NOTES_DIR.rglob("*.md")):
        return {"vaults": []}
    return {"vaults": mig.find_vaults()}


def api_migrate(b):
    """{vault} → 把这个笔记库里的 Game Life 搬进来（笔记库里的原文件夹挪到 ~/Documents/GameLife-从笔记库搬出-时间/）→ {log: [每一步的说明]}"""
    import importlib
    mig = importlib.import_module("迁移")
    log = []
    try:
        mig.migrate(b["vault"], say=log.append)
    except mig.MigrateError as e:
        raise ValueError(str(e))
    note_change("files")
    note_change("settings")
    return {"log": log}


def api_log(b):
    """网页里出的错写进 日志.txt（app.js 的 glReport 调）：{msg}"""
    logging.getLogger("gamelife.web").error("%s", str(b.get("msg", ""))[:4000])
    return {}


API = {"exportMd": api_export_md, "exportPdf": api_export_pdf, "openUrl": api_open_url, "log": api_log, "vaults": api_vaults, "migrate": api_migrate, "changes": api_changes, "winOpen": api_win_open, "win": api_win, "reveal": api_reveal, "list": api_list, "read": api_read, "write": api_write, "writeBinary": api_write_binary, "mkdir": api_mkdir,
       "rename": api_rename, "delete": api_delete, "trash": api_trash, "untrash": api_untrash, "trashList": api_trash_list, "trashRestore": api_trash_restore, "trashDelete": api_trash_delete, "copyPath": api_copy_path, "copyImage": api_copy_image, "clip": api_clip, "settings": api_settings, "saveSettings": api_save_settings,
       "fetch": api_fetch}


FILE_CHANGES = {"write", "writeBinary", "mkdir", "rename", "delete", "trash", "untrash", "trashRestore"}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def send(self, code, data, ctype, etag=None):
        """etag 是 None（接口的回话）→ 不许网页留着用；有 etag（程序自己的网页文件：js、css、图标）→ 网页可以留着，每次用之前问一下变没变
        没变 → 回 304（不带内容），网页直接用留着的那份，不用重新下载、重新编译（每开一个便笺窗口都要用到 2 MB 多的这些文件）"""
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        if etag:
            self.send_header("ETag", etag)
            self.send_header("Cache-Control", "no-cache")
        else:
            self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        name = self.path.split("?")[0][len("/api/"):]
        try:
            n = int(self.headers.get("Content-Length") or 0)
            body = json.loads(self.rfile.read(n) or b"{}")
            CURRENT.win = self.headers.get("X-GL-Win") or ""
            res, code = API[name](body), 200
            if name in FILE_CHANGES:
                note_change("files")
            elif name == "saveSettings":
                note_change("settings")
        except Exception as e:  # noqa: BLE001
            res, code = {"error": str(e)}, 400
        self.send(code, json.dumps(res, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")

    def do_GET(self):
        path = urllib.parse.unquote(self.path.split("?")[0])
        try:
            if path.startswith("/file/"):
                p = safe_path(path[len("/file/"):])
            else:
                p = (WEB_DIR / (path.lstrip("/") or "index.html")).resolve()
                if WEB_DIR.resolve() not in p.parents:
                    raise ValueError("bad path")
            st = p.stat()
            # 程序自己的文件（web/ 里的，不是笔记库里的 /file/…）：用修改时间和大小当版本号；网页留着的版本号一样 → 回 304，不重新送
            etag = None if path.startswith("/file/") else '"%x-%x"' % (st.st_mtime_ns, st.st_size)
            if etag and self.headers.get("If-None-Match") == etag:
                self.send_response(304)
                self.send_header("ETag", etag)
                self.send_header("Cache-Control", "no-cache")
                self.end_headers()
                return
            data = p.read_bytes()
        except Exception:  # noqa: BLE001
            self.send(404, b"not found", "text/plain")
            return
        ctype = mimetypes.guess_type(p.name)[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript", "application/json"):
            ctype += "; charset=utf-8"
        self.send(200, data, ctype, etag)


def start(port=0):
    """开网页服务（在后台线程里），返回网址，例 http://127.0.0.1:52011/"""
    NOTES_DIR.mkdir(parents=True, exist_ok=True)
    srv = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    threading.Thread(target=srv.serve_forever, daemon=True, name="web").start()
    return "http://127.0.0.1:%d/" % srv.server_address[1]


if __name__ == "__main__":
    import sys
    print(start(int(sys.argv[1]) if len(sys.argv) > 1 else 8770), flush=True)
    while True:
        time.sleep(3600)
