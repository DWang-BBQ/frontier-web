"""Refresh the bundled CJK web fonts. Not required for the regular Vite build."""
from pathlib import Path
import sys

from fontTools import subset
from fontTools.ttLib import TTFont


ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "public" / "fonts"
# Fixed display copy. All other content falls through to the variable UI face.
DISPLAY = "让想法，变成算法。一个想法，不止一条路。信号，也有形状。聊着聊着，设计有了轮廓。一起琢磨更好的写法。有了边界，探索更安心。思路，沿着连线展开。夜深了早上好中午好下午好晚上好"


def export(path, text, filename):
    font = TTFont(path, recalcTimestamp=False)
    options = subset.Options()
    options.layout_features = ["kern", "locl", "ccmp", "mark", "mkmk", "liga"]
    options.name_IDs += [13, 14]
    selection = subset.Subsetter(options=options)
    selection.populate(text="".join(sorted(set(text))))
    selection.subset(font)
    font.flavor = "woff2"
    font.save(OUTPUT / filename)


if __name__ == "__main__":
    source = Path(sys.argv[1])
    OUTPUT.mkdir(exist_ok=True)
    ui = "".join(p.read_text(encoding="utf-8") for p in (ROOT / "src").rglob("*.ts*"))
    export(source / "NotoSansSC.ttf", (c for c in ui if ord(c) >= 256), "noto-sc-ui.woff2")
    for weight in (400, 700):
        export(source / f"LXGW975YuanSC-{weight}W.ttf", DISPLAY, f"975-yuan-{weight}.woff2")
