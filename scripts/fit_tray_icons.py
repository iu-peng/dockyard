"""放大菜单栏图标在画布中的占比。

官方资源里的图形只占画布约 2/3，而 macOS 状态栏槽位固定 18pt，
图标看起来偏小。这里只做几何缩放与居中，不重新绘制图形，
保持与 AppIcon / 菜单栏资源完全一致的形状。

用法：python3 scripts/fit_tray_icons.py
"""
from PIL import Image

RATIO = 0.9
ICONS = "src-tauri/icons/"
FILES = [
    "tray-icon.png",
    "tray-icon@2x.png",
    "tray-icon-active.png",
    "tray-icon-active@2x.png",
]


def fit(path: str) -> None:
    image = Image.open(path).convert("RGBA")
    bbox = image.getchannel("A").getbbox()
    glyph = image.crop(bbox)
    width, height = image.size
    # 宽高双向都不得超过目标占比，避免描边被画布裁掉。
    scale = min(width * RATIO / glyph.width, height * RATIO / glyph.height)
    scaled = glyph.resize(
        (max(1, round(glyph.width * scale)), max(1, round(glyph.height * scale))),
        Image.LANCZOS,
    )
    canvas = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    canvas.alpha_composite(
        scaled, ((width - scaled.width) // 2, (height - scaled.height) // 2)
    )
    canvas.save(path)
    print(f"{path.split('/')[-1]:28} 图形 {glyph.size} -> {scaled.size}  画布 {image.size}")


for name in FILES:
    fit(ICONS + name)
