#!/usr/bin/env -S deno run -A

// The "money slide": one picture answering Q2 (how accurate must a one-way
// sensor be?) and Q3 (how good with a two-way sensor?).
//
// Left panel  — the answer: a competent two-way agent is near-optimal at zero
//               noise and stays flat-close across the whole noise range, while
//               the best one-way agent is stuck ~3x farther and slowly degrades.
// Right panel — the caveat: the untuned greedy "improves with noise" is a model
//               artifact (it stalls at zero noise), NOT a property of two-way
//               sensing. A good two-way agent removes that pathology.

import { join } from 'https://deno.land/std@0.224.0/path/mod.ts'

const twoway = JSON.parse(await Deno.readTextFile(join(Deno.cwd(), 'logs/twoway_tuned_20.json')))
const oneway = JSON.parse(await Deno.readTextFile(join(Deno.cwd(), 'logs/oneway_scurve_20.json')))

const noise = twoway.meta.noiseLevels

function series(sweep, agentName) {
    const agent = sweep.agents.find(a => a.name === agentName)
    if (!agent) { throw new Error(`agent ${agentName} not in sweep`) }
    return {
        mean: agent.data.map(d => d.minDistMean),
        std: agent.data.map(d => d.minDistStd),
    }
}

const goodTwoWay = series(twoway, 'greedy_gas_agent_tuned')
const untunedTwoWay = series(twoway, 'greedy_gas_agent')
const bestOneWay = series(oneway, 'smart_lobster_agent')
const baseline = series(oneway, 'baseline_agent')

function safeJson(obj) {
    return JSON.stringify(obj).replace(/<\//g, '<\\/')
}

const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Gas Simulator — Sensor Story</title>
  <script src="https://cdn.plot.ly/plotly-2.35.2.min.js"><\/script>
  <style>
    :root { --bg:#f8fafc; --card:#fff; --border:#e2e8f0; --text:#1e293b; --muted:#64748b; }
    * { box-sizing:border-box; margin:0; }
    body { background:var(--bg); color:var(--text); font-family:-apple-system,system-ui,sans-serif; padding:32px 48px; }
    h1 { font-size:34px; font-weight:700; letter-spacing:-0.03em; margin-bottom:6px; }
    .subtitle { color:var(--muted); font-size:15px; margin-bottom:24px; }
    .chart-row { display:flex; gap:24px; margin-bottom:20px; }
    .chart-box { flex:1; background:var(--card); border:1px solid var(--border); border-radius:12px; padding:16px; }
    .chart-box h3 { font-size:14px; font-weight:600; margin-bottom:8px; }
    .chart-box .note { font-size:12px; color:var(--muted); margin-bottom:8px; }
    .finding { font-size:16px; line-height:1.6; max-width:1000px; margin-bottom:10px; }
    .finding strong { color:#0891b2; }
  </style>
</head>
<body>
  <h1>How good a gas sensor do we need?</h1>
  <p class="subtitle">Closest approach to the gas source vs. sensor noise &sigma; (0 &rarr; 1.5). 20 runs &times; ${twoway.meta.seconds.toLocaleString()}s per level. Lower = better; baseline &asymp;150 means "never found it."</p>

  <div class="chart-row">
    <div class="chart-box">
      <h3>The answer</h3>
      <p class="note">A competent two-way agent is near-optimal and robust; the best one-way agent stays ~3&times; farther and slowly degrades.</p>
      <div id="answer" style="height:420px;"></div>
    </div>
    <div class="chart-box">
      <h3>The caveat: "noise helps" is a model bug, not a sensor property</h3>
      <p class="note">The untuned greedy stalls at zero noise; noise just jitters it out of its own trap. Fixing the config removes the pathology.</p>
      <div id="caveat" style="height:420px;"></div>
    </div>
  </div>

  <p class="finding"><strong>Q2 — one-way sensor:</strong> the best one-way agent never gets closer than ~65u even with a perfect sensor (the only-increasing plateau caps it), and drifts to ~120u as noise rises to &sigma;=1. Gentle degradation, no sharp cliff.</p>
  <p class="finding"><strong>Q3 — two-way sensor:</strong> a good two-way agent reaches the source (~0&ndash;16u) at zero noise and <strong>stays there across the entire noise range</strong>. Two-way removes the plateau barrier, so precision stops being the limiting factor.</p>

<script>
const NOISE = ${safeJson(noise)}
const EPS = 0.005
const X = NOISE.map(n => n === 0 ? EPS : n)
const MUTED = '#64748b', GRID = 'rgba(100,116,139,0.15)'
const NOISE_XAXIS = {
  type:'log', autorange:true,
  tickvals:[0.005,0.05,0.1,0.2,0.5,1.0,1.5],
  ticktext:['0','0.05','0.1','0.2','0.5','1.0','1.5'],
  title:{text:'sensor noise \\u03C3',font:{color:MUTED,size:12}},
  gridcolor:GRID,linecolor:GRID,zerolinecolor:GRID,tickcolor:GRID,tickfont:{color:MUTED},
}
const BL = {
  paper_bgcolor:'transparent', plot_bgcolor:'transparent',
  font:{color:'#1e293b',family:'-apple-system,system-ui,sans-serif',size:12},
  yaxis:{title:{text:'min distance to gas (lower = better)',font:{color:MUTED,size:12}},
         gridcolor:GRID,linecolor:GRID,zerolinecolor:GRID,tickcolor:GRID,tickfont:{color:MUTED},range:[0,175]},
  margin:{l:60,r:20,t:10,b:80},
  showlegend:true, legend:{orientation:'h',y:-0.18,font:{size:12}},
  hoverlabel:{bgcolor:'#fff',bordercolor:'#e2e8f0'},
}
const CFG = {displayModeBar:false,responsive:true}

function line(name, data, color, width) {
  return {
    type:'scatter', mode:'lines+markers', name,
    x:X, y:data.mean,
    line:{color,width:width||2.5}, marker:{color,size:7},
    hovertemplate:'<b>'+name+'</b><br>\\u03C3=%{x}<br>%{y:.0f}u<extra></extra>',
  }
}

const goodTwoWay = ${safeJson(goodTwoWay)}
const bestOneWay = ${safeJson(bestOneWay)}
const baseline = ${safeJson(baseline)}
const untuned = ${safeJson(untunedTwoWay)}

Plotly.newPlot('answer', [
  line('two-way agent (good)', goodTwoWay, '#0891b2', 3.5),
  line('one-way agent (best: smart_lobster)', bestOneWay, '#e11d48'),
  line('baseline (ignores gas)', baseline, '#94a3b8', 2),
], {...BL, xaxis:NOISE_XAXIS}, CFG)

Plotly.newPlot('caveat', [
  {...line('two-way agent (good config)', goodTwoWay, '#0891b2', 3.5)},
  {...line('two-way agent (untuned \\u2014 stalls)', untuned, '#d97706'),
   line:{color:'#d97706',width:2.5,dash:'dot'}},
], {...BL, xaxis:NOISE_XAXIS}, CFG)
<\/script>
</body>
</html>`

const outputPath = join(Deno.cwd(), 'logs/story_chart.html')
await Deno.writeTextFile(outputPath, html)
console.log(`Wrote ${outputPath}`)
