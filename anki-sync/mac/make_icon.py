# 画「Anki 同步」的图标：圆角方块（蓝绿渐变）+ 两张白卡片（后面一张斜着）+ 前面卡片上一对绕圈的同步箭头
import math, sys
from PIL import Image, ImageDraw, ImageFilter
S = 2048  # 先画 2048 再缩到 1024，边缘更顺
im = Image.new('RGBA', (S, S), (0, 0, 0, 0))

def rounded_mask(box, r):
    m = Image.new('L', (S, S), 0)
    ImageDraw.Draw(m).rounded_rectangle(box, r, fill=255)
    return m

# 1. 圆角方块：Mac 图标的标准位置（1024 里四边各留 100），蓝绿渐变（左上深，右下亮）
box = (200, 200, S - 200, S - 200)
grad = Image.new('RGBA', (S, S))
gd = grad.load()
for y in range(S):
    for x in range(0, S, 4):
        t = (x + y) / (2 * S)
        c = (int(18 + 30 * t), int(110 + 90 * t), int(150 + 70 * t), 255)
        for k in range(4):
            gd[x + k, y] = c
# 右下角一点亮光
glow = Image.new('RGBA', (S, S), (0, 0, 0, 0))
ImageDraw.Draw(glow).ellipse((900, 900, 2300, 2300), fill=(120, 255, 230, 90))
glow = glow.filter(ImageFilter.GaussianBlur(220))
grad = Image.alpha_composite(grad, glow)
im.paste(grad, (0, 0), rounded_mask(box, 370))

def card(angle, cx, cy, w, h, fill):
    layer = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    d.rounded_rectangle((cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2), 70, fill=fill)
    return layer.rotate(angle, center=(cx, cy), resample=Image.BICUBIC)

def shadow(layer, dy, blur, alpha):
    a = layer.split()[3].point(lambda v: v * alpha // 255)
    sh = Image.new('RGBA', (S, S), (8, 40, 60, 0))
    sh.putalpha(a)
    sh = sh.filter(ImageFilter.GaussianBlur(blur))
    out = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    out.paste(sh, (0, dy), sh)
    return out

# 2. 后面那张卡片：斜 12 度，浅一点
back = card(12, S / 2 + 110, S / 2 - 30, 760, 960, (226, 240, 244, 255))
im = Image.alpha_composite(im, shadow(back, 40, 60, 110))
im = Image.alpha_composite(im, back)
# 3. 前面那张卡片：斜 -6 度，纯白
front = card(-6, S / 2 - 60, S / 2 + 40, 760, 960, (255, 255, 255, 255))
im = Image.alpha_composite(im, shadow(front, 50, 70, 150))
im = Image.alpha_composite(im, front)

# 4. 前面卡片上的同步箭头：两段弧（各约 140 度）+ 箭头尖，蓝绿色
arr = Image.new('RGBA', (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(arr)
cx, cy, r, wdt = S / 2 - 60, S / 2 + 40, 215, 74
col = (22, 150, 170, 255)
for start in (200, 20):
    R = r + wdt / 2  # PIL 的弧线宽度从外框往里画：外框放大半个线宽，线的中心才正好在半径 r 上
    d.arc((cx - R, cy - R, cx + R, cy + R), start, start + 130, fill=col, width=wdt)
    a = math.radians(start + 126)
    tx, ty = cx + r * math.cos(a), cy + r * math.sin(a)
    # 箭头尖：沿弧的切线方向
    tang = a + math.pi / 2
    tip = (tx + 150 * math.cos(tang), ty + 150 * math.sin(tang))
    nx, ny = math.cos(a), math.sin(a)
    d.polygon([tip, (tx + 76 * nx, ty + 76 * ny), (tx - 76 * nx, ty - 76 * ny)], fill=col)
arr = arr.rotate(-6, center=(cx, cy), resample=Image.BICUBIC)
im = Image.alpha_composite(im, arr)

out = im.resize((1024, 1024), Image.LANCZOS)
out.save(sys.argv[1])
out.save(sys.argv[2], sizes=[(16, 16), (32, 32), (64, 64), (128, 128), (256, 256), (512, 512), (1024, 1024)])
print('ok')
