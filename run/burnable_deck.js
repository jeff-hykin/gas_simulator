#!/usr/bin/env -S deno run -A

// The burnable-sensor deck: everything we have learned about navigating to a
// gas source with an increasing-only ("burnable") sensor. Written long-form,
// paper-shaped, for a technical-but-not-CS audience.
//
// Deliberately contains NO two-way-sensor material.
//
// Sources:
//   logs/metrics_5000_inbuilding.json  5,000-run evaluation, sources may sit inside buildings (required)
//   logs/bimodal_5000_inbuilding.json  engagement + source-proximity analysis (required)
//   logs/burnable_noise_200.json   sensor-accuracy sweep (optional)
//   logs/burnable_sample_rate_200.json  sample-rate sweep (optional)

import { parse as parseYaml } from 'https://deno.land/std@0.224.0/yaml/mod.ts'
import { parseArgs } from 'https://deno.land/std@0.224.0/cli/parse_args.ts'
import { join } from 'https://deno.land/std@0.224.0/path/mod.ts'

const args = parseArgs(Deno.args, {
    string: ['metrics', 'bimodal', 'noise', 'samplerate', 'output'],
    default: {
        metrics: 'logs/metrics_5000_inbuilding.json',
        bimodal: 'logs/bimodal_5000_inbuilding.json',
        noise: 'logs/burnable_noise_200_all.json',
        samplerate: 'logs/burnable_sample_rate_realistic.json',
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
    // A field the eval never populated used to render as "NaN" on the slide.
    // Refuse to build instead of shipping a broken number to the advisor.
    if (values.length === 0) {
        throw new Error(`metrics has no usable "${key}" for ${name} — re-run evaluate.js (cellsVisited needs --curves)`)
    }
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

// Murphy's rule: a median without bounds is not a number. These are the same
// two interval estimators paper_numbers.js uses, so the deck and the paper's
// generated numbers cannot disagree.
const quantile = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))]
const medianInterval = (values) => {
    const sorted = values.filter(Number.isFinite).sort((a, b) => a - b)
    const n = sorted.length
    const halfWidth = 1.959963985 * Math.sqrt(n) / 2
    const lowIndex = Math.max(0, Math.floor(n / 2 - halfWidth))
    const highIndex = Math.min(n - 1, Math.ceil(n / 2 + halfWidth))
    return { median: quantile(sorted, 0.5), low: sorted[lowIndex], high: sorted[highIndex] }
}
const wilson = (successes, total) => {
    const z = 1.959963985
    const p = successes / total
    const denominator = 1 + z * z / total
    const center = p + z * z / (2 * total)
    const margin = z * Math.sqrt(p * (1 - p) / total + z * z / (4 * total * total))
    return { p, low: (center - margin) / denominator, high: (center + margin) / denominator }
}
// Any per-run metric's median with its 95% interval, so a median never appears
// in the deck without bounds.
const medianCIof = (name, key) => medianInterval(metricsAgent(name).runs.map(r => r[key]))
// Closest-approach median with its 95% interval, per agent.
const minDistCI = (name) => medianInterval(metricsAgent(name).runs.map(r => r.minDistanceToGas))
// Success rate within a radius, with its Wilson interval.
const foundCI = (name, radius = foundThreshold) => {
    const runs = metricsAgent(name).runs
    return wilson(runs.filter(r => r.minDistanceToGas < radius).length, runs.length)
}
// Median closest approach for one agent at one noise level, read back out of
// the sweep so the conclusions slide quotes the chart rather than a memory of it.
const noiseAt = (name, sigma) => {
    const agent = noiseSweep?.agents?.find(a => a.name === name)
    const point = agent?.data?.find(d => Math.abs(d.noise - sigma) < 1e-9)
    return point ? point.minDistMedian : null
}
// Runs where none of the three searchers ever picked up a scent. These are the
// known stall: the route follower skips waypoints it cannot progress toward, so
// the robot gives up on the route while still pinned against an obstacle.
const stalledRuns = (() => {
    const searchers = ['gradient_agent', 'dumb_lobster_agent', 'smart_lobster_agent'].map(metricsAgent)
    return searchers[0].runs.filter((_, i) => searchers.every(a => !a.runs[i].everEngaged)).length
})()
const foundByRouteProximity = (name) => {
    const baselineRuns = metricsAgent('baseline_agent').runs
    const runs = metricsAgent(name).runs
    return [[0, 50], [50, 100], [100, 150], [150, 200], [200, 300], [300, Infinity]].map(([low, high]) => {
        const indices = baselineRuns
            .map((r, i) => (r.minDistanceToGas >= low && r.minDistanceToGas < high ? i : -1))
            .filter(i => i >= 0)
        const hits = indices.filter(i => runs[i].minDistanceToGas < foundThreshold).length
        return { low, high, n: indices.length, rate: hits / indices.length }
    })
}
const routeBuckets = Object.fromEntries(
    ['baseline_agent', 'gradient_agent', 'dumb_lobster_agent', 'smart_lobster_agent']
        .map(n => [n, foundByRouteProximity(n)]),
)
const nearRoute = Object.fromEntries(Object.entries(routeBuckets).map(([n, b]) => [n, b[0]]))
const farRoute = Object.fromEntries(Object.entries(routeBuckets).map(([n, b]) => [n, b.at(-1)]))
// Runs the route alone would have won, that chasing lost.
const chaseCost = (() => {
    const baselineRuns = metricsAgent('baseline_agent').runs
    const smartRuns = metricsAgent('smart_lobster_agent').runs
    const near = baselineRuns.map((r, i) => (r.minDistanceToGas < foundThreshold ? i : -1)).filter(i => i >= 0)
    const lost = near.filter(i => smartRuns[i].minDistanceToGas >= foundThreshold)
    return {
        near: near.length,
        lost: lost.length,
        baselineMedian: medianOfValues(lost.map(i => baselineRuns[i].minDistanceToGas)),
        smartMedian: medianOfValues(lost.map(i => smartRuns[i].minDistanceToGas)),
    }
})()
// Success-rate swing between the nearest and farthest route-proximity bucket,
// in units of that agent's own standard deviation over all runs.
const proximitySwingSd = (name) => {
    const baselineRuns = metricsAgent('baseline_agent').runs
    const hit = metricsAgent(name).runs.map(r => (r.minDistanceToGas < foundThreshold ? 1 : 0))
    const mean = hit.reduce((a, b) => a + b, 0) / hit.length
    const sd = Math.sqrt(hit.reduce((a, b) => a + (b - mean) ** 2, 0) / hit.length)
    const rateWhere = test => {
        const picked = hit.filter((_, i) => test(baselineRuns[i].minDistanceToGas))
        return picked.reduce((a, b) => a + b, 0) / picked.length
    }
    return (rateWhere(d => d < foundThreshold) - rateWhere(d => d >= 300)) / sd
}
const smallestSwingSd = Math.min(...['baseline_agent', 'gradient_agent', 'dumb_lobster_agent', 'smart_lobster_agent'].map(proximitySwingSd))
// Median closest approach for one agent at one sampling interval.
const rateAt = (name, interval) => {
    const agent = sampleRate?.agents?.find(a => a.name === name)
    const point = agent?.data?.find(d => Math.abs(d.interval - interval) < 1e-9)
    return point ? point.minDistMedian : null
}
// Space efficiency: closest approach divided by cells of ground entered.
// Lower is better — it says how much proximity each cell of coverage bought.
const spaceEfficiency = (name) => medianOfValues(
    metricsAgent(name).runs
        .filter(r => r.cellsVisited > 0)
        .map(r => r.minDistanceToGas / r.cellsVisited),
)
const efficiencyRatio = name => spaceEfficiency(name) / spaceEfficiency('baseline_agent')
const ci = (low, high, digits = 0) => `<span class="ci">(95% CI ${low.toFixed(digits)}&ndash;${high.toFixed(digits)})</span>`

// The seven paper figures are built separately (figures/*.html, screenshotted by
// run/shoot_figures.js) so they can be restyled without regenerating content.
// They are inlined as data URIs rather than linked, because the deck is written
// to ~/Downloads and has to survive being moved, printed and converted to pptx.
const figuresDir = join(Deno.cwd(), 'figures/png')
const figure = async (name) => {
    const bytes = await Deno.readFile(join(figuresDir, `${name}.png`))
    let binary = ''
    for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    }
    return `data:image/png;base64,${btoa(binary)}`
}
// The coverage percentages are quoted in two places, so they are read back out
// of the figure being displayed rather than retyped. If the figure is
// regenerated the deck follows it automatically.
const coverageFigure = await Deno.readTextFile(join(Deno.cwd(), 'figures/fig_coverage_grid.html'))
const coverageMedian = (label) => {
    const match = coverageFigure.match(new RegExp(`<b>([\\d.]+)%</b>${label}`))
    return match ? parseFloat(match[1]) : null
}
const baselineCoverage = coverageMedian('baseline coverage')
const smartCoverage = coverageMedian('smart lobster')

const FIG = Object.fromEntries(await Promise.all(
    ['alg1_route_baseline', 'alg2_gradient_follower', 'alg3_naive_lobster', 'alg4_smart_lobster',
     'fig_coverage_grid', 'fig_leak_scatter',
     'fig_state_alg1', 'fig_state_alg2', 'fig_state_alg3', 'fig_state_alg4'].map(async n => [n, await figure(n)]),
))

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
// PNG header: width and height are big-endian 32-bit at bytes 16..23.
function pngSize(bytes) {
    const read = at => (bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]
    return { width: read(16), height: read(20) }
}

async function satelliteOverlaySvg({ mapFile, width = 900, height = 440 }) {
    const mapData = parseYaml(await Deno.readTextFile(resolve(mapFile)))
    const imagePath = resolve(mapData.background)
    const imageBytes = await Deno.readFile(imagePath)
    let binary = ''
    for (let offset = 0; offset < imageBytes.length; offset += 8192) {
        binary += String.fromCharCode(...imageBytes.subarray(offset, offset + 8192))
    }
    const base64 = btoa(binary)
    const isPng = imageBytes[0] === 0x89 && imageBytes[1] === 0x50
    const mime = isPng ? 'image/png' : 'image/jpeg'
    const { width: imageWidth, height: imageHeight } = isPng ? pngSize(imageBytes) : jpegSize(imageBytes)
    const toPixelX = x => (x + imageWidth / 2).toFixed(1)
    const toPixelY = y => (y + imageHeight / 2).toFixed(1)
    const obstacles = (mapData.obstacles ?? []).map(o =>
        `<rect x="${toPixelX(o.x - o.w / 2)}" y="${toPixelY(o.y - o.h / 2)}" width="${o.w.toFixed(1)}" height="${o.h.toFixed(1)}" fill="rgba(148,163,184,0.35)" stroke="#e2e8f0" stroke-width="2"/>`).join('')
    const routePoints = mapData.routes?.[0]?.points ?? []
    const route = routePoints.length
        ? `<polyline points="${routePoints.map(pt => `${toPixelX(pt.x)},${toPixelY(pt.y)}`).join(' ')}" fill="none" stroke="#22d3ee" stroke-width="6" stroke-linejoin="round"/>` +
          `<circle cx="${toPixelX(routePoints[0].x)}" cy="${toPixelY(routePoints[0].y)}" r="11" fill="#22d3ee" stroke="#fff" stroke-width="3"/>`
        : ''
    return `<svg viewBox="0 0 ${imageWidth} ${imageHeight}" width="100%" height="${height}" style="border-radius:8px;display:block">
        <image href="data:${mime};base64,${base64}" x="0" y="0" width="${imageWidth}" height="${imageHeight}"/>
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
        why: 'Long, thin incident site. The route runs down the length of the wreck, so the robot passes the source broadside — the easiest layout for a sensor to catch a plume.',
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
const noiseGradient = noiseSweep ? sweepSeries(noiseSweep, 'gradient_agent', 'minDistMedian') : null
// All three swept approaches appear on the found-rate chart too, not just the
// winner — no approach goes unmentioned where results are reported.
const foundSeries = (agentName) => noiseSweep
    ? (noiseSweep.agents.find(a => a.name === agentName)?.data.map(d => +(d.foundRate * 100).toFixed(1)) ?? null)
    : null
const noiseSmartFound = foundSeries('smart_lobster_agent')
const noiseDumbFound = foundSeries('dumb_lobster_agent')
const noiseBaseFound = foundSeries('baseline_agent')
const noiseGradientFound = foundSeries('gradient_agent')

const intervals = sampleRate ? sampleRate.meta.intervals : null
// 3 units per decision at a 0.05 s tick = 60 units per second.
const UNITS_PER_SECOND = 60
const sampleGaps = intervals ? intervals.map(t => +(t * UNITS_PER_SECOND).toFixed(1)) : null
const rateBase = sampleRate ? sweepSeries(sampleRate, 'baseline_agent', 'minDistMedian') : null
const rateGradient = sampleRate ? sweepSeries(sampleRate, 'gradient_agent', 'minDistMedian') : null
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
    /* Five cards in one flex row are too narrow to read; wrap them 3 over 2. */
    .cards.grid3 { display:grid; grid-template-columns:repeat(3,1fr); align-items:stretch; }
    /* One wide panel with a stacked pair beside it. */
    /* Two algorithm listings side by side, each under its own title. */
    .figcols { display:grid; grid-template-columns:1fr 1fr; gap:26px; align-items:start; min-height:0; margin-bottom:8px; }
    .figcol { display:flex; flex-direction:column; align-items:center; min-width:0; }
    .figcol h1 { font-size:26px; margin-bottom:10px; align-self:flex-start; }
    .figcol img { max-width:100%; max-height:56vh; object-fit:contain; border:1px solid var(--border); border-radius:8px; background:#fff; }
    .split { display:grid; grid-template-columns:1.6fr 1fr; gap:18px; align-items:start; margin-bottom:12px; }
    .split .side { display:flex; flex-direction:column; gap:18px; }
    .card.claims ol { margin:8px 0 0 20px; padding:0; }
    .card.claims li { font-size:14px; line-height:1.55; color:var(--text); margin-bottom:9px; }
    .card.claims li::marker { color:var(--accent); font-weight:700; }
    .card h4 { font-size:15px; margin-bottom:6px; }
    .card p { font-size:13px; line-height:1.5; color:var(--muted); }
    ul { margin:0 0 12px 20px; } li { font-size:16px; line-height:1.6; margin-bottom:6px; max-width:1000px; }
    .note { font-size:13px; color:var(--muted); margin-top:6px; }
    .ci { font-size:0.92em; color:var(--muted); font-weight:400; white-space:nowrap; font-family:inherit; }
    .eq { font-family:'Iowan Old Style',Georgia,serif; font-size:14px; color:var(--text); background:var(--bg); border-left:3px solid var(--accent); padding:6px 10px; margin:6px 0 8px; border-radius:0 4px 4px 0; }
    /* Paper figures are screenshots of figures/*.html, inlined as data URIs.
       They are sized by height so a tall algorithm listing and a wide map
       figure both land inside one printed slide. */
    .figbox { flex:0 1 auto; display:flex; align-items:center; justify-content:center; min-height:0; overflow:hidden; margin:6px 0 10px; }
    .figbox img { max-width:100%; max-height:52vh; object-fit:contain; border:1px solid var(--border); border-radius:8px; background:#fff; }
    .figbox.wide img { max-height:none; width:100%; }
    .figbox.tight img { max-height:38vh; }
    .figrow { display:flex; gap:18px; align-items:center; justify-content:center; min-height:0; margin:6px 0 10px; }
    .figrow img { max-width:49%; max-height:62vh; object-fit:contain; border:1px solid var(--border); border-radius:8px; background:#fff; }
    @page { size:13.333in 7.5in; margin:0; }
    @media print {
      body { background:white; -webkit-print-color-adjust:exact; print-color-adjust:exact; margin:0; }
      .slide { page-break-after:always; page-break-inside:avoid; width:13.333in; height:7.5in; min-height:0; max-height:7.5in; padding:34px 52px; border-bottom:none; justify-content:flex-start; overflow:hidden; box-sizing:border-box; }
      .slide:last-of-type { page-break-after:auto; }
      h1 { font-size:30px; } h2 { font-size:17px; } .subtitle { font-size:14px; margin-bottom:14px; }
      .finding { font-size:14.5px; margin-bottom:7px; } li { font-size:14px; margin-bottom:5px; }
      .figbox img { max-height:5.1in; } .figbox.tight img { max-height:3.5in; } .figrow img { max-height:5.5in; }
      .figcol h1 { font-size:23px; } .figcol img { max-height:5.2in; }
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
  <div class="kicker">Gas source discovery &middot; simulation study</div>
  <h1>Finding a gas source with an increasing-only sensor</h1>
  <div class="cover-rule"></div>
  <p class="cover-meta">Jeff Hykin &nbsp;&middot;&nbsp; August 2026</p>
</div>

<!-- 2 — ABSTRACT -->
<div class="slide">
  <div class="kicker">Gas source discovery with a burnable sensor</div>
  <h1>Abstract</h1>
  <p class="abstract">We propose a gas source discovery algorithm for a robot carrying an increasing-only, or burnable, sensor. We benchmark it against a route-only baseline, gradient ascent and a fixed-timer variant over ${runCount.toLocaleString()} randomized runs across ${mapRows.length} simulated incident sites. A burnable sensor reports the highest concentration it has ever seen, so its reading rises but never falls. Existing chemical plume tracing steers on observing a <em>decrease</em> &mdash; gradient ascent, moth-inspired casting and infotaxis all do &mdash; and such a sensor can never report one. The proposed algorithm surges while the reading climbs and, when it stops climbing, returns to the last position at which the reading rose and departs on a new heading. Starting a median ${startMedian.toFixed(0)}&thinsp;m from a source it is not told about, it closes to a median ${smart.all.minDistMedian.toFixed(0)}&thinsp;m against ${baseline.minDistMedian.toFixed(0)}&thinsp;m for walking the patrol route and ignoring the sensor, reaching within ${foundThreshold}&thinsp;m in ${(smart.all.fractionFound * 100).toFixed(0)}% of runs against ${(baseline.fractionFound * 100).toFixed(0)}%. Performance degrades gently with sensor noise and with update rate down to one reading per 30&thinsp;m of travel, so the limiting factor is how close the patrol route happens to pass the source rather than the quality of the sensor.</p>
</div>

<!-- 3 — CONTRIBUTIONS AND RELATED WORK -->
<div class="slide">
  <div class="kicker">1. Introduction &mdash; claims and contributions</div>
  <h1>Claims and Contributions</h1>
  <div class="split">
    <div class="card claims"><h4>The claims of this work</h4>
      <ol>
        <li>A burnable sensor is enough to discover a source: it cuts the median closest approach to roughly a third of what walking the route blind achieves, and more than doubles the share of runs that reach the source.</li>
        <li>What decides a run is the recovery rule after losing the scent, not the scent tracking behavior.</li>
        <li>How close the patrol route already passes the source sets the ceiling on what any of this can achieve.</li>
        <li>Sensor refresh rates faster than 2&thinsp;Hz &mdash; one reading per 30&thinsp;m of travel &mdash; show no measurable benefit, and sensor noise degrades performance only gently. What binds is how close the patrol route passes the source.</li>
        <li>Searching is efficient in the ground it spends: the smart lobster buys proximity at ${spaceEfficiency('smart_lobster_agent').toFixed(2)}&thinsp;m per cell entered against ${spaceEfficiency('baseline_agent').toFixed(2)} for walking the route, and no approach sweeps the site.</li>
      </ol>
    </div>
    <div class="side">
      <div class="card"><h4>Not new: searching for a plume</h4><p>Decades of prior work: gradient ascent, moth-inspired casting and surge, infotaxis. No new general search strategy is claimed.</p></div>
      <div class="card"><h4>New: the sensor cannot report a decrease</h4><p>All of those assume a two-way reading. A burnable sensor deletes the "getting colder" signal they steer on, and that case has not been treated as its own search problem.</p></div>
    </div>
  </div>
</div>

<!-- 4 — THE ANSWERS UP FRONT -->
<div class="slide">
  <div class="kicker">1. Introduction &mdash; the contributions, up front</div>
  <h1>Summary of Findings</h1>
  <div class="cards grid3">
    <div class="card"><h4>1. An increasing-only sensor is sufficient to discover a gas source</h4><p>Starting a median <strong>${startMedian.toFixed(0)}m</strong> from a gas source: the route-following baseline gets within <strong>${minDistCI('baseline_agent').median.toFixed(1)}m</strong> ${ci(minDistCI('baseline_agent').low, minDistCI('baseline_agent').high, 1)} of the source, gradient follower within <strong>${minDistCI('gradient_agent').median.toFixed(1)}m</strong> ${ci(minDistCI('gradient_agent').low, minDistCI('gradient_agent').high, 1)}, naive lobster <strong>${minDistCI('dumb_lobster_agent').median.toFixed(1)}m</strong> ${ci(minDistCI('dumb_lobster_agent').low, minDistCI('dumb_lobster_agent').high, 1)}, and smart lobster within <strong>${minDistCI('smart_lobster_agent').median.toFixed(1)}m</strong> ${ci(minDistCI('smart_lobster_agent').low, minDistCI('smart_lobster_agent').high, 1)}. The percentage of runs that get within ${foundThreshold}m are <strong>${(foundCI('baseline_agent').p * 100).toFixed(1)}%, ${(foundCI('gradient_agent').p * 100).toFixed(1)}%, ${(foundCI('dumb_lobster_agent').p * 100).toFixed(1)}%, and ${(foundCI('smart_lobster_agent').p * 100).toFixed(1)}%</strong> respectively.</p></div>
    <div class="card"><h4>2. What happens after losing the scent decides the run, not the scent tracking behavior</h4><p>The performance gap comes from what happens after losing the scent, not from how it is tracked. Random searches combined with returning to the last place of gradient progress converts a <strong>${(gradient.successGivenEngaged * 100).toFixed(1)}%</strong> recovery rate into a <strong>${(smart.successGivenEngaged * 100).toFixed(1)}%</strong> recovery rate while maintaining the same energy cost (median travel ${medianOf('smart_lobster_agent', 'totalDistanceTraveled').toFixed(0)}m for smart lobster against ${medianOf('gradient_agent', 'totalDistanceTraveled').toFixed(0)}m for gradient climbing and ${medianOf('dumb_lobster_agent', 'totalDistanceTraveled').toFixed(0)}m for naive lobster).</p></div>
    <div class="card"><h4>3. Gas proximity to the route sets a ceiling on performance</h4><p>Whether the route happens to pass within ${foundThreshold}m of the gas source is the single most dominant effect on performance, for every algorithm. The baseline has an advantage here since it never leaves the path, but <strong>every algorithm swings by more than one standard deviation of its own performance</strong> (the smallest swing is ${smallestSwingSd.toFixed(1)}&thinsp;sd) between that case and a source sitting 300m from the nearest point on the route. The failures come from where the source sat relative to the route, not from failing to smell it: the robot smelled the plume in nearly every run it failed.</p></div>
    <div class="card"><h4>4. Refresh rates above 2&thinsp;Hz buy nothing measurable</h4><p>Reading the sensor at 2&thinsp;Hz &mdash; once per 30&thinsp;m travelled, the distance of a single drive &mdash; is indistinguishable from reading it at 20&thinsp;Hz: median closest approach ${rateAt('smart_lobster_agent', 0.5).toFixed(0)}m against ${rateAt('smart_lobster_agent', 0.05).toFixed(0)}m, with overlapping intervals. Only at 1&thinsp;Hz, where the robot covers two full drives blind, does it fall away measurably (${rateAt('smart_lobster_agent', 1).toFixed(0)}m). Accuracy is forgiving too: at &sigma;&thinsp;=&thinsp;1.0, noise as large as the plume's own peak, it still reaches ${noiseAt('smart_lobster_agent', 1).toFixed(0)}m. <strong>Neither is the binding constraint &mdash; the source's distance from the route is.</strong></p></div>
    <div class="card"><h4>5. The search is efficient in the ground it spends</h4><p>Dividing closest approach by cells entered gives the metres of proximity bought per cell of ground &mdash; lower is better. Walking the route costs <strong>${spaceEfficiency('baseline_agent').toFixed(2)}</strong>, the gradient follower ${spaceEfficiency('gradient_agent').toFixed(2)}, the naive lobster ${spaceEfficiency('dumb_lobster_agent').toFixed(2)} and the smart lobster <strong>${spaceEfficiency('smart_lobster_agent').toFixed(2)}</strong> &mdash; <strong>${(1 / efficiencyRatio('smart_lobster_agent')).toFixed(1)}&times; more efficient than the route alone</strong>. All three searchers travel within ${(100 * (Math.max(medianOf('gradient_agent','totalDistanceTraveled'), medianOf('dumb_lobster_agent','totalDistanceTraveled'), medianOf('smart_lobster_agent','totalDistanceTraveled')) / Math.min(medianOf('gradient_agent','totalDistanceTraveled'), medianOf('dumb_lobster_agent','totalDistanceTraveled'), medianOf('smart_lobster_agent','totalDistanceTraveled')) - 1)).toFixed(0)}% of the same distance, and none visits more than a median ${smartCoverage}% of the site.</p></div>
  </div>
  <p class="note">Every distance quoted is a median over the ${runCount.toLocaleString()} runs. "95% CI" is the confidence interval on that median &mdash; the range the median itself would fall in on a repeat experiment &mdash; not the spread of individual runs.</p>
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
  <p class="subtitle">Four strategies, in increasing order of what they do when a reading rises.</p>
  <div class="cards">
    <div class="card" style="border-top:4px solid ${AGENT_COLOR.baseline_agent}"><h4 style="color:${AGENT_COLOR.baseline_agent}">${swatch('baseline_agent')}Route-only baseline</h4><p>Ignore the sensor. Walk the patrol route to the end.</p></div>
    <div class="card" style="border-top:4px solid ${AGENT_COLOR.gradient_agent}"><h4 style="color:${AGENT_COLOR.gradient_agent}">${swatch('gradient_agent')}Gradient follower</h4><p>Climb the estimated gradient. Give up on a timer.</p></div>
    <div class="card" style="border-top:4px solid ${AGENT_COLOR.dumb_lobster_agent}"><h4 style="color:${AGENT_COLOR.dumb_lobster_agent}">${swatch('dumb_lobster_agent')}Naive lobster</h4><p>Drive short distances, turning at random after each. Give up on a timer.</p></div>
    <div class="card" style="border-top:4px solid ${AGENT_COLOR.smart_lobster_agent}"><h4 style="color:${AGENT_COLOR.smart_lobster_agent}">${swatch('smart_lobster_agent')}Smart lobster</h4><p>Same, but remember the last place the reading rose and return to it. Give up on evidence.</p></div>
  </div>
  <p class="finding">All four share the same route follower and obstacle avoidance.</p>
</div>

<!-- APPROACH — FOLLOWING VS RECOVERY -->
<div class="slide">
  <div class="kicker">3. Approach &mdash; the two behaviors that differ</div>
  <h1>Following the Scent, and Recovering When It Is Lost</h1>
  <p class="subtitle">Every searcher does two separable things: it tracks a rising reading, and it decides what to do when the reading stops rising. The approaches differ on both, and the results say the second one decides the run.</p>
  <table>
    <tr><th>Approach</th><th>Following &mdash; while the reading climbs</th><th>Recovery &mdash; once it stops climbing</th></tr>
    <tr><td>${swatch('gradient_agent')}Gradient follower</td><td>Latched heading, never revised</td><td>None. Runs out a fixed 400-tick budget.</td></tr>
    <tr><td>${swatch('dumb_lobster_agent')}Naive lobster</td><td>Latched heading, held while the reading climbs</td><td>One memoryless &plusmn;45&deg; coin flip per 15&thinsp;m drive, until a fixed 600-tick budget runs out.</td></tr>
    <tr><td>${swatch('smart_lobster_agent')}Smart lobster</td><td>&plusmn;5&deg; perturbation, relaxing 1&deg; after each 30&thinsp;m drive that does not improve</td><td>Casts &plusmn;30&deg;, then drives back to the pose where the reading last rose.</td></tr>
  </table>
  <p class="finding"><strong>Route following and obstacle avoidance are identical across all four approaches.</strong> When an agent is on its route it runs the same route follower, and when it meets a building it runs the same avoidance. Only the two columns above differ, so every difference in the results comes from them.</p>
  <p class="finding"><strong>With a burnable sensor, tracking only works while you are already on the trail.</strong> The moment the reading stops rising the agent has no information at all &mdash; a reversible sensor could simply keep tracking its way back, but this one cannot. That is why recovery, not tracking, is what separates the approaches: conversion from a first detection to an arrival runs ${(gradient.successGivenEngaged * 100).toFixed(1)}%, ${(dumb.successGivenEngaged * 100).toFixed(1)}% and ${(smart.successGivenEngaged * 100).toFixed(1)}% while all three detect the plume at the same rate.</p>
</div>

<!-- APPROACH — BEHAVIOR DIAGRAM 1 -->
<div class="slide">
  <div class="kicker">3. Approach &mdash; behavior diagram 1 of 4</div>
  <h1>Route-Only Baseline</h1>
  <div class="figbox wide"><img src="${FIG.fig_state_alg1}" alt="Behavior diagram, route-only baseline"></div>
  <p class="finding">The agent never reads the gas value, so nothing it does can depend on the plume. This is the reference every other number is measured against.</p>
  <p class="note">Every transition carries the condition that fires it. Dashed edges abandon the chase and return to the patrol route.</p>
</div>

<!-- APPROACH — BEHAVIOR DIAGRAM 2 -->
<div class="slide">
  <div class="kicker">3. Approach &mdash; behavior diagram 2 of 4</div>
  <h1>Gradient Follower</h1>
  <div class="figbox wide"><img src="${FIG.fig_state_alg2}" alt="Behavior diagram, gradient follower"></div>
  <p class="finding">One heading is fitted on entry and never revised, because an increasing-only sensor can never produce the falling reading that would contradict it.</p>
  <p class="note">Every transition carries the condition that fires it. Dashed edges abandon the chase and return to the patrol route.</p>
</div>

<!-- APPROACH — BEHAVIOR DIAGRAM 3 -->
<div class="slide">
  <div class="kicker">3. Approach &mdash; behavior diagram 3 of 4</div>
  <h1>Naive Lobster</h1>
  <div class="figbox wide"><img src="${FIG.fig_state_alg3}" alt="Behavior diagram, naive lobster"></div>
  <p class="finding">It does react to losing the scent &mdash; a 45&deg; turn, direction by coin flip &mdash; but it stores no position, so a wrong turn cannot be undone.</p>
  <p class="note">Every transition carries the condition that fires it. Dashed edges abandon the chase and return to the patrol route.</p>
</div>

<!-- APPROACH — BEHAVIOR DIAGRAM 4 -->
<div class="slide">
  <div class="kicker">3. Approach &mdash; behavior diagram 4 of 4</div>
  <h1>Smart Lobster</h1>
  <div class="figbox wide"><img src="${FIG.fig_state_alg4}" alt="Behavior diagram, smart lobster"></div>
  <p class="finding">The one addition: it records where the reading last set a record, and drives back there when sweeping fails. That is the whole difference from the naive lobster.</p>
  <p class="note">Every transition carries the condition that fires it. Dashed edges abandon the chase and return to the patrol route.</p>
</div>

<!-- APPROACH — ALGORITHMS 1 AND 2 -->
<div class="slide">
  <div class="kicker">3. Approach &mdash; algorithms 1 and 2</div>
  <div class="figcols">
    <div class="figcol"><h1>Route-Only Baseline</h1><img src="${FIG.alg1_route_baseline}" alt="Algorithm 1, route-following baseline, with the shared MoveToward motion layer"></div>
    <div class="figcol"><h1>Gradient Follower</h1><img src="${FIG.alg2_gradient_follower}" alt="Algorithm 2, gradient follower"></div>
  </div>
  <p class="note">Lines 13&ndash;23 of Algorithm 1 are the shared motion layer, used unchanged by Algorithms 2, 3 and 4. Under an increasing-only sensor the gradient follower's fitted slope cannot be negative, so its heading is never revised after detection.</p>
</div>

<!-- APPROACH — ALGORITHMS 3 AND 4 -->
<div class="slide">
  <div class="kicker">3. Approach &mdash; algorithms 3 and 4</div>
  <div class="figcols">
    <div class="figcol"><h1>Naive Lobster</h1><img src="${FIG.alg3_naive_lobster}" alt="Algorithm 3, naive lobster"></div>
    <div class="figcol"><h1>Smart Lobster</h1><img src="${FIG.alg4_smart_lobster}" alt="Algorithm 4, smart lobster"></div>
  </div>
  <p class="note">Three differences, and nothing else: the heading perturbation narrows while the reading keeps rising and widens into a sweep when it stops; the agent stores <code>lostScentPos</code> and drives back to it; and it exits on measured productivity rather than on a timer.</p>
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
  <p class="subtitle">The rail derailment and the chemical plant are traced from overhead imagery of real incident locations. The pipeline break is a synthetic layout built to the same scale, standing in for an open right-of-way.</p>
  <div class="chart-row">
    <div class="chart-box">
      <h3>Rail derailment</h3>
      ${await satelliteOverlaySvg({ mapFile: 'maps/train_real.yaml', height: 330 })}
    </div>
    <div class="chart-box">
      <h3>Chemical plant</h3>
      ${await satelliteOverlaySvg({ mapFile: 'maps/chemical_plant.yaml', height: 330 })}
    </div>
  </div>
  <p class="finding">Railcars, buildings, tanks and debris piles were traced as <strong>obstacles</strong> (grey), and the <strong>patrol route</strong> (cyan, starting at the dot) was drawn over them at the same scale. The robot navigates the layout visible in the photographs, not an abstraction of it.</p>
  <p class="finding">Site extent, clutter and open ground therefore come from real layouts, which is why the source's distance from the route varies so much across runs.</p>
</div>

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
  <p class="subtitle"><em>p</em>(<em>t</em>) represents the robot's position at time <em>t</em>, <em>s</em> the true source position, and <em>N</em> the number of runs.</p>
  <div class="cards">
    <div class="card"><h4>Closest approach &mdash; <em>d</em><sub>min</sub></h4><p class="eq"><em>d</em><sub>min</sub> = min<sub>t</sub> |<em>p</em>(<em>t</em>) &minus; <em>s</em>|</p><p><strong>Measures:</strong> the nearest the robot ever came to the leak &mdash; how near a sensor was physically placed. &quot;Discovery&quot; is defined solely by this number &mdash; the robot never reports a position. It is not a standard metric.</p><p><strong>Shortcoming:</strong> the robot is credited for proximity it cannot itself detect. Nothing declares a source. Right-skewed, so the summary statistic is the median, never the mean.</p></div>
    <div class="card"><h4>Success rate &mdash; <em>S</em>(<em>r</em>)</h4><p class="eq"><em>S</em>(<em>r</em>) = (1/<em>N</em>) &Sigma;<sub>i</sub> <strong>1</strong>[ <em>d</em><sub>min,i</sub> &lt; <em>r</em> ]</p><p><strong>Measures:</strong> the fraction of <em>runs</em> whose closest approach falls inside a radius <strong><em>r</em> measured from the true source position</strong>, with <em>r</em> = ${foundThreshold}m throughout. A per-run yes or no, not a fraction of time.</p><p><strong>Shortcoming:</strong> <em>r</em> is a choice, not a property of the problem. The ranking is reported across <em>r</em> = 10&ndash;150m to show it does not hinge on one cutoff.</p></div>
    <div class="card"><h4>Conversion rate &mdash; <em>C</em></h4><p class="eq"><em>C</em> = Pr[ <em>d</em><sub>min</sub> &lt; <em>r</em> &nbsp;|&nbsp; engaged ]</p><p><strong>Measures:</strong> success given the robot entered gas-following at least once. Isolates the recovery behavior from whether a scent was ever available.</p><p><strong>Shortcoming:</strong> it conditions on detection, which is itself set by how close the route passes the source, so it is not independent of the site.</p></div>
    <div class="card"><h4>Search efficiency &mdash; <em>E</em></h4><p class="eq"><em>E</em> = <em>d</em><sub>min</sub> &divide; cells entered</p><p><strong>Measures:</strong> the metres of proximity bought per cell of ground the robot drove through, at a cell the size of the robot's own footprint diagonal. <strong>Lower is better.</strong> It asks what the search got for the ground it spent.</p><p><strong>Shortcoming:</strong> it mixes an outcome with a cost, so it cannot separate an approach that searches well from one that simply had a lucky route.</p></div>
    <div class="card"><h4>Effort &mdash; <em>D</em> and <em>&Theta;</em></h4><p class="eq"><em>D</em> = &Sigma;<sub>t</sub> |<em>p</em>(<em>t</em>+1) &minus; <em>p</em>(<em>t</em>)| &nbsp;&middot;&nbsp; <em>&Theta;</em> = &Sigma;<sub>t</sub> |&Delta;heading|</p><p><strong>Measures:</strong> the cost of searching, as distance travelled and cumulative turning, each reported as a ratio to the baseline's median.</p><p><strong>Shortcoming:</strong> distance ignores sensing draw, and simulated time is not physical, so time appears only as a ratio.</p></div>
  </div>
  <p class="finding">Medians carry a distribution-free 95% confidence interval from the binomial order statistics; rates carry a Wilson 95% interval. Both are written inline as "95% CI low&ndash;high", and describe how well the <em>summary</em> is pinned down, not how much individual runs vary.</p>
</div>

<!-- IMPLEMENTATION — THE LAB REPORT -->
<div class="slide">
  <div class="kicker">4. Implementation &mdash; what the simulator is</div>
  <h1>Implementation and Assumptions</h1>
  <div class="cards">
    <div class="card"><h4>What is modelled</h4><p><strong>Plume:</strong> a static isotropic Gaussian field, peak 1.0, radius 200m, single source. With several sources the field takes the maximum, not the sum.<br><strong>Sensor:</strong> a point sample at the robot centre, read every decision tick at 20&nbsp;Hz, passed through the running maximum.<br><strong>Robot:</strong> a 16 &times; 10 footprint that rotates freely, with a speed cap and a per-tick turn cap.<br><strong>Route:</strong> 8&ndash;15 fixed waypoints, 2,000&ndash;2,500m, with a local planner for obstacle avoidance.</p></div>
    <div class="card"><h4>What is assumed away</h4><p><strong>No wind, advection, turbulence or intermittency.</strong> This is a concentration field, not a transported plume &mdash; and real plumes are patchy. This is the assumption most likely to be challenged.<br><strong>Perfect pose knowledge.</strong> The robot always knows where it is.<br><strong>No sensor dynamics.</strong> No response time, no calibration drift, no saturation beyond the ratchet itself.<br><strong>A source is always present,</strong> and the robot is never asked to conclude that there is not one.</p></div>
    <div class="card"><h4>Reproducibility and availability</h4><p>Each run seeds a private random stream, so a scenario replays bit-identically and all four approaches see the same stream on the same scenario. The evaluation stamps the git hash of the working tree into its output, so any number here traces to an exact revision.</p><p><strong>The simulator is open source</strong>, so the environments, the agents and the evaluation harness can be reused directly.</p></div>
    <div class="card"><h4>Code</h4><p><strong>Language:</strong> JavaScript (ES2022 modules), ~14,300 lines, no build step.<br><strong>Runtime:</strong> Deno 2.5.0 headless for the evaluation; any browser for the interactive view.<br><strong>OS for the reported runs:</strong> macOS on Apple silicon. No native extensions, so the results do not depend on the host.<br><strong>Dependencies:</strong> the Deno standard library only. No ROS, no Gazebo, no physics engine.<br><strong>Provenance:</strong> written from scratch for this work, not an extension of an existing simulator.</p></div>
  </div>
</div>

<!-- 5 — EXPERIMENT DESIGN -->
<div class="slide">
  <div class="kicker">5. Experiments &mdash; design</div>
  <h1>Experimental Design</h1>
  <p class="subtitle">Every approach sees the identical set of ${runCount.toLocaleString()} scenarios, so the comparison is paired &mdash; differences cannot come from one agent drawing easier maps.</p>
  <div class="stat-row">
    <div class="stat"><div class="stat-label">Start distance to source</div><div class="stat-value">${startMedian.toFixed(0)}<small> m median</small></div><div class="stat-label">95% CI ${medianCIof('baseline_agent', 'startDistanceToGas').low.toFixed(0)}&ndash;${medianCIof('baseline_agent', 'startDistanceToGas').high.toFixed(0)} &middot; range ${startRange.min.toFixed(0)}&ndash;${startRange.max.toFixed(0)} m</div></div>
    <div class="stat"><div class="stat-label">Route-only baseline</div><div class="stat-value">${baseline.minDistMedian.toFixed(0)}<small> m median</small></div><div class="stat-label">95% CI ${minDistCI('baseline_agent').low.toFixed(0)}&ndash;${minDistCI('baseline_agent').high.toFixed(0)} &middot; range ${baselineRange.min.toFixed(0)}&ndash;${baselineRange.max.toFixed(0)} m</div></div>
    <div class="stat"><div class="stat-label">Plume detectable to</div><div class="stat-value">~${sensingRange}<small> m</small></div></div>
  </div>
  <p class="finding">The robot begins a median <strong>${startMedian.toFixed(0)}m</strong> from the source and, walking its route without sensing, ends closest at <strong>${baseline.minDistMedian.toFixed(0)}m</strong>. That ${baseline.minDistMedian.toFixed(0)}m is the reference, not the ${startMedian.toFixed(0)}m starting gap. It is non-zero because some routes pass near the leak.</p>
  <p class="finding"><strong>The medians hide how wide the draw is.</strong> Start distance spans ${startRange.min.toFixed(0)}m to ${startRange.max.toFixed(0)}m, and <strong>${(100 * startedInRange / runCount).toFixed(0)}% of runs (${startedInRange} of ${runCount.toLocaleString()}) begin already inside the ~${sensingRange}m sensing range</strong> &mdash; those robots can smell the leak before they move. The route-only baseline spans ${baselineRange.min.toFixed(0)}m to ${baselineRange.max.toFixed(0)}m: on some scenarios the patrol route runs essentially over the source, on others it never comes close. Both extremes are kept rather than filtered, which is why every headline number is a median.</p>
  <h2>What is randomized per scenario</h2>
  <ul>
    <li><strong>Incident site</strong> &mdash; drawn from the ${mapRows.length} evaluation sites</li>
    <li><strong>Source position</strong> &mdash; uniform over the site, rejected if inside an obstacle or within 100m of the robot's start</li>
    <li><strong>Start heading</strong> &mdash; uniform 0&ndash;360&deg;</li>
  </ul>
  <h2>What is held fixed</h2>
  <ul>
    <li><strong>Robot start position</strong> &mdash; the same marker on each site, every run. Only the heading it faces is drawn.</li>
  </ul>
    <li>Plume shape (Gaussian, peak 1.0, r = 200m), robot speed cap (20 units/s), decision rate (20 Hz), run length (${seconds.toLocaleString()}s)</li>
    <li>Sensor noise &sigma; = 0 for the main comparison; swept in a separate experiment</li>
  </ul>
</div>

<!-- 5a — WHERE THE SOURCES WERE PLACED -->
<div class="slide">
  <div class="kicker">5. Experiments &mdash; design</div>
  <h1>Where the Sources Were Placed</h1>
  <p class="subtitle">There is no placement grid, so there is no cell size to report &mdash; each of the ${runCount.toLocaleString()} sources is an independent continuous draw.</p>
  <div class="cards">
    ${mapRows.map(m => `<div class="card"><h4>${m.title}</h4>${mapSvg({ ...m.shape, dotSources: sourcesByMap[m.name] || [], exclusionCenter: startByMap[m.name], width: 300, height: 230 })}<p style="font-size:12px;margin-top:8px"><strong>${(sourcesByMap[m.name] || []).length}</strong> sources drawn on this site</p></div>`).join('\n    ')}
  </div>
  <p class="note" style="margin-bottom:14px">Each purple dot is one run's leak position. The blue line is the patrol route, grey boxes are obstacles, and the red marker with its dashed ring is the robot's start with the 100&thinsp;m exclusion radius.</p>
  <p class="finding"><strong>The procedure is a rejection sample, not a tessellation.</strong> A candidate position is drawn uniformly over the site's bounding box and thrown out if it falls inside an obstacle or within 100&thinsp;m of the robot's start, then redrawn. Across all ${runCount.toLocaleString()} scenarios <strong>${sourcesInsideObstacle} sources landed inside an obstacle</strong> and <strong>none fell within the 100&thinsp;m exclusion</strong> &mdash; the closest is ${closestSourceToStart.toFixed(0)}&thinsp;m. The empty ring around the start marker and the gaps at the grey boxes are those two rules, not sampling artifacts.</p>
  <p class="finding">The draws cover each site evenly, which is the point: <strong>difficulty is not being chosen</strong>. The robot is not handed sources near its route, and the spread across open ground means the source ends up at very different distances from the route each run.</p>
</div>

<!-- 6 — Q1: CAN WE FIND IT -->
<div class="slide">
  <div class="kicker">6. Results &mdash; does it work at all?</div>
  <h1>Gas Source Discovery Performance</h1>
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
  <p class="finding"><strong>The same ranking emerges whether the algorithms are scored by median closest approach or runs achieving ${foundThreshold}m proximity.</strong> Median closest approach: route-only baseline ${minDistCI('baseline_agent').median.toFixed(1)}m ${ci(minDistCI('baseline_agent').low, minDistCI('baseline_agent').high, 1)}, gradient follower ${minDistCI('gradient_agent').median.toFixed(1)}m ${ci(minDistCI('gradient_agent').low, minDistCI('gradient_agent').high, 1)}, naive lobster ${minDistCI('dumb_lobster_agent').median.toFixed(1)}m ${ci(minDistCI('dumb_lobster_agent').low, minDistCI('dumb_lobster_agent').high, 1)}, smart lobster <strong>${minDistCI('smart_lobster_agent').median.toFixed(1)}m</strong> ${ci(minDistCI('smart_lobster_agent').low, minDistCI('smart_lobster_agent').high, 1)}. Share of runs inside ${foundThreshold}m: ${(foundCI('baseline_agent').p * 100).toFixed(1)}% ${ci(foundCI('baseline_agent').low * 100, foundCI('baseline_agent').high * 100, 1)}, ${(foundCI('gradient_agent').p * 100).toFixed(1)}% ${ci(foundCI('gradient_agent').low * 100, foundCI('gradient_agent').high * 100, 1)}, ${(foundCI('dumb_lobster_agent').p * 100).toFixed(1)}% ${ci(foundCI('dumb_lobster_agent').low * 100, foundCI('dumb_lobster_agent').high * 100, 1)}, <strong>${(foundCI('smart_lobster_agent').p * 100).toFixed(1)}%</strong> ${ci(foundCI('smart_lobster_agent').low * 100, foundCI('smart_lobster_agent').high * 100, 1)}. The intervals for adjacent approaches do not overlap, so the ordering is not a sampling accident.</p>
  <p class="finding warn"><strong>The median is the appropriate summary statistic here.</strong> The mean for smart lobster is ${smart.all.minDistMean.toFixed(0)}m, but almost no run actually lands near ${smart.all.minDistMean.toFixed(0)}m. The distribution is a large cluster of successes with a long tail of misses, so the mean falls in the gap between the two. Summary values are medians unless labelled otherwise.</p>
</div>

<!-- 5b — GAS SOURCE ROUTE PROXIMITY -->
<div class="slide">
  <div class="kicker">6. Results &mdash; how much the draw decides</div>
  <h1>Gas Source Route Proximity</h1>
  <p class="subtitle">Because the source is placed independently of the route, difficulty is not controlled &mdash; it is drawn.</p>
  <div class="cards">
    ${exampleScenarios.map(ex => `<div class="card"><h4>${ex.label}</h4>${mapSvg({ ...ex.shape, sources: [ex.source], width: 300, height: 210 })}<p style="font-size:12px;margin-top:8px">Route passes within <strong>${ex.routeProximity.toFixed(0)} m</strong> of this source &mdash; ${ex.verdict}</p></div>`).join('\n    ')}
  </div>
  <p class="note" style="margin-bottom:14px">Two real scenarios from the ${runCount.toLocaleString()}, same site, source drawn independently each time. The purple halo is the plume at its 200m sensing radius.</p>
  <p class="finding">The experiment naturally covers the full range from "the leak is right on our path" to "the leak is nowhere near where we were going to walk." That turns out to be the most important variable in the whole study.</p>
</div>

<!-- 7 — WHY SMART BEATS NAIVE -->
<div class="slide">
  <div class="kicker">6. Results &mdash; why smart lobster wins</div>
  <h1>Recovery Behavior vs. Gradient Estimation</h1>
  <p class="subtitle">All three searchers detect the plume at nearly the same rate; they differ in what follows the first detection. The route-only baseline is shown for reference &mdash; it never reads the sensor, so it never engages and has no conversion rate.</p>
  <table>
    <tr><th>Approach</th><th class="num">Median closest approach</th><th class="num">Picked up a scent</th><th class="num">Got within ${foundThreshold}m once engaged</th><th class="num">Hard cases: route stayed 300m+ away</th></tr>
    <tr><td>${swatch('baseline_agent')}route-only baseline</td><td class="num">${baseline.minDistMedian.toFixed(0)} m ${ci(medianCIof('baseline_agent', 'minDistanceToGas').low, medianCIof('baseline_agent', 'minDistanceToGas').high)}</td><td class="num">0%</td><td class="num">n/a</td><td class="num">${(farRoute.baseline_agent.rate * 100).toFixed(0)}%</td></tr>
    <tr><td>gradient follower</td><td class="num">${gradient.all.minDistMedian.toFixed(0)} m ${ci(medianCIof('gradient_agent', 'minDistanceToGas').low, medianCIof('gradient_agent', 'minDistanceToGas').high)}</td><td class="num">${(gradient.engagementRate * 100).toFixed(0)}%</td><td class="num">${(gradient.successGivenEngaged * 100).toFixed(0)}%</td><td class="num">${(gradient.byRouteProximity.at(-1).foundRate * 100).toFixed(0)}%</td></tr>
    <tr><td>naive lobster</td><td class="num">${dumb.all.minDistMedian.toFixed(0)} m ${ci(medianCIof('dumb_lobster_agent', 'minDistanceToGas').low, medianCIof('dumb_lobster_agent', 'minDistanceToGas').high)}</td><td class="num">${(dumb.engagementRate * 100).toFixed(0)}%</td><td class="num">${(dumb.successGivenEngaged * 100).toFixed(0)}%</td><td class="num">${(dumb.byRouteProximity.at(-1).foundRate * 100).toFixed(0)}%</td></tr>
    <tr><td><strong>smart lobster</strong></td><td class="num"><strong>${smart.all.minDistMedian.toFixed(0)} m</strong> ${ci(medianCIof('smart_lobster_agent', 'minDistanceToGas').low, medianCIof('smart_lobster_agent', 'minDistanceToGas').high)}</td><td class="num">${(smart.engagementRate * 100).toFixed(0)}%</td><td class="num"><strong>${(smart.successGivenEngaged * 100).toFixed(0)}%</strong></td><td class="num"><strong>${(smart.byRouteProximity.at(-1).foundRate * 100).toFixed(0)}%</strong></td></tr>
  </table>
  <p class="finding">Conversion rate from first detection to arrival: ${(smart.successGivenEngaged * 100).toFixed(0)}% for smart lobster against ${(dumb.successGivenEngaged * 100).toFixed(0)}% for naive lobster and ${(gradient.successGivenEngaged * 100).toFixed(0)}% for the gradient follower.</p>
  <p class="finding">On the hardest scenarios &mdash; route never within 300m &mdash; smart lobster succeeds <strong>${(smart.byRouteProximity.at(-1).foundRate * 100).toFixed(0)}%</strong> of the time versus ${(dumb.byRouteProximity.at(-1).foundRate * 100).toFixed(0)}% for naive lobster. Returning to the last place the reading improved is what buys that.</p>
</div>

<!-- 8 — THE SOURCE-PROXIMITY FINDING -->
<div class="slide">
  <div class="kicker">6. Results &mdash; the main finding</div>
  <h1>How Close the Route Passes the Source</h1>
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
  <p class="finding">Sorting runs by how close the <em>planned route</em> passes the source makes the outcome decline from near-certain to rare: smart lobster gets within ${foundThreshold}m in <strong>${(proximityBuckets[0].foundRate * 100).toFixed(0)}%</strong> of runs when the route passes within 50m, and ${(proximityBuckets.at(-1).foundRate * 100).toFixed(0)}% when the route never comes within 300m. The gap between the closest and farthest buckets is far larger than their error bars; the middle buckets overlap, so their ordering should not be read as a trend.</p>
  <p class="note">The robot smells nothing at all in only ${(smart.fallbackRate * 100).toFixed(1)}% of runs (${smart.neverEngaged.n}/${runCount.toLocaleString()}); nearly every miss is a plume detected, chased, and lost.</p>
  <p class="finding"><strong>The same collapse happens to every approach, which is what makes it a property of the route rather than of the algorithm.</strong> From the nearest bucket to the farthest, the route-only baseline goes ${(nearRoute.baseline_agent.rate * 100).toFixed(0)}% &rarr; ${(farRoute.baseline_agent.rate * 100).toFixed(0)}%, the gradient follower ${(gradient.byRouteProximity[0].foundRate * 100).toFixed(0)}% &rarr; ${(gradient.byRouteProximity.at(-1).foundRate * 100).toFixed(0)}%, the naive lobster ${(dumb.byRouteProximity[0].foundRate * 100).toFixed(0)}% &rarr; ${(dumb.byRouteProximity.at(-1).foundRate * 100).toFixed(0)}%, and the smart lobster ${(smart.byRouteProximity[0].foundRate * 100).toFixed(0)}% &rarr; ${(smart.byRouteProximity.at(-1).foundRate * 100).toFixed(0)}%. Every one of them loses more to a source sitting far off the route than the best of them gains over the worst.</p>
  ${seededRuns ? `<p class="note"><strong>This replicates on an independent sample.</strong> An earlier, separately drawn set of 1,000 scenarios produced 89 / 69 / 51 / 48 / 38 / 27% across the same six buckets; this ${runCount.toLocaleString()}-scenario set produces ${smart.byRouteProximity.map(b => (b.foundRate * 100).toFixed(0)).join(' / ')}%. Different draws, same monotone decline and the same endpoints to within a few points.</p>` : ''}
</div>

${noiseSweep ? `
<!-- 10 — SENSOR ACCURACY -->
<!-- RESULTS — WHAT LEAVING THE ROUTE COSTS -->
<div class="slide">
  <div class="kicker">6. Results &mdash; the cost of chasing</div>
  <h1>When the Route Was Already Good Enough</h1>
  <p class="subtitle">The buckets on the previous slide are defined by the <em>route-only baseline's</em> closest approach, so in the leftmost bucket the baseline reaches the source in every run by construction. That makes it the fairest place to ask what leaving the route costs.</p>
  <table>
    <tr><th>Approach</th><th>Runs inside ${foundThreshold}m when the route already passes within ${foundThreshold}m</th><th>Runs lost against the route</th></tr>
    <tr><td>${swatch('baseline_agent')}Route-only baseline</td><td class="num">${(nearRoute.baseline_agent.rate * 100).toFixed(1)}% <span class="ci">(by construction)</span></td><td class="num">&mdash;</td></tr>
    <tr><td>${swatch('gradient_agent')}Gradient follower</td><td class="num">${(nearRoute.gradient_agent.rate * 100).toFixed(1)}%</td><td class="num">${Math.round((1 - nearRoute.gradient_agent.rate) * nearRoute.gradient_agent.n)} of ${nearRoute.gradient_agent.n}</td></tr>
    <tr><td>${swatch('dumb_lobster_agent')}Naive lobster</td><td class="num">${(nearRoute.dumb_lobster_agent.rate * 100).toFixed(1)}%</td><td class="num">${Math.round((1 - nearRoute.dumb_lobster_agent.rate) * nearRoute.dumb_lobster_agent.n)} of ${nearRoute.dumb_lobster_agent.n}</td></tr>
    <tr><td>${swatch('smart_lobster_agent')}Smart lobster</td><td class="num"><strong>${(nearRoute.smart_lobster_agent.rate * 100).toFixed(1)}%</strong></td><td class="num"><strong>${chaseCost.lost} of ${chaseCost.near}</strong></td></tr>
  </table>
  <p class="finding warn"><strong>Every approach that leaves the route does worse than the route when the route was already going to work.</strong> On the ${chaseCost.lost} runs the smart lobster gives up, the baseline reaches a median ${chaseCost.baselineMedian.toFixed(0)}m and the smart lobster only ${chaseCost.smartMedian.toFixed(0)}m.</p>
  <p class="finding">This is the honest shape of the trade: chasing wins ${(foundCI('smart_lobster_agent').p * 100).toFixed(1)}% against ${(foundCI('baseline_agent').p * 100).toFixed(1)}% overall, and pays for it in the minority of missions where the planned route would have passed the leak anyway. An operator who already knows the route runs over the source is better served by driving it.</p>
</div>

<!-- RESULTS — COVERAGE: THIS IS DISCOVERY, NOT A SWEEP -->
<div class="slide">
  <div class="kicker">6. Results &mdash; what the robot does not do</div>
  <h1>Coverage Is a Cost, Not a Goal</h1>
  <p class="subtitle">One site's free space, gridded at the robot's own footprint diagonal. Same run in both panels.</p>
  <div class="figbox"><img src="${FIG.fig_coverage_grid}" alt="Coverage grid, route-only baseline against smart lobster on the same scenario"></div>
  <table>
    <tr><th>Approach</th><th class="num">Closest approach</th><th class="num">Cells entered</th><th class="num">Metres per cell entered</th><th class="num">vs. baseline</th></tr>
    ${['baseline_agent', 'gradient_agent', 'dumb_lobster_agent', 'smart_lobster_agent'].map(name => `
    <tr><td>${swatch(name)}${AGENT_LABEL[name]}</td><td class="num">${(name === 'baseline_agent' ? baseline : bimodalAgent(name).all).minDistMedian.toFixed(0)} m</td><td class="num">${medianOf(name, 'cellsVisited').toFixed(0)}</td><td class="num">${spaceEfficiency(name).toFixed(2)}</td><td class="num">${efficiencyRatio(name).toFixed(2)}&times;</td></tr>`).join('')}
  </table>
  <p class="finding"><strong>Covering ground is what the search spends, not what it achieves.</strong> Dividing the closest approach by the cells entered gives the metres of proximity bought per cell of ground &mdash; lower is better. The smart lobster is <strong>${(1 / efficiencyRatio('smart_lobster_agent')).toFixed(1)}&times; more efficient than walking the route</strong>, and the gradient follower enters the second-most cells for the least return.</p>
  <p class="finding">No approach visits more than a median ${smartCoverage}% of the site's free space. Nothing here sweeps, and nothing here guarantees the source will be found. Guaranteeing that is a different problem with a different cost.</p>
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
  <p class="finding">Degradation is gradual, not a cliff &mdash; there is no critical accuracy below which the method collapses, and no inflection point to design against. At &sigma; = 1.0, noise as large as the plume's own peak, the smart lobster still reaches a median ${noiseAt('smart_lobster_agent', 1).toFixed(0)}m against the baseline's ${noiseAt('baseline_agent', 1).toFixed(0)}m.</p>
  ${noiseGradient ? `<p class="finding"><strong>The gradient follower is almost indifferent to noise</strong> &mdash; ${noiseAt('gradient_agent', 0).toFixed(0)}m at &sigma;&thinsp;=&thinsp;0 against ${noiseAt('gradient_agent', 1).toFixed(0)}m at &sigma;&thinsp;=&thinsp;1.0, a flat line. That is not robustness: it latches a heading at detection and never revises it, so later readings, noisy or clean, do not change what it does.</p>` : ''}
  <p class="finding">The mechanism is specific to a burnable sensor: a single high noise spike is <strong>latched permanently</strong> into the running maximum, so every later comparison is made against a value the robot never smelled.</p>
</div>` : ''}
${sampleRate ? `
<!-- 11 — SAMPLE RATE -->
<div class="slide">
  <div class="kicker">6. Results &mdash; how often must the sensor report?</div>
  <h1>How Far the Robot Moves Between Readings</h1>
  <p class="subtitle">Seconds are not physical in this simulator, so the requirement is stated as distance covered between readings. The robot travels 60&thinsp;m per second, so 5&thinsp;Hz is 12&thinsp;m and 1&thinsp;Hz is 60&thinsp;m. ${sampleRate.meta.runs} runs per point.</p>
  <div class="chart-row">
    <div class="chart-box">
      <h3>Median closest approach vs. distance travelled between readings</h3>
      <div id="s11-rate" style="height:340px;"></div>
    </div>
  </div>
  <p class="finding"><strong>Anything at or above 2&thinsp;Hz is indistinguishable from a sensor read every control step.</strong> Median closest approach runs ${rateAt('smart_lobster_agent', 0.05).toFixed(0)}m at 20&thinsp;Hz, ${rateAt('smart_lobster_agent', 0.2).toFixed(0)}m at 5&thinsp;Hz and ${rateAt('smart_lobster_agent', 0.5).toFixed(0)}m at 2&thinsp;Hz, and those intervals overlap at ${sampleRate.meta.runs} runs per point. At 1&thinsp;Hz it falls to ${rateAt('smart_lobster_agent', 1).toFixed(0)}m, which the data does separate.</p>
  <p class="finding"><strong>The rule is one reading per 30&thinsp;m driven.</strong> The smart lobster steers by comparing each 30&thinsp;m drive against the one before it, so it needs at least one sample inside every drive. Beyond that the robot covers a whole drive blind and the comparison has nothing to compare. The naive lobster is flat across the whole range (${rateAt('dumb_lobster_agent', 0.05).toFixed(0)}m to ${rateAt('dumb_lobster_agent', 1).toFixed(0)}m) because it redraws its heading at random anyway &mdash; there is no feedback within a drive to lose.</p>
  <p class="note">The route-only baseline is flat by construction: it never reads the sensor.</p>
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
  <p class="finding warn"><strong>Distance alone does not separate them.</strong> The battery margin is ${batteryMargin('smart_lobster_agent').toFixed(2)}&times; for smart lobster against ${batteryMargin('dumb_lobster_agent').toFixed(2)}&times; for naive lobster &mdash; comparable, and well inside what this experiment can resolve. Near-identical distance budgets, very different results: that is the finding.</p>
</div>

<!-- 12b — WHAT THE COST BUYS -->
<div class="slide">
  <div class="kicker">6. Results &mdash; what the search costs</div>
  <h1>How Cost Is Measured</h1>
  <p class="subtitle">Speed is fixed by the simulator, so the costs worth reporting are ground covered and turning.</p>
  <ul>
    <li><strong>Distance per unit time is the same for every approach.</strong> The robot advances a fixed step per decision against a speed cap, so that number describes the cap rather than the search. It is not reported.</li>
    <li><strong>Efficiency is metres of proximity per cell of ground entered</strong> &mdash; closest approach divided by cells visited, lower being better. Walking the route costs ${spaceEfficiency('baseline_agent').toFixed(2)}; the smart lobster ${spaceEfficiency('smart_lobster_agent').toFixed(2)}. Both quantities are ones the simulator represents directly.</li>
    <li><strong>Time appears only as a ratio.</strong> The simulator does not integrate a real velocity, so absolute seconds carry no meaning.</li>
    <li><strong>Every approach finishes its route in nearly every run</strong>, partly because a run ends when the route ends. Under a fixed time budget the same detours would show up as missed ground instead.</li>
  </ul>
</div>

<!-- 13 — THREATS TO VALIDITY -->
<div class="slide">
  <div class="kicker">7. Discussion &mdash; limitations</div>
  <h1>Limitations and Threats to Validity</h1>
  <ul>
    <li><strong>The plume is static and idealized.</strong> A fixed Gaussian with no wind, no advection, no turbulence and no interaction with obstacles. Real plumes are intermittent, and intermittency is likely to hurt an increasing-only sensor in a way this model cannot show.</li>
    <li><strong>Sources are placed uniformly over each site.</strong> A responder usually has some idea where a leak is coming from, so a realistic mix would place more of them near the route &mdash; exactly the cases where searching helps least.</li>
    <li><strong>Three sites is a small sample of layouts.</strong> The source-proximity finding is a strong within-sample regularity, but the specific numbers will move on other sites.</li>
    <li><strong>&ldquo;Closest approach&rdquo; is a generous measure.</strong> It rewards a single moment of proximity and never asks the robot to know it has arrived, stop, or report a position.</li>
    <li><strong>Simulation only.</strong> No sensor response time, no calibration drift, no pose error, and no failure of the robot to go where it was told.</li>
    <li><strong>${stalledRuns} of ${runCount.toLocaleString()} runs stall against an obstacle</strong> on the pipeline-break site and never engage. They are included in every number here, so they understate the searchers rather than flatter them.</li>
  </ul>
</div>

<!-- 14 — WHERE THIS GOES -->
<div class="slide">
  <div class="kicker">8. Conclusions</div>
  <h1>Conclusions</h1>
  <ul>
    <li><strong>Claim 1 &mdash; a burnable sensor is enough to discover a source. Supported.</strong> Median closest approach falls from ${minDistCI('baseline_agent').median.toFixed(1)}m walking the route blind to ${minDistCI('smart_lobster_agent').median.toFixed(1)} ${ci(minDistCI('smart_lobster_agent').low, minDistCI('smart_lobster_agent').high, 1)}, and the share of runs reaching within ${foundThreshold}m rises from ${(foundCI('baseline_agent').p * 100).toFixed(1)}% to ${(foundCI('smart_lobster_agent').p * 100).toFixed(1)}% ${ci(foundCI('smart_lobster_agent').low * 100, foundCI('smart_lobster_agent').high * 100, 1)}. The gradient follower (${minDistCI('gradient_agent').median.toFixed(1)}) and the naive lobster (${minDistCI('dumb_lobster_agent').median.toFixed(1)}) land in between, in that order.</li>
    <li><strong>Claim 2 &mdash; the recovery rule decides the run, not the scent tracking behavior. Supported.</strong> All three searchers detect the plume in ${(gradient.engagementRate * 100).toFixed(1)}&ndash;${(smart.engagementRate * 100).toFixed(1)}% of runs and travel within ${(100 * (Math.max(medianOf('gradient_agent','totalDistanceTraveled'), medianOf('dumb_lobster_agent','totalDistanceTraveled'), medianOf('smart_lobster_agent','totalDistanceTraveled')) / Math.min(medianOf('gradient_agent','totalDistanceTraveled'), medianOf('dumb_lobster_agent','totalDistanceTraveled'), medianOf('smart_lobster_agent','totalDistanceTraveled')) - 1)).toFixed(0)}% of the same distance, yet convert a detection into an arrival ${(gradient.successGivenEngaged * 100).toFixed(1)}%, ${(dumb.successGivenEngaged * 100).toFixed(1)}% and ${(smart.successGivenEngaged * 100).toFixed(1)}% of the time. Same sensor, same detections, same energy &mdash; the difference is one module. With an increasing-only sensor the agent has to manufacture the "getting colder" signal the hardware will not give it, and returning to the last position that improved is how it does so.</li>
    <li><strong>Claim 3 &mdash; the patrol route sets the ceiling. Supported, and it is the largest effect in the study.</strong> When the route already passes within 50m of the source the smart lobster reaches it ${(proximityBuckets[0].foundRate * 100).toFixed(0)}% of the time; when the route never comes within 300m, ${(proximityBuckets.at(-1).foundRate * 100).toFixed(0)}%. That is a bigger swing than the gap between the best and worst algorithm. <strong>The practical consequence: for a fixed route and an assumed plume radius, the source's likely distance from that route says in advance how much a sensor can buy you.</strong> Caveat: the axis is measured after the fact, so the deployment rule is a hypothesis this data supports, not a result this data proves.</li>
    ${noiseAt('smart_lobster_agent', 1) ? `<li><strong>Claim 4 &mdash; refresh rates above 2&thinsp;Hz buy nothing measurable, and accuracy is forgiving. Supported.</strong> Sensor noise degrades performance smoothly with no threshold anywhere in the swept range: the smart lobster's median closest approach goes ${noiseAt('smart_lobster_agent', 0).toFixed(0)} &rarr; ${noiseAt('smart_lobster_agent', 0.1).toFixed(0)} &rarr; ${noiseAt('smart_lobster_agent', 0.5).toFixed(0)} &rarr; ${noiseAt('smart_lobster_agent', 1).toFixed(0)}m as &sigma; rises 0 &rarr; 1.0, still beating the route-only baseline (${noiseAt('baseline_agent', 1).toFixed(0)}m) at noise as large as the whole signal. Update rate is forgiving too: 2&thinsp;Hz, one reading per 30&thinsp;m of travel, is indistinguishable from 20&thinsp;Hz (${rateAt('smart_lobster_agent', 0.5).toFixed(0)}m against ${rateAt('smart_lobster_agent', 0.05).toFixed(0)}m, overlapping intervals). Performance falls away only at 1&thinsp;Hz (${rateAt('smart_lobster_agent', 1).toFixed(0)}m), where the robot covers two full drives between readings.</li>` : ''}
    <li><strong>Claim 5 &mdash; the search is efficient in the ground it spends. Supported.</strong> The time cost is real, bounded, and the same for every searcher: median travel is ${medianOf('gradient_agent', 'totalDistanceTraveled').toFixed(0)}m for the gradient follower, ${medianOf('dumb_lobster_agent', 'totalDistanceTraveled').toFixed(0)}m for the naive lobster and ${medianOf('smart_lobster_agent', 'totalDistanceTraveled').toFixed(0)}m for the smart lobster, against ${medianOf('baseline_agent', 'totalDistanceTraveled').toFixed(0)}m for the route alone, with the assigned route still completed in every case. Within that shared budget the smart lobster is the efficient one &mdash; it turns ${(100 * (1 - medianOf('smart_lobster_agent', 'totalTurning') / medianOf('dumb_lobster_agent', 'totalTurning'))).toFixed(0)}% less than the naive lobster and ${(100 * (1 - medianOf('smart_lobster_agent', 'totalTurning') / medianOf('gradient_agent', 'totalTurning'))).toFixed(0)}% less than the gradient follower while landing closest of the four. <strong>No approach visits more than a median ${smartCoverage}% of the site's free space, against ${baselineCoverage}% for walking the route</strong>. None of them sweeps the site, clears an area, or guarantees completeness. This is a discovery method operating opportunistically along a route that was planned for other reasons &mdash; if the leak has to be found, that is a different problem.</li>
  </ul>
</div>

<!-- 15 — FUTURE WORK -->
<div class="slide">
  <div class="kicker">8. Conclusions &mdash; what comes next</div>
  <h1>Future Work</h1>
  <ul>
    <li><strong>Make the aggressiveness a knob and map the frontier.</strong> Every parameter that improves proximity also spends distance, so the two lobsters sit on one explore-versus-complete dial. A joint search over both agents under a fixed distance budget would give a Pareto front rather than two point estimates.</li>
    <li><strong>Place the source the way a responder would expect it.</strong> Sources are drawn uniformly over the site here, which assumes no prior knowledge. Firefighters usually have a rough idea where a leak is coming from, so the realistic case is a source drawn from a distribution centred near the route rather than spread evenly across the site. That shifts the mix of scenarios towards the near-route cases where searching helps least, and the effect on every number here is worth measuring.</li>
    <li><strong>A plume model with wind.</strong> The current plume is a static Gaussian. Real plumes are intermittent, and intermittency is the failure mode most likely to break an increasing-only sensor, because a gap in contact is indistinguishable from being in the wrong place.</li>
    <li><strong>Let the robot declare a source.</strong> Every result here is scored on how close the robot got. It never decides that it has arrived, so the natural next question &mdash; how confidently can it report a position, and after how long &mdash; is untouched.</li>
    <li><strong>Eliminate the route-follower stalls.</strong> On the pipeline-break site, <strong>${stalledRuns} of ${runCount.toLocaleString()} runs (${(100 * stalledRuns / runCount).toFixed(1)}%)</strong> never engage and produce byte-identical trajectories for all three searchers, because the route follower skips waypoints it cannot progress toward while the robot is pinned against an obstacle. They are included in every number above, so they understate the searchers rather than flatter them.</li>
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
  ${noiseGradient ? `noiseLine('gradient follower', ${safeJson(noiseGradient)}, '#d97706'),` : ''}
  noiseLine('route-only baseline', ${safeJson(noiseBase)}, '#94a3b8', 'dot'),
], {...BL, xaxis:NOISE_AXIS, yaxis:{...AXIS, title:axisTitle('median closest approach, meters')}}, CFG)

const foundLine = (name, y, color, dash) => ({
  type:'scatter', mode:'lines+markers', name, x:NOISE_X, y,
  line:{color,width:name==='smart lobster'?3:2.5,dash}, marker:{color,size:name==='smart lobster'?8:7},
  hovertemplate:'<b>'+name+'</b><br>\\u03C3=%{x}<br>%{y:.0f}% of runs<extra></extra>',
})
Plotly.newPlot('s10-found', [
  foundLine('smart lobster', ${safeJson(noiseSmartFound)}, '#0891b2'),
  foundLine('naive lobster', ${safeJson(noiseDumbFound)}, '#7c3aed'),
  ${noiseGradientFound ? `foundLine('gradient follower', ${safeJson(noiseGradientFound)}, '#d97706'),` : ''}
  foundLine('route-only baseline', ${safeJson(noiseBaseFound)}, '#94a3b8', 'dot'),
], {...BL, xaxis:NOISE_AXIS,
     yaxis:{...AXIS, range:[0,100], title:axisTitle('percent of runs within ${foundThreshold}m')}}, CFG)` : ''}
${sampleRate ? `
const INTERVAL_X = ${safeJson(sampleGaps)}
const INTERVAL_AXIS = {...AXIS, type:'log',
  tickvals:${safeJson(sampleGaps)},
  ticktext:${safeJson(sampleGaps.map((d, i) => `${d}\n(${(1 / intervals[i]).toFixed(intervals[i] < 1 ? 0 : 1)} Hz)`))},
  title:axisTitle('metres travelled between sensor readings')}
Plotly.newPlot('s11-rate', [
  {type:'scatter', mode:'lines+markers', name:'smart lobster', x:INTERVAL_X, y:${safeJson(rateSmart)},
   line:{color:'#0891b2',width:3}, marker:{color:'#0891b2',size:8}},
  {type:'scatter', mode:'lines+markers', name:'naive lobster', x:INTERVAL_X, y:${safeJson(rateDumb)},
   line:{color:'#7c3aed',width:2.5}, marker:{color:'#7c3aed',size:7}},
  {type:'scatter', mode:'lines+markers', name:'gradient follower', x:INTERVAL_X, y:${safeJson(rateGradient)},
   line:{color:'#d97706',width:2.5}, marker:{color:'#d97706',size:7}},
  {type:'scatter', mode:'lines+markers', name:'route-only baseline', x:INTERVAL_X, y:${safeJson(rateBase)},
   line:{color:'#94a3b8',width:2,dash:'dot'}, marker:{color:'#94a3b8',size:6}},
], {...BL, xaxis:INTERVAL_AXIS, yaxis:{...AXIS, title:axisTitle('median closest approach, meters')}}, CFG)` : ''}
<\/script>
</body>
</html>`

const outputPath = resolve(args.output)
await Deno.writeTextFile(outputPath, html)
console.log(`Wrote ${outputPath}`)
console.log(`  noise sweep:  ${noiseSweep ? `included (${noiseSweep.meta.runs} runs/point)` : 'MISSING — slide omitted'}`)
console.log(`  sample rate:  ${sampleRate ? `included (${sampleRate.meta.runs} runs/point)` : 'MISSING — slide omitted'}`)
