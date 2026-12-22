#!/usr/bin/env python3
"""用 Pillow 生成 PWA 图标（蓝底白色“题”字 + 绿色对勾徽标）。"""
from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "icons"
FONT_CANDIDATES = [
    r"C:\Windows\Fonts\msyhbd.ttc",
    r"C:\Windows\Fonts\msyh.ttc",
    r"C:\Windows\Fonts\simhei.ttf",
    "/System/Library/Fonts/PingFang.ttc",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
]
TOP = (59, 130, 246)     # #3b82f6
BOTTOM = (29, 78, 216)   # #1d4ed8
GREEN = (34, 197, 94)    # #22c55e


def _find_font() -> str:
    for path in FONT_CANDIDATES:
        if Path(path).exists():
            return path
    raise FileNotFoundError("找不到可用的字体文件，请安装微软雅黑/苹方/Noto CJK 之一")


def _lerp(a: tuple[int, int, int], b: tuple[int, int, int], t: float) -> tuple[int, int, int, int]:
    return (
        int(a[0] + (b[0] - a[0]) * t),
        int(a[1] + (b[1] - a[1]) * t),
        int(a[2] + (b[2] - a[2]) * t),
        255,
    )


def render_icon(size: int = 512, supersample: int = 2) -> Image.Image:
    S = size * supersample
    img = Image.new("RGBA", (S, S), (0, 0, 0, 255))
    draw = ImageDraw.Draw(img)

    # 竖向渐变背景（铺满整张图，适配 maskable）
    for y in range(S):
        draw.line([(0, y), (S, y)], fill=_lerp(TOP, BOTTOM, y / (S - 1)))

    # 柔和的装饰圆
    overlay = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    od = ImageDraw.Draw(overlay)
    od.ellipse([S * 0.52, -S * 0.28, S * 1.28, S * 0.48], fill=(255, 255, 255, 26))
    od.ellipse([-S * 0.32, S * 0.66, S * 0.36, S * 1.34], fill=(255, 255, 255, 20))
    img = Image.alpha_composite(img, overlay)
    draw = ImageDraw.Draw(img)

    # 白色“题”字（保持在安全区内）
    font = ImageFont.truetype(_find_font(), int(S * 0.5))
    text = "题"
    bbox = draw.textbbox((0, 0), text, font=font)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    tx = (S - tw) // 2 - bbox[0] - S * 0.02
    ty = (S - th) // 2 - bbox[1] - S * 0.04
    draw.text((tx, ty), text, font=font, fill=(255, 255, 255, 255))

    # 右下角绿色对勾徽标
    cx, cy = S * 0.68, S * 0.68
    r = S * 0.1
    draw.ellipse([cx - r, cy - r, cx + r, cy + r], fill=GREEN + (255,), outline=(255, 255, 255, 255), width=max(2, int(S * 0.014)))
    stroke = max(3, int(S * 0.026))
    pts = [
        (cx - r * 0.44, cy + r * 0.02),
        (cx - r * 0.1, cy + r * 0.36),
        (cx + r * 0.46, cy - r * 0.3),
    ]
    draw.line(pts, fill=(255, 255, 255, 255), width=stroke, joint="curve")

    return img.resize((size, size), Image.LANCZOS)


def main() -> int:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    targets = {
        "icon-512.png": 512,
        "icon-192.png": 192,
        "apple-touch-icon.png": 180,
    }
    base = render_icon(512)
    for name, size in targets.items():
        icon = base if size == 512 else base.resize((size, size), Image.LANCZOS)
        path = OUT_DIR / name
        icon.save(path, "PNG", optimize=True)
        print(f"已生成 {path.relative_to(ROOT)} ({size}x{size})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
