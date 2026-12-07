"""把 Game Life 从 Obsidian 搬进这个独立程序（只需要做一次）

谁运行：
  平常：第一次打开 GameLife.app 时，它看到还没有数据，会列出这台 Mac 上用过 onenote-layout 插件的笔记库（find_vaults），点一下就搬（server.py 的 api_migrate 调这里的 migrate）
  也可以在终端里：python-mac/bin/python3 迁移.py --vault "笔记库文件夹"
做什么（按顺序）：
  1. 读插件的 data.json（默认 笔记库/.obsidian/plugins/onenote-layout/data.json），取出 Game Life 的设置和记录（KEYS 列的那些），写进 数据/设置.json
  2. 按设置里的文件夹名（项目、日程、随记、项目归档、每日总结、头图收藏……），把笔记库里这些文件夹复制进 数据/笔记/
  3. 复制完、数过文件数一样以后，把笔记库里的这些文件夹挪到笔记库外面的备份文件夹
       ~/Documents/GameLife-从笔记库搬出-时间/（Obsidian 里就看不到了；确认新程序里都在以后，这个备份可以自己删掉）
  带 --copy-only：只做 1、2，笔记库里的不动（试一试用）
已经搬过一次（数据/设置.json 里记着 migratedFrom），或 数据/笔记/ 里已经有同名的、里面有文件的文件夹：不覆盖，报错停下（免得搬两次把新改的冲掉）
"""
import argparse
import datetime
import json
import os
import shutil
import sys
from pathlib import Path

APP_DIR = Path(__file__).resolve().parent
DATA_DIR = APP_DIR / "数据"
NOTES_DIR = DATA_DIR / "笔记"
SETTINGS_FILE = DATA_DIR / "设置.json"

# 插件 data.json 里属于 Game Life 的项
KEYS = ["game", "focusLog", "focusDone", "focusGiveups", "focusRun", "focusWin", "stickySizes", "stickySizesV",
        "stickyColors", "stickyTops", "ankiLast", "tyl", "skin", "soundOn", "soundVol", "typeSound", "gameLifeV",
        "boardFolderV", "gameOrderV"]


def game_folders(game, root):
    """Game Life 用的文件夹（笔记库里的相对路径）：项目、日程、随记、每日总结、项目归档、头图收藏、横幅图片文件夹
    root 是插件设置里的根文件夹（rootPath）：项目归档放在根文件夹下面"""
    b, c, m = game.get("board", {}), game.get("cal", {}), game.get("murmur", {})
    s, bn = game.get("summary", {}), game.get("banner", {})
    out = [b.get("folder") or "项目", c.get("folder") or "日程", m.get("folder") or "随记", s.get("folder") or "每日总结",
           "/".join(x for x in (root, b.get("archive") or "项目归档") if x), bn.get("saveFolder") or "头图收藏"]
    if bn.get("source") == "folder" and bn.get("folder"):
        out.append(bn["folder"])
    seen, res = set(), []
    for x in out:
        x = x.strip("/")
        if x and x not in seen:
            seen.add(x)
            res.append(x)
    return res


def count_files(p):
    return sum(len(f) for _, _, f in os.walk(p))


class MigrateError(Exception):
    """搬不了（已经搬过、文件数对不上……），说明写在里面"""


def find_vaults():
    """这台 Mac 上用过 onenote-layout 插件的 Obsidian 笔记库：读 Obsidian 自己记的笔记库列表，留下有插件 data.json 的
    返回 [{"path": 笔记库文件夹, "name": 文件夹名}]，例 [{"path": "/Users/me/vPara", "name": "vPara"}]"""
    conf = Path.home() / "Library" / "Application Support" / "obsidian" / "obsidian.json"
    try:
        vaults = json.loads(conf.read_text("utf-8")).get("vaults", {})
    except (OSError, ValueError):
        return []
    out = []
    for v in vaults.values():
        p = Path(v.get("path", ""))
        if (p / ".obsidian" / "plugins" / "onenote-layout" / "data.json").is_file():
            out.append({"path": str(p), "name": p.name})
    return out


def migrate(vault, plugin_data=None, copy_only=False, say=print):
    """把笔记库 vault 里的 Game Life 搬进来；plugin_data 不给 → 用 vault/.obsidian/plugins/onenote-layout/data.json
    say：每做完一步说一句（终端里是 print；程序里点按钮搬时，收集起来显示给你看）"""
    vault = Path(vault).expanduser().resolve()
    pd = Path(plugin_data).expanduser() if plugin_data else vault / ".obsidian" / "plugins" / "onenote-layout" / "data.json"
    try:
        data = json.loads(pd.read_text("utf-8"))
    except (OSError, ValueError) as e:
        raise MigrateError("读不了插件的设置 %s：%s" % (pd, e))

    # 1. 设置：Game Life 的那几项换成插件里的；新程序自己的别的项留着
    settings = {}
    if SETTINGS_FILE.exists():
        try:
            settings = json.loads(SETTINGS_FILE.read_text("utf-8"))
        except ValueError:
            settings = {}
        if settings.get("migratedFrom"):
            raise MigrateError("已经从 %s 搬过一次了。要重搬，先把 数据/设置.json 挪走" % settings["migratedFrom"])
    settings.update({k: data[k] for k in KEYS if k in data})
    settings["rootPath"] = ""
    settings["migratedFrom"] = str(vault)

    # 2. 文件夹：先查一遍新程序里有没有同名的（空文件夹不算，删掉），有就停下，什么都不动
    folders = [f for f in game_folders(settings.get("game", {}), (data.get("rootPath") or "").strip("/")) if (vault / f).is_dir()]
    NOTES_DIR.mkdir(parents=True, exist_ok=True)
    for f in folders:
        dst = NOTES_DIR / f
        if dst.exists() and count_files(dst) == 0:
            shutil.rmtree(dst)
        if dst.exists():
            raise MigrateError("数据/笔记/%s 里已经有笔记了：已经搬过一次？先把它挪走再搬" % f)
    for f in folders:
        shutil.copytree(vault / f, NOTES_DIR / f)
        n1, n2 = count_files(vault / f), count_files(NOTES_DIR / f)
        if n1 != n2:
            raise MigrateError("复制 %s 时文件数对不上（笔记库 %d 个，复制过来 %d 个），停下，笔记库里的没动" % (f, n1, n2))
        say("文件夹：%s（%d 个文件）→ 数据/笔记/%s" % (f, n2, f))
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    SETTINGS_FILE.write_text(json.dumps(settings, ensure_ascii=False, indent=1), "utf-8")
    say("设置：搬了 " + ", ".join(k for k in KEYS if k in data))

    # 3. 笔记库里的挪到备份文件夹
    if copy_only or not folders:
        say("笔记库里的没动（--copy-only）" if copy_only else "笔记库里没找到 Game Life 的文件夹")
        return
    bak = Path.home() / "Documents" / ("GameLife-从笔记库搬出-" + datetime.datetime.now().strftime("%Y%m%d-%H%M%S"))
    for f in folders:
        (bak / f).parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(vault / f), str(bak / f))
    say("笔记库里的这些文件夹挪到了 %s（新程序里确认都在以后，可以删掉）" % bak)


def main():
    ap = argparse.ArgumentParser(description="把 Game Life 从 Obsidian 搬进独立程序")
    ap.add_argument("--vault", required=True, help="Obsidian 笔记库文件夹")
    ap.add_argument("--plugin-data", help="onenote-layout 插件的 data.json（不给就用 笔记库/.obsidian/plugins/onenote-layout/data.json）")
    ap.add_argument("--copy-only", action="store_true", help="只复制，笔记库里的不动")
    a = ap.parse_args()
    try:
        migrate(a.vault, a.plugin_data, a.copy_only)
    except MigrateError as e:
        sys.exit(str(e))


if __name__ == "__main__":
    main()
