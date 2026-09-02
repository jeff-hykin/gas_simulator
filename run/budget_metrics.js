#!/usr/bin/env -S deno run -A

// Scores each agent under a wall-clock time budget derived from the route-only
// baseline, rewarding earlier finds over later ones. Everything here is computed
// from the stored per-run step functions, so new budgets, new detection radii and
// new scoring rules never require re-running the simulation.

import { gasValueAt } from '../main/systems/simulator.js'
import { parseArgs } from 'https://deno.land/std@0.224.0/cli/parse_args.ts'
import { TextLineStream } from 'https://deno.land/std@0.224.0/streams/text_line_stream.ts'
import { fromFileUrl, join } from 'https://deno.land/std@0.224.0/path/mod.ts'

const REPO_ROOT = fromFileUrl(new URL('..', import.meta.url))

// ── Step-function readers ───────────────────────────────────────────
// Curves store only the breakpoints of a monotone quantity, so the value between
// breakpoints is the previous value and these three reads are exact.
function valueAt(curve, time, before) {
    let value = before
    for (const [t, v] of curve) {
        if (t > time) break
        value = v
    }
    return value
}

function timeToCross(curve, threshold, direction) {
    for (const [t, v] of curve) {
        if (direction === 'down' ? v <= threshold : v >= threshold) return t
    }
    return Infinity
}

// ∫₀^budget of a piecewise-constant curve.
function integrate(curve, budget, before) {
    let area = 0
    let previousTime = 0
    let value = before
    for (const [t, v] of curve) {
        if (t >= budget) break
        area += value * (t - previousTime)
        previousTime = t
        value = v
    }
    return area + value * (budget - previousTime)
}

function median(values) {
    const clean = values.filter(Number.isFinite).sort((a, b) => a - b)
    if (clean.length === 0) return NaN
    const mid = clean.length >> 1
    return clean.length % 2 ? clean[mid] : (clean[mid - 1] + clean[mid]) / 2
}
const mean = (values) => {
    const clean = values.filter(Number.isFinite)
    return clean.length ? clean.reduce((a, b) => a + b, 0) / clean.length : NaN
}

// ── Main ────────────────────────────────────────────────────────────
const args = parseArgs(Deno.args, {
    string: ['metrics', 'curves', 'radius', 'budgets', 'baseline', 'output', 'cell', 'halfLife'],
    default: {
        metrics: 'logs/metrics_5000.json',
        curves: 'logs/metrics_5000_curves.jsonl',
        radius: '50',
        budgets: 'all,0.5,1.0,1.5,2.0',
        baseline: 'baseline_agent',
        output: 'logs/budget_metrics.json',
        cell: '',
        halfLife: '60',
    },
})
const detectionRadius = parseFloat(args.radius)
// 'all' scores the whole run. The decay already discounts late visits, so a hard
// cutoff is a separate question from "sooner is better", not the same one.
const budgetFractions = args.budgets.split(',').map(f => f === 'all' ? Infinity : Number(f))
const requestedCellSize = args.cell ? parseFloat(args.cell) : null
let coverageCellSize = null
const halfLifeSeconds = parseFloat(args.halfLife)

const metrics = JSON.parse(await Deno.readTextFile(join(REPO_ROOT, args.metrics)))
const agentNames = metrics.agents.map(a => a.name)
const runsByAgent = Object.fromEntries(metrics.agents.map(a => [a.name, a.runs]))

// The budget is a property of the scenario, not of the agent being scored: every
// agent on scenario i gets the same clock, set by how long the route alone took.
const gasPositionByScenario = new Map(metrics.scenarios.map(s => [s.index, s.gasPosition]))
const gasRadius = metrics.meta.config.gasRadius
const gasPeak = metrics.meta.config.gasPeak

const baselineRuns = runsByAgent[args.baseline]
const budgetBase = new Map()
for (const run of baselineRuns) {
    if (Number.isFinite(run.timeToCompleteRoute)) budgetBase.set(run.scenarioIndex, run.timeToCompleteRoute)
}
const scenariosWithoutBudget = metrics.scenarios.length - budgetBase.size

// ── Fold the curves in one streaming pass ───────────────────────────
// Space efficiency is deliberately time-free, so it lives outside the budget loop.
const spaceEfficiency = Object.fromEntries(agentNames.map(n => [n, []]))

const perAgent = {}
for (const name of agentNames) {
    perAgent[name] = Object.fromEntries(budgetFractions.map(f => [f, {
        detected: [], detectTime: [], sooner: [], proximity: [], closest: [],
        cells: [], score: [], routeFraction: [],
    }]))
}

const curvesFile = await Deno.open(join(REPO_ROOT, args.curves), { read: true })
const lines = curvesFile.readable
    .pipeThrough(new TextDecoderStream())
    .pipeThrough(new TextLineStream())

let lineCount = 0
for await (const line of lines) {
    if (!line) continue
    lineCount++
    const record = JSON.parse(line)
    const baseTime = budgetBase.get(record.scenarioIndex)
    if (baseTime === undefined) continue
    const run = runsByAgent[record.agent][record.scenarioIndex]
    const startDistance = run.startDistanceToGas

    const detectAt = timeToCross(record.minDist, detectionRadius, 'down')

    // Cells are recorded at the robot's own footprint. Folding to a coarser multiple
    // keeps the earliest entry time, so coverage stays answerable at any grain.
    if (coverageCellSize === null) coverageCellSize = requestedCellSize ?? record.cellSize
    const fold = coverageCellSize / record.cellSize
    if (!Number.isInteger(fold) || fold < 1) {
        throw new Error(`--cell ${coverageCellSize} must be a whole multiple of the recorded ${record.cellSize}`)
    }
    let scoredCells
    if (fold === 1) {
        scoredCells = record.cells.map(([cx, cy, t]) => [(cx + 0.5) * record.cellSize, (cy + 0.5) * record.cellSize, t])
    } else {
        const coarse = new Map()
        for (const [cx, cy, t] of record.cells) {
            const key = `${Math.floor(cx / fold)},${Math.floor(cy / fold)}`
            const previous = coarse.get(key)
            if (previous === undefined || t < previous[2]) {
                const [gx, gy] = key.split(',')
                coarse.set(key, [(+gx + 0.5) * coverageCellSize, (+gy + 0.5) * coverageCellSize, t])
            }
        }
        scoredCells = [...coarse.values()]
    }

    // Each cell is worth the plume strength at its centre — the simulator's own model,
    // so "closeness to the source" needs no invented constant — discounted by how late
    // the robot got there. Ground swept early near the leak is worth the most.
    const gasPosition = gasPositionByScenario.get(record.scenarioIndex)
    const weighted = scoredCells.map(([x, y, t]) => [
        t,
        gasValueAt(Math.hypot(x - gasPosition.x, y - gasPosition.y), gasRadius, gasPeak, 'gaussian') * Math.pow(0.5, t / halfLifeSeconds),
    ]).sort((a, b) => a[0] - b[0])

    // How much ground it had to sweep to get as close as it ever got. Time-free by
    // design, so it uses the whole run rather than any budget.
    spaceEfficiency[record.agent].push({
        distancePerCell: run.minDistanceToGas / scoredCells.length,
        closest: run.minDistanceToGas,
        cells: scoredCells.length,
    })

    for (const fraction of budgetFractions) {
        const budget = baseTime * fraction
        const bucket = perAgent[record.agent][fraction]
        const found = Number.isFinite(detectAt) && detectAt <= budget
        bucket.detected.push(found ? 1 : 0)
        bucket.detectTime.push(found ? detectAt : NaN)
        // Sooner-is-better: the share of the budget already spent knowing where it is.
        // Equivalently the time-average of "have I found it yet", so a find at t=0
        // scores 1 and a find at the buzzer scores 0.
        bucket.sooner.push(!Number.isFinite(budget) ? NaN : found ? 1 - detectAt / budget : 0)
        // Radius-free version of the same idea: how much closer than the starting
        // distance the robot was, averaged over the budget.
        bucket.proximity.push(1 - integrate(record.minDist, budget, startDistance) / (budget * startDistance))
        bucket.closest.push(valueAt(record.minDist, budget, startDistance))
        let cellsInBudget = 0
        let totalScore = 0
        for (const [t, value] of weighted) {
            if (t > budget) break
            cellsInBudget++
            totalScore += value
        }
        bucket.cells.push(cellsInBudget)
        bucket.score.push(totalScore)
        const hitsByBudget = (run.routeHitTimes || []).filter(t => t <= budget).length
        bucket.routeFraction.push(run.routeWaypointsTotal ? hitsByBudget / run.routeWaypointsTotal : NaN)
    }
}

// ── Report ──────────────────────────────────────────────────────────
const report = {
    meta: {
        metrics: args.metrics,
        curves: args.curves,
        runs: metrics.meta.runs,
        detectionRadius,
        coverageCellSize,
        halfLifeSeconds,
        budgetFractions,
        baselineAgent: args.baseline,
        curveRecords: lineCount,
        scenariosWithoutBudget,
        medianBudgetBase: median([...budgetBase.values()]),
    },
    budgets: {},
}

const columns = [
    ['score', (b) => median(b.score).toFixed(2)],
    ['vs base', (b, base) => (median(b.score) / base.score).toFixed(2) + '×'],
    ['cells', (b) => median(b.cells).toFixed(0)],
    ['found (%)', (b) => (mean(b.detected) * 100).toFixed(1)],
    ['med closest', (b) => median(b.closest).toFixed(1)],
    // Physical reaches only. The route agent skips waypoints it cannot make progress
    // toward, so even a run that completes its route tops out around 80%.
    ['wpts hit (%)', (b) => (mean(b.routeFraction) * 100).toFixed(1)],
]

console.log()
console.log(`Budget benchmark — ${metrics.meta.runs} scenarios × ${agentNames.length} agents`)
console.log(`grid ${coverageCellSize.toFixed(2)} units (robot diagonal), cell worth = plume strength at its centre, half-life ${halfLifeSeconds}s`)
console.log(`detection radius ${detectionRadius}; budget = fraction × ${args.baseline} route time (median ${report.meta.medianBudgetBase.toFixed(1)}s)`)
if (scenariosWithoutBudget > 0) console.log(`${scenariosWithoutBudget} scenarios skipped: baseline never finished its route`)

for (const fraction of budgetFractions) {
    report.budgets[fraction] = {}
    const nameWidth = Math.max(...agentNames.map(n => n.length))
    const widths = columns.map(([label]) => Math.max(label.length, 7))
    const base = { score: median(perAgent[args.baseline][fraction].score) }
    console.log()
    console.log(Number.isFinite(fraction)
        ? `── budget = ${fraction}× baseline (median ${(report.meta.medianBudgetBase * fraction).toFixed(1)}s) ──`
        : `── no budget (whole run) ──`)
    console.log([''.padEnd(nameWidth), ...columns.map(([label], i) => label.padStart(widths[i]))].join('  '))
    for (const name of agentNames) {
        const bucket = perAgent[name][fraction]
        report.budgets[fraction][name] = {
            decayedScore: median(bucket.score),
            scoreVsBaseline: median(bucket.score) / base.score,
            medianCellsVisited: median(bucket.cells),
            detectionRate: mean(bucket.detected),
            soonerScore: mean(bucket.sooner),
            proximityScore: mean(bucket.proximity),
            medianTimeToDetect: median(bucket.detectTime),
            medianClosestApproach: median(bucket.closest),
            routeFraction: mean(bucket.routeFraction),
        }
        console.log([name.padEnd(nameWidth), ...columns.map(([, get], i) => get(bucket, base).padStart(widths[i]))].join('  '))
    }
    // Per-run values, so histograms and outlier hunts do not need a re-score.
    report.budgets[fraction].perRunScore = Object.fromEntries(agentNames.map(n => [n, perAgent[n][fraction].score]))
    report.budgets[fraction].perRunCells = Object.fromEntries(agentNames.map(n => [n, perAgent[n][fraction].cells]))
}
const nameWidth = Math.max(...agentNames.map(n => n.length))
const baseEfficiency = median(spaceEfficiency[args.baseline].map(r => r.distancePerCell))
report.spaceEfficiency = {}
console.log()
console.log('── space efficiency: closest approach ÷ cells visited (whole run, time-free) ──')
console.log([''.padEnd(nameWidth), 'closest'.padStart(9), 'cells'.padStart(7), 'dist/cell'.padStart(10), 'vs base'.padStart(8)].join('  '))
for (const name of agentNames) {
    const value = median(spaceEfficiency[name].map(r => r.distancePerCell))
    const closest = median(spaceEfficiency[name].map(r => r.closest))
    const cells = median(spaceEfficiency[name].map(r => r.cells))
    report.spaceEfficiency[name] = {
        distancePerCell: value,
        medianClosest: closest,
        medianCells: cells,
        vsBaseline: value / baseEfficiency,
        perRun: spaceEfficiency[name].map(r => r.distancePerCell),
    }
    console.log([
        name.padEnd(nameWidth),
        closest.toFixed(1).padStart(9),
        cells.toFixed(0).padStart(7),
        value.toFixed(4).padStart(10),
        (value / baseEfficiency).toFixed(2).padStart(7) + '×',
    ].join('  '))
}
console.log()

await Deno.writeTextFile(join(REPO_ROOT, args.output), JSON.stringify(report, null, 2))
console.log(`Wrote ${args.output}`)
