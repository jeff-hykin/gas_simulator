#!/usr/bin/env -S deno run -A

// Turns a benchmark result into one self-contained HTML report (dark theme, Plotly).
// Only per-agent summaries are embedded, so a 5,000-run result gives a small page.
//
//   deno run -A run/report.js                                   # results/metrics_5000_inbuilding.json -> results/report.html
//   deno run -A run/report.js --input results/same_step.json   # -> results/same_step_report.html

import { parseArgs } from 'https://deno.land/std@0.224.0/cli/parse_args.ts'
import { basename, dirname, fromFileUrl, join, relative } from 'https://deno.land/std@0.224.0/path/mod.ts'

const REPO_ROOT = dirname(dirname(fromFileUrl(import.meta.url)))
const args = parseArgs(Deno.args, {
    string: ['input', 'output', 'success-radius'],
    default: { input: join(REPO_ROOT, 'results/metrics_5000_inbuilding.json'), 'success-radius': '50' },
})
const inputPath = args.input
const outputPath = args.output ?? (basename(inputPath) == 'metrics_5000_inbuilding.json'
    ? join(REPO_ROOT, 'results/report.html')
    : inputPath.replace(/\.json$/, '_report.html'))
const successRadius = Number(args['success-radius'])

const metrics = JSON.parse(await Deno.readTextFile(inputPath))
const { meta, scenarios } = metrics
const mapNames = [...new Set(scenarios.map(s => s.mapName))].sort()
const mapOf = run => scenarios[run.scenarioIndex].mapName

// ── Statistics ──────────────────────────────────────────────────────
const median = values => {
    const sorted = values.filter(Number.isFinite).sort((a, b) => a - b)
    return sorted.length ? sorted[Math.floor(sorted.length / 2)] : null
}
const quantile = (sorted, q) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : null
// Wilson 95% interval for a proportion
const proportion = (hits, n) => {
    if (n == 0) {
        return { rate: null, low: null, high: null, n }
    }
    const z = 1.96
    const p = hits / n
    const center = (p + z * z / (2 * n)) / (1 + z * z / n)
    const half = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / (1 + z * z / n)
    return { rate: p, low: center - half, high: center + half, n }
}
const successOf = runs => proportion(runs.filter(r => r.minDistanceToGas < successRadius).length, runs.length)
const boxOf = values => {
    const sorted = values.filter(Number.isFinite).sort((a, b) => a - b)
    return { q1: quantile(sorted, 0.25), median: quantile(sorted, 0.5), q3: quantile(sorted, 0.75), low: quantile(sorted, 0.05), high: quantile(sorted, 0.95) }
}
// mean count of events at or before each time, across runs
const meanCumulative = (eventLists, times) => times.map(t => eventLists.reduce((sum, events) => sum + events.filter(e => e <= t).length, 0) / Math.max(1, eventLists.length))

// Bucket every scenario by how close the planned route passes the leak: the baseline's own closest approach.
const baseline = metrics.agents.find(a => /baseline/i.test(a.name))
const ROUTE_BUCKETS = [[0, 50], [50, 100], [100, 150], [150, 200], [200, 300], [300, Infinity]]
const routePassBucket = new Map(baseline ? baseline.runs.map(r => [r.scenarioIndex, ROUTE_BUCKETS.findIndex(([low, high]) => r.minDistanceToGas >= low && r.minDistanceToGas < high)]) : [])

const radii = Array.from({ length: 61 }, (_, i) => i * 5)
const paceTimes = Array.from({ length: Math.ceil(meta.seconds) + 1 }, (_, i) => i)

const agents = metrics.agents.map(agent => {
    const runs = agent.runs.filter(r => !r.crashed)
    const engaged = runs.filter(r => r.everEngaged)
    return {
        name: agent.name,
        settings: agent.settings ?? null,
        crashed: agent.runs.length - runs.length,
        summary: {
            medianClosest: median(runs.map(r => r.minDistanceToGas)),
            success: successOf(runs),
            engaged: proportion(engaged.length, runs.length),
            successWhenEngaged: successOf(engaged),
            medianTravelled: median(runs.map(r => r.totalDistanceTraveled)),
            routeDone: proportion(runs.filter(r => Number.isFinite(r.timeToCompleteRoute)).length, runs.length),
            medianRouteTime: median(runs.map(r => r.timeToCompleteRoute)),
            medianFirstWithin: median(runs.map(r => r.timeToFirstWithin50)),
        },
        withinCurve: radii.map(d => runs.filter(r => r.minDistanceToGas < d).length / Math.max(1, runs.length)),
        closestBox: boxOf(runs.map(r => r.minDistanceToGas)),
        travelledBox: boxOf(runs.map(r => r.totalDistanceTraveled)),
        byMap: mapNames.map(map => {
            const mapRuns = runs.filter(r => mapOf(r) == map)
            return { map, success: successOf(mapRuns), medianClosest: median(mapRuns.map(r => r.minDistanceToGas)) }
        }),
        byRoutePass: ROUTE_BUCKETS.map((_, b) => successOf(runs.filter(r => routePassBucket.get(r.scenarioIndex) == b))),
        pace: mapNames.map(map => {
            const mapRuns = runs.filter(r => mapOf(r) == map)
            return {
                map,
                waypoints: mapRuns[0]?.routeWaypointsTotal ?? 0,
                reached: meanCumulative(mapRuns.map(r => r.routeHitTimes ?? []), paceTimes),
                advanced: meanCumulative(mapRuns.map(r => r.routeAdvanceTimes ?? []), paceTimes),
            }
        }),
    }
})

const report = {
    source: relative(REPO_ROOT, inputPath),
    meta,
    successRadius,
    mapNames,
    mapCounts: mapNames.map(map => scenarios.filter(s => s.mapName == map).length),
    routeBuckets: ROUTE_BUCKETS.map(([low, high]) => Number.isFinite(high) ? `${low}–${high}` : `${low}+`),
    radii,
    paceTimes,
    agents,
}

const safeJson = value => JSON.stringify(value).replace(/<\//g, '<\\/')
await Deno.writeTextFile(outputPath, HTML_TEMPLATE().replace('__REPORT__', safeJson(report)))
console.log(`wrote ${relative(Deno.cwd(), outputPath)}`)

function HTML_TEMPLATE() {
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Agent Evaluation Report</title>
<script src="https://cdn.jsdelivr.net/npm/plotly.js-dist-min@2.35.2/plotly.min.js"></script>
<style>
    :root {
        --bg: #0f172a;
        --card: #1e293b;
        --border: #334155;
        --border-soft: rgba(148, 163, 184, 0.12);
        --text: #f1f5f9;
        --muted: #94a3b8;
        --accent: #22d3ee;
        --win-bg: rgba(34, 211, 238, 0.13);
        --lose: #f87171;
    }
    * { box-sizing: border-box; }
    html, body { background: var(--bg); }
    body { margin: 0; padding: 32px 16px 48px; color: var(--text); font: 14px/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; }
    .container { max-width: 1400px; margin: 0 auto; }
    h1 { font-size: 30px; font-weight: 600; margin: 0 0 6px; letter-spacing: -0.02em; }
    h2 { font-size: 16px; font-weight: 600; margin: 0 0 6px; letter-spacing: -0.01em; }
    .caption { color: var(--muted); font-size: 12px; margin: 0 0 14px; }
    .subtitle { color: var(--muted); margin-bottom: 28px; font-size: 13px; }
    .card { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 20px; margin-bottom: 20px; overflow-x: auto; }
    .meta-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 12px; }
    .meta-item { padding: 12px 14px; background: rgba(255, 255, 255, 0.025); border-radius: 8px; border: 1px solid var(--border-soft); }
    .meta-label { color: var(--muted); font-size: 10px; text-transform: uppercase; letter-spacing: 0.08em; margin-bottom: 4px; }
    .meta-value { font-size: 16px; font-weight: 500; font-variant-numeric: tabular-nums; }
    .agent-legend { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 18px; }
    .agent-chip { display: inline-flex; align-items: center; gap: 8px; padding: 6px 12px; background: rgba(255, 255, 255, 0.04); border: 1px solid var(--border-soft); border-radius: 999px; font-size: 12px; font-weight: 500; }
    .agent-dot { width: 10px; height: 10px; border-radius: 50%; display: inline-block; }
    table { width: 100%; border-collapse: separate; border-spacing: 0; font-variant-numeric: tabular-nums; }
    th, td { padding: 9px 12px; text-align: right; border-bottom: 1px solid var(--border-soft); font-size: 13px; white-space: nowrap; }
    th:first-child, td:first-child { text-align: left; }
    thead th { font-weight: 500; color: var(--muted); font-size: 10px; text-transform: uppercase; letter-spacing: 0.08em; border-bottom: 1px solid var(--border); }
    td.label { color: var(--muted); }
    td.best { background: var(--win-bg); color: var(--accent); font-weight: 600; }
    td.worst { color: var(--lose); }
    tbody tr:last-child td { border-bottom: none; }
    .ci { color: var(--muted); font-size: 11px; }
    .chart-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; margin-bottom: 20px; }
    .chart-grid .card { margin-bottom: 0; }
    .full { grid-column: 1 / -1; }
    @media (max-width: 900px) { .chart-grid { grid-template-columns: 1fr; } .full { grid-column: 1; } }
    .small-multiples { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 14px; }
    .chart-grid > *, .small-multiples > * { min-width: 0; }
    .small-multiple { background: rgba(255, 255, 255, 0.02); border: 1px solid var(--border-soft); border-radius: 8px; padding: 10px 10px 6px; }
    .small-multiple-title { font-size: 11px; color: var(--muted); margin: 0 0 6px 2px; font-weight: 500; }
    .plot { width: 100%; height: 340px; }
    footer { color: var(--muted); font-size: 11px; margin-top: 24px; text-align: center; }
</style>
</head>
<body>
<div class="container">
    <h1>Agent Evaluation</h1>
    <div id="subtitle" class="subtitle"></div>

    <div class="card">
        <h2>Run info</h2>
        <div id="meta" class="meta-grid" style="margin-top:12px"></div>
        <div id="legend" class="agent-legend"></div>
    </div>

    <div class="card">
        <h2>Summary</h2>
        <p class="caption">Medians and rates over all runs; brackets are 95% intervals. Best per row is highlighted, worst is red.</p>
        <table id="summary"></table>
    </div>

    <div class="chart-grid">
        <div class="card full">
            <h2>Success rate by map</h2>
            <p class="caption" id="success-caption"></p>
            <div id="success-by-map" class="plot"></div>
        </div>
        <div class="card">
            <h2>How close each agent got</h2>
            <p class="caption">Fraction of runs whose closest approach was under each distance. Higher and further left is better.</p>
            <div id="within-curve" class="plot"></div>
        </div>
        <div class="card">
            <h2>Closest approach</h2>
            <p class="caption">Box = middle half of runs, line = median, whiskers = 5th to 95th percentile. Lower is better.</p>
            <div id="closest-box" class="plot"></div>
        </div>
        <div class="card full">
            <h2>Success by how close the route passes the leak</h2>
            <p class="caption">Runs grouped by the baseline's closest approach on the same scenario, i.e. how near the planned route already goes. Baseline is 100% in the first group by construction.</p>
            <div id="route-pass" class="plot"></div>
        </div>
        <div class="card">
            <h2>Distance travelled</h2>
            <p class="caption">The cost of chasing gas. Same box layout as above. Lower is cheaper.</p>
            <div id="travelled-box" class="plot"></div>
        </div>
        <div class="card">
            <h2>Median closest approach by map</h2>
            <p class="caption">Lower is better.</p>
            <div id="closest-by-map" class="plot"></div>
        </div>
    </div>

    <div class="card">
        <h2>Waypoint arrival pace</h2>
        <p class="caption">Mean route waypoints passed over time. Solid = advances (reached or skipped), dashed = physically reached; the gap is skipped waypoints.</p>
        <div id="pace" class="small-multiples"></div>
    </div>

    <div class="card">
        <h2>Agent settings</h2>
        <table id="settings"></table>
    </div>

    <footer id="footer"></footer>
</div>

<script>
const REPORT = __REPORT__
const COLORS = ['#22d3ee', '#fbbf24', '#22c55e', '#a78bfa', '#f97316', '#f43f5e', '#60a5fa', '#f472b6']
const TEXT = '#f1f5f9'
const MUTED = '#94a3b8'
const GRID = 'rgba(148, 163, 184, 0.14)'
const axis = title => ({ automargin: true, gridcolor: GRID, linecolor: GRID, zerolinecolor: GRID, tickfont: { color: MUTED }, title: { text: title, font: { color: MUTED, size: 11 } } })
const layout = (extra = {}) => ({
    paper_bgcolor: 'transparent', plot_bgcolor: 'transparent',
    font: { color: TEXT, family: '-apple-system, BlinkMacSystemFont, system-ui, sans-serif', size: 12 },
    margin: { l: 60, r: 16, t: 10, b: 50 }, showlegend: false,
    hoverlabel: { bgcolor: '#0f172a', bordercolor: '#334155', font: { color: TEXT } },
    ...extra,
})
const CONFIG = { displayModeBar: false, responsive: true }
// Size each chart to its box explicitly; Plotly's own autosize can fall back to 700px wide and overflow
const plot = (target, traces, plotLayout) => {
    const el = typeof target == 'string' ? document.getElementById(target) : target
    Plotly.newPlot(el, traces, { ...plotLayout, width: el.clientWidth, height: el.clientHeight }, CONFIG)
}
addEventListener('resize', () => document.querySelectorAll('.js-plotly-plot').forEach(el => Plotly.relayout(el, { width: el.clientWidth })))
const agents = REPORT.agents
const label = i => String.fromCharCode(65 + i) + ': ' + agents[i].name
const letter = i => String.fromCharCode(65 + i)
const pct = p => p == null ? '—' : (p * 100).toFixed(0) + '%'
const num = (v, digits = 0) => v == null ? '—' : v.toFixed(digits)
const mapLabel = (map, i) => map.replace('.yaml', '') + (narrow ? '' : ' (' + REPORT.mapCounts[i] + ' runs)')

// ── Run info ──
const meta = REPORT.meta
document.getElementById('subtitle').textContent = agents.length + ' agents · ' + meta.runs + ' runs × ' + meta.seconds + 's · seed ' + meta.seed + ' · ' + new Date(meta.timestamp).toLocaleString()
document.getElementById('meta').innerHTML = [
    ['Agents', agents.length], ['Runs each', meta.runs], ['Seconds per run', meta.seconds], ['Seed', meta.seed],
    ['Maps', REPORT.mapNames.length], ['Success radius', REPORT.successRadius], ['Plume radius', meta.config?.gasRadius ?? '—'],
].map(([k, v]) => '<div class="meta-item"><div class="meta-label">' + k + '</div><div class="meta-value">' + v + '</div></div>').join('')
document.getElementById('legend').innerHTML = agents.map((a, i) => '<span class="agent-chip"><span class="agent-dot" style="background:' + COLORS[i] + '"></span>' + label(i) + (a.crashed ? ' · ' + a.crashed + ' crashed' : '') + '</span>').join('')
document.getElementById('footer').textContent = 'Generated by run/report.js from ' + REPORT.source

// ── Summary table ──
const ci = p => p.rate == null ? '' : ' <span class="ci">[' + pct(p.low) + ', ' + pct(p.high) + ']</span>'
const ROWS = [
    { label: 'median closest approach', value: s => s.medianClosest, show: s => num(s.medianClosest, 1), better: 'low' },
    { label: 'success (closest < ' + REPORT.successRadius + ')', value: s => s.success.rate, show: s => pct(s.success.rate) + ci(s.success), better: 'high' },
    { label: 'engaged (chased a scent)', value: s => s.engaged.rate, show: s => pct(s.engaged.rate) + ci(s.engaged), better: null },
    { label: 'success when engaged', value: s => s.successWhenEngaged.rate, show: s => pct(s.successWhenEngaged.rate) + ci(s.successWhenEngaged), better: 'high' },
    { label: 'median time to first within ' + REPORT.successRadius, value: s => s.medianFirstWithin, show: s => s.medianFirstWithin == null ? 'never' : num(s.medianFirstWithin, 1) + 's', better: 'low' },
    { label: 'median distance travelled', value: s => s.medianTravelled, show: s => num(s.medianTravelled), better: 'low' },
    { label: 'route completed', value: s => s.routeDone.rate, show: s => pct(s.routeDone.rate) + ci(s.routeDone), better: 'high' },
    { label: 'median time to complete route', value: s => s.medianRouteTime, show: s => s.medianRouteTime == null ? '—' : num(s.medianRouteTime, 1) + 's', better: 'low' },
]
document.getElementById('summary').innerHTML = '<thead><tr><th>metric</th>' + agents.map((a, i) => '<th style="color:' + COLORS[i] + '">' + label(i) + '</th>').join('') + '</tr></thead><tbody>' +
    ROWS.map(row => {
        const values = agents.map(a => row.value(a.summary)).filter(v => v != null)
        const best = row.better && values.length > 1 ? (row.better == 'low' ? Math.min : Math.max)(...values) : null
        const worst = row.better && values.length > 1 ? (row.better == 'low' ? Math.max : Math.min)(...values) : null
        return '<tr><td class="label">' + row.label + '</td>' + agents.map(a => {
            const v = row.value(a.summary)
            const cls = v == null ? '' : v === best ? 'best' : v === worst ? 'worst' : ''
            return '<td class="' + cls + '">' + row.show(a.summary) + '</td>'
        }).join('') + '</tr>'
    }).join('') + '</tbody>'

// ── Charts ──
const rateBars = (categories, getRate) => agents.map((a, i) => {
    const rates = categories.map((_, c) => getRate(a, c))
    return {
        type: 'bar', name: label(i), x: categories, y: rates.map(p => p.rate), marker: { color: COLORS[i] },
        error_y: { type: 'data', symmetric: false, array: rates.map(p => p.high - p.rate), arrayminus: rates.map(p => p.rate - p.low), color: MUTED, thickness: 1.2, width: 3 },
        customdata: rates.map(p => p.n),
        hovertemplate: '<b>' + label(i) + '</b><br>%{x}<br>%{y:.0%} of %{customdata} runs<extra></extra>',
    }
})
const legendAbove = { showlegend: true, legend: { orientation: 'h', x: 0, y: 1.02, yanchor: 'bottom', font: { color: MUTED } } }
const narrow = innerWidth < 600

document.getElementById('success-caption').textContent = 'Fraction of runs that came within ' + REPORT.successRadius + ' of the leak, with 95% intervals. Higher is better.'
plot('success-by-map', rateBars(REPORT.mapNames.map(mapLabel), (a, c) => a.byMap[c].success),
    layout({ barmode: 'group', bargap: 0.25, xaxis: axis(''), yaxis: { ...axis('success rate'), tickformat: '.0%', range: [0, 1] }, margin: { l: 60, r: 16, t: 10, b: 40 }, ...legendAbove }))

plot('within-curve', agents.map((a, i) => ({
    type: 'scatter', mode: 'lines', name: label(i), x: REPORT.radii, y: a.withinCurve, line: { color: COLORS[i], width: 2.5 },
    hovertemplate: '<b>' + label(i) + '</b><br>within %{x}: %{y:.0%}<extra></extra>',
})), layout({ xaxis: axis('closest approach under'), yaxis: { ...axis('fraction of runs'), tickformat: '.0%', range: [0, 1] }, shapes: [{ type: 'line', x0: REPORT.successRadius, x1: REPORT.successRadius, y0: 0, y1: 1, line: { color: MUTED, dash: 'dot', width: 1 } }] }))

const boxTraces = key => agents.map((a, i) => ({
    type: 'box', name: label(i), x: [narrow ? letter(i) : label(i)], q1: [a[key].q1], median: [a[key].median], q3: [a[key].q3], lowerfence: [a[key].low], upperfence: [a[key].high],
    marker: { color: COLORS[i] }, line: { color: COLORS[i] }, fillcolor: COLORS[i] + '33', hoverinfo: 'y',
}))
plot('closest-box', boxTraces('closestBox'), layout({ xaxis: axis(''), yaxis: axis('closest approach') }))
plot('travelled-box', boxTraces('travelledBox'), layout({ xaxis: axis(''), yaxis: axis('distance travelled') }))

plot('route-pass', rateBars(REPORT.routeBuckets, (a, c) => a.byRoutePass[c]),
    layout({ barmode: 'group', bargap: 0.25, xaxis: axis('closest the planned route passes the leak'), yaxis: { ...axis('success rate'), tickformat: '.0%', range: [0, 1] }, margin: { l: 60, r: 16, t: 10, b: 40 }, ...legendAbove }))

plot('closest-by-map', agents.map((a, i) => ({
    type: 'bar', name: label(i), x: REPORT.mapNames.map(m => m.replace('.yaml', '')), y: a.byMap.map(m => m.medianClosest), marker: { color: COLORS[i] },
    hovertemplate: '<b>' + label(i) + '</b><br>%{x}<br>median %{y:.1f}<extra></extra>',
})), layout({ barmode: 'group', bargap: 0.25, xaxis: axis(''), yaxis: axis('median closest approach') }))

const paceRoot = document.getElementById('pace')
REPORT.mapNames.forEach((map, m) => {
    const box = document.createElement('div')
    box.className = 'small-multiple'
    box.innerHTML = '<div class="small-multiple-title">' + map.replace('.yaml', '') + ' (' + agents[0].pace[m].waypoints + ' waypoints)</div><div class="plot" style="height:240px"></div>'
    paceRoot.appendChild(box)
    const traces = agents.flatMap((a, i) => [
        { type: 'scatter', mode: 'lines', x: REPORT.paceTimes, y: a.pace[m].advanced, line: { color: COLORS[i], width: 2, shape: 'hv' }, hovertemplate: label(i) + '<br>%{x}s: %{y:.1f} advanced<extra></extra>' },
        { type: 'scatter', mode: 'lines', x: REPORT.paceTimes, y: a.pace[m].reached, line: { color: COLORS[i], width: 1.5, dash: 'dash', shape: 'hv' }, hovertemplate: label(i) + '<br>%{x}s: %{y:.1f} reached<extra></extra>' },
    ])
    plot(box.lastChild, traces, layout({ margin: { l: 36, r: 8, t: 4, b: 34 }, xaxis: axis('seconds'), yaxis: { ...axis(''), range: [0, agents[0].pace[m].waypoints + 0.5] } }))
})

// ── Settings ──
const settingNames = [...new Set(agents.flatMap(a => Object.keys(a.settings ?? {}).filter(k => typeof a.settings[k] == 'number')))]
const angleNames = ['turnAngle', 'steerStep', 'steerDecrement']
const showSetting = (name, v) => v == null ? '<span class="ci">—</span>' : angleNames.includes(name) ? (v * 180 / Math.PI).toFixed(1) + '°' : String(+v.toFixed(4))
document.getElementById('settings').innerHTML = '<thead><tr><th>setting</th>' + agents.map((a, i) => '<th style="color:' + COLORS[i] + '">' + label(i) + '</th>').join('') + '</tr></thead><tbody>' +
    (settingNames.length ? settingNames.map(name => '<tr><td class="label">' + name + '</td>' + agents.map(a => '<td>' + showSetting(name, a.settings?.[name]) + '</td>').join('') + '</tr>').join('')
        : '<tr><td class="label">This result predates recorded settings.</td></tr>') + '</tbody>'
</script>
</body>
</html>
`
}
