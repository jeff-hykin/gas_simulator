#!/usr/bin/env -S deno run -A

// Murphy's bimodal question: the smart lobster either picks up a scent and
// tracks it, or it never smells anything and degenerates into the route-only
// baseline. Averaging those two populations together produces a number that
// describes neither. This splits them and looks for what predicts which
// population a run lands in.

import { parseArgs } from 'https://deno.land/std@0.224.0/cli/parse_args.ts'
import { join } from 'https://deno.land/std@0.224.0/path/mod.ts'

const args = parseArgs(Deno.args, {
    string: ['metrics', 'output', 'found'],
    default: { metrics: 'results/metrics_5000_inbuilding.json', output: 'results/bimodal_5000_inbuilding', found: '50' },
})
const foundThreshold = parseFloat(args.found)

const metrics = JSON.parse(await Deno.readTextFile(join(Deno.cwd(), args.metrics)))
const scenarios = metrics.scenarios
const agents = metrics.agents
const baseline = agents.find(a => a.name === 'baseline_agent')
if (!baseline) { throw new Error('metrics.json has no baseline_agent to compare against') }

function mean(values) {
    const clean = values.filter(v => Number.isFinite(v))
    return clean.length === 0 ? NaN : clean.reduce((a, b) => a + b, 0) / clean.length
}
function median(values) {
    const clean = values.filter(v => Number.isFinite(v)).sort((a, b) => a - b)
    if (clean.length === 0) { return NaN }
    const mid = Math.floor(clean.length / 2)
    return clean.length % 2 ? clean[mid] : (clean[mid - 1] + clean[mid]) / 2
}
function stddev(values) {
    const clean = values.filter(v => Number.isFinite(v))
    if (clean.length < 2) { return 0 }
    const m = mean(clean)
    return Math.sqrt(clean.reduce((a, b) => a + (b - m) ** 2, 0) / (clean.length - 1))
}
function percentile(values, fraction) {
    const clean = values.filter(v => Number.isFinite(v)).sort((a, b) => a - b)
    if (clean.length === 0) { return NaN }
    return clean[Math.min(clean.length - 1, Math.floor(fraction * clean.length))]
}

function describe(runs) {
    const minDistances = runs.map(r => r.minDistanceToGas)
    return {
        n: runs.length,
        minDistMean: mean(minDistances),
        minDistMedian: median(minDistances),
        minDistStd: stddev(minDistances),
        minDistP25: percentile(minDistances, 0.25),
        minDistP75: percentile(minDistances, 0.75),
        fractionFound: runs.filter(r => r.minDistanceToGas < foundThreshold).length / Math.max(1, runs.length),
        routeCompletion: mean(runs.map(r => r.routeCompletionFraction)),
        distanceTraveled: mean(runs.map(r => r.totalDistanceTraveled)),
        timeInGasFollow: mean(runs.map(r => r.timeInGasFollow)),
        improvementOverBaseline: mean(runs.map(r => r.baselineMinDistance - r.minDistanceToGas)),
    }
}

// The route's own closest approach to the source is exactly what the baseline
// achieves on that scenario, so it doubles as "how much of a chance did the
// agent ever have to smell anything".
const results = []
for (const agent of agents) {
    if (agent.name === 'baseline_agent') { continue }
    const runs = agent.runs.map((run, index) => ({
        ...run,
        mapName: scenarios[index].mapName,
        baselineMinDistance: baseline.runs[index].minDistanceToGas,
    }))
    if (!Number.isFinite(runs[0].everEngaged)) {
        throw new Error(`${agent.name} runs have no everEngaged field — re-run evaluate.js with the engagement instrumentation`)
    }

    const engaged = runs.filter(r => r.everEngaged === 1)
    const neverEngaged = runs.filter(r => r.everEngaged === 0)
    const engagedFound = engaged.filter(r => r.minDistanceToGas < foundThreshold)
    const engagedLost = engaged.filter(r => r.minDistanceToGas >= foundThreshold)

    const byMap = {}
    for (const mapName of [...new Set(runs.map(r => r.mapName))].sort()) {
        const mapRuns = runs.filter(r => r.mapName === mapName)
        byMap[mapName] = {
            n: mapRuns.length,
            engagementRate: mapRuns.filter(r => r.everEngaged === 1).length / mapRuns.length,
            all: describe(mapRuns),
            engaged: describe(mapRuns.filter(r => r.everEngaged === 1)),
        }
    }

    // Predictor: does the route pass close enough to leave a detectable trail?
    const byRouteProximity = []
    const proximityEdges = [0, 50, 100, 150, 200, 300, Infinity]
    for (let i = 0; i < proximityEdges.length - 1; i++) {
        const low = proximityEdges[i], high = proximityEdges[i + 1]
        const bucket = runs.filter(r => r.baselineMinDistance >= low && r.baselineMinDistance < high)
        if (bucket.length === 0) { continue }
        byRouteProximity.push({
            label: high === Infinity ? `${low}+` : `${low}-${high}`,
            n: bucket.length,
            engagementRate: bucket.filter(r => r.everEngaged === 1).length / bucket.length,
            foundRate: bucket.filter(r => r.minDistanceToGas < foundThreshold).length / bucket.length,
            minDistMean: mean(bucket.map(r => r.minDistanceToGas)),
            baselineMinDistMean: mean(bucket.map(r => r.baselineMinDistance)),
        })
    }

    results.push({
        name: agent.name,
        all: describe(runs),
        engaged: describe(engaged),
        neverEngaged: describe(neverEngaged),
        engagedFound: describe(engagedFound),
        engagedLost: describe(engagedLost),
        engagementRate: engaged.length / runs.length,
        fallbackRate: neverEngaged.length / runs.length,
        successGivenEngaged: engaged.length ? engagedFound.length / engaged.length : NaN,
        byMap,
        byRouteProximity,
        minDistances: runs.map(r => +r.minDistanceToGas.toFixed(1)),
        engagedFlags: runs.map(r => r.everEngaged),
        routeProximities: runs.map(r => +r.baselineMinDistance.toFixed(1)),
        improvements: runs.map(r => +(r.baselineMinDistance - r.minDistanceToGas).toFixed(1)),
    })
}

const baselineSummary = describe(baseline.runs.map(r => ({ ...r, baselineMinDistance: r.minDistanceToGas })))
const startDistances = scenarios.map(s => Math.hypot(s.start.x - s.gasPosition.x, s.start.y - s.gasPosition.y))

for (const result of results) {
    console.log(`\n── ${result.name} ${'─'.repeat(Math.max(0, 50 - result.name.length))}`)
    console.log(`  engaged (picked up a scent): ${(result.engagementRate * 100).toFixed(1)}%   fell back to route-only: ${(result.fallbackRate * 100).toFixed(1)}%`)
    console.log(`  all runs pooled : mean ${result.all.minDistMean.toFixed(1)}m  median ${result.all.minDistMedian.toFixed(1)}m`)
    console.log(`  engaged         : mean ${result.engaged.minDistMean.toFixed(1)}m  median ${result.engaged.minDistMedian.toFixed(1)}m  (n=${result.engaged.n})`)
    console.log(`  never engaged   : mean ${result.neverEngaged.minDistMean.toFixed(1)}m  median ${result.neverEngaged.minDistMedian.toFixed(1)}m  (n=${result.neverEngaged.n})`)
    console.log(`  when engaged, got within ${foundThreshold}m: ${(result.successGivenEngaged * 100).toFixed(1)}%`)
    console.log('  by map:')
    for (const [mapName, stats] of Object.entries(result.byMap)) {
        console.log(`    ${mapName.padEnd(22)} n=${String(stats.n).padStart(4)}  engaged ${(stats.engagementRate * 100).toFixed(0).padStart(3)}%  engaged-mean ${stats.engaged.minDistMean.toFixed(1)}m`)
    }
    console.log('  by how close the route passes the source (baseline closest approach):')
    for (const bucket of result.byRouteProximity) {
        console.log(`    ${bucket.label.padEnd(10)} n=${String(bucket.n).padStart(4)}  engaged ${(bucket.engagementRate * 100).toFixed(0).padStart(3)}%  found ${(bucket.foundRate * 100).toFixed(0).padStart(3)}%  mean ${bucket.minDistMean.toFixed(1)}m`)
    }
}

const summary = {
    meta: {
        timestamp: new Date().toISOString(),
        source: args.metrics,
        runs: metrics.meta.runs,
        seconds: metrics.meta.seconds,
        seed: metrics.meta.seed,
        foundThreshold,
        startDistanceMean: mean(startDistances),
        startDistanceMedian: median(startDistances),
    },
    baseline: baselineSummary,
    agents: results,
}
await Deno.writeTextFile(join(Deno.cwd(), `${args.output}.json`), JSON.stringify(summary, null, 2))
console.log(`\nWrote ${args.output}.json`)

// ── Chart ───────────────────────────────────────────────────────────
const featured = results.find(r => r.name === 'smart_lobster_agent') || results[0]
const safeJson = obj => JSON.stringify(obj).replace(/<\//g, '<\\/')

const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Gas Simulator — the bimodal result</title>
  <script src="https://cdn.plot.ly/plotly-2.35.2.min.js"><\/script>
  <style>
    :root { --bg:#f8fafc; --card:#fff; --border:#e2e8f0; --text:#1e293b; --muted:#64748b; }
    * { box-sizing:border-box; margin:0; }
    body { background:var(--bg); color:var(--text); font-family:-apple-system,system-ui,sans-serif; padding:32px 48px; }
    h1 { font-size:32px; font-weight:700; letter-spacing:-0.03em; margin-bottom:6px; }
    .subtitle { color:var(--muted); font-size:15px; margin-bottom:24px; }
    .chart-row { display:flex; gap:24px; margin-bottom:20px; }
    .chart-box { flex:1; background:var(--card); border:1px solid var(--border); border-radius:12px; padding:16px; }
    .chart-box h3 { font-size:14px; font-weight:600; margin-bottom:8px; }
    .chart-box .note { font-size:12px; color:var(--muted); margin-bottom:8px; }
    .finding { font-size:16px; line-height:1.6; max-width:1100px; margin-bottom:10px; }
    .finding strong { color:#0891b2; }
  </style>
</head>
<body>
  <h1>The average hides two different behaviors</h1>
  <p class="subtitle">${featured.name} &mdash; ${summary.meta.runs.toLocaleString()} randomized runs &times; ${summary.meta.seconds.toLocaleString()}s. The robot starts ${summary.meta.startDistanceMedian.toFixed(0)}m from the source on average.</p>

  <div class="chart-row">
    <div class="chart-box">
      <h3>Closest approach, split by whether the route ever enters sensing range</h3>
      <p class="note">Two populations: runs where the planned route passes within 150m of the source, and runs where it never does.</p>
      <div id="hist" style="height:400px;"></div>
    </div>
    <div class="chart-box">
      <h3>What predicts which population a run lands in</h3>
      <p class="note">Grouped by how close the planned route itself passes to the source.</p>
      <div id="predictor" style="height:400px;"></div>
    </div>
  </div>

  <p class="finding"><strong>The mean is the wrong number.</strong> Pooled across all runs the closest approach averages ${featured.all.minDistMean.toFixed(0)}m, but the median is <strong>${featured.all.minDistMedian.toFixed(0)}m</strong> &mdash; the distribution is a large cluster of successes with a long tail of misses, so the mean sits in the empty space between them.</p>
  <p class="finding"><strong>What separates the two populations is the route, not the algorithm.</strong> The robot only fails to smell anything at all in ${(featured.fallbackRate * 100).toFixed(1)}% of runs. What actually decides the outcome is whether the planned route brings the robot inside the plume: when the route passes within 50m of the source it gets within ${foundThreshold}m in <strong>${(featured.byRouteProximity[0].foundRate * 100).toFixed(0)}%</strong> of runs, falling to ${(featured.byRouteProximity.at(-1).foundRate * 100).toFixed(0)}% when the route never comes closer than ${featured.byRouteProximity.at(-1).label.replace('+', '')}m.</p>

<script>
const MUTED = '#64748b', GRID = 'rgba(100,116,139,0.15)'
const BL = {
  paper_bgcolor:'transparent', plot_bgcolor:'transparent',
  font:{color:'#1e293b',family:'-apple-system,system-ui,sans-serif',size:12},
  margin:{l:60,r:20,t:10,b:70},
  showlegend:true, legend:{orientation:'h',y:-0.18,font:{size:12}},
  hoverlabel:{bgcolor:'#fff',bordercolor:'#e2e8f0'},
}
const CFG = {displayModeBar:false,responsive:true}
const AXIS = {gridcolor:GRID,linecolor:GRID,zerolinecolor:GRID,tickcolor:GRID,tickfont:{color:MUTED}}

const minDistances = ${safeJson(featured.minDistances)}
const routeProximities = ${safeJson(featured.routeProximities)}
const bin = {start:0, end:400, size:20}

Plotly.newPlot('hist', [
  {type:'histogram', name:'route passes within 150m of the source',
   x:minDistances.filter((d,i)=>routeProximities[i] < 150),
   marker:{color:'#0891b2'}, xbins:bin, opacity:0.85},
  {type:'histogram', name:'route never comes within 150m',
   x:minDistances.filter((d,i)=>routeProximities[i] >= 150),
   marker:{color:'#94a3b8'}, xbins:bin, opacity:0.85},
], {...BL, barmode:'stack',
    xaxis:{...AXIS, title:{text:'closest approach to source, meters',font:{color:MUTED,size:12}}},
    yaxis:{...AXIS, title:{text:'runs',font:{color:MUTED,size:12}}}}, CFG)

const proximity = ${safeJson(featured.byRouteProximity)}
Plotly.newPlot('predictor', [
  {type:'bar', name:'picked up a scent', x:proximity.map(p=>p.label), y:proximity.map(p=>p.engagementRate*100), marker:{color:'#0891b2'}},
  {type:'bar', name:'got within ${foundThreshold}m', x:proximity.map(p=>p.label), y:proximity.map(p=>p.foundRate*100), marker:{color:'#e11d48'}},
], {...BL, barmode:'group',
    xaxis:{...AXIS, title:{text:'how close the route passes the source, meters',font:{color:MUTED,size:12}}},
    yaxis:{...AXIS, range:[0,100], title:{text:'percent of runs',font:{color:MUTED,size:12}}}}, CFG)
<\/script>
</body>
</html>`

await Deno.writeTextFile(join(Deno.cwd(), `${args.output}.html`), html)
console.log(`Wrote ${args.output}.html`)
