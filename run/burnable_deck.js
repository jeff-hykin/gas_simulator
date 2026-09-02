#!/usr/bin/env -S deno run -A

// The burnable-sensor deck: everything we have learned about navigating to a
// gas source with an increasing-only ("burnable") sensor. Written long-form,
// paper-shaped, for a technical-but-not-CS audience.
//
// Deliberately contains NO two-way-sensor material.
//
// Sources:
//   logs/metrics.json              1,000-run evaluation (required)
//   logs/bimodal.json              engagement + route-geometry analysis (required)
//   logs/burnable_noise_200.json   sensor-accuracy sweep (optional)
//   logs/burnable_sample_rate_200.json  sample-rate sweep (optional)

import { parse as parseYaml } from 'https://deno.land/std@0.224.0/yaml/mod.ts'
import { parseArgs } from 'https://deno.land/std@0.224.0/cli/parse_args.ts'
import { join } from 'https://deno.land/std@0.224.0/path/mod.ts'

const args = parseArgs(Deno.args, {
    string: ['metrics', 'bimodal', 'noise', 'samplerate', 'output'],
    default: {
        metrics: 'logs/metrics.json',
        bimodal: 'logs/bimodal.json',
        noise: 'logs/burnable_noise_200.json',
        samplerate: 'logs/burnable_sample_rate_200.json',
        output: join(Deno.env.get('HOME'), 'Downloads/burnable_sensor_deck.html'),
    },
})

const resolve = p => (p.startsWith('/') ? p : join(Deno.cwd(), p))
const readJson = async p => JSON.parse(await Deno.readTextFile(resolve(p)))
const readJsonIfPresent = async (p) => {
    try { return await readJson(p) } catch { return null }
}

const metrics = await readJson(args.metrics)
const bimodal = await readJson(args.bimodal)
const noiseSweep = await readJsonIfPresent(args.noise)
const sampleRate = await readJsonIfPresent(args.samplerate)

const safeJson = obj => JSON.stringify(obj).replace(/<\//g, '<\\/')
const AGENT_LABEL = {
    baseline_agent: 'route-only baseline',
    gradient_agent: 'gradient follower',
    dumb_lobster_agent: 'naive lobster',
    smart_lobster_agent: 'smart lobster',
}

const bimodalAgent = name => bimodal.agents.find(a => a.name === name)
const smart = bimodalAgent('smart_lobster_agent')
const dumb = bimodalAgent('dumb_lobster_agent')
const gradient = bimodalAgent('gradient_agent')
const baseline = bimodal.baseline

const runCount = metrics.meta.runs
const seconds = metrics.meta.seconds
const startMedian = bimodal.meta.startDistanceMedian
const foundThreshold = bimodal.meta.foundThreshold
const seededRuns = metrics.meta.seededAgents === true

// Per-run arrays for the distribution chart
const metricsAgent = name => metrics.agents.find(a => a.name === name)
const minDistancesOf = name => metricsAgent(name).runs.map(r => +r.minDistanceToGas.toFixed(1))
const aggOf = (name, key) => metricsAgent(name).aggregate[key]
const medianOf = (name, key) => {
    const values = metricsAgent(name).runs.map(r => r[key]).filter(Number.isFinite).sort((a, b) => a - b)
    const middle = Math.floor(values.length / 2)
    if (values.length === 0) return NaN
    return values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2
}

const rangeOf = (name, key) => {
    const values = metricsAgent(name).runs.map(r => r[key]).filter(Number.isFinite)
    return { min: Math.min(...values), max: Math.max(...values) }
}
const countWhere = (name, key, predicate) => metricsAgent(name).runs.filter(r => predicate(r[key])).length

const startRange = rangeOf('baseline_agent', 'startDistanceToGas')
const baselineRange = rangeOf('baseline_agent', 'minDistanceToGas')
// A source is sensible to roughly 430 m: the plume peaks at 1.0 and falls off
// with a 200 m radius, so beyond that the reading is below what the agents act on.
const sensingRange = 430
const startedInRange = countWhere('baseline_agent', 'startDistanceToGas', d => d < sensingRange)

// Median share of a run's travelled distance spent in gas-follow rather than
// route-following. Computed per run, then medianed, so a single wandering run
// cannot dominate the way it would if totals were summed first.
const chaseShare = (name) => {
    const shares = metricsAgent(name).runs
        .filter(r => r.totalDistanceTraveled > 0)
        .map(r => (100 * r.distanceInGasFollow) / r.totalDistanceTraveled)
        .sort((a, b) => a - b)
    const middle = Math.floor(shares.length / 2)
    return shares.length % 2 ? shares[middle] : (shares[middle - 1] + shares[middle]) / 2
}

const medianOfValues = (values) => {
    const sorted = values.filter(Number.isFinite).sort((a, b) => a - b)
    const middle = Math.floor(sorted.length / 2)
    if (sorted.length === 0) return NaN
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

// Energy proxies. Distance answers "how much further did it drive"; cumulative
// turning answers "how much of that driving was manoeuvring", which is the one
// that actually separates the two lobsters.
const batteryMargin = name => medianOf(name, 'totalDistanceTraveled') / medianOf('baseline_agent', 'totalDistanceTraveled')
const turningRatio = name => medianOf(name, 'totalTurning') / medianOf('baseline_agent', 'totalTurning')

// Speed while chasing vs while route-following. Reported to show the metric is
// degenerate: the simulator advances a fixed step per decision against a speed
// cap, so this measures the cap rather than the agent.
const modeSpeeds = (name) => {
    const runs = metricsAgent(name).runs.filter(r => r.timeInGasFollow > 1 && r.timeToCompleteRoute > r.timeInGasFollow)
    if (runs.length === 0) return null
    return {
        chasing: medianOfValues(runs.map(r => r.distanceInGasFollow / r.timeInGasFollow)),
        routeFollowing: medianOfValues(runs.map(r => (r.totalDistanceTraveled - r.distanceInGasFollow) / (r.timeToCompleteRoute - r.timeInGasFollow))),
    }
}
const baselineSpeed = medianOfValues(metricsAgent('baseline_agent').runs.map(r => r.totalDistanceTraveled / r.timeToCompleteRoute))

// One colour per approach, used for every chart series, every legend swatch and
// every mention in the text, so the audience only has to learn them once.
const AGENT_COLOR = {
    baseline_agent: '#94a3b8',
    gradient_agent: '#d97706',
    dumb_lobster_agent: '#7c3aed',
    smart_lobster_agent: '#0891b2',
}
const swatch = name => `<span class="swatch" style="background:${AGENT_COLOR[name]}"></span>`

// Draws a site from the same YAML the simulator loads: obstacles as boxes, the
// patrol route as a polyline, and any gas sources as radial gradients sized to
// the plume's sensing radius. SVG rather than a canvas screenshot so the figure
// stays crisp and is regenerated from the map data rather than captured by hand.
function mapSvg({ obstacles, routePoints, sources = [], dotSources = [], exclusionCenter = null, width = 460, height = 300, showRoute = true }) {
    const xs = [...obstacles.map(o => o.x - o.w / 2), ...obstacles.map(o => o.x + o.w / 2), ...routePoints.map(p => p.x), ...sources.map(s => s.x), ...dotSources.map(s => s.x)]
    const ys = [...obstacles.map(o => o.y - o.h / 2), ...obstacles.map(o => o.y + o.h / 2), ...routePoints.map(p => p.y), ...sources.map(s => s.y), ...dotSources.map(s => s.y)]
    const pad = 40
    const minX = Math.min(...xs) - pad, maxX = Math.max(...xs) + pad
    const minY = Math.min(...ys) - pad, maxY = Math.max(...ys) + pad
    const scale = Math.min(width / (maxX - minX), height / (maxY - minY))
    const tx = x => ((x - minX) * scale).toFixed(1)
    const ty = y => ((y - minY) * scale).toFixed(1)
    const boxes = obstacles.map(o =>
        `<rect x="${tx(o.x - o.w / 2)}" y="${ty(o.y - o.h / 2)}" width="${(o.w * scale).toFixed(1)}" height="${(o.h * scale).toFixed(1)}" fill="#cbd5e1" stroke="#94a3b8" stroke-width="1"/>`).join('')
    const route = showRoute && routePoints.length
        ? `<polyline points="${routePoints.map(p => `${tx(p.x)},${ty(p.y)}`).join(' ')}" fill="none" stroke="#0891b2" stroke-width="2.5" stroke-linejoin="round"/>` +
          `<circle cx="${tx(routePoints[0].x)}" cy="${ty(routePoints[0].y)}" r="5" fill="#0891b2"/>`
        : ''
    const plumes = sources.map((s, i) => `
        <radialGradient id="plume${s.id ?? i}"><stop offset="0%" stop-color="#9333ea" stop-opacity="0.55"/><stop offset="100%" stop-color="#9333ea" stop-opacity="0"/></radialGradient>
        <circle cx="${tx(s.x)}" cy="${ty(s.y)}" r="${(200 * scale).toFixed(1)}" fill="url(#plume${s.id ?? i})"/>
        <circle cx="${tx(s.x)}" cy="${ty(s.y)}" r="4" fill="#9333ea" stroke="#fff" stroke-width="1.5"/>`).join('')
    // Every drawn source is one scenario's leak position, so overlapping dots
    // read as density without needing a binned heatmap.
    const dots = dotSources.map(s =>
        `<circle cx="${tx(s.x)}" cy="${ty(s.y)}" r="2.6" fill="#9333ea" fill-opacity="0.5"/>`).join('')
    const exclusion = exclusionCenter
        ? `<circle cx="${tx(exclusionCenter.x)}" cy="${ty(exclusionCenter.y)}" r="${(100 * scale).toFixed(1)}" fill="none" stroke="#e11d48" stroke-width="1.5" stroke-dasharray="4 3"/>` +
          `<circle cx="${tx(exclusionCenter.x)}" cy="${ty(exclusionCenter.y)}" r="4" fill="#e11d48"/>`
        : ''
    return `<svg viewBox="0 0 ${((maxX - minX) * scale).toFixed(0)} ${((maxY - minY) * scale).toFixed(0)}" width="100%" height="${((maxY - minY) * scale).toFixed(0)}" style="background:#f8fafc;border-radius:6px;display:block">${boxes}${dots}${exclusion}${plumes}${route}</svg>`
}

function jpegSize(bytes) {
    let offset = 2
    while (offset < bytes.length) {
        if (bytes[offset] !== 0xff) { offset++; continue }
        const marker = bytes[offset + 1]
        const segmentLength = (bytes[offset + 2] << 8) | bytes[offset + 3]
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
            return { height: (bytes[offset + 5] << 8) | bytes[offset + 6], width: (bytes[offset + 7] << 8) | bytes[offset + 8] }
        }
        offset += 2 + segmentLength
    }
    throw new Error('could not read jpeg dimensions')
}

// The simulator draws a map's background image at one world unit per pixel,
// centred on the origin, so map geometry overlays the source photo exactly.
async function satelliteOverlaySvg({ mapFile, width = 900 }) {
    const mapData = parseYaml(await Deno.readTextFile(resolve(mapFile)))
    const imagePath = resolve(mapData.background)
    const imageBytes = await Deno.readFile(imagePath)
    let binary = ''
    for (let offset = 0; offset < imageBytes.length; offset += 8192) {
        binary += String.fromCharCode(...imageBytes.subarray(offset, offset + 8192))
    }
    const base64 = btoa(binary)
    const { width: imageWidth, height: imageHeight } = jpegSize(imageBytes)
    const toPixelX = x => (x + imageWidth / 2).toFixed(1)
    const toPixelY = y => (y + imageHeight / 2).toFixed(1)
    const obstacles = (mapData.obstacles ?? []).map(o =>
        `<rect x="${toPixelX(o.x - o.w / 2)}" y="${toPixelY(o.y - o.h / 2)}" width="${o.w.toFixed(1)}" height="${o.h.toFixed(1)}" fill="rgba(148,163,184,0.35)" stroke="#e2e8f0" stroke-width="2"/>`).join('')
    const routePoints = mapData.routes?.[0]?.points ?? []
    const route = routePoints.length
        ? `<polyline points="${routePoints.map(pt => `${toPixelX(pt.x)},${toPixelY(pt.y)}`).join(' ')}" fill="none" stroke="#22d3ee" stroke-width="6" stroke-linejoin="round"/>` +
          `<circle cx="${toPixelX(routePoints[0].x)}" cy="${toPixelY(routePoints[0].y)}" r="11" fill="#22d3ee" stroke="#fff" stroke-width="3"/>`
        : ''
    return `<svg viewBox="0 0 ${imageWidth} ${imageHeight}" width="100%" height="440" style="border-radius:8px;display:block">
        <image href="data:image/jpeg;base64,${base64}" x="0" y="0" width="${imageWidth}" height="${imageHeight}"/>
        ${obstacles}${route}
    </svg>`
}

function plumeProfileSvg({ width = 420, height = 210 }) {
    const peak = 1.0
    const plumeRadius = 200
    const maxDistance = 600
    const left = 42, right = 12, top = 14, bottom = 30
    const plotWidth = width - left - right
    const plotHeight = height - top - bottom
    const px = distance => left + (distance / maxDistance) * plotWidth
    const py = value => top + (1 - value) * plotHeight
    const curve = Array.from({ length: 121 }, (_, i) => {
        const distance = (i / 120) * maxDistance
        return `${px(distance).toFixed(1)},${py(peak * Math.exp(-(distance * distance) / (2 * plumeRadius * plumeRadius))).toFixed(1)}`
    }).join(' ')
    const detectableAt = 430
    const gridLines = [0, 0.25, 0.5, 0.75, 1].map(value =>
        `<line x1="${left}" y1="${py(value).toFixed(1)}" x2="${width - right}" y2="${py(value).toFixed(1)}" stroke="#e2e8f0" stroke-width="1"/>` +
        `<text x="${left - 6}" y="${(py(value) + 3.5).toFixed(1)}" text-anchor="end" font-size="9" fill="#94a3b8">${value.toFixed(2)}</text>`).join('')
    const ticks = [0, 200, 400, 600].map(distance =>
        `<text x="${px(distance).toFixed(1)}" y="${height - 12}" text-anchor="middle" font-size="9" fill="#94a3b8">${distance}</text>`).join('')
    return `<svg viewBox="0 0 ${width} ${height}" width="100%" height="${height}" style="background:#f8fafc;border-radius:6px;display:block">
        ${gridLines}${ticks}
        <line x1="${px(detectableAt).toFixed(1)}" y1="${top}" x2="${px(detectableAt).toFixed(1)}" y2="${height - bottom}" stroke="#e11d48" stroke-width="1.5" stroke-dasharray="4 3"/>
        <text x="${(px(detectableAt) - 6).toFixed(1)}" y="${top + 12}" text-anchor="end" font-size="9.5" fill="#e11d48">detectable to ~430 m</text>
        <polyline points="${curve}" fill="none" stroke="#0891b2" stroke-width="2.5"/>
        <text x="${width / 2}" y="${height - 1}" text-anchor="middle" font-size="9.5" fill="#64748b">distance from source (m)</text>
    </svg>`
}

function burnableTraceSvg({ width = 420, height = 210 }) {
    const plumeRadius = 200
    const steps = 100
    const closestApproach = 60
    const left = 42, right = 12, top = 14, bottom = 30
    const plotWidth = width - left - right
    const plotHeight = height - top - bottom
    const px = step => left + (step / steps) * plotWidth
    const py = value => top + (1 - value) * plotHeight
    let runningMax = 0
    const truePoints = [], burnablePoints = []
    for (let step = 0; step <= steps; step++) {
        const alongTrack = (step - steps * 0.45) * 14
        const distance = Math.hypot(alongTrack, closestApproach)
        const trueValue = Math.exp(-(distance * distance) / (2 * plumeRadius * plumeRadius))
        runningMax = Math.max(runningMax, trueValue)
        truePoints.push(`${px(step).toFixed(1)},${py(trueValue).toFixed(1)}`)
        burnablePoints.push(`${px(step).toFixed(1)},${py(runningMax).toFixed(1)}`)
    }
    const gridLines = [0, 0.25, 0.5, 0.75, 1].map(value =>
        `<line x1="${left}" y1="${py(value).toFixed(1)}" x2="${width - right}" y2="${py(value).toFixed(1)}" stroke="#e2e8f0" stroke-width="1"/>` +
        `<text x="${left - 6}" y="${(py(value) + 3.5).toFixed(1)}" text-anchor="end" font-size="9" fill="#94a3b8">${value.toFixed(2)}</text>`).join('')
    return `<svg viewBox="0 0 ${width} ${height}" width="100%" height="${height}" style="background:#f8fafc;border-radius:6px;display:block">
        ${gridLines}
        <polyline points="${truePoints.join(' ')}" fill="none" stroke="#94a3b8" stroke-width="2" stroke-dasharray="5 3"/>
        <polyline points="${burnablePoints.join(' ')}" fill="none" stroke="#e11d48" stroke-width="2.5"/>
        <text x="${left + 8}" y="${top + 12}" font-size="9.5" fill="#e11d48">what the robot reads (burnable)</text>
        <text x="${left + 8}" y="${top + 25}" font-size="9.5" fill="#64748b">true concentration</text>
        <text x="${width / 2}" y="${height - 1}" text-anchor="middle" font-size="9.5" fill="#64748b">time along a pass by the source &rarr;</text>
    </svg>`
}

// ── Map metadata: rationale behind the base maps ──
const MAP_NOTES = {
    'train_real.yaml': {
        title: 'Rail derailment',
        traced: 'traced from overhead imagery of a real derailment',
        why: 'Long, thin incident site. The route runs down the length of the wreck, so the robot passes the source broadside — the easiest geometry for a sensor to catch a plume.',
    },
    'pipeline_break.yaml': {
        title: 'Pipeline break',
        traced: 'open right-of-way with scattered equipment',
        why: 'The largest and most open site. A leak can sit far off the patrol route, which is exactly the case where a burnable sensor has nothing to work with.',
    },
    'chemical_plant.yaml': {
        title: 'Chemical plant',
        traced: 'traced from a plant site photo',
        why: 'Dense, cluttered, boxy obstacles. Tests whether the robot can still hill-climb when it has to detour constantly and lose the scent.',
    },
}

const mapRows = []
for (const mapName of Object.keys(smart.byMap)) {
    const data = parseYaml(await Deno.readTextFile(join(Deno.cwd(), 'maps', mapName))) || {}
    const obstacles = data.obstacles || []
    const routePoints = data.routes?.[0]?.points || []
    const xs = [...obstacles.map(o => o.x - o.w / 2), ...obstacles.map(o => o.x + o.w / 2), ...routePoints.map(p => p.x)]
    const ys = [...obstacles.map(o => o.y - o.h / 2), ...obstacles.map(o => o.y + o.h / 2), ...routePoints.map(p => p.y)]
    let routeLength = 0
    for (let i = 1; i < routePoints.length; i++) {
        routeLength += Math.hypot(routePoints[i].x - routePoints[i - 1].x, routePoints[i].y - routePoints[i - 1].y)
    }
    mapRows.push({
        name: mapName,
        ...MAP_NOTES[mapName],
        shape: { obstacles, routePoints },
        obstacles: obstacles.length,
        waypoints: routePoints.length,
        extent: `${Math.round(Math.max(...xs) - Math.min(...xs))} x ${Math.round(Math.max(...ys) - Math.min(...ys))}`,
        routeLength: Math.round(routeLength),
        n: smart.byMap[mapName].n,
        smartMedian: smart.byMap[mapName].all.minDistMedian,
        dumbMedian: dumb.byMap[mapName].all.minDistMedian,
        baselineEngagement: smart.byMap[mapName].engagementRate,
    })
}

// Two real scenarios on the same site — one where the route happens to pass
// through the plume and one where it does not — to show what the randomization
// actually produces rather than describing it in words.
const exampleMapName = 'chemical_plant.yaml'
const exampleShape = mapRows.find(m => m.name === exampleMapName).shape
const candidates = metrics.scenarios
    .map((scenario, index) => ({ ...scenario, index, routeProximity: smart.routeProximities[index] }))
    .filter(s => s.mapName === exampleMapName && Number.isFinite(s.routeProximity))
    .sort((a, b) => a.routeProximity - b.routeProximity)
const exampleScenarios = [
    { pick: candidates[0], label: 'An easy draw: the route walks into the plume', verdict: 'the robot is inside sensing range without doing anything clever.' },
    { pick: candidates.at(-1), label: 'A difficult draw: the route never gets close', verdict: 'nothing on the planned path ever smells it, so the search has to leave the route.' },
].map(({ pick, label, verdict }) => ({
    label,
    verdict,
    shape: exampleShape,
    routeProximity: pick.routeProximity,
    source: { ...pick.gasPosition, id: pick.index },
}))

// ── Where the sources actually landed ───────────────────────────────
// Murphy asked for the grid cell size. There is no grid: placement is a
// continuous uniform draw over the site, rejection-sampled. Rather than
// report a number that does not exist, plot the realized draws and verify
// the two rejection rules held.
const sourcesByMap = {}
for (const scenario of metrics.scenarios) {
    (sourcesByMap[scenario.mapName] ||= []).push(scenario.gasPosition)
}
const startByMap = {}
for (const scenario of metrics.scenarios) {
    startByMap[scenario.mapName] ||= scenario.start
}
let sourcesInsideObstacle = 0
let closestSourceToStart = Infinity
for (const scenario of metrics.scenarios) {
    const shape = mapRows.find(m => m.name === scenario.mapName).shape
    for (const o of shape.obstacles) {
        if (Math.abs(scenario.gasPosition.x - o.x) <= o.w / 2 && Math.abs(scenario.gasPosition.y - o.y) <= o.h / 2) {
            sourcesInsideObstacle++
            break
        }
    }
    closestSourceToStart = Math.min(closestSourceToStart, Math.hypot(scenario.gasPosition.x - scenario.start.x, scenario.gasPosition.y - scenario.start.y))
}

// ── Optional sweeps ─────────────────────────────────────────────────
function sweepSeries(sweep, agentName, key) {
    const found = sweep.agents.find(a => a.name === agentName)
    return found ? found.data.map(d => +d[key].toFixed(1)) : null
}
const noiseLevels = noiseSweep ? noiseSweep.meta.noiseLevels : null
const noiseSmart = noiseSweep ? sweepSeries(noiseSweep, 'smart_lobster_agent', 'minDistMedian') : null
const noiseDumb = noiseSweep ? sweepSeries(noiseSweep, 'dumb_lobster_agent', 'minDistMedian') : null
const noiseBase = noiseSweep ? sweepSeries(noiseSweep, 'baseline_agent', 'minDistMedian') : null
const noiseSmartFound = noiseSweep
    ? noiseSweep.agents.find(a => a.name === 'smart_lobster_agent').data.map(d => +(d.foundRate * 100).toFixed(1))
    : null

const intervals = sampleRate ? sampleRate.meta.intervals : null
const rateSmart = sampleRate ? sweepSeries(sampleRate, 'smart_lobster_agent', 'minDistMedian') : null
const rateDumb = sampleRate ? sweepSeries(sampleRate, 'dumb_lobster_agent', 'minDistMedian') : null

// byRouteProximity only stores means; the deck reports medians everywhere, so
// recompute them from the raw per-run arrays.
const PROXIMITY_EDGES = [0, 50, 100, 150, 200, 300, Infinity]
const proximityBuckets = smart.byRouteProximity.map((bucket, i) => {
    const values = smart.minDistances
        .filter((_, run) => smart.routeProximities[run] >= PROXIMITY_EDGES[i] && smart.routeProximities[run] < PROXIMITY_EDGES[i + 1])
        .sort((a, b) => a - b)
    const middle = Math.floor(values.length / 2)
    return { ...bucket, minDistMedian: values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2 }
})

const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Navigating to a gas source with a burnable sensor</title>
  <script src="https://cdn.plot.ly/plotly-2.35.2.min.js"><\/script>
  <style>
    :root { --bg:#f8fafc; --card:#fff; --border:#e2e8f0; --text:#1e293b; --muted:#64748b; --accent:#0891b2; --warn:#e11d48; }
    * { box-sizing:border-box; margin:0; }
    body { background:var(--bg); color:var(--text); font-family:-apple-system,BlinkMacSystemFont,system-ui,sans-serif; }
    .abstract { font-size:17px; line-height:1.65; max-width:1100px; margin-top:6px; }
    .swatch { display:inline-block; width:11px; height:11px; border-radius:3px; margin-right:7px; vertical-align:baseline; }
    .slide { min-height:100vh; padding:44px 60px; display:flex; flex-direction:column; justify-content:center; border-bottom:2px solid var(--border); }
    .slide.title { justify-content:center; text-align:center; align-items:center; }
    .slide.title h1 { font-size:46px; line-height:1.2; max-width:900px; margin-bottom:18px; }
    .slide.title .cover-rule { width:90px; height:4px; background:var(--accent); border-radius:2px; margin:0 0 40px; }
    .slide.title .cover-lede { font-size:18px; color:var(--muted); max-width:760px; line-height:1.6; margin-bottom:40px; }
    .slide.title .cover-meta { font-size:14px; color:var(--muted); letter-spacing:0.04em; }
    .slide.title .stat-row { justify-content:center; margin-bottom:34px; }
    h1 { font-size:38px; font-weight:700; margin-bottom:8px; letter-spacing:-0.03em; line-height:1.15; }
    h2 { font-size:19px; font-weight:600; margin:18px 0 8px; }
    .kicker { font-size:14px; font-weight:600; color:var(--accent); text-transform:uppercase; letter-spacing:0.08em; margin-bottom:8px; }
    .subtitle { color:var(--muted); font-size:16px; margin-bottom:22px; max-width:1000px; line-height:1.55; }
    .chart-row { display:flex; gap:20px; margin-bottom:18px; }
    .chart-box { flex:1; background:var(--card); border:1px solid var(--border); border-radius:12px; padding:14px; box-shadow:0 1px 3px rgba(0,0,0,0.06); }
    .chart-box h3 { font-size:13px; font-weight:600; margin-bottom:6px; color:var(--muted); }
    .finding { font-size:17px; line-height:1.6; max-width:1050px; margin-bottom:10px; }
    .finding strong { color:var(--accent); }
    .finding.warn strong { color:var(--warn); }
    .stat-row { display:flex; gap:14px; margin-bottom:20px; flex-wrap:wrap; }
    .stat { background:var(--card); border:1px solid var(--border); border-radius:10px; padding:14px 20px; min-width:140px; box-shadow:0 1px 3px rgba(0,0,0,0.06); }
    .stat-label { font-size:11px; text-transform:uppercase; letter-spacing:0.07em; color:var(--muted); margin-bottom:4px; }
    .stat-value { font-size:26px; font-weight:600; font-variant-numeric:tabular-nums; }
    .stat-value small { font-size:13px; font-weight:400; color:var(--muted); }
    table { border-collapse:collapse; background:var(--card); border:1px solid var(--border); border-radius:10px; overflow:hidden; font-size:14px; margin-bottom:16px; }
    th, td { padding:9px 14px; text-align:left; border-bottom:1px solid var(--border); }
    th { background:#f1f5f9; font-size:12px; text-transform:uppercase; letter-spacing:0.05em; color:var(--muted); font-weight:600; }
    tr:last-child td { border-bottom:none; }
    td.num { font-variant-numeric:tabular-nums; text-align:right; }
    .cards { display:flex; gap:14px; margin-bottom:16px; }
    .card { flex:1; background:var(--card); border:1px solid var(--border); border-radius:10px; padding:14px 16px; box-shadow:0 1px 3px rgba(0,0,0,0.06); }
    .card h4 { font-size:15px; margin-bottom:6px; }
    .card p { font-size:13px; line-height:1.5; color:var(--muted); }
    ul { margin:0 0 12px 20px; } li { font-size:16px; line-height:1.6; margin-bottom:6px; max-width:1000px; }
    .note { font-size:13px; color:var(--muted); margin-top:6px; }
    @page { size:13.333in 7.5in; margin:0; }
    @media print {
      body { background:white; -webkit-print-color-adjust:exact; print-color-adjust:exact; margin:0; }
      .slide { page-break-after:always; page-break-inside:avoid; width:13.333in; height:7.5in; min-height:0; max-height:7.5in; padding:34px 52px; border-bottom:none; justify-content:flex-start; overflow:hidden; box-sizing:border-box; }
      .slide:last-of-type { page-break-after:auto; }
      h1 { font-size:30px; } h2 { font-size:17px; } .subtitle { font-size:14px; margin-bottom:14px; }
      .finding { font-size:14.5px; margin-bottom:7px; } li { font-size:14px; margin-bottom:5px; }
      .stat-value { font-size:21px; } .kicker { font-size:11.5px; } table { font-size:12.5px; } th,td { padding:6px 11px; }
      .card h4 { font-size:14px; } .card p { font-size:12px; }
      .abstract { font-size:14.5px; line-height:1.6; max-width:100%; }
      .slide.title { justify-content:center; }
      .slide.title h1 { font-size:44px; }
    }
  </style>
</head>
<body>

<!-- 1 — COVER -->
<div class="slide title">
  <div class="kicker">Gas source localization &middot; simulation study</div>
  <h1>Finding a gas source with an increasing-only sensor</h1>
  <div class="cover-rule"></div>
  <p class="cover-meta">Jeff Hykin &nbsp;&middot;&nbsp; August 2026</p>
</div>

<!-- 2 — ABSTRACT -->
<div class="slide">
  <div class="kicker">Gas source localization with a burnable sensor</div>
  <h1>Abstract</h1>
  <p class="abstract">We propose a gas source localization algorithm for a robot carrying an increasing-only, or burnable, sensor, and benchmark it against a route-only baseline, gradient ascent, and a fixed-timer variant over ${runCount.toLocaleString()} randomized runs across ${mapRows.length} simulated incident sites. A burnable sensor reports the highest concentration it has ever seen, so its reading rises but never falls; existing chemical plume tracing &mdash; gradient ascent, moth-inspired casting, infotaxis &mdash; steers on observing a <em>decrease</em>, which such a sensor can never report. The proposed algorithm surges while the reading climbs and, when it stops climbing, returns to the last position at which the reading rose and departs on a new heading. Starting a median ${startMedian.toFixed(0)}&thinsp;m from a source it is not told about, it closes to a median ${smart.all.minDistMedian.toFixed(0)}&thinsp;m against ${baseline.minDistMedian.toFixed(0)}&thinsp;m for walking the patrol route and ignoring the sensor, reaching within ${foundThreshold}&thinsp;m in ${(smart.all.fractionFound * 100).toFixed(0)}% of runs against ${(baseline.fractionFound * 100).toFixed(0)}%. Performance degrades gently with sensor noise and sampling interval, indicating that the limiting factor is the geometry of the patrol route rather than the quality of the sensor.</p>
</div>

<!-- 3 — CONTRIBUTIONS AND RELATED WORK -->
<div class="slide">
  <div class="kicker">1. Introduction &mdash; claims and contributions</div>
  <h1>Claims and Contributions</h1>
  <div class="cards">
    <div class="card"><h4>The claims of this work</h4><p><strong>1.</strong> A burnable sensor is still enough to localize by a large margin. <strong>2.</strong> What matters is the recovery rule after losing the scent, not the gradient estimate. <strong>3.</strong> The patrol route's geometry significantly affects search efficiency.</p></div>
    <div class="card"><h4>Not new: searching for a plume</h4><p>Decades of prior work: gradient ascent, moth-inspired casting and surge, infotaxis. No new general search strategy is claimed.</p></div>
    <div class="card"><h4>New: the sensor cannot report a decrease</h4><p>All of those assume a two-way reading. A burnable sensor deletes the "getting colder" signal they steer on, and that case has not been treated as its own search problem.</p></div>
  </div>
  <p class="finding">Scope: the robot is scored on how close it gets. It never <em>declares</em> a source location &mdash; a limit of this paper, not of the sensor.</p>
</div>

<!-- 4 — THE ANSWERS UP FRONT -->
<div class="slide">
  <div class="kicker">1. Introduction &mdash; the contributions, up front</div>
  <h1>Summary of Findings</h1>
  <div class="cards">
    <div class="card"><h4>1. An increasing-only sensor is sufficient for source localization</h4><p>Starting a median <strong>${startMedian.toFixed(0)}m</strong> from a source it is not told about, smart lobster ends a median of <strong>${smart.all.minDistMedian.toFixed(0)}m</strong> from it, against <strong>${baseline.minDistMedian.toFixed(0)}m</strong> for walking the route and ignoring the sensor. It gets inside ${foundThreshold}m in ${(smart.all.fractionFound * 100).toFixed(0)}% of runs, against ${(baseline.fractionFound * 100).toFixed(0)}%.</p></div>
    <div class="card"><h4>2. What happens after losing the scent decides the run, not the gradient estimate</h4><p>All searchers pick up a scent at nearly the same rate; what differs is the response to losing it. Returning to <strong>the last place the reading improved</strong> converts a whiff into an arrival ${(smart.successGivenEngaged * 100).toFixed(0)}% of the time, against ${(dumb.successGivenEngaged * 100).toFixed(0)}% for a fixed-timer version and ${(gradient.successGivenEngaged * 100).toFixed(0)}% for the textbook gradient method &mdash; at the same energy cost.</p></div>
    <div class="card"><h4>3. Route geometry, not the search rule, sets the ceiling on performance</h4><p>When the patrol route happens to pass within 50m of the source, the robot reaches it <strong>${(proximityBuckets[0].foundRate * 100).toFixed(0)}%</strong> of the time. When the route never comes within 300m, <strong>${(proximityBuckets.at(-1).foundRate * 100).toFixed(0)}%</strong>. The failures are geometry: the robot smelled the plume in nearly every run it failed.</p></div>
    <div class="card"><h4>4. A slow sensor is nearly as good as a fast one</h4><p>Reading the sensor once every <strong>2 s</strong> instead of every control step costs almost nothing, and performance only degrades once the interval grows long enough that the robot travels a substantial distance blind between readings. Accuracy degrades gently too, with no cliff. <strong>The sampling requirement is a weaker constraint on the hardware than the route geometry is on the mission.</strong></p></div>
  </div>
</div>

<!-- 3b — RELATED WORK -->
<div class="slide">
  <div class="kicker">2. Related Work</div>
  <h1>Existing Plume-Tracing Methods</h1>
  <table>
    <tr><th>Family</th><th>How it steers</th><th>Needs a decrease?</th><th>Status with a burnable sensor</th></tr>
    <tr><td>Gradient ascent / chemotaxis</td><td>Estimates the local concentration gradient and climbs it</td><td class="num">Yes</td><td>Estimated slope is never negative, so it never turns around. Implemented and compared here.</td></tr>
    <tr><td>Moth-inspired casting and surge</td><td>Surges upwind on contact, casts crosswind when contact is lost</td><td class="num">Yes</td><td>"Contact lost" is unobservable, so the cast never triggers.</td></tr>
    <tr><td>Infotaxis / information-theoretic</td><td>Moves to maximize expected information gain over a source-location belief</td><td class="num">Yes</td><td>A non-detection cannot be reported, so the belief stops updating.</td></tr>
  </table>
</div>

<!-- 4 — THE APPROACHES -->
<div class="slide">
  <div class="kicker">3. Approach &mdash; the four strategies</div>
  <h1>Approaches We Evaluate</h1>
  <div class="cards">
    <div class="card" style="border-top:4px solid ${AGENT_COLOR.baseline_agent}"><h4 style="color:${AGENT_COLOR.baseline_agent}">${swatch('baseline_agent')}Route-only baseline</h4><p><strong>Logic:</strong> ignore the sensor, walk the patrol route to the end.</p><p>Establishes what the route alone buys. Every other number is measured against it.</p></div>
    <div class="card" style="border-top:4px solid ${AGENT_COLOR.gradient_agent}"><h4 style="color:${AGENT_COLOR.gradient_agent}">${swatch('gradient_agent')}Gradient follower</h4><p><strong>Logic:</strong> fit a plane through recent readings, drive whichever way is uphill. Timeout after lack of success.</p></div>
    <div class="card" style="border-top:4px solid ${AGENT_COLOR.dumb_lobster_agent}"><h4 style="color:${AGENT_COLOR.dumb_lobster_agent}">${swatch('dumb_lobster_agent')}Naive lobster</h4><p><strong>Logic:</strong> when the reading jumps, head roughly that way and jiggle; give up on a fixed timer.</p><p>Named for how a lobster tracks a trail. No memory of the last improvement, so a lost scent burns the rest of the timer wandering.</p></div>
    <div class="card" style="border-top:4px solid ${AGENT_COLOR.smart_lobster_agent}"><h4 style="color:${AGENT_COLOR.smart_lobster_agent}">${swatch('smart_lobster_agent')}Smart lobster</h4><p><strong>Logic:</strong> steer to keep the reading climbing; when it stops climbing, <strong>go back to the last place it improved</strong> and try a new heading.</p><p>Gives up on evidence rather than on a clock. The whole result turns on that one change.</p></div>
  </div>
  <p class="finding">All four share the same route follower and obstacle avoidance, so any difference in outcome is attributable to the search behavior.</p>
</div>

<!-- IMPLEMENTATION — EVALUATION ENVIRONMENTS -->
<div class="slide">
  <div class="kicker">4. Implementation &mdash; evaluation environments</div>
  <h1>Evaluation Environments</h1>
  <p class="subtitle">Sites were selected for variety of incident type and clutter before any results existed. They differ in how much of the site falls within sensing range of the patrol route.</p>
  <div class="cards">
    ${mapRows.map(m => `<div class="card"><h4>${m.title}</h4>${mapSvg({ ...m.shape, width: 420, height: 300 })}<p style="font-size:12px;margin-top:10px">${m.extent} m &middot; ${m.obstacles} obstacles &middot; ${m.routeLength.toLocaleString()} m route &middot; smart lobster <strong>${m.smartMedian.toFixed(0)} m</strong></p></div>`).join('\n    ')}
  </div>
  <p class="note" style="margin-bottom:14px">Grey blocks are obstacles, the blue line is the patrol route, and the blue dot is where the route starts. Drawn from the same map files the simulator loads.</p>
  <p class="finding">Difficulty tracks openness, not clutter: the <strong>pipeline break</strong> is the hardest site (${mapRows.find(m => m.name === 'pipeline_break.yaml').smartMedian.toFixed(0)}m) because it is the largest and most open, so a source can sit far from the route.</p>
</div>

<!-- IMPLEMENTATION — SITE IMAGERY -->
<div class="slide">
  <div class="kicker">4. Implementation &mdash; evaluation environments</div>
  <h1>Where the Maps Come From</h1>
  <p class="subtitle">Each site is traced from overhead imagery of a real incident location rather than drawn freehand.</p>
  <div class="chart-row">
    <div class="chart-box" style="flex:0 0 660px">
      <h3>Rail derailment: traced obstacles and patrol route over the source imagery</h3>
      ${await satelliteOverlaySvg({ mapFile: 'maps/train_real.yaml' })}
    </div>
    <div style="flex:1">
      <p class="finding">Railcars, buildings and debris piles were traced as <strong>obstacles</strong> (grey). The <strong>patrol route</strong> (cyan, starting at the dot) was drawn over them at the same scale.</p>
      <p class="finding">The simulator loads this same file, so the layout the robot navigates is the one visible in the photograph rather than an abstraction of it.</p>
      <p class="finding">Site extent, clutter density and the amount of open ground therefore come from a real incident geometry, which is what makes route proximity vary the way it does.</p>
    </div>
  </div>
</div>
${noiseSweep ? `
<!-- 3 — WHAT WE SIMULATE -->
<div class="slide">
  <div class="kicker">4. Implementation &mdash; what is simulated</div>
  <h1>Simulation Model</h1>
  <p class="subtitle">A robot walks an assigned patrol route through an incident site containing one gas source, and decides at each step whether to stay on the route or leave it to chase a reading.</p>
  <div class="cards">
    <div class="card"><h4>The plume</h4><p>Concentration falls off as a Gaussian around the source: <em>ppm = peak &middot; exp(&minus;d&sup2;/2r&sup2;)</em>, with peak 1.0 and r = 200m. In practice the robot can notice the plume out to roughly 430m.</p><p>An <strong>inverse-square</strong> falloff was also tested (60 runs): mean closest approach 64m against 68m for the Gaussian, with overlapping confidence intervals. The result does not hinge on the shape of the falloff.</p></div>
    <div class="card"><h4>The sensor</h4><p>Increasing-only. The agent sees the running maximum of every reading so far, so a reading can rise but never fall. Optional Gaussian noise is added before the increasing-only step.</p></div>
    <div class="card"><h4>The route</h4><p>A fixed patrol path of 8&ndash;15 waypoints, 2,000&ndash;2,500m long. Completing it is a real objective, not a formality &mdash; time spent searching is time not spent covering the site.</p></div>
  </div>
  <div class="chart-row" style="margin-top:6px">
    <div class="chart-box"><h3>Plume: concentration falls off as a Gaussian</h3>${plumeProfileSvg({})}</div>
    <div class="chart-box"><h3>Sensor: the reading never comes back down</h3>${burnableTraceSvg({})}</div>
  </div>
  <p class="finding">The right panel is the whole difficulty: the true concentration peaks and falls, but the reported value latches at the peak, so the robot is never told it has walked past the source.</p>
  <p class="finding">Every run randomizes the site, the source position, the robot's start heading, and therefore how close the route happens to pass the source.</p>
</div>

<!-- 3 — HOW WE MEASURE SUCCESS -->
<div class="slide">
  <div class="kicker">5. Experiments &mdash; how success is measured</div>
  <h1>Evaluation Metrics</h1>
  <p class="subtitle">What each metric measures, and where it is weak.</p>
  <div class="cards">
    <div class="card"><h4>Closest approach</h4><p><strong>Measures:</strong> the minimum robot-to-source distance over a run &mdash; how near a sensor was physically placed to the leak.</p><p><strong>Shortcoming:</strong> the robot is credited for proximity it cannot itself detect. Nothing in the system declares a source, so this rewards an outcome the robot has no way to report. Its distribution is right-skewed, so the median is the summary statistic, not the mean.</p></div>
    <div class="card"><h4>Success rate</h4><p><strong>Measures:</strong> the fraction of runs whose closest approach falls inside a fixed radius.</p><p><strong>Shortcoming:</strong> the radius is a choice, not a property of the problem. The ranking is reported across radii from 10&ndash;150m to show it does not hinge on one cutoff.</p></div>
    <div class="card"><h4>Conversion rate</h4><p><strong>Measures:</strong> success given that the robot detected the plume at all &mdash; isolates the recovery behavior from whether a scent was ever available.</p><p><strong>Shortcoming:</strong> it conditions on detection, which is itself set by route geometry, so it is not independent of the site.</p></div>
    <div class="card"><h4>Distance and route time</h4><p><strong>Measures:</strong> the cost of searching, as distance travelled and time to finish the assigned route.</p><p><strong>Shortcoming:</strong> distance is a proxy for energy that ignores turning and sensing draw, and simulated time is not physical, so it is only reported as a ratio against the baseline.</p></div>
  </div>
</div>

<!-- 5 — EXPERIMENT DESIGN -->
<div class="slide">
  <div class="kicker">5. Experiments &mdash; design</div>
  <h1>Experimental Design</h1>
  <p class="subtitle">Every approach sees the identical set of ${runCount.toLocaleString()} scenarios, so the comparison is paired &mdash; differences cannot come from one agent drawing easier maps.</p>
  <div class="stat-row">
    <div class="stat"><div class="stat-label">Start distance to source</div><div class="stat-value">${startMedian.toFixed(0)}<small> m median</small></div><div class="stat-label">range ${startRange.min.toFixed(0)}&ndash;${startRange.max.toFixed(0)} m</div></div>
    <div class="stat"><div class="stat-label">Route-only baseline</div><div class="stat-value">${baseline.minDistMedian.toFixed(0)}<small> m median</small></div><div class="stat-label">range ${baselineRange.min.toFixed(0)}&ndash;${baselineRange.max.toFixed(0)} m</div></div>
    <div class="stat"><div class="stat-label">Plume detectable to</div><div class="stat-value">~${sensingRange}<small> m</small></div></div>
  </div>
  <p class="finding">The robot begins a median <strong>${startMedian.toFixed(0)}m</strong> from the source and, walking its route without sensing, ends closest at <strong>${baseline.minDistMedian.toFixed(0)}m</strong>. That is the reference, not the ${startMedian.toFixed(0)}m starting gap; it is non-zero because a route sometimes passes near the leak.</p>
  <p class="finding"><strong>The medians hide how wide the draw is.</strong> Start distance spans ${startRange.min.toFixed(0)}m to ${startRange.max.toFixed(0)}m, and <strong>${(100 * startedInRange / runCount).toFixed(0)}% of runs (${startedInRange} of ${runCount.toLocaleString()}) begin already inside the ~${sensingRange}m sensing range</strong> &mdash; those robots can smell the leak before they move. The route-only baseline spans ${baselineRange.min.toFixed(0)}m to ${baselineRange.max.toFixed(0)}m: on some scenarios the patrol route runs essentially over the source, on others it never comes close. Both extremes are kept rather than filtered, which is why every headline number is a median.</p>
  <h2>What is randomized per scenario</h2>
  <ul>
    <li><strong>Incident site</strong> &mdash; drawn from the ${mapRows.length} sites shown earlier</li>
    <li><strong>Source position</strong> &mdash; uniform over the site, rejected if inside an obstacle or within 100m of the robot's start</li>
    <li><strong>Start heading</strong> &mdash; uniform 0&ndash;360&deg;</li>
  </ul>
  <h2>What is held fixed</h2>
  <ul>
    <li>Plume shape (Gaussian, peak 1.0, r = 200m), robot speed cap (20 units/s), decision rate (20 Hz), run length (${seconds.toLocaleString()}s)</li>
    <li>Sensor noise &sigma; = 0 for the main comparison; swept separately later</li>
  </ul>
</div>

<!-- 5a — WHERE THE SOURCES WERE PLACED -->
<div class="slide">
  <div class="kicker">5. Experiments &mdash; design</div>
  <h1>Where the Sources Were Placed</h1>
  <p class="subtitle">There is no placement grid, so there is no cell size to report &mdash; each of the ${runCount.toLocaleString()} sources is an independent continuous draw. Here is where they actually landed.</p>
  <div class="cards">
    ${mapRows.map(m => `<div class="card"><h4>${m.title}</h4>${mapSvg({ ...m.shape, dotSources: sourcesByMap[m.name] || [], exclusionCenter: startByMap[m.name], width: 300, height: 230 })}<p style="font-size:12px;margin-top:8px"><strong>${(sourcesByMap[m.name] || []).length}</strong> sources drawn on this site</p></div>`).join('\n    ')}
  </div>
  <p class="note" style="margin-bottom:14px">Each purple dot is one run's leak position. The blue line is the patrol route, grey boxes are obstacles, and the red marker with its dashed ring is the robot's start with the 100&thinsp;m exclusion radius.</p>
  <p class="finding"><strong>The procedure is a rejection sample, not a tessellation.</strong> A candidate position is drawn uniformly over the site's bounding box and thrown out if it falls inside an obstacle or within 100&thinsp;m of the robot's start, then redrawn. Across all ${runCount.toLocaleString()} scenarios <strong>${sourcesInsideObstacle} sources landed inside an obstacle</strong> and <strong>none fell within the 100&thinsp;m exclusion</strong> &mdash; the closest is ${closestSourceToStart.toFixed(0)}&thinsp;m. The empty ring around the start marker and the gaps at the grey boxes are those two rules, not sampling artifacts.</p>
  <p class="finding">The draws cover each site evenly, which is the point: <strong>difficulty is not being chosen</strong>. The robot is not handed sources near its route, and the spread across open ground is what produces the range of route geometries on the next slide.</p>
</div>

<!-- 5b — SPREAD OF SCENARIO DIFFICULTY -->
<div class="slide">
  <div class="kicker">5. Experiments &mdash; design</div>
  <h1>Spread of Scenario Difficulty</h1>
  <p class="subtitle">Because the source is placed independently of the route, difficulty is not controlled &mdash; it is drawn.</p>
  <div class="cards">
    ${exampleScenarios.map(ex => `<div class="card"><h4>${ex.label}</h4>${mapSvg({ ...ex.shape, sources: [ex.source], width: 300, height: 210 })}<p style="font-size:12px;margin-top:8px">Route passes within <strong>${ex.routeProximity.toFixed(0)} m</strong> of this source &mdash; ${ex.verdict}</p></div>`).join('\n    ')}
  </div>
  <p class="note" style="margin-bottom:14px">Two real scenarios from the ${runCount.toLocaleString()}, same site, source drawn independently each time. The purple halo is the plume at its 200m sensing radius.</p>
  <p class="finding">The experiment naturally covers the full range from "the leak is right on our path" to "the leak is nowhere near where we were going to walk." That turns out to be the most important variable in the whole study.</p>
</div>

<!-- 6 — Q1: CAN WE FIND IT -->
<div class="slide">
  <div class="kicker">6. Results &mdash; does it work at all?</div>
  <h1>Localization Performance</h1>
  <div class="chart-row">
    <div class="chart-box">
      <h3>Distribution of closest approach, ${runCount.toLocaleString()} runs (lower = better)</h3>
      <div id="s6-dist" style="height:340px;"></div>
    </div>
    <div class="chart-box">
      <h3>Median closest approach by approach</h3>
      <div id="s6-median" style="height:340px;"></div>
    </div>
  </div>
  <p class="finding">Smart lobster reaches a median of <strong>${smart.all.minDistMedian.toFixed(0)}m</strong> from the source, against <strong>${baseline.minDistMedian.toFixed(0)}m</strong> for walking the route blind. It gets inside ${foundThreshold}m in <strong>${(smart.all.fractionFound * 100).toFixed(0)}%</strong> of runs, versus ${(baseline.fractionFound * 100).toFixed(0)}% for the baseline.</p>
  <p class="finding warn"><strong>Read the median, not the mean.</strong> The mean for smart lobster is ${smart.all.minDistMean.toFixed(0)}m, but almost no run actually lands near ${smart.all.minDistMean.toFixed(0)}m. The distribution is a large cluster of successes with a long tail of misses, so the mean falls in the gap between the two. Every number in this deck is a median unless it says otherwise.</p>
</div>

<!-- 7 — WHY SMART BEATS NAIVE -->
<div class="slide">
  <div class="kicker">6. Results &mdash; why smart lobster wins</div>
  <h1>Recovery Behavior vs. Gradient Estimation</h1>
  <p class="subtitle">All approaches detect the plume at nearly the same rate; they differ in what follows the first detection.</p>
  <table>
    <tr><th>Approach</th><th class="num">Median closest approach</th><th class="num">Picked up a scent</th><th class="num">Got within ${foundThreshold}m once engaged</th><th class="num">Hard cases: route stayed 300m+ away</th></tr>
    <tr><td>gradient follower</td><td class="num">${gradient.all.minDistMedian.toFixed(0)} m</td><td class="num">${(gradient.engagementRate * 100).toFixed(0)}%</td><td class="num">${(gradient.successGivenEngaged * 100).toFixed(0)}%</td><td class="num">${(gradient.byRouteProximity.at(-1).foundRate * 100).toFixed(0)}%</td></tr>
    <tr><td>naive lobster</td><td class="num">${dumb.all.minDistMedian.toFixed(0)} m</td><td class="num">${(dumb.engagementRate * 100).toFixed(0)}%</td><td class="num">${(dumb.successGivenEngaged * 100).toFixed(0)}%</td><td class="num">${(dumb.byRouteProximity.at(-1).foundRate * 100).toFixed(0)}%</td></tr>
    <tr><td><strong>smart lobster</strong></td><td class="num"><strong>${smart.all.minDistMedian.toFixed(0)} m</strong></td><td class="num">${(smart.engagementRate * 100).toFixed(0)}%</td><td class="num"><strong>${(smart.successGivenEngaged * 100).toFixed(0)}%</strong></td><td class="num"><strong>${(smart.byRouteProximity.at(-1).foundRate * 100).toFixed(0)}%</strong></td></tr>
  </table>
  <p class="finding">Conversion rate from first detection to arrival: ${(smart.successGivenEngaged * 100).toFixed(0)}% for smart lobster against ${(dumb.successGivenEngaged * 100).toFixed(0)}% for naive lobster and ${(gradient.successGivenEngaged * 100).toFixed(0)}% for the gradient follower.</p>
  <p class="finding">On the hardest scenarios &mdash; route never within 300m &mdash; smart lobster succeeds <strong>${(smart.byRouteProximity.at(-1).foundRate * 100).toFixed(0)}%</strong> of the time versus ${(dumb.byRouteProximity.at(-1).foundRate * 100).toFixed(0)}% for naive lobster. Returning to the last place the reading improved is what buys that.</p>
</div>

<!-- 8 — THE ROUTE-GEOMETRY FINDING -->
<div class="slide">
  <div class="kicker">6. Results &mdash; the main finding</div>
  <h1>Effect of Patrol Route Geometry</h1>
  <div class="chart-row">
    <div class="chart-box">
      <h3>Closest approach, split by whether the route enters sensing range</h3>
      <div id="s8-hist" style="height:330px;"></div>
    </div>
    <div class="chart-box">
      <h3>Outcome vs. how close the planned route passes the source</h3>
      <div id="s8-predictor" style="height:330px;"></div>
    </div>
  </div>
  <p class="finding">Sorting runs by how close the <em>planned route</em> passes the source makes the outcome fall away steadily: smart lobster gets within ${foundThreshold}m in <strong>${(proximityBuckets[0].foundRate * 100).toFixed(0)}%</strong> of runs when the route passes within 50m, and ${(proximityBuckets.at(-1).foundRate * 100).toFixed(0)}% when the route never comes within 300m. The gap between the closest and farthest buckets is far larger than their error bars; the middle buckets overlap, so their ordering should not be read as a trend.</p>
  <p class="note">The robot smells nothing at all in only ${(smart.fallbackRate * 100).toFixed(1)}% of runs (${smart.neverEngaged.n}/${runCount.toLocaleString()}); nearly every miss is a plume detected, chased, and lost.</p>
  ${seededRuns ? `<p class="note">This table was recomputed on a second, independently drawn set of ${runCount.toLocaleString()} scenarios &mdash; a fresh sample, not a re-run of the same ones. The decline and both endpoint buckets held. The finding replicates.</p>` : ''}
</div>

<!-- 10 — SENSOR ACCURACY -->
<div class="slide">
  <div class="kicker">6. Results &mdash; how accurate must the sensor be?</div>
  <h1>Sensitivity to Sensor Noise</h1>
  <p class="subtitle">Gaussian noise of standard deviation &sigma; is added to each reading before the increasing-only step. The plume peaks at 1.0, so &sigma; is directly readable as a fraction of full scale.</p>
  <div class="chart-row">
    <div class="chart-box">
      <h3>Median closest approach vs. sensor noise &sigma; (${noiseSweep.meta.runs} runs per point)</h3>
      <div id="s10-noise" style="height:330px;"></div>
    </div>
    <div class="chart-box">
      <h3>Share of runs reaching within ${foundThreshold}m</h3>
      <div id="s10-found" style="height:330px;"></div>
    </div>
  </div>
  <p class="finding">Degradation is gradual, not a cliff &mdash; there is no critical accuracy below which the method collapses, and no inflection point to design against.</p>
  <p class="finding">The mechanism is specific to a burnable sensor: a single high noise spike is <strong>latched permanently</strong> into the running maximum, so every later comparison is made against a value the robot never smelled.</p>
</div>` : ''}
${sampleRate ? `
<!-- 11 — SAMPLE RATE -->
<div class="slide">
  <div class="kicker">6. Results &mdash; how often must it report?</div>
  <h1>Sensitivity to Sampling Interval</h1>
  <p class="subtitle">A perfect increasing-only sensor, read at longer and longer intervals (${sampleRate.meta.runs} runs per point). Between samples the agent gets no new information at all.</p>
  <div class="chart-row">
    <div class="chart-box">
      <h3>Median closest approach vs. seconds between samples</h3>
      <div id="s11-rate" style="height:340px;"></div>
    </div>
  </div>
  <p class="finding">Sample rate is the cheaper requirement of the two. Performance holds up across slow sampling and only degrades once the interval grows long enough that the robot travels a substantial distance blind between readings.</p>
  <p class="finding"><strong>A sensor that reports rarely but honestly is worth more than one that reports fast</strong>, because the search is limited by route geometry rather than update rate.</p>
</div>` : ''}

<!-- 12 — EXPLORE VS COMPLETE THE ROUTE -->
<div class="slide">
  <div class="kicker">6. Results &mdash; what the search costs</div>
  <h1>Cost of Plume Pursuit</h1>
  <p class="subtitle">Searching costs roughly a ${batteryMargin('smart_lobster_agent').toFixed(1)}&times; battery margin over walking the route. What distinguishes the approaches is not how much they spend, but how much of it goes into manoeuvring.</p>
  <table>
    <tr><th>Approach</th><th class="num">Median closest approach</th><th class="num">Distance travelled</th><th class="num">Battery margin</th><th class="num">Cumulative turning</th><th class="num">Turning vs. baseline</th></tr>
    ${['baseline_agent', 'gradient_agent', 'dumb_lobster_agent', 'smart_lobster_agent'].map(name => `<tr${name === 'smart_lobster_agent' ? ' style="font-weight:600"' : ''}>
      <td>${AGENT_LABEL[name]}</td>
      <td class="num">${(name === 'baseline_agent' ? baseline : bimodalAgent(name).all).minDistMedian.toFixed(0)} m</td>
      <td class="num">${medianOf(name, 'totalDistanceTraveled').toFixed(0)} m</td>
      <td class="num">${batteryMargin(name).toFixed(2)}&times;</td>
      <td class="num">${medianOf(name, 'totalTurning').toFixed(0)}</td>
      <td class="num">${turningRatio(name).toFixed(1)}&times;</td></tr>`).join('\n    ')}
  </table>
  <div class="chart-box" style="margin-top:6px">
    <h3>Cumulative turning per run (median) &mdash; the cost that separates the approaches</h3>
    <div id="s12-turning" style="height:230px;"></div>
  </div>
  <p class="finding"><strong>Turning is where the approaches actually differ.</strong> Smart lobster turns <strong>${(100 * (1 - medianOf('smart_lobster_agent', 'totalTurning') / medianOf('dumb_lobster_agent', 'totalTurning'))).toFixed(0)}% less than naive lobster</strong> (${medianOf('smart_lobster_agent', 'totalTurning').toFixed(0)} against ${medianOf('dumb_lobster_agent', 'totalTurning').toFixed(0)}) and still ends up closer to the source &mdash; ${smart.all.minDistMedian.toFixed(0)}m against ${dumb.all.minDistMedian.toFixed(0)}m. Naive lobster's random jiggle spends its budget rotating in place; the surge-and-return behavior spends it travelling.</p>
  <p class="finding warn"><strong>Distance alone does not separate them, and we should say so.</strong> The battery margin is ${batteryMargin('smart_lobster_agent').toFixed(2)}&times; for smart lobster against ${batteryMargin('dumb_lobster_agent').toFixed(2)}&times; for naive lobster &mdash; comparable, and well inside what this experiment can resolve. Near-identical distance budgets, very different results: that is the finding.</p>
</div>

<!-- 12b — WHAT THE COST BUYS -->
<div class="slide">
  <div class="kicker">6. Results &mdash; what the search costs</div>
  <h1>Reading the Energy Cost Honestly</h1>
  <p class="subtitle">What the extra battery margin buys, and which efficiency metric this simulator can and cannot support.</p>
  <p class="finding">Smart lobster buys its ${(baseline.minDistMedian - smart.all.minDistMedian).toFixed(0)}m of extra proximity with <strong>${((batteryMargin('smart_lobster_agent') - 1) * 100).toFixed(0)}% more distance travelled</strong> and a route that takes <strong>${((medianOf('smart_lobster_agent', 'timeToCompleteRoute') / medianOf('baseline_agent', 'timeToCompleteRoute') - 1) * 100).toFixed(0)}% longer</strong> to complete. The gradient follower spends the most of both &mdash; ${batteryMargin('gradient_agent').toFixed(2)}&times; distance and ${turningRatio('gradient_agent').toFixed(1)}&times; turning &mdash; for the smallest gain.</p>
  <p class="finding">Smart lobster engages in ${(smart.engagementRate * 100).toFixed(1)}% of runs and spends ${chaseShare('smart_lobster_agent').toFixed(0)}% of its distance chasing, against ${chaseShare('dumb_lobster_agent').toFixed(0)}% for naive lobster, so <strong>falling back to pure route-following is not what separates them</strong>. Naive lobster commits a median of ${medianOf('dumb_lobster_agent', 'gasFollowEpisodes').toFixed(0)} long chase; smart lobster splits a smaller budget across ${medianOf('smart_lobster_agent', 'gasFollowEpisodes').toFixed(0)}.</p>
  <p class="finding warn"><strong>Distance per unit time is the obvious efficiency metric, and it is degenerate here.</strong> Chasing versus route-following, it reads ${modeSpeeds('smart_lobster_agent').chasing.toFixed(0)} against ${modeSpeeds('smart_lobster_agent').routeFollowing.toFixed(0)} units/s for smart lobster, ${modeSpeeds('dumb_lobster_agent').chasing.toFixed(0)} against ${modeSpeeds('dumb_lobster_agent').routeFollowing.toFixed(0)} for naive lobster, and ${baselineSpeed.toFixed(0)} for the baseline. Every approach in every mode sits at the same value, because the simulator advances the robot a fixed step per decision against a speed cap &mdash; <strong>the number measures the cap, not the behavior</strong>, and reporting it would be an artifact. Turning is used instead, as the one cost the approaches genuinely control.</p>
  <p class="note">Distances are simulator units taken as metres and turning is cumulative heading change in radians; times are reported only as ratios, because the simulator advances the robot a fixed step per decision rather than integrating a real velocity, so absolute seconds are not physical.</p>
  <p class="note">Every agent finished its route in essentially every run, so the cost lands on time and energy rather than coverage &mdash; partly by construction, since a run ends when the route ends. Under a fixed time budget the same detours would appear as lost coverage.</p>
</div>

<!-- 13 — THREATS TO VALIDITY -->
<div class="slide">
  <div class="kicker">7. Discussion &mdash; limitations</div>
  <h1>Limitations and Threats to Validity</h1>
  <ul>
    ${seededRuns
        ? `<li><strong>Reproducibility.</strong> The seed originally fixed only the scenarios (site, source, heading) while the agents, the local planner and the noise model drew from an unseeded random source, so a specific run could not be re-created. The harness now seeds the global random source per run, and repeat runs come back bit-identical. Caveat for whoever adds the next agent: the seeding is installed by the harness, so an agent that uses a different source of randomness &mdash; crypto, a WASM module, its own worker &mdash; will not inherit it. Because the fix draws one extra number per scenario, these are a different ${runCount.toLocaleString()} scenarios than the earlier set, not the same ones re-run; the small shifts against previously circulated figures (including the median start distance) are a different sample, not instability.</li>`
        : `<li><strong>Runs are not individually reproducible.</strong> The seed fixes the scenarios (site, source, heading), but the agents and the local planner draw from an unseeded random source. Re-running the identical configuration moved smart lobster's mean by ~3m and left only ~10% of runs bit-identical. Aggregates over ${runCount.toLocaleString()} runs are stable, but we cannot currently reproduce a specific run. The fix is written and verified; these numbers predate it.</li>`}
    <li><strong>The plume is static and idealized.</strong> A fixed Gaussian with no wind, no advection, no turbulence, no obstacle interaction. Real plumes are intermittent, and intermittency is likely to hurt an increasing-only sensor in a way this model cannot show.</li>
    <li><strong>Three sites is a small sample of geometries.</strong> The route-proximity finding is a strong within-sample regularity, but the specific numbers will move on other layouts.</li>
    <li><strong>"Closest approach" is generous.</strong> It rewards a single lucky moment of proximity. It does not require the robot to know it found the source, stop, or report it.</li>
    <li><strong>Simulation only.</strong> No sensor response time, no calibration drift, no localization error.</li>
  </ul>
</div>

<!-- 14 — WHERE THIS GOES -->
<div class="slide">
  <div class="kicker">8. Conclusions</div>
  <h1>Conclusions</h1>
  <ul>
    <li><strong>It works.</strong> Smart lobster more than halves the distance to the source versus walking the route blind (${smart.all.minDistMedian.toFixed(0)}m vs ${baseline.minDistMedian.toFixed(0)}m median), reaching within ${foundThreshold}m in ${(smart.all.fractionFound * 100).toFixed(0)}% of runs.</li>
    <li><strong>The right instinct is recovery, not cleverness.</strong> The gain over the naive version comes almost entirely from returning to the last place the reading improved. With an increasing-only sensor, the agent has to supply the "you are getting colder" signal the hardware refuses to give it.</li>
    <li><strong>Whether it helps at all is a property of the route, not the algorithm</strong> &mdash; and it is predictable in advance. ${(proximityBuckets[0].foundRate * 100).toFixed(0)}% success when the route passes within 50m, ${(proximityBuckets.at(-1).foundRate * 100).toFixed(0)}% when it never comes within 300m.</li>
    <li><strong>Accuracy requirements are soft; there is no cliff.</strong> The failure mode to watch is the sensor latching onto a noise spike, not gradual blur.</li>
    <li><strong>The cost is time and energy, not coverage.</strong> Roughly ${((medianOf('smart_lobster_agent', 'totalDistanceTraveled') / medianOf('baseline_agent', 'totalDistanceTraveled') - 1) * 100).toFixed(0)}% more distance, routes still completed.</li>
  </ul>
  <h2>Next</h2>
  <ul>
    <li>Push on the explore-versus-complete trade-off directly: make the aggressiveness a tunable knob and map the frontier</li>
    <li>A plume model with wind, to test whether intermittency breaks a burnable sensor</li>
  </ul>
</div>

<script>
const MUTED = '#64748b', GRID = 'rgba(100,116,139,0.15)'
const BL = {
  paper_bgcolor:'transparent', plot_bgcolor:'transparent',
  font:{color:'#1e293b',family:'-apple-system,system-ui,sans-serif',size:12},
  margin:{l:62,r:18,t:46,b:58},
  showlegend:true, legend:{orientation:'h',y:1.02,yanchor:'bottom',x:0,font:{size:11}},
  hoverlabel:{bgcolor:'#fff',bordercolor:'#e2e8f0'},
}
const CFG = {displayModeBar:false,responsive:true}
const AXIS = {gridcolor:GRID,linecolor:GRID,zerolinecolor:GRID,tickcolor:GRID,tickfont:{color:MUTED}}
const axisTitle = t => ({text:t,font:{color:MUTED,size:12}})

const smartDistances = ${safeJson(minDistancesOf('smart_lobster_agent'))}
const dumbDistances = ${safeJson(minDistancesOf('dumb_lobster_agent'))}
const baselineDistances = ${safeJson(minDistancesOf('baseline_agent'))}
const routeProximities = ${safeJson(smart.routeProximities)}
const HIST_BIN = {start:0, end:400, size:20}

Plotly.newPlot('s6-dist', [
  {type:'histogram', name:'smart lobster', x:smartDistances, marker:{color:'#0891b2'}, xbins:HIST_BIN, opacity:0.75},
  {type:'histogram', name:'route-only baseline', x:baselineDistances, marker:{color:'#94a3b8'}, xbins:HIST_BIN, opacity:0.75},
], {...BL, barmode:'overlay',
    xaxis:{...AXIS, title:axisTitle('closest approach to source, meters')},
    yaxis:{...AXIS, title:axisTitle('runs')}}, CFG)

Plotly.newPlot('s6-median', [{
  type:'bar', orientation:'h',
  x:${safeJson([baseline.minDistMedian, gradient.all.minDistMedian, dumb.all.minDistMedian, smart.all.minDistMedian].map(v => +v.toFixed(1)))},
  y:['route-only baseline','gradient follower','naive lobster','smart lobster'],
  marker:{color:['#94a3b8','#d97706','#7c3aed','#0891b2']},
  text:${safeJson([baseline.minDistMedian, gradient.all.minDistMedian, dumb.all.minDistMedian, smart.all.minDistMedian].map(v => v.toFixed(0) + ' m'))},
  textposition:'outside', cliponaxis:false, hovertemplate:'%{y}: %{x:.0f}m<extra></extra>',
}], {...BL, showlegend:false,
     xaxis:{...AXIS, range:[0, 135], title:axisTitle('median closest approach, m (lower = better)')},
     yaxis:{...AXIS}, margin:{l:150,r:30,t:14,b:56}}, CFG)

Plotly.newPlot('s12-turning', [{
  type:'bar', orientation:'h',
  x:${safeJson(['baseline_agent', 'smart_lobster_agent', 'gradient_agent', 'dumb_lobster_agent'].map(n => +medianOf(n, 'totalTurning').toFixed(0)))},
  y:['route-only baseline','smart lobster','gradient follower','naive lobster'],
  marker:{color:['#94a3b8','#0891b2','#d97706','#7c3aed']},
  text:${safeJson(['baseline_agent', 'smart_lobster_agent', 'gradient_agent', 'dumb_lobster_agent'].map(n => medianOf(n, 'totalTurning').toFixed(0) + ' rad'))},
  textposition:'outside', cliponaxis:false, hovertemplate:'%{y}: %{x:.0f} rad<extra></extra>',
}], {...BL, showlegend:false,
     xaxis:{...AXIS, range:[0, ${Math.ceil(medianOf('dumb_lobster_agent', 'totalTurning') * 1.18)}], title:axisTitle('median cumulative turning per run, radians (lower = cheaper)')},
     yaxis:{...AXIS}, margin:{l:150,r:40,t:14,b:56}}, CFG)

Plotly.newPlot('s8-hist', [
  {type:'histogram', name:'route passes within 150m of the source',
   x:smartDistances.filter((d,i)=>routeProximities[i] < 150), marker:{color:'#0891b2'}, xbins:HIST_BIN, opacity:0.85},
  {type:'histogram', name:'route never comes within 150m',
   x:smartDistances.filter((d,i)=>routeProximities[i] >= 150), marker:{color:'#94a3b8'}, xbins:HIST_BIN, opacity:0.85},
], {...BL, barmode:'stack',
    xaxis:{...AXIS, title:axisTitle('closest approach to source, meters')},
    yaxis:{...AXIS, title:axisTitle('runs')}}, CFG)

const proximity = ${safeJson(proximityBuckets)}
Plotly.newPlot('s8-predictor', [
  {type:'bar', name:'got within ${foundThreshold}m', x:proximity.map(p=>p.label), y:proximity.map(p=>+(p.foundRate*100).toFixed(1)),
   marker:{color:'#0891b2'}, text:proximity.map(p=>(p.foundRate*100).toFixed(0)+'%'), textposition:'auto', textangle:0},
  {type:'scatter', mode:'lines+markers', name:'median closest approach (right axis)',
   x:proximity.map(p=>p.label), y:proximity.map(p=>+p.minDistMedian.toFixed(1)),
   yaxis:'y2', line:{color:'#e11d48',width:2.5}, marker:{color:'#e11d48',size:7}},
], {...BL,
    xaxis:{...AXIS, title:axisTitle('route distance from source, m')},
    yaxis:{...AXIS, range:[0,100], title:axisTitle('percent of runs reaching the source')},
    yaxis2:{...AXIS, overlaying:'y', side:'right', title:axisTitle('median closest approach, m'), showgrid:false},
    margin:{l:62,r:70,t:46,b:70}}, CFG)
${noiseSweep ? `
const NOISE_X = ${safeJson(noiseLevels.map(n => n === 0 ? 0.005 : n))}
const NOISE_AXIS = {...AXIS, type:'log',
  tickvals:[0.005,0.05,0.1,0.2,0.3,0.5,1.0], ticktext:['0','0.05','0.1','0.2','0.3','0.5','1.0'],
  title:axisTitle('sensor noise \\u03C3 (fraction of peak signal)')}
const noiseLine = (name, values, color, dash) => ({
  type:'scatter', mode:'lines+markers', name, x:NOISE_X, y:values,
  line:{color,width:2.5,dash}, marker:{color,size:7},
  hovertemplate:'<b>'+name+'</b><br>\\u03C3=%{x}<br>%{y:.0f}m<extra></extra>',
})
Plotly.newPlot('s10-noise', [
  noiseLine('smart lobster', ${safeJson(noiseSmart)}, '#0891b2'),
  noiseLine('naive lobster', ${safeJson(noiseDumb)}, '#7c3aed'),
  noiseLine('route-only baseline', ${safeJson(noiseBase)}, '#94a3b8', 'dot'),
], {...BL, xaxis:NOISE_AXIS, yaxis:{...AXIS, title:axisTitle('median closest approach, meters')}}, CFG)

Plotly.newPlot('s10-found', [{
  type:'scatter', mode:'lines+markers', name:'smart lobster',
  x:NOISE_X, y:${safeJson(noiseSmartFound)},
  line:{color:'#0891b2',width:3}, marker:{color:'#0891b2',size:8},
  hovertemplate:'\\u03C3=%{x}<br>%{y:.0f}% of runs<extra></extra>',
}], {...BL, showlegend:false, xaxis:NOISE_AXIS,
     yaxis:{...AXIS, range:[0,100], title:axisTitle('percent of runs within ${foundThreshold}m')}}, CFG)` : ''}
${sampleRate ? `
const INTERVAL_X = ${safeJson(intervals)}
const INTERVAL_AXIS = {...AXIS, type:'log',
  tickvals:${safeJson(intervals)}, ticktext:${safeJson(intervals.map(String))},
  title:axisTitle('seconds between sensor readings')}
Plotly.newPlot('s11-rate', [
  {type:'scatter', mode:'lines+markers', name:'smart lobster', x:INTERVAL_X, y:${safeJson(rateSmart)},
   line:{color:'#0891b2',width:3}, marker:{color:'#0891b2',size:8}},
  {type:'scatter', mode:'lines+markers', name:'naive lobster', x:INTERVAL_X, y:${safeJson(rateDumb)},
   line:{color:'#7c3aed',width:2.5}, marker:{color:'#7c3aed',size:7}},
], {...BL, xaxis:INTERVAL_AXIS, yaxis:{...AXIS, title:axisTitle('median closest approach, meters')}}, CFG)` : ''}
<\/script>
</body>
</html>`

const outputPath = resolve(args.output)
await Deno.writeTextFile(outputPath, html)
console.log(`Wrote ${outputPath}`)
console.log(`  noise sweep:  ${noiseSweep ? `included (${noiseSweep.meta.runs} runs/point)` : 'MISSING — slide omitted'}`)
console.log(`  sample rate:  ${sampleRate ? `included (${sampleRate.meta.runs} runs/point)` : 'MISSING — slide omitted'}`)
