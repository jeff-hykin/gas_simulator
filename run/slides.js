#!/usr/bin/env -S deno run -A

import { parseArgs } from 'https://deno.land/std@0.224.0/cli/parse_args.ts'
import { join } from 'https://deno.land/std@0.224.0/path/mod.ts'

const args = parseArgs(Deno.args, {
    string: ['metrics', 'noise-sweep', 'output'],
    default: {
        metrics: 'logs/metrics.json',
        'noise-sweep': 'logs/noise_sweep.json',
        output: 'logs/slides.html',
    },
})

function resolve(p) {
    return p.startsWith('/') ? p : join(Deno.cwd(), p)
}

const metricsPath = resolve(args.metrics)
const noiseSweepPath = resolve(args['noise-sweep'])
const outputPath = resolve(args.output)

let metrics = null
try {
    metrics = JSON.parse(await Deno.readTextFile(metricsPath))
    console.log(`Loaded metrics from ${metricsPath} (${metrics.agents.length} agents, ${metrics.meta.runs} runs)`)
} catch (err) {
    console.error(`Failed to read metrics: ${err.message}`)
    Deno.exit(1)
}

let noiseSweep = null
try {
    noiseSweep = JSON.parse(await Deno.readTextFile(noiseSweepPath))
    console.log(`Loaded noise sweep from ${noiseSweepPath} (${noiseSweep.agents.length} agents, ${noiseSweep.meta.noiseLevels.length} noise levels)`)
} catch {
    console.log(`No noise sweep data at ${noiseSweepPath} (skipping noise charts)`)
}

function safeJson(obj) {
    return JSON.stringify(obj).replace(/<\//g, '<\\/')
}

// Build slide 1 data from metrics
const s1Agents = metrics.agents.map(a => a.name)
const s1MinDists = metrics.agents.map(a => a.aggregate.minDistanceToGas.mean)
const s1MinStds = metrics.agents.map(a => a.aggregate.minDistanceToGas.std)
const s1RouteTimes = metrics.agents.map(a => {
    const agg = a.aggregate.timeToCompleteRoute
    return agg && Number.isFinite(agg.mean) ? agg.mean : null
})
const s1RouteStds = metrics.agents.map(a => {
    const agg = a.aggregate.timeToCompleteRoute
    return agg && Number.isFinite(agg.std) ? agg.std : 0
})

const bestGasAgent = metrics.agents.reduce((best, a) =>
    a.aggregate.minDistanceToGas.mean < best.aggregate.minDistanceToGas.mean ? a : best
)
const bestGasMinDist = bestGasAgent.aggregate.minDistanceToGas
const bestGasWithin50 = bestGasAgent.aggregate.timeToFirstWithin50

const fastestRoute = metrics.agents.reduce((best, a) => {
    const t = a.aggregate.timeToCompleteRoute
    if (!t || !Number.isFinite(t.mean)) { return best }
    if (!best) { return a }
    return t.mean < best.aggregate.timeToCompleteRoute.mean ? a : best
}, null)

// Build slide 2 data from noise sweep (excluding greedy_gas)
let nsData = '[]'
let nsNoise = '[]'
let nsAllData = '[]'
if (noiseSweep) {
    const agents = noiseSweep.agents
        .filter(a => !/greedy_gas/.test(a.name))
        .map(a => ({
            name: a.name.replace(/_agent$/, ''),
            minDist: a.data.map(d => d.minDistMean),
            timeToMin: a.data.map(d => d.agg.timeToMinDistance ? d.agg.timeToMinDistance.mean : 0),
        }))
    nsData = safeJson(agents)
    nsNoise = safeJson(noiseSweep.meta.noiseLevels)
    // All agents including greedy_gas (renamed) for the accidental finding slide
    const allAgents = noiseSweep.agents.map(a => ({
        name: a.name === 'greedy_gas_agent' ? 'two_way_sensor' : a.name.replace(/_agent$/, ''),
        detect: a.data.map(d => d.detectionScore ? d.detectionScore.mean : 0),
    }))
    nsAllData = safeJson(allAgents)
}

// Build slide 3 data from metrics
const rankOrder = [...metrics.agents].sort((a, b) =>
    a.aggregate.minDistanceToGas.mean - b.aggregate.minDistanceToGas.mean
)

const totalSimHours = Math.round(
    (metrics.meta.runs * metrics.meta.seconds * metrics.agents.length +
    (noiseSweep ? noiseSweep.meta.runs * noiseSweep.meta.seconds * noiseSweep.agents.length * noiseSweep.meta.noiseLevels.length : 0))
    / 3600
)

const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Gas Simulator — Findings</title>
  <script src="https://cdn.plot.ly/plotly-2.35.2.min.js"><\/script>
  <style>
    :root { --bg: #f8fafc; --card: #ffffff; --border: #e2e8f0; --text: #1e293b; --muted: #64748b; --accent: #0891b2; }
    * { box-sizing: border-box; margin: 0; }
    body { background: var(--bg); color: var(--text); font-family: -apple-system, BlinkMacSystemFont, system-ui, sans-serif; }
    .slide {
      min-height: 100vh; padding: 48px 64px;
      display: flex; flex-direction: column; justify-content: center;
      border-bottom: 2px solid var(--border);
    }
    h1 { font-size: 42px; font-weight: 700; margin-bottom: 12px; letter-spacing: -0.03em; }
    h2 { font-size: 28px; font-weight: 600; margin-bottom: 8px; letter-spacing: -0.02em; }
    .subtitle { color: var(--muted); font-size: 16px; margin-bottom: 32px; }
    .chart-row { display: flex; gap: 24px; margin-bottom: 24px; }
    .chart-box { flex: 1; background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 16px; box-shadow: 0 1px 3px rgba(0,0,0,0.06); }
    .chart-box h3 { font-size: 14px; font-weight: 500; margin-bottom: 8px; color: var(--muted); }
    .stat-row { display: flex; gap: 16px; margin-bottom: 24px; flex-wrap: wrap; }
    .stat {
      background: var(--card); border: 1px solid var(--border); border-radius: 10px;
      padding: 16px 24px; min-width: 160px; box-shadow: 0 1px 3px rgba(0,0,0,0.06);
    }
    .stat-label { font-size: 11px; text-transform: uppercase; letter-spacing: 0.08em; color: var(--muted); margin-bottom: 4px; }
    .stat-value { font-size: 28px; font-weight: 600; font-variant-numeric: tabular-nums; }
    .stat-value small { font-size: 14px; font-weight: 400; color: var(--muted); }
    .finding { font-size: 18px; line-height: 1.6; max-width: 800px; margin-bottom: 16px; }
    .finding strong { color: var(--accent); }
    .tag { display: inline-block; background: rgba(8,145,178,0.1); color: var(--accent); border-radius: 6px; padding: 2px 10px; font-size: 13px; font-weight: 500; margin-right: 6px; }

    @media print {
      body { background: white; padding: 0; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      .slide {
        page-break-after: always;
        page-break-inside: avoid;
        min-height: auto;
        max-height: 100vh;
        padding: 20px 28px;
        border-bottom: none;
        justify-content: flex-start;
        overflow: hidden;
      }
      .slide:last-child { page-break-after: auto; }
      .chart-row { gap: 10px; margin-bottom: 10px; }
      .chart-box { box-shadow: none; padding: 6px; overflow: hidden; border: 1px solid #e2e8f0; }
      .chart-box h3 { font-size: 10px; margin-bottom: 2px; }
      .chart-box [id] { height: 180px !important; }
      .stat-row { gap: 4px; margin-bottom: 10px; flex-wrap: nowrap; }
      .stat { padding: 6px 8px; min-width: 0; flex: 1; box-shadow: none; }
      .stat-label { font-size: 7px; margin-bottom: 1px; }
      .stat-value { font-size: 16px; }
      .stat-value small { font-size: 9px; }
      h1 { font-size: 24px; margin-bottom: 4px; }
      h2 { font-size: 16px; margin-bottom: 4px; }
      .subtitle { font-size: 11px; margin-bottom: 10px; }
      .finding { font-size: 11px; line-height: 1.3; margin-bottom: 4px; }
      .tag { font-size: 9px; padding: 1px 4px; }
    }
  </style>
</head>
<body>

<!-- SLIDE 1: Overview -->
<div class="slide">
  <h1>Gas Simulator Evaluation</h1>
  <p class="subtitle">How well do agents get to gas plumes with an only-increasing sensor?</p>

  <div class="stat-row">
    <div class="stat"><div class="stat-label">Scenarios</div><div class="stat-value">${metrics.meta.runs.toLocaleString()}</div></div>
    <div class="stat"><div class="stat-label">Sim time each</div><div class="stat-value">${metrics.meta.seconds.toLocaleString()}s</div></div>
    <div class="stat"><div class="stat-label">Maps</div><div class="stat-value">${new Set(metrics.scenarios.map(s => s.mapName)).size}</div></div>
    <div class="stat"><div class="stat-label">Agents tested</div><div class="stat-value">${metrics.agents.length + (noiseSweep ? noiseSweep.agents.length - metrics.agents.length : 0)}</div></div>
    <div class="stat"><div class="stat-label">Noise levels</div><div class="stat-value">${noiseSweep ? noiseSweep.meta.noiseLevels.length : 1}</div></div>
    <div class="stat"><div class="stat-label">Total sim hours</div><div class="stat-value">~${totalSimHours} <small>hrs virtual</small></div></div>
  </div>

  <div class="chart-row">
    <div class="chart-box">
      <h3>Closest approach to gas source (${metrics.meta.runs.toLocaleString()} runs, no noise)</h3>
      <div id="s1-closeness" style="height:320px;"></div>
    </div>
    <div class="chart-box">
      <h3>Route completion time (${metrics.meta.runs.toLocaleString()} runs, no noise)</h3>
      <div id="s1-route" style="height:320px;"></div>
    </div>
  </div>
  <p class="finding"><strong>${bestGasAgent.name.replace(/_agent$/, '')}</strong> gets closest to gas (${bestGasMinDist.mean.toFixed(0)} ± ${bestGasMinDist.std.toFixed(0)}) and reaches within 50 units in ${bestGasWithin50 ? ((bestGasWithin50.n / bestGasWithin50.total) * 100).toFixed(0) : 0}% of runs.${fastestRoute ? ' <strong>' + fastestRoute.name.replace(/_agent$/, '') + '</strong> completes routes fastest but rarely approaches gas.' : ''}</p>
</div>

<!-- SLIDE 2: Noise matters -->
<div class="slide" ${noiseSweep ? '' : 'style="display:none"'}>
  <h1>Sensor Noise Matters</h1>
  <p class="subtitle">Gaussian noise on gas readings (σ = 0 to ${noiseSweep ? noiseSweep.meta.noiseLevels[noiseSweep.meta.noiseLevels.length - 1] : '?'}) &mdash; ${noiseSweep ? noiseSweep.meta.runs : '?'} runs &times; ${noiseSweep ? noiseSweep.meta.seconds.toLocaleString() : '?'}s per level &times; ${noiseSweep ? noiseSweep.agents.length : '?'} agents</p>

  <div class="chart-row">
    <div class="chart-box">
      <h3>Min distance to gas vs noise level</h3>
      <div id="s2-mindist" style="height:380px;"></div>
    </div>
    <div class="chart-box">
      <h3>Time to closest approach</h3>
      <div id="s2-timetomin" style="height:380px;"></div>
    </div>
  </div>
  <p class="finding"><strong>smart_lobster</strong> is the best gas-finder at low noise, but all agents degrade toward baseline by σ=0.5. Gas-following only pays off when sensor noise is low.</p>
</div>

<!-- SLIDE 3: Accidental finding -->
<div class="slide">
  <h1>Accidental Finding</h1>
  <p class="subtitle">What if the sensor could report decreasing values?<br>score = (% time within 100 units) / (1 + (t<sub>50</sub> / τ)²) &nbsp;where τ = 25% of sim time. <br>Rewards staying close <em>and</em> finding gas fast.</p>

  <div class="chart-row">
    <div class="chart-box">
      <h3>Detection score vs noise — all agents including two-way sensor</h3>
      <div style="font-size:12px;color:var(--muted);margin-bottom:4px;"></div>
      <div id="s3-detect" style="height:360px;"></div>
    </div>
  </div>

  <div style="max-width:900px;">
    <p class="finding">A <strong>two_way_sensor</strong> (gas reading goes up <em>and</em> down) was accidentally tested alongside the standard only-increasing sensor agents. Even with a trivial gradient-following approach, it dramatically outperforms all other agents &mdash; especially as noise increases.</p>
    <p class="finding">With noise, the two-way sensor benefits from moment-to-moment fluctuations that let it continuously re-detect and home in on gas sources. The only-increasing sensor locks agents out of re-detection once the reading peaks.</p>
  </div>
</div>

<script>
const COLORS = ['#0891b2','#e11d48','#16a34a','#7c3aed','#94a3b8','#d97706','#60a5fa','#f472b6']
const TEXT = '#1e293b', MUTED = '#64748b', GRID = 'rgba(100,116,139,0.15)'
const BL = {
  paper_bgcolor:'transparent', plot_bgcolor:'transparent',
  font:{color:TEXT,family:'-apple-system,system-ui,sans-serif',size:12},
  xaxis:{gridcolor:GRID,linecolor:GRID,zerolinecolor:GRID,tickcolor:GRID,tickfont:{color:MUTED}},
  yaxis:{gridcolor:GRID,linecolor:GRID,zerolinecolor:GRID,tickcolor:GRID,tickfont:{color:MUTED}},
  margin:{l:60,r:20,t:10,b:50}, showlegend:false,
  hoverlabel:{bgcolor:'#ffffff',bordercolor:'#e2e8f0',font:{color:TEXT}},
}
const CFG = {displayModeBar:false,responsive:true}
const EPS = 1e-5
const NOISE_XAXIS = {
  type:'log',autorange:true,
  tickvals:[0.005,0.01,0.02,0.05,0.1,0.2,0.5,1.0],
  ticktext:['0','0.01','0.02','0.05','0.1','0.2','0.5','1.0'],
  title:{text:'noise \\u03C3',font:{color:MUTED,size:11}},
  gridcolor:GRID,linecolor:GRID,zerolinecolor:GRID,tickcolor:GRID,tickfont:{color:MUTED},
}

// ── Slide 1 ──
const s1Labels = ${safeJson(s1Agents.map(n => n.replace(/_agent$/, '')))}
const s1MinDists = ${safeJson(s1MinDists.map(v => +v.toFixed(1)))}
const s1MinStds = ${safeJson(s1MinStds.map(v => +v.toFixed(1)))}
const s1RouteTimes = ${safeJson(s1RouteTimes.map(v => v != null ? +v.toFixed(1) : 0))}
const s1RouteStds = ${safeJson(s1RouteStds.map(v => +v.toFixed(1)))}

Plotly.newPlot('s1-closeness', [{
  type:'bar', orientation:'h',
  y: s1Labels, x: s1MinDists,
  error_x:{type:'data',array:s1MinStds,visible:true,color:MUTED,thickness:1.5,width:6},
  marker:{color:COLORS},
  hovertemplate:'%{y}<br>%{x:.1f} \\u00B1 %{error_x.array:.1f}<extra></extra>',
}], {...BL, xaxis:{...BL.xaxis,title:{text:'min distance to gas (lower = better)',font:{color:MUTED,size:11}}},yaxis:{...BL.yaxis,automargin:true},margin:{l:120,r:20,t:10,b:50}}, CFG)

Plotly.newPlot('s1-route', [{
  type:'bar',
  x: s1Labels, y: s1RouteTimes,
  error_y:{type:'data',array:s1RouteStds,visible:true,color:MUTED,thickness:1.5,width:6},
  marker:{color:COLORS},
  hovertemplate:'%{x}<br>%{y:.1f}s \\u00B1 %{error_y.array:.1f}<extra></extra>',
}], {...BL, yaxis:{...BL.yaxis,title:{text:'seconds (lower = better)',font:{color:MUTED,size:11}},rangemode:'tozero'},xaxis:{...BL.xaxis,automargin:true},margin:{l:60,r:20,t:10,b:60}}, CFG)

// ── Slide 2 ──
const nsAgents = ${nsData}
const nsNoise = ${nsNoise}.map(n => n === 0 ? 0.005 : n)
const nsLegend = {showlegend:true,legend:{orientation:'h',y:-0.2,font:{color:TEXT,size:11},bgcolor:'transparent'}}

function nsTraces(field, fmt) {
  return nsAgents.map((a,i) => ({
    type:'scatter',mode:'lines+markers',name:a.name,
    x:nsNoise, y:a[field].map(v => v === 0 ? EPS : v),
    line:{color:COLORS[i],width:2.5}, marker:{color:COLORS[i],size:6},
    hovertemplate:'<b>'+a.name+'</b><br>\\u03C3=%{x}<br>'+fmt+': %{y:.4f}<extra></extra>',
  }))
}

Plotly.newPlot('s2-mindist', nsTraces('minDist','dist'), {
  ...BL,...nsLegend,
  xaxis:NOISE_XAXIS,
  yaxis:{...BL.yaxis,title:{text:'min distance to gas (lower = better)',font:{color:MUTED,size:11}},rangemode:'tozero'},
  margin:{l:60,r:20,t:10,b:70},
}, CFG)

Plotly.newPlot('s2-timetomin', nsTraces('timeToMin','time'), {
  ...BL,...nsLegend,
  xaxis:NOISE_XAXIS,
  yaxis:{...BL.yaxis,title:{text:'seconds to closest approach (lower = better)',font:{color:MUTED,size:11}},rangemode:'tozero'},
  margin:{l:60,r:20,t:10,b:70},
}, CFG)

// ── Slide 3: accidental finding ──
const nsAllAgents = ${nsAllData}
Plotly.newPlot('s3-detect', nsAllAgents.map((a,i) => ({
  type:'scatter',mode:'lines+markers',name:a.name,
  x:nsNoise, y:a.detect.map(v => v === 0 ? EPS : v),
  line:{color:COLORS[i],width: a.name === 'two_way_sensor' ? 3.5 : 2.5},
  marker:{color:COLORS[i],size: a.name === 'two_way_sensor' ? 8 : 6},
  hovertemplate:'<b>'+a.name+'</b><br>\\u03C3=%{x}<br>score: %{y:.4f}<extra></extra>',
})), {
  ...BL,...nsLegend,
  xaxis:NOISE_XAXIS,
  yaxis:{...BL.yaxis,title:{text:'detection score (higher = closer + faster)',font:{color:MUTED,size:11}},type:'log',autorange:true},
  margin:{l:60,r:20,t:10,b:70},
}, CFG)

// ── Print resize: Plotly ignores CSS, must use Plotly.relayout ──
const PRINT_HEIGHT = 180
const allChartIds = ['s1-closeness','s1-route','s2-mindist','s2-timetomin','s3-detect']
const originalHeights = {}

window.addEventListener('beforeprint', () => {
  for (const id of allChartIds) {
    const el = document.getElementById(id)
    if (!el) continue
    originalHeights[id] = el.style.height
    el.style.height = PRINT_HEIGHT + 'px'
    Plotly.relayout(id, {height: PRINT_HEIGHT})
  }
})
window.addEventListener('afterprint', () => {
  for (const id of allChartIds) {
    const el = document.getElementById(id)
    if (!el || !originalHeights[id]) continue
    el.style.height = originalHeights[id]
    Plotly.relayout(id, {height: parseInt(originalHeights[id])})
  }
})
<\/script>
</body>
</html>`

await Deno.writeTextFile(outputPath, html)
console.log(`Wrote ${outputPath}`)
