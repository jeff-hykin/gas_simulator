#!/usr/bin/env python3
"""Build an editable PowerPoint version of the 5-slide gas-simulator deck.

Mirrors run/slides.js: same JSON logs, same story, same numbers. Charts are
native (editable) PowerPoint charts, colors matched to the HTML deck.

    python slides_pptx.py            # writes logs/slides.pptx
"""
import json
import os

from pptx import Presentation
from pptx.util import Inches, Pt
from pptx.dml.color import RGBColor
from pptx.enum.text import PP_ALIGN, MSO_ANCHOR
from pptx.enum.chart import XL_CHART_TYPE, XL_LEGEND_POSITION
from pptx.chart.data import CategoryChartData
from pptx.enum.chart import XL_MARKER_STYLE

try:
    from pptx.enum.line import MSO_LINE_DASH_STYLE
    DASH = MSO_LINE_DASH_STYLE.DASH
except Exception:
    DASH = None

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LOGS = os.path.join(REPO, "logs")


def load(name):
    with open(os.path.join(LOGS, name)) as f:
        return json.load(f)


oneway = load("oneway_scurve_20.json")
twoway = load("twoway_tuned_20.json")
slobtwoway = load("smart_lobster_twoway_20.json")
samplerate = load("sample_rate_compare.json")
metrics = load("metrics.json")

noise = oneway["meta"]["noiseLevels"]
metrics_runs = metrics["meta"]["runs"]
max_noise = noise[-1]
intervals = samplerate["meta"]["intervals"]


def sweep_agent(sweep, name):
    for a in sweep["agents"]:
        if a["name"] == name:
            return a
    raise SystemExit(f"agent {name} not in sweep")


def min_dist(sweep, name):
    return [round(d["minDistMean"], 1) for d in sweep_agent(sweep, name)["data"]]


def metrics_min(name):
    for a in metrics["agents"]:
        if a["name"] == name:
            return a["aggregate"]["minDistanceToGas"]
    raise SystemExit(f"agent {name} not in metrics")


# --- data (matches slides.js) ---
journey_labels = ["route-only baseline", "naive lobster", "smart lobster"]
journey_names = ["baseline_agent", "dumb_lobster_agent", "smart_lobster_agent"]
journey_dist = [round(metrics_min(n)["mean"], 1) for n in journey_names]

ow_smart = min_dist(oneway, "smart_lobster_agent")
ow_baseline = min_dist(oneway, "baseline_agent")
tw_good = min_dist(twoway, "greedy_gas_agent_tuned")
tw_untuned = min_dist(twoway, "greedy_gas_agent")
sl_twoway = min_dist(slobtwoway, "smart_lobster_agent")
sr_smart = min_dist(samplerate, "smart_lobster_agent")
sr_dumb = min_dist(samplerate, "dumb_lobster_agent")
sr_gradient = min_dist(samplerate, "gradient_agent")

smart_floor = f"{ow_smart[0]:.0f}"
smart_high = f"{ow_smart[-1]:.0f}"
good_zero = f"{tw_good[0]:.0f}"

# --- colors ---
C = {
    "twoway": RGBColor(0x08, 0x91, 0xB2),
    "oneway": RGBColor(0xE1, 0x1D, 0x48),
    "baseline": RGBColor(0x94, 0xA3, 0xB8),
    "untuned": RGBColor(0xD9, 0x77, 0x06),
    "dumb": RGBColor(0x7C, 0x3A, 0xED),
}
TEXT = RGBColor(0x1E, 0x29, 0x3B)
MUTED = RGBColor(0x64, 0x74, 0x8B)
ACCENT = RGBColor(0x08, 0x91, 0xB2)
BG = RGBColor(0xF8, 0xFA, 0xFC)

noise_labels = [("0" if n == 0 else str(n)) for n in noise]
interval_labels = [(str(v) if v < 1 else f"{v:g}s") for v in intervals]

prs = Presentation()
prs.slide_width = Inches(13.333)
prs.slide_height = Inches(7.5)
BLANK = prs.slide_layouts[6]
SW = prs.slide_width


def add_slide():
    s = prs.slides.add_slide(BLANK)
    bg = s.background.fill
    bg.solid()
    bg.fore_color.rgb = BG
    return s


def textbox(slide, left, top, width, height, runs, align=PP_ALIGN.LEFT, anchor=MSO_ANCHOR.TOP, space_after=6):
    tb = slide.shapes.add_textbox(left, top, width, height)
    tf = tb.text_frame
    tf.word_wrap = True
    tf.vertical_anchor = anchor
    first = True
    for text, size, color, bold in runs:
        p = tf.paragraphs[0] if first else tf.add_paragraph()
        first = False
        p.alignment = align
        p.space_after = Pt(space_after)
        r = p.add_run()
        r.text = text
        r.font.size = Pt(size)
        r.font.color.rgb = color
        r.font.bold = bold
        r.font.name = "Helvetica Neue"
    return tb


def header(slide, kicker, title, subtitle):
    textbox(slide, Inches(0.7), Inches(0.35), Inches(12), Inches(0.4),
            [(kicker.upper(), 13, ACCENT, True)])
    textbox(slide, Inches(0.7), Inches(0.7), Inches(12), Inches(0.9),
            [(title, 32, TEXT, True)])
    textbox(slide, Inches(0.7), Inches(1.55), Inches(12), Inches(0.5),
            [(subtitle, 14, MUTED, False)])


def finding(slide, top, parts, size=17):
    # parts: list of (text, bold)
    tb = slide.shapes.add_textbox(Inches(0.7), top, Inches(12), Inches(1.0))
    tf = tb.text_frame
    tf.word_wrap = True
    p = tf.paragraphs[0]
    for text, bold in parts:
        r = p.add_run()
        r.text = text
        r.font.size = Pt(size)
        r.font.bold = bold
        r.font.color.rgb = ACCENT if bold else TEXT
        r.font.name = "Helvetica Neue"
    return tb


def style_line_series(series, color, width, dash=None, markers=True):
    line = series.format.line
    line.color.rgb = color
    line.width = Pt(width)
    if dash is not None:
        line.dash_style = dash
    if markers:
        m = series.marker
        m.style = XL_MARKER_STYLE.CIRCLE
        m.size = 6
        m.format.fill.solid()
        m.format.fill.fore_color.rgb = color
        m.format.line.color.rgb = color


def config_value_axis(chart, ymax, ymin=0):
    va = chart.value_axis
    va.minimum_scale = ymin
    va.maximum_scale = ymax
    va.has_major_gridlines = True
    va.has_minor_gridlines = False
    va.tick_labels.font.size = Pt(11)
    va.tick_labels.font.color.rgb = MUTED
    va.format.line.color.rgb = RGBColor(0xE2, 0xE8, 0xF0)
    va.major_gridlines.format.line.color.rgb = RGBColor(0xE9, 0xEE, 0xF4)
    va.major_gridlines.format.line.width = Pt(0.75)


def config_cat_axis(chart, title):
    ca = chart.category_axis
    ca.tick_labels.font.size = Pt(11)
    ca.tick_labels.font.color.rgb = MUTED
    ca.format.line.color.rgb = RGBColor(0xE2, 0xE8, 0xF0)
    ca.has_title = True
    ca.axis_title.text_frame.text = title
    r = ca.axis_title.text_frame.paragraphs[0].runs[0]
    r.font.size = Pt(12)
    r.font.color.rgb = MUTED
    r.font.bold = False


def config_legend(chart):
    chart.has_legend = True
    chart.legend.position = XL_LEGEND_POSITION.BOTTOM
    chart.legend.include_in_layout = False
    chart.legend.font.size = Pt(12)
    chart.legend.font.color.rgb = TEXT


CHART_L = Inches(0.7)
CHART_W = Inches(12)


def line_chart(slide, top, height, categories, series_defs, cat_title, ymax, ymin=0):
    """series_defs: list of dict(name, data, color, width, dash, markers)."""
    cd = CategoryChartData()
    cd.categories = categories
    for sd in series_defs:
        cd.add_series(sd["name"], sd["data"])
    gframe = slide.shapes.add_chart(XL_CHART_TYPE.LINE_MARKERS, CHART_L, top, CHART_W, height, cd)
    chart = gframe.chart
    chart.font.name = "Helvetica Neue"
    for series, sd in zip(chart.plots[0].series, series_defs):
        style_line_series(series, sd["color"], sd["width"], sd.get("dash"), sd.get("markers", True))
    config_value_axis(chart, ymax, ymin)
    config_cat_axis(chart, cat_title)
    config_legend(chart)
    # transparent plot/chart area
    chart.plots[0].has_major_gridlines = True
    return chart


# ============ SLIDE 1 ============
s = add_slide()
header(s, "The problem",
       "Finding a gas plume with an increasing-only sensor",
       f"Three approaches, {metrics_runs:,} randomized runs each.")
cd = CategoryChartData()
cd.categories = journey_labels
cd.add_series("min distance to gas (m)", journey_dist)
gframe = s.shapes.add_chart(XL_CHART_TYPE.BAR_CLUSTERED, Inches(0.7), Inches(2.15), Inches(12), Inches(3.6), cd)
chart = gframe.chart
chart.font.name = "Helvetica Neue"
chart.has_legend = False
plot = chart.plots[0]
plot.has_data_labels = True
plot.data_labels.number_format = '0" m"'
plot.data_labels.number_format_is_linked = False
plot.data_labels.font.size = Pt(12)
plot.data_labels.font.color.rgb = TEXT
bar_colors = [C["baseline"], C["dumb"], C["oneway"]]
series = plot.series[0]
for i, pt in enumerate(series.points):
    pt.format.fill.solid()
    pt.format.fill.fore_color.rgb = bar_colors[i]
config_value_axis(chart, 175)
ca = chart.category_axis
ca.tick_labels.font.size = Pt(13)
ca.tick_labels.font.color.rgb = TEXT
ca.format.line.color.rgb = RGBColor(0xE2, 0xE8, 0xF0)
finding(s, Inches(6.05), [
    ("Q1: can we find it? ", True),
    ("Yes. Baseline never nears the plume (~", False),
    (f"{journey_dist[0]:.0f}m", False),
    ("); naive lobster does better; ", False),
    ("smart lobster", True),
    (f" (closed-loop hill-climbing) is best at ~{journey_dist[2]:.0f}m.", False),
])

# ============ SLIDE 2 ============
s = add_slide()
header(s, "Question 2",
       "How accurate does the sensor need to be?",
       f"Gaussian noise σ = 0 → {max_noise}. Smart lobster vs. gas-ignoring baseline.")
line_chart(s, Inches(2.1), Inches(3.6), noise_labels, [
    dict(name="smart lobster (one-way)", data=ow_smart, color=C["oneway"], width=3),
    dict(name="baseline (ignores gas)", data=ow_baseline, color=C["baseline"], width=2),
], "sensor noise σ", 175)
finding(s, Inches(6.05), [
    ("Degradation is ", False), ("gentle", True),
    (f": ~{smart_floor}m through σ≈0.5, drifting to ~{smart_high}m by σ={max_noise}. No cliff.", False),
])

# ============ SLIDE 3 ============
s = add_slide()
header(s, "Question 3",
       "What if the sensor could read down too?",
       "Same noise sweep, a two-way sensor, and a simple gradient-following agent.")
line_chart(s, Inches(2.1), Inches(3.6), noise_labels, [
    dict(name="two-way agent (good)", data=tw_good, color=C["twoway"], width=3.5),
    dict(name="smart lobster + two-way sensor", data=sl_twoway, color=C["dumb"], width=2.5, dash=DASH),
    dict(name="one-way agent (best: smart lobster)", data=ow_smart, color=C["oneway"], width=2.5),
    dict(name="baseline (ignores gas)", data=ow_baseline, color=C["baseline"], width=2),
], "sensor noise σ", 300)
finding(s, Inches(6.05), [
    ("A good ", False), ("two-way agent", True),
    (f" drives straight to the source (~{good_zero}m) and ", False),
    ("holds across the whole noise range", True),
    (". It removes the plateau — precision stops being the bottleneck.", False),
])

# ============ SLIDE 4 ============
s = add_slide()
header(s, "Question 4",
       "How often must the sensor sample?",
       "Two-way, noise-free sensor — readings arrive every few seconds.")
line_chart(s, Inches(2.1), Inches(3.6), interval_labels, [
    dict(name="smart lobster", data=sr_smart, color=C["twoway"], width=3.5),
    dict(name="naive lobster", data=sr_dumb, color=C["dumb"], width=2.5),
    dict(name="gradient agent", data=sr_gradient, color=C["oneway"], width=2.5),
], "seconds between samples", 175)
finding(s, Inches(6.05), [
    ("Smart lobster", True),
    (" holds up best — close out to a sample every ~2s, then degrades past ~5s. The others never get within ~45m even at full speed; by ~20s between readings all three match the baseline.", False),
], size=15)

# ============ SLIDE 5 ============
s = add_slide()
header(s, "Looking ahead",
       "This is just the start",
       "The increasing-only sensor already finds plumes; the team is now building a two-way version.")
line_chart(s, Inches(2.1), Inches(3.4), noise_labels, [
    dict(name="two-way (good config)", data=tw_good, color=C["twoway"], width=3.5),
    dict(name="two-way (untuned — stalls at σ=0)", data=tw_untuned, color=C["untuned"], width=2.5, dash=DASH),
], "sensor noise σ", 175)
finding(s, Inches(5.75), [
    ("The simulator ", False), ("de-risks it before it's built", True),
    (" — even a simple agent drives straight to the source and holds up as noise grows.", False),
], size=16)
textbox(s, Inches(0.7), Inches(6.55), Inches(12), Inches(0.8),
        [("Method note: our first two-way agent seemed to improve with noise — but that was a bug (it stalled at σ=0; noise just jiggled it loose). Fixing it revealed the real story: model artifact, not result.", 12, MUTED, False)])

out = os.path.join(LOGS, "slides.pptx")
prs.save(out)
print("Wrote", out)
