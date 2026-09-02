#!/usr/bin/env -S uv run --with python-pptx --with pillow python
"""Assemble the rendered deck pages into a 16:9 pptx, one full-bleed image per slide."""

import sys
from pathlib import Path

from pptx import Presentation
from pptx.util import Emu

pages_dir = Path(sys.argv[1])
output_path = Path(sys.argv[2])

slide_width = Emu(12192000)
slide_height = Emu(6858000)

presentation = Presentation()
presentation.slide_width = slide_width
presentation.slide_height = slide_height
blank_layout = presentation.slide_layouts[6]

pages = sorted(pages_dir.glob("slide-*.png"))
if not pages:
    raise SystemExit(f"no slide-*.png found in {pages_dir}")

for page in pages:
    slide = presentation.slides.add_slide(blank_layout)
    slide.shapes.add_picture(str(page), 0, 0, width=slide_width, height=slide_height)

presentation.save(str(output_path))
print(f"wrote {output_path} with {len(pages)} slides")
