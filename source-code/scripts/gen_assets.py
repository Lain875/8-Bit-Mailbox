import zlib
import struct
import math
import os

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'android', 'app', 'src', 'main', 'res')
BG = (18, 18, 18)
FG = (240, 240, 240)
ACCENT = (0, 120, 215)


def png_write(path, w, h, pixels):
    raw = bytearray()
    stride = w * 4
    for y in range(h):
        raw.append(0)
        raw.extend(pixels[y * stride:(y + 1) * stride])

    def chunk(tag, data):
        return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data) & 0xFFFFFFFF)

    ihdr = struct.pack('>IIBBBBB', w, h, 8, 6, 0, 0, 0)
    with open(path, 'wb') as f:
        f.write(b'\x89PNG\r\n\x1a\n')
        f.write(chunk(b'IHDR', ihdr))
        f.write(chunk(b'IDAT', zlib.compress(bytes(raw), 9)))
        f.write(chunk(b'IEND', b''))


def rounded_sd(px, py, x0, y0, x1, y1, r):
    cx = min(max(px, x0 + r), x1 - r)
    cy = min(max(py, y0 + r), y1 - r)
    return math.hypot(px - cx, py - cy) - r


def in_triangle(px, py, tri):
    (x1, y1), (x2, y2), (x3, y3) = tri
    d1 = (px - x2) * (y1 - y2) - (x1 - x2) * (py - y2)
    d2 = (px - x3) * (y2 - y3) - (x2 - x3) * (py - y3)
    d3 = (px - x1) * (y3 - y1) - (x3 - x1) * (py - y1)
    neg = d1 < 0 or d2 < 0 or d3 < 0
    pos = d1 > 0 or d2 > 0 or d3 > 0
    return not (neg and pos)


def build_glyph(size, scale=1.0):
    """Return (w, h, rgba bytes) of a transparent chat-bubble glyph."""
    SS = 3
    big = size * SS
    layer = bytearray(big * big * 4)
    cx = cy = big / 2
    bw = big * 0.155 * scale
    bh = big * 0.062 * scale
    bx0, by0 = cx - bw * 3.1, cy - bh * 3.4
    bx1, by1 = cx + bw * 3.1, cy + bh * 3.4
    rad = bh * 2.6
    tail = [
        (cx - bw * 1.1, by1 - bh * 0.3),
        (cx - bw * 2.6, by1 + bh * 2.9),
        (cx + bw * 0.4, by1 - bh * 0.3),
    ]

    y0i = max(0, int(by0))
    y1i = min(big, int(by1 + bh * 3.2))
    x0i = max(0, int(bx0))
    x1i = min(big, int(bx1))

    for y in range(y0i, y1i):
        py = y + 0.5
        for x in range(x0i, x1i):
            px = x + 0.5
            if rounded_sd(px, py, bx0, by0, bx1, by1, rad) <= 0 or in_triangle(px, py, tail):
                i = (y * big + x) * 4
                layer[i] = FG[0]
                layer[i + 1] = FG[1]
                layer[i + 2] = FG[2]
                layer[i + 3] = 255

    dot_r = bh * 1.35
    for k in (-1, 0, 1):
        dx = cx + k * bw * 1.55
        dy = cy - bh * 0.25
        for yy in range(max(0, int(dy - dot_r - 2)), min(big, int(dy + dot_r + 2))):
            for xx in range(max(0, int(dx - dot_r - 2)), min(big, int(dx + dot_r + 2))):
                if math.hypot(xx + 0.5 - dx, yy + 0.5 - dy) <= dot_r:
                    i = (yy * big + xx) * 4
                    layer[i] = ACCENT[0]
                    layer[i + 1] = ACCENT[1]
                    layer[i + 2] = ACCENT[2]
                    layer[i + 3] = 255

    out = bytearray(size * size * 4)
    area = SS * SS
    for y in range(size):
        for x in range(size):
            ar = ag = ab = 0
            cnt = 0
            for sy in range(SS):
                row = (y * SS + sy) * big
                for sx in range(SS):
                    i = (row + x * SS + sx) * 4
                    if layer[i + 3]:
                        ar += layer[i]
                        ag += layer[i + 1]
                        ab += layer[i + 2]
                        cnt += 1
            if cnt:
                oi = (y * size + x) * 4
                out[oi] = ar // cnt
                out[oi + 1] = ag // cnt
                out[oi + 2] = ab // cnt
                out[oi + 3] = int(255 * cnt / area)
    return out


def resample_rgba(src, sw, sh, dw, dh):
    """Bilinear resample of an RGBA buffer."""
    dst = bytearray(dw * dh * 4)
    if sw == dw and sh == dh:
        return bytearray(src)
    for y in range(dh):
        sy = (y + 0.5) * sh / dh - 0.5
        sy = min(max(sy, 0), sh - 1)
        y0 = int(sy)
        y1 = min(y0 + 1, sh - 1)
        fy = sy - y0
        for x in range(dw):
            sx = (x + 0.5) * sw / dw - 0.5
            sx = min(max(sx, 0), sw - 1)
            x0 = int(sx)
            x1 = min(x0 + 1, sw - 1)
            fx = sx - x0
            o = (y * dw + x) * 4
            for c in range(4):
                p00 = src[(y0 * sw + x0) * 4 + c]
                p10 = src[(y0 * sw + x1) * 4 + c]
                p01 = src[(y1 * sw + x0) * 4 + c]
                p11 = src[(y1 * sw + x1) * 4 + c]
                top = p00 + (p10 - p00) * fx
                bot = p01 + (p11 - p01) * fx
                dst[o + c] = int(top + (bot - top) * fy + 0.5)
    return dst


def compose_icon(size, bg_color, glyph, glyph_size, radius_ratio=0.22, inset=0.0):
    SS = 2
    big = size * SS
    layer = bytearray(big * big * 4)
    rad = big * radius_ratio
    for y in range(big):
        for x in range(big):
            if rounded_sd(x + 0.5, y + 0.5, 0, 0, big, big, rad) <= 0:
                i = (y * big + x) * 4
                layer[i], layer[i + 1], layer[i + 2], layer[i + 3] = bg_color[0], bg_color[1], bg_color[2], 255

    gsize = int(size * glyph_size)
    gscaled = resample_rgba(glyph, int(math.sqrt(len(glyph) // 4)), int(math.sqrt(len(glyph) // 4)), gsize, gsize)
    offset = (size - gsize) // 2

    out = bytearray(size * size * 4)
    area = SS * SS
    for y in range(size):
        for x in range(size):
            ar = ag = ab = 0
            cnt = 0
            for sy in range(SS):
                row = (y * SS + sy) * big
                for sx in range(SS):
                    i = (row + x * SS + sx) * 4
                    if layer[i + 3]:
                        ar += layer[i]
                        ag += layer[i + 1]
                        ab += layer[i + 2]
                        cnt += 1
            oi = (y * size + x) * 4
            if cnt:
                out[oi] = ar // cnt
                out[oi + 1] = ag // cnt
                out[oi + 2] = ab // cnt
                out[oi + 3] = int(255 * cnt / area)

            gx, gy = x - offset, y - offset
            if 0 <= gx < gsize and 0 <= gy < gsize:
                gi = (gy * gsize + gx) * 4
                ga = gscaled[gi + 3] / 255
                if ga > 0:
                    da = out[oi + 3] / 255
                    na = ga + da * (1 - ga)
                    if na > 0:
                        for c in range(3):
                            out[oi + c] = int((gscaled[gi + c] * ga + out[oi + c] * da * (1 - ga)) / na)
                        out[oi + 3] = int(na * 255)
    return out


def make_splash(path, w, h, glyph):
    out = bytearray(w * h * 4)
    for i in range(0, len(out), 4):
        out[i], out[i + 1], out[i + 2], out[i + 3] = BG[0], BG[1], BG[2], 255
    short = min(w, h)
    gsize = max(48, int(short * 0.34))
    gscaled = resample_rgba(glyph, 256, 256, gsize, gsize)
    ox, oy = (w - gsize) // 2, (h - gsize) // 2
    for y in range(gsize):
        for x in range(gsize):
            gi = (y * gsize + x) * 4
            ga = gscaled[gi + 3] / 255
            if ga <= 0:
                continue
            oi = ((y + oy) * w + (x + ox)) * 4
            for c in range(3):
                out[oi + c] = int(gscaled[gi + c] * ga + out[oi + c] * (1 - ga))
    png_write(path, w, h, out)


master = build_glyph(256, scale=1.0)
master_fg = build_glyph(256, scale=0.55)

sizes = {'mdpi': 48, 'hdpi': 72, 'xhdpi': 96, 'xxhdpi': 144, 'xxxhdpi': 192}
for dpi, size in sizes.items():
    icon = compose_icon(size, BG, master, 0.66)
    png_write(f'{ROOT}/mipmap-{dpi}/ic_launcher.png', size, size, icon)
    round_icon = compose_icon(size, BG, master, 0.62, radius_ratio=0.5)
    png_write(f'{ROOT}/mipmap-{dpi}/ic_launcher_round.png', size, size, round_icon)
    fg_size = int(round(size * 108 / 48))
    fg = compose_icon(fg_size, BG, master_fg, 0.66)
    png_write(f'{ROOT}/mipmap-{dpi}/ic_launcher_foreground.png', fg_size, fg_size, fg)

splashes = {
    'drawable-port-mdpi': (320, 480),
    'drawable-port-hdpi': (480, 800),
    'drawable-port-xhdpi': (720, 1280),
    'drawable-port-xxhdpi': (960, 1600),
    'drawable-port-xxxhdpi': (1280, 1920),
    'drawable-land-mdpi': (480, 320),
    'drawable-land-hdpi': (800, 480),
    'drawable-land-xhdpi': (1280, 720),
    'drawable-land-xxhdpi': (1600, 960),
    'drawable-land-xxxhdpi': (1920, 1280),
    'drawable': (480, 320),
}
for folder, (w, h) in splashes.items():
    make_splash(f'{ROOT}/{folder}/splash.png', w, h, master)

print('assets generated')
