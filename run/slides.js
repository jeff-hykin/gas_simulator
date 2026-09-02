#!/usr/bin/env -S deno run -A

// 5-minute presentation deck, built to tell one story:
//   Hook → tried approaches → Q1 can-we-find-it → Q2 how-accurate-must-the-
//   sensor-be → Q3 what-if-two-way → takeaway (reversible > accurate) + the
//   honesty twist (the "noise helps" artifact).
//
// Driven entirely by the two 20-run noise sweeps:
//   logs/oneway_scurve_20.json   (only-increasing sensor)
//   logs/twoway_tuned_20.json    (two-way sensor, tuned + untuned greedy)

import { parseArgs } from 'https://deno.land/std@0.224.0/cli/parse_args.ts'
import { join } from 'https://deno.land/std@0.224.0/path/mod.ts'

const args = parseArgs(Deno.args, {
    string: ['oneway', 'twoway', 'slobtwoway', 'samplerate', 'metrics', 'output'],
    default: {
        oneway: 'logs/oneway_scurve_20.json',
        twoway: 'logs/twoway_tuned_20.json',
        slobtwoway: 'logs/smart_lobster_twoway_20.json',
        samplerate: 'logs/sample_rate_compare.json',
        metrics: 'logs/metrics.json',
        output: 'logs/slides.html',
    },
})

const resolve = (p) => (p.startsWith('/') ? p : join(Deno.cwd(), p))

const oneway = JSON.parse(await Deno.readTextFile(resolve(args.oneway)))
const twoway = JSON.parse(await Deno.readTextFile(resolve(args.twoway)))
const slobtwoway = JSON.parse(await Deno.readTextFile(resolve(args.slobtwoway)))
const samplerate = JSON.parse(await Deno.readTextFile(resolve(args.samplerate)))
const metrics = JSON.parse(await Deno.readTextFile(resolve(args.metrics)))
const outputPath = resolve(args.output)

const noise = oneway.meta.noiseLevels
const runs = oneway.meta.runs
const seconds = oneway.meta.seconds

function agent(sweep, name) {
    const found = sweep.agents.find((a) => a.name === name)
    if (!found) { throw new Error(`agent ${name} not found in sweep`) }
    return found
}
function minDist(sweep, name) {
    return agent(sweep, name).data.map((d) => +d.minDistMean.toFixed(1))
}
function minStd(sweep, name) {
    return agent(sweep, name).data.map((d) => +d.minDistStd.toFixed(1))
}

// Slide 1 — the journey (closest approach, no noise, 1,000-run eval)
const metricsRuns = metrics.meta.runs
const journeyNames = ['baseline_agent', 'dumb_lobster_agent', 'smart_lobster_agent']
const journeyLabels = ['route-only baseline', 'naive lobster', 'smart lobster']
const metricsAgent = (name) => metrics.agents.find((a) => a.name === name).aggregate.minDistanceToGas
const journeyDist = journeyNames.map((n) => +metricsAgent(n).mean.toFixed(1))
const journeyStd = journeyNames.map((n) => +metricsAgent(n).std.toFixed(1))

// Slide 2 — Q2: one-way s-curve (best one-way agent + baseline reference)
const owSmart = minDist(oneway, 'smart_lobster_agent')
const owBaseline = minDist(oneway, 'baseline_agent')

// Slide 3 — Q3: crossover (good two-way vs best one-way vs baseline)
const twGood = minDist(twoway, 'greedy_gas_agent_tuned')
const twGoodStd = minStd(twoway, 'greedy_gas_agent_tuned')
const slTwoway = minDist(slobtwoway, 'smart_lobster_agent')

// Slide 4 — Q4: sample rate (two-way, noise-free, varying seconds between samples)
const srIntervals = samplerate.meta.intervals
const srSmart = minDist(samplerate, 'smart_lobster_agent')
const srDumb = minDist(samplerate, 'dumb_lobster_agent')
const srGradient = minDist(samplerate, 'gradient_agent')

// Slide 5 — the twist (good two-way vs untuned two-way)
const twUntuned = minDist(twoway, 'greedy_gas_agent')

const safeJson = (obj) => JSON.stringify(obj).replace(/<\//g, '<\\/')

const smartFloor = owSmart[0].toFixed(0)
const smartHigh = owSmart[owSmart.length - 1].toFixed(0)
const goodZero = twGood[0].toFixed(0)
const maxNoise = noise[noise.length - 1]

const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Gas Simulator — Finding a Plume with a Crude Sensor</title>
  <script src="https://cdn.plot.ly/plotly-2.35.2.min.js"><\/script>
  <style>
    :root { --bg:#f8fafc; --card:#fff; --border:#e2e8f0; --text:#1e293b; --muted:#64748b; --accent:#0891b2; }
    * { box-sizing:border-box; margin:0; }
    body { background:var(--bg); color:var(--text); font-family:-apple-system,BlinkMacSystemFont,system-ui,sans-serif; }
    .slide { min-height:100vh; padding:48px 64px; display:flex; flex-direction:column; justify-content:center; border-bottom:2px solid var(--border); }
    h1 { font-size:42px; font-weight:700; margin-bottom:8px; letter-spacing:-0.03em; }
    .kicker { font-size:15px; font-weight:600; color:var(--accent); text-transform:uppercase; letter-spacing:0.08em; margin-bottom:8px; }
    .subtitle { color:var(--muted); font-size:16px; margin-bottom:28px; max-width:900px; line-height:1.5; }
    .chart-row { display:flex; gap:24px; margin-bottom:22px; }
    .chart-box { flex:1; background:var(--card); border:1px solid var(--border); border-radius:12px; padding:16px; box-shadow:0 1px 3px rgba(0,0,0,0.06); }
    .chart-box h3 { font-size:14px; font-weight:600; margin-bottom:8px; color:var(--muted); }
    .finding { font-size:18px; line-height:1.6; max-width:900px; margin-bottom:12px; }
    .finding strong { color:var(--accent); }
    .stat-row { display:flex; gap:16px; margin-bottom:24px; flex-wrap:wrap; }
    .stat { background:var(--card); border:1px solid var(--border); border-radius:10px; padding:16px 24px; min-width:150px; box-shadow:0 1px 3px rgba(0,0,0,0.06); }
    .stat-label { font-size:11px; text-transform:uppercase; letter-spacing:0.08em; color:var(--muted); margin-bottom:4px; }
    .stat-value { font-size:28px; font-weight:600; font-variant-numeric:tabular-nums; }
    .stat-value small { font-size:14px; font-weight:400; color:var(--muted); }
    @media print {
      body { background:white; -webkit-print-color-adjust:exact; print-color-adjust:exact; }
      .slide { page-break-after:always; page-break-inside:avoid; min-height:auto; max-height:100vh; padding:22px 30px; border-bottom:none; justify-content:flex-start; overflow:hidden; }
      .slide:last-child { page-break-after:auto; }
      .chart-box [id] { height:300px !important; }
      h1 { font-size:26px; } .subtitle { font-size:12px; margin-bottom:14px; } .finding { font-size:13px; margin-bottom:6px; }
      .stat-value { font-size:18px; } .kicker { font-size:11px; }
    }
  </style>
</head>
<body>

<!-- SLIDE 1: Hook + the journey (Q1) -->
<div class="slide">
  <div class="kicker">The problem</div>
  <h1>Finding a gas plume with an increasing-only sensor</h1>
  <p class="subtitle">Three approaches, ${metricsRuns.toLocaleString()} randomized runs each.</p>

  <div class="chart-row">
    <div class="chart-box">
      <h3>Closest approach to gas source, no noise (lower = better)</h3>
      <div id="s1-journey" style="height:360px;"></div>
    </div>
  </div>
  <p class="finding"><strong>Q1: can we find it?</strong> Yes. Baseline never nears the plume (~${journeyDist[0].toFixed(0)}m); naive lobster does better; <strong>smart lobster</strong> (closed-loop hill-climbing) is best at ~${journeyDist[2].toFixed(0)}m.</p>
</div>

<!-- SLIDE 2: Q2 how accurate must the sensor be -->
<div class="slide">
  <div class="kicker">Question 2</div>
  <h1>How accurate does the sensor need to be?</h1>
  <p class="subtitle">Gaussian noise &sigma; = 0 &rarr; ${maxNoise}. Smart lobster vs. gas-ignoring baseline.</p>

  <div class="chart-row">
    <div class="chart-box">
      <h3>Min distance to gas vs. sensor noise &sigma;</h3>
      <div id="s2-scurve" style="height:380px;"></div>
    </div>
  </div>
  <p class="finding">Degradation is <strong>gentle</strong>: ~${smartFloor}m through &sigma;&asymp;0.5, drifting to ~${smartHigh}m by &sigma;=${maxNoise}. No cliff.</p>
</div>

<!-- SLIDE 3: Q3 what if two-way -->
<div class="slide">
  <div class="kicker">Question 3</div>
  <h1>What if the sensor could read <em>down</em> too?</h1>
  <p class="subtitle">Same noise sweep, a two-way sensor, and a simple gradient-following agent.</p>

  <div class="chart-row">
    <div class="chart-box">
      <h3>Min distance to gas vs. noise &mdash; two-way vs. one-way</h3>
      <div id="s3-crossover" style="height:400px;"></div>
    </div>
  </div>
  <p class="finding">A good <strong>two-way agent</strong> drives straight to the source (~${goodZero}m) and <strong>holds across the whole noise range</strong>. It removes the plateau &mdash; precision stops being the bottleneck.</p>
</div>

<!-- SLIDE 4: Q4 how often must the sensor sample -->
<div class="slide">
  <div class="kicker">Question 4</div>
  <h1>How often must the sensor sample?</h1>
  <p class="subtitle">Two-way, noise-free sensor &mdash; but readings arrive only every few seconds. Smart lobster vs. naive lobster vs. gradient agent.</p>

  <div class="chart-row">
    <div class="chart-box">
      <h3>Min distance to gas vs. seconds between samples</h3>
      <div id="s4-samplerate" style="height:400px;"></div>
    </div>
  </div>
  <p class="finding"><strong>Smart lobster</strong> holds up best &mdash; it stays close out to a sample every ~2s, then degrades past ~5s. The others never get within ~45m even at full speed. By ~20s between readings, all three are no better than the gas-ignoring baseline.</p>
</div>

<!-- SLIDE 5: this is just the start -->
<div class="slide">
  <div class="kicker">Looking ahead</div>
  <h1>This is just the start</h1>
  <p class="subtitle">The increasing-only sensor already finds plumes; the team is now building a <strong>two-way</strong> version.</p>

  <div class="chart-row">
    <div class="chart-box">
      <h3>The honesty check: "noise helps" was a bug, not a finding</h3>
      <div id="s5-twist" style="height:360px;"></div>
    </div>
  </div>
  <p class="finding">The simulator <strong>de-risks it before it's built</strong> &mdash; even a simple agent drives straight to the source and holds up as noise grows.</p>
  <p class="finding" style="font-size:15px;color:var(--muted);">Method note: our first two-way agent seemed to improve with noise &mdash; but that was a bug (it stalled at &sigma;=0; noise just jiggled it loose). Fixing it revealed the real story: model artifact, not result.</p>
</div>

<script>
const COLORS = { twoway:'#0891b2', oneway:'#e11d48', baseline:'#94a3b8', untuned:'#d97706', dumb:'#7c3aed' }
const TEXT='#1e293b', MUTED='#64748b', GRID='rgba(100,116,139,0.15)'
const EPS = 0.005
const NOISE = ${safeJson(noise)}
const X = NOISE.map((n) => n === 0 ? EPS : n)
const NOISE_XAXIS = {
  type:'log', autorange:true,
  tickvals:[0.005,0.05,0.1,0.2,0.5,1.0,1.5],
  ticktext:['0','0.05','0.1','0.2','0.5','1.0','1.5'],
  title:{text:'sensor noise \\u03C3',font:{color:MUTED,size:12}},
  gridcolor:GRID,linecolor:GRID,zerolinecolor:GRID,tickcolor:GRID,tickfont:{color:MUTED},
}
const BL = {
  paper_bgcolor:'transparent', plot_bgcolor:'transparent',
  font:{color:TEXT,family:'-apple-system,system-ui,sans-serif',size:12},
  yaxis:{gridcolor:GRID,linecolor:GRID,zerolinecolor:GRID,tickcolor:GRID,tickfont:{color:MUTED}},
  margin:{l:64,r:24,t:12,b:80}, showlegend:true,
  legend:{orientation:'h',y:-0.18,font:{color:TEXT,size:12},bgcolor:'transparent'},
  hoverlabel:{bgcolor:'#fff',bordercolor:'#e2e8f0',font:{color:TEXT}},
}
const CFG = {displayModeBar:false,responsive:true}
const YDIST = {title:{text:'min distance to gas, meters (lower = better)',font:{color:MUTED,size:12}},range:[0,175],gridcolor:GRID,linecolor:GRID,zerolinecolor:GRID,tickcolor:GRID,tickfont:{color:MUTED}}

function distLine(name, data, color, width) {
  return {
    type:'scatter', mode:'lines+markers', name,
    x:X, y:data.map((v) => v === 0 ? EPS : v),
    line:{color,width:width||2.5}, marker:{color,size:7},
    hovertemplate:'<b>'+name+'</b><br>\\u03C3=%{x}<br>%{y:.0f}m<extra></extra>',
  }
}

const INTERVALS = ${safeJson(srIntervals)}
const INTERVAL_XAXIS = {
  type:'log', autorange:true,
  tickvals:INTERVALS, ticktext:INTERVALS.map((v) => v < 1 ? v.toString() : v + 's'),
  title:{text:'seconds between samples',font:{color:MUTED,size:12}},
  gridcolor:GRID,linecolor:GRID,zerolinecolor:GRID,tickcolor:GRID,tickfont:{color:MUTED},
}
function intervalLine(name, data, color, width) {
  return {
    type:'scatter', mode:'lines+markers', name,
    x:INTERVALS, y:data.map((v) => v === 0 ? EPS : v),
    line:{color,width:width||2.5}, marker:{color,size:7},
    hovertemplate:'<b>'+name+'</b><br>%{x}s between samples<br>%{y:.0f}m<extra></extra>',
  }
}

// ── Slide 1: the journey ──
Plotly.newPlot('s1-journey', [{
  type:'bar', orientation:'h',
  y:${safeJson(journeyLabels)}, x:${safeJson(journeyDist)},
  error_x:{type:'data',array:${safeJson(journeyStd)},visible:true,color:MUTED,thickness:1.5,width:6},
  marker:{color:[COLORS.baseline, COLORS.dumb, COLORS.oneway]},
  hovertemplate:'%{y}<br>%{x:.0f}m<extra></extra>',
}], {...BL, showlegend:false, xaxis:{title:{text:'min distance to gas, meters (lower = better)',font:{color:MUTED,size:12}},range:[0,175],gridcolor:GRID,linecolor:GRID,zerolinecolor:GRID,tickcolor:GRID,tickfont:{color:MUTED}}, yaxis:{automargin:true,tickfont:{color:TEXT,size:13}}, margin:{l:150,r:24,t:12,b:56}}, CFG)

// ── Slide 2: one-way s-curve ──
Plotly.newPlot('s2-scurve', [
  distLine('smart lobster (one-way)', ${safeJson(owSmart)}, COLORS.oneway, 3),
  distLine('baseline (ignores gas)', ${safeJson(owBaseline)}, COLORS.baseline, 2),
], {...BL, xaxis:NOISE_XAXIS, yaxis:YDIST}, CFG)

// ── Slide 3: crossover ──
Plotly.newPlot('s3-crossover', [
  distLine('two-way agent (good)', ${safeJson(twGood)}, COLORS.twoway, 3.5),
  {...distLine('smart lobster + two-way sensor', ${safeJson(slTwoway)}, COLORS.dumb, 2.5), line:{color:COLORS.dumb,width:2.5,dash:'dash'}},
  distLine('one-way agent (best: smart lobster)', ${safeJson(owSmart)}, COLORS.oneway, 2.5),
  distLine('baseline (ignores gas)', ${safeJson(owBaseline)}, COLORS.baseline, 2),
], {...BL, xaxis:NOISE_XAXIS, yaxis:{...YDIST, range:[0,300]}}, CFG)

// ── Slide 4: sample rate ──
Plotly.newPlot('s4-samplerate', [
  intervalLine('smart lobster', ${safeJson(srSmart)}, COLORS.twoway, 3.5),
  intervalLine('naive lobster', ${safeJson(srDumb)}, COLORS.dumb, 2.5),
  intervalLine('gradient agent', ${safeJson(srGradient)}, COLORS.oneway, 2.5),
], {...BL, xaxis:INTERVAL_XAXIS, yaxis:YDIST}, CFG)

// ── Slide 5: the twist ──
Plotly.newPlot('s5-twist', [
  distLine('two-way (good config)', ${safeJson(twGood)}, COLORS.twoway, 3.5),
  {...distLine('two-way (untuned \\u2014 stalls at \\u03C3=0)', ${safeJson(twUntuned)}, COLORS.untuned, 2.5), line:{color:COLORS.untuned,width:2.5,dash:'dot'}},
], {...BL, xaxis:NOISE_XAXIS, yaxis:YDIST}, CFG)

// ── Print resize ──
const PRINT_HEIGHT = 300
const allChartIds = ['s1-journey','s2-scurve','s3-crossover','s4-samplerate','s5-twist']
const originalHeights = {}
window.addEventListener('beforeprint', () => {
  for (const id of allChartIds) {
    const el = document.getElementById(id); if (!el) continue
    originalHeights[id] = el.style.height
    el.style.height = PRINT_HEIGHT + 'px'; Plotly.relayout(id, {height:PRINT_HEIGHT})
  }
})
window.addEventListener('afterprint', () => {
  for (const id of allChartIds) {
    const el = document.getElementById(id); if (!el || !originalHeights[id]) continue
    el.style.height = originalHeights[id]; Plotly.relayout(id, {height:parseInt(originalHeights[id])})
  }
})
<\/script>
</body>
</html>`

await Deno.writeTextFile(outputPath, html)
console.log(`Wrote ${outputPath}`)
