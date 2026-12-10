#!/usr/bin/env python3
"""Build a pptx whose text is native and editable.

run/deck_extract.js measures every element in the rendered deck and screenshots
the charts and diagrams; this places each one on a slide at the same position.
The result looks like the HTML deck but every word can be edited in PowerPoint.

    python run/deck_to_pptx_editable.py /tmp/deck_extract out.pptx
"""

import json
import re
import sys
from pathlib import Path

from pptx import Presentation
from pptx.util import Emu, Pt
from pptx.dml.color import RGBColor
from pptx.enum.text import PP_ALIGN, MSO_ANCHOR
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.dml import MSO_THEME_COLOR

extract_dir = Path(sys.argv[1])
output_path = Path(sys.argv[2])
manifest = json.loads((extract_dir / "manifest.json").read_text())

SLIDE_W_EMU = Emu(12192000)          # 13.333in, 16:9
SLIDE_H_EMU = Emu(6858000)
scale = SLIDE_W_EMU / manifest["slideWidth"]

ALIGN = {"left": PP_ALIGN.LEFT, "center": PP_ALIGN.CENTER,
         "right": PP_ALIGN.RIGHT, "justify": PP_ALIGN.JUSTIFY}


def rgb(css, fallback=(0x1E, 0x29, 0x3B)):
    m = re.match(r"rgba?\((\d+),\s*(\d+),\s*(\d+)", css or "")
    return RGBColor(*(int(m.group(i)) for i in (1, 2, 3))) if m else RGBColor(*fallback)


def is_transparent(css):
    return not css or css in ("transparent",) or css.startswith("rgba(0, 0, 0, 0)")


presentation = Presentation()
presentation.slide_width = SLIDE_W_EMU
presentation.slide_height = SLIDE_H_EMU
blank = presentation.slide_layouts[6]

text_runs = 0
pictures = 0
boxes_drawn = [0]

for page in manifest["slides"]:
    slide = presentation.slides.add_slide(blank)
    # Boxes, then pictures, then text, so the stacking matches the browser.
    order = {"box": 0, "visual": 1, "text": 2}
    for item in sorted(page["items"], key=lambda i: order.get(i["kind"], 3)):
        left, top = Emu(int(item["x"] * scale)), Emu(int(item["y"] * scale))
        width, height = Emu(int(item["w"] * scale)), Emu(int(item["h"] * scale))

        if item["kind"] == "box":
            shape = slide.shapes.add_shape(
                MSO_SHAPE.ROUNDED_RECTANGLE if item.get("radius", 0) >= 4 else MSO_SHAPE.RECTANGLE,
                left, top, width, height)
            shape.shadow.inherit = False
            if is_transparent(item.get("fill")):
                shape.fill.background()
            else:
                shape.fill.solid()
                shape.fill.fore_color.rgb = rgb(item["fill"], (0xFF, 0xFF, 0xFF))
            if item.get("lineWidth", 0) >= 0.5:
                shape.line.color.rgb = rgb(item.get("line"), (0xE2, 0xE8, 0xF0))
                shape.line.width = Pt(max(0.75, item["lineWidth"] * 0.75))
            else:
                shape.line.fill.background()
            boxes_drawn[0] += 1
            continue

        if item["kind"] == "visual":
            path = item.get("file")
            if path and Path(path).exists():
                slide.shapes.add_picture(path, left, top, width=width, height=height)
                pictures += 1
            continue

        # A little slack so PowerPoint's own line breaking does not clip a line
        # that fitted exactly in the browser.
        box = slide.shapes.add_textbox(left, top, width, Emu(int(height * 1.25)))
        frame = box.text_frame
        frame.word_wrap = True
        frame.vertical_anchor = MSO_ANCHOR.TOP
        frame.margin_left = frame.margin_right = 0
        frame.margin_top = frame.margin_bottom = 0

        # Rebuild the paragraph run by run so bold and coloured spans survive.
        pieces = item.get("runs") or [{
            "text": item["text"], "bold": item["weight"] >= 600,
            "italic": item.get("italic"), "color": item.get("color"),
            "size": item["size"], "mono": False,
        }]
        paragraph = frame.paragraphs[0]
        paragraph.alignment = ALIGN.get(item.get("align"), PP_ALIGN.LEFT)
        for piece in pieces:
            for n, line in enumerate(piece["text"].split("\n")):
                if n:
                    paragraph = frame.add_paragraph()
                    paragraph.alignment = ALIGN.get(item.get("align"), PP_ALIGN.LEFT)
                if not line:
                    continue
                run = paragraph.add_run()
                run.text = line
                font = run.font
                font.size = Pt((piece.get("size") or item["size"]) * 0.75)   # css px -> pt
                font.bold = bool(piece.get("bold"))
                font.italic = bool(piece.get("italic"))
                font.color.rgb = rgb(piece.get("color") or item.get("color"))
                font.name = "Menlo" if piece.get("mono") else "Helvetica Neue"
                text_runs += 1

presentation.save(str(output_path))
print(f"wrote {output_path}: {len(manifest['slides'])} slides, "
      f"{text_runs} editable text runs, {pictures} images, {boxes_drawn[0]} boxes")
