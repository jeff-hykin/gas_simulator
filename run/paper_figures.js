// Generates the data-driven ICRA figures as HTML into figures/.
//
// Nothing here re-simulates. Leak positions come from the scenario list the
// 5,000-run eval already drew, and coverage cells come from the curve dump, so
// these figures are a view of the exact runs the results table reports.
//
//   deno run -A run/paper_figures.js
//   deno run -A run/shoot_figures.js fig_     # then screenshot them

import { dirname, fromFileUrl, join } from 'https://deno.land/std@0.224.0/path/mod.ts'
import { parse as parseYaml } from 'https://deno.land/std@0.224.0/yaml/mod.ts'
import { TextLineStream } from 'https://deno.land/std@0.224.0/streams/mod.ts'

const REPO_ROOT = dirname(dirname(fromFileUrl(import.meta.url)))
const FIG_DIR = join(REPO_ROOT, 'docs', 'figures')
const METRICS = join(REPO_ROOT, 'results/metrics_5000_inbuilding.json')
const CURVES = join(REPO_ROOT, 'results/metrics_5000_inbuilding_curves.jsonl')

// The map both figures are drawn on. It is the only one of the three with no
// photographic backdrop, so obstacles and dots stay legible in print.
const MAP_NAME = 'pipeline_break.yaml'
const MIN_LEAK_DISTANCE_FROM_START = 100   // run/evaluate.js rejection radius

const DISPLAY_NAME = {
    baseline_agent: 'Route-following baseline',
    gradient_agent: 'Gradient follower',
    dumb_lobster_agent: 'Naive lobster',
    smart_lobster_agent: 'Smart lobster',
}

function computeBounds(mapData) {
    const xs = [], ys = []
    for (const obstacle of mapData.obstacles || []) {
        xs.push(obstacle.x - obstacle.w / 2, obstacle.x + obstacle.w / 2)
        ys.push(obstacle.y - obstacle.h / 2, obstacle.y + obstacle.h / 2)
    }
    for (const marker of mapData.markers || []) {
        xs.push(marker.x)
        ys.push(marker.y)
    }
    for (const route of mapData.routes || []) {
        for (const point of route.points || []) {
            xs.push(point.x)
            ys.push(point.y)
        }
    }
    return {
        minX: Math.min(...xs), maxX: Math.max(...xs),
        minY: Math.min(...ys), maxY: Math.max(...ys),
    }
}

function isInsideAnyObstacle(x, y, obstacles) {
    for (const obstacle of obstacles) {
        const angle = -(obstacle.angle || 0)
        const dx = x - obstacle.x
        const dy = y - obstacle.y
        const localX = dx * Math.cos(angle) - dy * Math.sin(angle)
        const localY = dx * Math.sin(angle) + dy * Math.cos(angle)
        if (Math.abs(localX) <= obstacle.w / 2 && Math.abs(localY) <= obstacle.h / 2) {
            return true
        }
    }
    return false
}

// Map coordinates are y-up; SVG is y-down, so every projection flips y.
function makeProjection(bounds, margin, drawWidth) {
    const spanX = bounds.maxX - bounds.minX
    const spanY = bounds.maxY - bounds.minY
    const scale = (drawWidth - margin * 2) / spanX
    return {
        scale,
        margin,
        width: drawWidth,
        height: spanY * scale + margin * 2,
        x: mapX => margin + (mapX - bounds.minX) * scale,
        y: mapY => margin + (bounds.maxY - mapY) * scale,
    }
}

function obstacleSvg(mapData, project) {
    return (mapData.obstacles || []).map(obstacle => {
        const cx = project.x(obstacle.x)
        const cy = project.y(obstacle.y)
        const w = obstacle.w * project.scale
        const h = obstacle.h * project.scale
        // Map angle is counter-clockwise in a y-up frame; SVG rotates clockwise.
        const deg = -(obstacle.angle || 0) * 180 / Math.PI
        return `<rect class="obstacle" x="${(cx - w / 2).toFixed(2)}" y="${(cy - h / 2).toFixed(2)}"`
            + ` width="${w.toFixed(2)}" height="${h.toFixed(2)}"`
            + ` transform="rotate(${deg.toFixed(3)} ${cx.toFixed(2)} ${cy.toFixed(2)})"/>`
    }).join('\n        ')
}

function routeSvg(mapData, project) {
    const parts = []
    for (const route of mapData.routes || []) {
        const points = route.points || []
        if (points.length < 2) { continue }
        const d = points.map(p => `${project.x(p.x).toFixed(2)},${project.y(p.y).toFixed(2)}`).join(' L ')
        parts.push(`<path class="route" d="M ${d}"/>`)
        for (const p of points) {
            parts.push(`<circle class="route-pt" cx="${project.x(p.x).toFixed(2)}" cy="${project.y(p.y).toFixed(2)}" r="2.4"/>`)
        }
    }
    return parts.join('\n        ')
}

function startSvg(start, project, { withExclusionRing }) {
    const cx = project.x(start.x).toFixed(2)
    const cy = project.y(start.y).toFixed(2)
    const parts = []
    if (withExclusionRing) {
        const r = (MIN_LEAK_DISTANCE_FROM_START * project.scale).toFixed(2)
        parts.push(`<circle class="start-ring" cx="${cx}" cy="${cy}" r="${r}"/>`)
    }
    parts.push(`<path class="start" d="M ${cx} ${Number(cy) - 6.5} L ${Number(cx) + 6} ${Number(cy) + 4.5} L ${Number(cx) - 6} ${Number(cy) + 4.5} Z"/>`)
    return parts.join('\n        ')
}

function page(title, bodyHtml, figureWidth) {
    return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>${title}</title><link rel="stylesheet" href="style.css"></head>
<body><div class="figure" style="--figure-width: ${figureWidth}px">

${bodyHtml}

</div></body></html>
`
}

// ── Load shared inputs ──────────────────────────────────────────────

const mapData = parseYaml(await Deno.readTextFile(join(REPO_ROOT, 'benchmark', 'maps', MAP_NAME)))
const bounds = computeBounds(mapData)
const obstacles = mapData.obstacles || []
const start = (() => {
    const markers = mapData.markers || []
    return markers.find(m => /start/i.test(m.label || '')) || markers[0]
})()

const metrics = JSON.parse(await Deno.readTextFile(METRICS))
const scenariosOnMap = metrics.scenarios.filter(s => s.mapName === MAP_NAME)
const mapNameByIndex = new Map(metrics.scenarios.map(s => [s.index, s.mapName]))

// ── Figure: leak-location scatter ───────────────────────────────────

{
    // Margin has to clear the start-pose exclusion ring, which sits on the corner.
    const project = makeProjection(bounds, 58, 664)
    const dots = scenariosOnMap.map(s =>
        `<circle class="leak" cx="${project.x(s.gasPosition.x).toFixed(2)}" cy="${project.y(s.gasPosition.y).toFixed(2)}" r="2.5"/>`
    ).join('\n        ')

    const svg = `<svg class="map" viewBox="0 0 ${project.width} ${project.height.toFixed(2)}">
        <rect class="frame" x="${project.margin}" y="${project.margin}" width="${(project.width - project.margin * 2).toFixed(2)}" height="${(project.height - project.margin * 2).toFixed(2)}"/>
        ${obstacleSvg(mapData, project)}
        ${routeSvg(mapData, project)}
        ${dots}
        ${startSvg(start, project, { withExclusionRing: true })}
    </svg>`

    const body = `<div class="fig-title">Leak locations drawn for one environment</div>
${svg}
<div class="legend">
    <div class="item"><span class="swatch dot" style="background: var(--source); opacity: 0.62"></span>Leak source, one per run (${scenariosOnMap.length} runs)</div>
    <div class="item"><span class="swatch" style="background: var(--route)"></span>Survey route (fixed)</div>
    <div class="item"><span class="swatch" style="background: var(--start)"></span>Start pose (fixed); dashed ring = ${MIN_LEAK_DISTANCE_FROM_START}-unit exclusion</div>
    <div class="item"><span class="swatch" style="background: var(--obstacle-fill); border: 1px solid var(--obstacle-line)"></span>Obstacle</div>
    <div class="item"><span class="swatch" style="background: none; border: 1px solid var(--hairline)"></span>Sampling region (map bounding box)</div>
</div>
<div class="caption"><b>Fig. 1.</b> Every leak location used on this map across the ${metrics.meta.runs.toLocaleString()}-run evaluation, plotted at once. Each run places one source, drawn uniformly at random over the map&rsquo;s bounding box and rejected only if it falls within <span class="num">${MIN_LEAK_DISTANCE_FROM_START}</span> map units of the start pose (the empty dashed disc). Sources may sit inside buildings, as real leaks do; those runs are scored on how close the robot gets to the building. The robot always starts from the same pose, so the source position and the initial heading are the only quantities that vary between runs on a given map. ${scenariosOnMap.length.toLocaleString()} of the ${metrics.meta.runs.toLocaleString()} runs fell on this map; the other two maps are sampled the same way.</div>`

    await Deno.writeTextFile(join(FIG_DIR, 'fig_leak_scatter.html'), page('Leak locations', body, 620))
    console.log(`fig_leak_scatter.html      ${scenariosOnMap.length} leak positions`)
}

// ── Figure: coverage grid ───────────────────────────────────────────

{
    const cellSize = 18.867962264113206   // robot diagonal, hypot(16, 10)

    const freeCells = new Set()
    const cellMinX = Math.floor(bounds.minX / cellSize)
    const cellMaxX = Math.floor(bounds.maxX / cellSize)
    const cellMinY = Math.floor(bounds.minY / cellSize)
    const cellMaxY = Math.floor(bounds.maxY / cellSize)
    for (let cx = cellMinX; cx <= cellMaxX; cx++) {
        for (let cy = cellMinY; cy <= cellMaxY; cy++) {
            if (!isInsideAnyObstacle((cx + 0.5) * cellSize, (cy + 0.5) * cellSize, obstacles)) {
                freeCells.add(`${cx},${cy}`)
            }
        }
    }

    const panelAgents = ['baseline_agent', 'smart_lobster_agent']
    const coverageByAgent = {}
    const cellsByAgentScenario = {}
    for (const agent of panelAgents) {
        coverageByAgent[agent] = []
        cellsByAgentScenario[agent] = new Map()
    }

    const file = await Deno.open(CURVES)
    const lines = file.readable.pipeThrough(new TextDecoderStream()).pipeThrough(new TextLineStream())
    for await (const line of lines) {
        if (!line.trim()) { continue }
        const record = JSON.parse(line)
        if (!panelAgents.includes(record.agent)) { continue }
        if (mapNameByIndex.get(record.scenarioIndex) !== MAP_NAME) { continue }
        coverageByAgent[record.agent].push({ index: record.scenarioIndex, fraction: record.cells.length / freeCells.size })
        cellsByAgentScenario[record.agent].set(record.scenarioIndex, record.cells)
    }

    const medianOf = values => {
        const sorted = [...values].sort((a, b) => a - b)
        return sorted[Math.floor(sorted.length / 2)]
    }
    const stats = {}
    for (const agent of panelAgents) {
        const fractions = coverageByAgent[agent].map(entry => entry.fraction)
        const sorted = [...fractions].sort((a, b) => a - b)
        stats[agent] = {
            median: medianOf(fractions),
            low: sorted[Math.floor(sorted.length * 0.05)],
            high: sorted[Math.floor(sorted.length * 0.95)],
            runs: fractions.length,
        }
    }

    // Show the run that is simultaneously closest to the median for both agents,
    // so neither panel is a flattering or unflattering outlier.
    const baselineByIndex = new Map(coverageByAgent.baseline_agent.map(e => [e.index, e.fraction]))
    let chosenIndex = null
    let chosenScore = Infinity
    for (const entry of coverageByAgent.smart_lobster_agent) {
        const baselineFraction = baselineByIndex.get(entry.index)
        if (baselineFraction === undefined) { continue }
        const score = Math.abs(entry.fraction - stats.smart_lobster_agent.median)
            + Math.abs(baselineFraction - stats.baseline_agent.median)
        if (score < chosenScore) {
            chosenScore = score
            chosenIndex = entry.index
        }
    }
    const chosenScenario = metrics.scenarios.find(s => s.index === chosenIndex)

    const project = makeProjection(bounds, 12, 400)
    const gridLines = []
    for (let cx = cellMinX; cx <= cellMaxX + 1; cx++) {
        const px = project.x(cx * cellSize).toFixed(2)
        gridLines.push(`<line class="gridline" x1="${px}" y1="${project.y(cellMaxY * cellSize + cellSize).toFixed(2)}" x2="${px}" y2="${project.y(cellMinY * cellSize).toFixed(2)}"/>`)
    }
    for (let cy = cellMinY; cy <= cellMaxY + 1; cy++) {
        const py = project.y(cy * cellSize).toFixed(2)
        gridLines.push(`<line class="gridline" x1="${project.x(cellMinX * cellSize).toFixed(2)}" y1="${py}" x2="${project.x(cellMaxX * cellSize + cellSize).toFixed(2)}" y2="${py}"/>`)
    }
    const gridSvg = gridLines.join('\n        ')

    const panels = panelAgents.map(agent => {
        const cells = cellsByAgentScenario[agent].get(chosenIndex)
        const shaded = cells.map(([cx, cy]) =>
            `<rect class="visited" x="${project.x(cx * cellSize).toFixed(2)}" y="${project.y((cy + 1) * cellSize).toFixed(2)}"`
            + ` width="${(cellSize * project.scale).toFixed(2)}" height="${(cellSize * project.scale).toFixed(2)}"/>`
        ).join('\n        ')
        const fraction = cells.length / freeCells.size
        const svg = `<svg class="map" viewBox="0 0 ${project.width} ${project.height.toFixed(2)}">
        ${gridSvg}
        ${shaded}
        ${obstacleSvg(mapData, project)}
        ${routeSvg(mapData, project)}
        <circle class="leak" cx="${project.x(chosenScenario.gasPosition.x).toFixed(2)}" cy="${project.y(chosenScenario.gasPosition.y).toFixed(2)}" r="5"/>
        ${startSvg(start, project, { withExclusionRing: false })}
    </svg>`
        return `<div class="panel">
    <div class="panel-label"><b>${DISPLAY_NAME[agent]}</b> &mdash; ${cells.length} of ${freeCells.size} cells (${(fraction * 100).toFixed(1)}%)</div>
    ${svg}
</div>`
    }).join('\n')

    const body = `<div class="fig-title">Area visited in one representative run</div>
<div class="panels">
${panels}
</div>
<div class="legend">
    <div class="item"><span class="swatch" style="background: var(--visited); opacity: 0.55"></span>Cell entered at least once</div>
    <div class="item"><span class="swatch" style="background: var(--route)"></span>Survey route</div>
    <div class="item"><span class="swatch dot" style="background: var(--source); opacity: 0.62"></span>Leak source</div>
    <div class="item"><span class="swatch" style="background: var(--start)"></span>Start pose</div>
</div>
<div class="stat-row">
    <div class="stat"><b>${(stats.baseline_agent.median * 100).toFixed(1)}%</b>baseline coverage, median of ${stats.baseline_agent.runs.toLocaleString()} runs (${(stats.baseline_agent.low * 100).toFixed(1)}&ndash;${(stats.baseline_agent.high * 100).toFixed(1)}%)</div>
    <div class="stat"><b>${(stats.smart_lobster_agent.median * 100).toFixed(1)}%</b>smart lobster, median of ${stats.smart_lobster_agent.runs.toLocaleString()} runs (${(stats.smart_lobster_agent.low * 100).toFixed(1)}&ndash;${(stats.smart_lobster_agent.high * 100).toFixed(1)}%)</div>
</div>
<div class="caption"><b>Fig. 2.</b> The grid is the free space of one environment at a cell size of <span class="num">${cellSize.toFixed(1)}</span> map units, the diagonal of the robot footprint, so a shaded cell means the robot body passed through it. Both panels are the same run (scenario ${chosenIndex}), chosen because its coverage is closest to the median for both methods. Neither method sweeps the environment: over all ${stats.smart_lobster_agent.runs.toLocaleString()} runs on this map the baseline visits a median <span class="num">${(stats.baseline_agent.median * 100).toFixed(1)}%</span> of free cells (5th&ndash;95th percentile <span class="num">${(stats.baseline_agent.low * 100).toFixed(1)}&ndash;${(stats.baseline_agent.high * 100).toFixed(1)}%</span>) and the smart lobster a median <span class="num">${(stats.smart_lobster_agent.median * 100).toFixed(1)}%</span> (<span class="num">${(stats.smart_lobster_agent.low * 100).toFixed(1)}&ndash;${(stats.smart_lobster_agent.high * 100).toFixed(1)}%</span>). The extra area the smart lobster touches is spent near the plume rather than spread over the map. The task is therefore to localize a source from a route that was never designed to cover the space, not to cover it.</div>`

    await Deno.writeTextFile(join(FIG_DIR, 'fig_coverage_grid.html'), page('Coverage grid', body, 820))
    console.log(`fig_coverage_grid.html     scenario ${chosenIndex}, ${freeCells.size} free cells`)
    for (const agent of panelAgents) {
        const s = stats[agent]
        console.log(`  ${agent.padEnd(21)} median ${(s.median * 100).toFixed(1)}%  (${(s.low * 100).toFixed(1)}-${(s.high * 100).toFixed(1)}%)  n=${s.runs}`)
    }
}
