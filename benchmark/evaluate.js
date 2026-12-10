#!/usr/bin/env -S deno run -A

import { parse as parseYaml } from 'https://deno.land/std@0.224.0/yaml/mod.ts'
import { parseArgs } from 'https://deno.land/std@0.224.0/cli/parse_args.ts'
import { basename, fromFileUrl, join, relative } from 'https://deno.land/std@0.224.0/path/mod.ts'
import { bold, cyan, dim, green, red, yellow } from 'https://deno.land/std@0.224.0/fmt/colors.ts'
import {
  createRobot,
  maxGasAt,
  moveWithAvoidance,
  isCircleInAnyObstacle,
  gaussianNoise,
} from '../sim/simulator.js'
import { createPubSub, connectNeoAgent } from '../sim/pubsub.js'
import localPlannerAgent from '../sim/local_planner.js'
import { vecDistance } from '../sim/math_helpers.js'

const REPO_ROOT = fromFileUrl(new URL('..', import.meta.url))
const MAPS_DIR = join(REPO_ROOT, 'benchmark', 'maps')

// ── PRNG: mulberry32 ────────────────────────────────────────────────
function mulberry32(seed) {
    let s = seed >>> 0
    return function () {
        s = (s + 0x6d2b79f5) >>> 0
        let t = s
        t = Math.imul(t ^ (t >>> 15), 1 | t)
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
}

// ── Map loading ─────────────────────────────────────────────────────
async function loadMaps() {
    const EVAL_MAPS = ['train_real.yaml', 'pipeline_break.yaml', 'chemical_plant.yaml']
    const files = []
    for await (const entry of Deno.readDir(MAPS_DIR)) {
        if (!entry.isFile) continue
        if (!EVAL_MAPS.includes(entry.name)) continue
        files.push(entry.name)
    }
    files.sort()
    const maps = []
    for (const name of files) {
        const text = await Deno.readTextFile(join(MAPS_DIR, name))
        const data = parseYaml(text) || {}
        const hasRoute = (data.routes || []).some(r => (r.points || []).length >= 2)
        if (!hasRoute) {
            console.warn(`Skipping ${name}: no route with ≥2 points`)
            continue
        }
        maps.push({ name, data })
    }
    if (maps.length === 0) throw new Error('No maps with routes found')
    return maps
}

function computeBounds(mapData) {
    const xs = [], ys = []
    for (const o of mapData.obstacles || []) {
        xs.push(o.x - o.w / 2, o.x + o.w / 2)
        ys.push(o.y - o.h / 2, o.y + o.h / 2)
    }
    for (const m of mapData.markers || []) { xs.push(m.x); ys.push(m.y) }
    for (const r of mapData.routes || []) {
        for (const p of (r.points || [])) { xs.push(p.x); ys.push(p.y) }
    }
    if (xs.length === 0) return { minX: -500, maxX: 500, minY: -500, maxY: 500 }
    return {
        minX: Math.min(...xs), maxX: Math.max(...xs),
        minY: Math.min(...ys), maxY: Math.max(...ys),
    }
}

function pickStartPosition(mapData) {
    const markers = mapData.markers || []
    const labeled = markers.find(m => /start/i.test(m.label || ''))
    const chosen = labeled || markers[0]
    if (!chosen) return { x: 0, y: 0 }
    return { x: chosen.x, y: chosen.y }
}

// ── Scenario generation ─────────────────────────────────────────────
function generateScenarios({ maps, count, seed }) {
    const rng = mulberry32(seed)
    const scenarios = []
    for (let i = 0; i < count; i++) {
        const map = maps[Math.floor(rng() * maps.length)]
        const bounds = computeBounds(map.data)
        const start = pickStartPosition(map.data)
        const obstacles = map.data.obstacles || []

        let gasPosition = null
        for (let attempt = 0; attempt < 200; attempt++) {
            const x = bounds.minX + rng() * (bounds.maxX - bounds.minX)
            const y = bounds.minY + rng() * (bounds.maxY - bounds.minY)
            const cand = { x, y }
            // Sources inside buildings are allowed: real leaks happen indoors,
            // and the robot has to localize one from the outside. The obstacle
            // is impassable, so those runs are scored on how close the robot
            // gets to the building rather than to the source itself.
            if (vecDistance(cand, start) < 100) continue
            gasPosition = cand
            break
        }
        if (!gasPosition) {
            gasPosition = {
                x: bounds.minX + rng() * (bounds.maxX - bounds.minX),
                y: bounds.minY + rng() * (bounds.maxY - bounds.minY),
            }
        }

        const startAngleDeg = rng() * 360
        const runSeed = Math.floor(rng() * 4294967296)

        scenarios.push({
            mapName: map.name,
            mapData: map.data,
            gasPosition,
            start,
            startAngleDeg,
            runSeed,
        })
    }
    return scenarios
}

// ── Headless simulation ─────────────────────────────────────────────
// The agents, the local planner and the sensor-noise model all draw from
// Math.random directly, so seeding the scenario alone left individual runs
// irreproducible. Swapping Math.random for a per-scenario seeded stream covers
// every one of those call sites without changing the agent interface, and gives
// each agent the identical stream on a given scenario so comparisons stay paired.
function runScenario(options) {
    const originalRandom = Math.random
    Math.random = mulberry32(options.scenario.runSeed ?? 0)
    try {
        return simulateScenario(options)
    } finally {
        Math.random = originalRandom
    }
}

function simulateScenario({ agentModule, scenario, config }) {
    const { mapData, gasPosition, start, startAngleDeg } = scenario
    const obstacles = mapData.obstacles || []
    const routePoints = (mapData.routes?.[0]?.points) || []
    const gasNodes = [{
        id: 'eval-gas',
        x: gasPosition.x,
        y: gasPosition.y,
        radius: config.gasRadius,
        peak: config.gasPeak,
        gasCircleRate: config.gasCircleRate || 'gaussian',
        xSkew: config.xSkew || 1,
    }]

    const robot = createRobot({
        x: start.x,
        y: start.y,
        w: 16,
        h: 10,
        angle: startAngleDeg,
    })

    const pubsub = createPubSub()
    let virtualTime = 0
    const getTime = () => virtualTime

    // Bridges (mirror simulator.startAgentLoop)
    pubsub.subscribe('odom', (data) => pubsub.publish('position', data))
    pubsub.subscribe('gas_reading', (data) => pubsub.publish('gasReading', data.ppm))
    if (config.twoWaySensor) {
        // Two-way sensor: feed the raw instantaneous reading (can rise AND fall) to
        // maxGasReading consumers instead of the ratcheting one-way running max.
        pubsub.subscribe('gas_reading', (data) => pubsub.publish('maxGasReading', data.ppm))
    } else {
        pubsub.subscribe('max_gas_reading', (data) => pubsub.publish('maxGasReading', data.ppm))
    }
    pubsub.subscribe('route_update', (data) => pubsub.publish('routeUpdate', data))

    // Movement sink
    let movementPending = null
    pubsub.subscribe('movement', (data) => { movementPending = data })

    // Route-progress tracking via simple_route_agent's logJson.
    //   - waypoint "N/M" → agent is currently *working on* the N-th waypoint (1-indexed),
    //     so (N-1) waypoints have been reached-or-skipped at that point. Each increment
    //     of N represents one "advance" (a reach or a skip).
    //   - routeDone: true → fires once when simple_route_agent has advanced PAST the last
    //     waypoint (reach or skip). Needed because a final blocked waypoint never produces
    //     a waypointReached event, so we can't detect completion from that channel alone.
    //
    // `routeAdvanceTimes` captures the virtual time of every advance (reach OR skip).
    // By comparing it with `routeHitTimes` (physical reaches only) the report can draw
    // a "skipped waypoints" curve as (advances − hits).
    let maxWaypointActive = 0
    let prevN = 0
    let firstWaypointEmission = true
    let routeDoneRecorded = false
    let timeToCompleteRoute = NaN
    const routeAdvanceTimes = []

    // Gas-follow engagement tracking. All gas agents publish logJson.mode, which is
    // "routeFollow" / "gasFollow" / "gasFollow-*". A run where mode never becomes
    // gasFollow means the agent never picked up a scent, so it is a pure
    // route-follower for that run and belongs in a separate population from runs
    // where it actually chased something.
    let inGasFollow = false
    let gasFollowEpisodes = 0
    let timeToFirstEngage = NaN

    pubsub.subscribe('logJson', (data) => {
        if (!data) return
        if (typeof data.mode === 'string') {
            const nowFollowing = data.mode.startsWith('gasFollow')
            if (nowFollowing && !inGasFollow) {
                gasFollowEpisodes++
                if (Number.isNaN(timeToFirstEngage)) timeToFirstEngage = virtualTime
            }
            inGasFollow = nowFollowing
        }
        if (typeof data.waypoint === 'string') {
            const m = data.waypoint.match(/^(\d+)\/(\d+)$/)
            if (m) {
                const n = parseInt(m[1], 10)
                if (n > prevN) {
                    if (firstWaypointEmission) {
                        // First emission: currentWaypointIndex just became 0, no advance yet.
                        firstWaypointEmission = false
                    } else {
                        for (let k = prevN; k < n; k++) routeAdvanceTimes.push(virtualTime)
                    }
                    prevN = n
                    if (n > maxWaypointActive) maxWaypointActive = n
                }
            }
        }
        if (data.routeDone === true && !routeDoneRecorded) {
            routeDoneRecorded = true
            // routeDone fires once, when currentWaypointIndex passes the final waypoint.
            // That's one final advance not otherwise visible via "N/M" changes.
            routeAdvanceTimes.push(virtualTime)
            if (Number.isNaN(timeToCompleteRoute)) timeToCompleteRoute = virtualTime
        }
    })

    // Physical waypoint-reach tracking (distinct from skipping).
    // Matches against the *original* route coordinates so gas-follow waypoints don't count.
    // Also records the virtual time at each hit so we can build arrival-pace charts later.
    const routeWaypointKey = new Set(routePoints.map(p => `${p.x},${p.y}`))
    let routeWaypointsHit = 0
    const routeHitTimes = []
    pubsub.subscribe('waypointReached', (data) => {
        if (!data || !data.waypoint) return
        const key = `${data.waypoint.x},${data.waypoint.y}`
        if (routeWaypointKey.has(key)) {
            routeWaypointsHit++
            routeHitTimes.push(virtualTime)
        }
    })

    // Silence agent console noise for eval
    const realLog = console.log
    const realWarn = console.warn
    if (!config.verbose) {
        console.log = () => {}
        console.warn = () => {}
    }

    let crashError = null
    try {
        // Connect agent under test
        const agent = agentModule.default.create(config.agentConfig ?? {})
        connectNeoAgent(pubsub, agent, getTime)

        // Connect local planner (same default threshold as simulator.js)
        const planner = localPlannerAgent.create({ closeEnoughToWaypoint: 10 })
        connectNeoAgent(pubsub, planner, getTime)

        // Kick off: publish route first, then initial odom
        pubsub.publish('route_update', { waypoints: routePoints })
        pubsub.publish('odom', {
            x: robot.x,
            y: robot.y,
            heading: robot.angle * (Math.PI / 180),
        })

        // Metrics accumulators
        let minDistance = vecDistance(robot, gasPosition)
        let timeToMinDistance = 0
        let sumDistanceToGas = 0
        let tickCount = 0
        let totalDistanceTraveled = 0
        let maxGasPpm = 0
        let timeOfMaxGas = 0
        let timeToFirstWithin50 = NaN
        let ticksWithin50 = 0
        let ticksWithin100 = 0
        let prevX = robot.x, prevY = robot.y
        const startDistanceToGas = vecDistance(robot, gasPosition)
        let timeInGasFollow = 0
        let distanceInGasFollow = 0
        let totalTurning = 0

        const recording = config.record ? [] : null

        // Monotone step functions. Best-so-far distance and running-max gas only ever
        // move one way, so storing the breakpoints reproduces the whole run exactly for
        // any question of the form "by time T, how close / how much gas". That makes
        // time-budget and time-to-threshold metrics recomputable without re-simulating.
        const curves = config.curves ? { minDist: [], maxGas: [] } : null
        // Ground coverage. Cell side is the robot's diagonal, the smallest square that
        // still contains the robot at any heading, so an occupied cell is never shared.
        // Storing the first time each cell was entered (rather than a final count) leaves
        // scoring, decay and time budgets entirely to post-processing.
        const coverageCellSize = config.coverageCellSize ?? Math.hypot(robot.w, robot.h)
        const visitedCells = config.curves ? new Map() : null
        const distStep = 0.5
        const gasStep = 0.002
        let lastCurveDist = Infinity
        let lastCurveGas = -Infinity
        if (curves) {
            curves.minDist.push([0, +minDistance.toFixed(1)])
            lastCurveDist = minDistance
        }

        const maxLinearVelocity = 20
        const maxAngularVelocity = Math.PI
        const dt = config.decisionRate
        const maxTicks = Math.ceil(config.maxSeconds / dt)

        // Gas sample scheduling: 0 = sample every tick; >0 = seconds between samples
        // (models a slow sensor — agents receive no new reading between samples).
        const gasSampleInterval = config.gasSampleInterval ?? 0
        let nextGasSampleTime = 0

        for (let tick = 0; tick < maxTicks; tick++) {
            virtualTime += dt

            // Publish gas readings (mirror simulator tick order: gas first, then time+odom)
            if (gasSampleInterval <= 0 || virtualTime >= nextGasSampleTime) {
                const gas = maxGasAt(robot, gasNodes)
                const noiseStdDev = config.gasNoiseStdDev ?? 0
                const noisyGas = Math.max(0, gas + gaussianNoise(noiseStdDev))
                pubsub.publish('gas_reading', { ppm: noisyGas })
                if (noisyGas > maxGasPpm) {
                    maxGasPpm = noisyGas
                    timeOfMaxGas = virtualTime
                }
                pubsub.publish('max_gas_reading', { ppm: maxGasPpm })
                if (curves && maxGasPpm >= lastCurveGas + gasStep) {
                    curves.maxGas.push([+virtualTime.toFixed(2), +maxGasPpm.toFixed(4)])
                    lastCurveGas = maxGasPpm
                }
                if (gasSampleInterval > 0) nextGasSampleTime = virtualTime + gasSampleInterval
            }

            pubsub.publish('time', { virtualTime })
            pubsub.publish('odom', {
                x: robot.x,
                y: robot.y,
                heading: robot.angle * (Math.PI / 180),
            })

            // Apply any pending movement command
            if (movementPending) {
                const lin = Math.max(-maxLinearVelocity, Math.min(movementPending.linearVelocity ?? 0, maxLinearVelocity))
                const ang = Math.max(-maxAngularVelocity, Math.min(movementPending.angularVelocity ?? 0, maxAngularVelocity))
                const angularDeg = ang * (180 / Math.PI)
                robot.angle = (robot.angle + angularDeg + 360) % 360
                totalTurning += Math.abs(angularDeg)
                moveWithAvoidance(robot, lin, obstacles)
                movementPending = null
            }

            // Sample metrics
            const d = vecDistance(robot, gasPosition)
            if (d < minDistance) {
                minDistance = d
                timeToMinDistance = virtualTime
                if (curves && d <= lastCurveDist - distStep) {
                    curves.minDist.push([+virtualTime.toFixed(2), +d.toFixed(1)])
                    lastCurveDist = d
                }
            }
            if (visitedCells) {
                const cellKey = `${Math.floor(robot.x / coverageCellSize)},${Math.floor(robot.y / coverageCellSize)}`
                if (!visitedCells.has(cellKey)) visitedCells.set(cellKey, virtualTime)
            }
            sumDistanceToGas += d
            if (d < 50) ticksWithin50++
            if (d < 100) ticksWithin100++
            if (d < 50 && Number.isNaN(timeToFirstWithin50)) timeToFirstWithin50 = virtualTime
            const ddx = robot.x - prevX, ddy = robot.y - prevY
            const stepDistance = Math.hypot(ddx, ddy)
            totalDistanceTraveled += stepDistance
            if (inGasFollow) {
                timeInGasFollow += dt
                distanceInGasFollow += stepDistance
            }
            prevX = robot.x
            prevY = robot.y
            tickCount++

            if (recording) {
                recording.push([
                    +virtualTime.toFixed(3),
                    +robot.x.toFixed(1),
                    +robot.y.toFixed(1),
                    +(robot.angle * Math.PI / 180).toFixed(3),
                    +gas.toFixed(4),
                    +noisyGas.toFixed(4),
                    +d.toFixed(1),
                ])
            }
        }

        console.log = realLog
        console.warn = realWarn

        // The quantized curves can miss the true extreme by up to one step, so pin the
        // exact endpoints. Aggregate metrics must match the curve-derived ones at T=max.
        if (curves) {
            if (minDistance < lastCurveDist) curves.minDist.push([+timeToMinDistance.toFixed(2), +minDistance.toFixed(1)])
            if (maxGasPpm > lastCurveGas) curves.maxGas.push([+timeOfMaxGas.toFixed(2), +maxGasPpm.toFixed(4)])
            curves.cellSize = coverageCellSize
            curves.cells = [...visitedCells].map(([key, t]) => {
                const [cx, cy] = key.split(',')
                return [+cx, +cy, +t.toFixed(2)]
            })
        }

        return {
            curves,
            minDistanceToGas: minDistance,
            cellsVisited: visitedCells ? visitedCells.size : NaN,
            timeToMinDistance,
            startDistanceToGas,
            finalDistanceToGas: vecDistance(robot, gasPosition),
            meanDistanceToGas: sumDistanceToGas / Math.max(1, tickCount),
            maxGasReading: maxGasPpm,
            totalDistanceTraveled,
            totalTurning,
            everEngaged: gasFollowEpisodes > 0 ? 1 : 0,
            gasFollowEpisodes,
            timeInGasFollow,
            distanceInGasFollow,
            timeToFirstEngage,
            timeToFirstWithin50,
            routeCompletionFraction: routePoints.length > 0
                ? (Number.isFinite(timeToCompleteRoute) ? 1 : Math.max(0, maxWaypointActive - 1) / routePoints.length)
                : 1,
            routeWaypointsHit,
            routeWaypointsTotal: routePoints.length,
            routeHitTimes: routeHitTimes.slice(),
            routeAdvanceTimes: routeAdvanceTimes.slice(),
            waypointsHitPerMinute: (() => {
                const elapsed = Number.isFinite(timeToCompleteRoute) ? timeToCompleteRoute : config.maxSeconds
                return elapsed > 0 ? (routeWaypointsHit / elapsed) * 60 : 0
            })(),
            fractionWithin50: tickCount > 0 ? ticksWithin50 / tickCount : 0,
            fractionWithin100: tickCount > 0 ? ticksWithin100 / tickCount : 0,
            timeToCompleteRoute,
            crashed: false,
            timeline: recording,
        }
    } catch (err) {
        console.log = realLog
        console.warn = realWarn
        crashError = err
        return {
            minDistanceToGas: NaN,
            timeToMinDistance: NaN,
            startDistanceToGas: NaN,
            finalDistanceToGas: NaN,
            meanDistanceToGas: NaN,
            maxGasReading: NaN,
            totalDistanceTraveled: NaN,
            totalTurning: NaN,
            everEngaged: NaN,
            gasFollowEpisodes: NaN,
            timeInGasFollow: NaN,
            distanceInGasFollow: NaN,
            timeToFirstEngage: NaN,
            timeToFirstWithin50: NaN,
            fractionWithin50: NaN,
            fractionWithin100: NaN,
            routeCompletionFraction: NaN,
            routeWaypointsHit: NaN,
            routeWaypointsTotal: NaN,
            routeHitTimes: [],
            routeAdvanceTimes: [],
            waypointsHitPerMinute: NaN,
            timeToCompleteRoute: NaN,
            crashed: true,
            error: err?.stack || String(err),
        }
    }
}

// ── Aggregation ─────────────────────────────────────────────────────
function mean(values) {
    const clean = values.filter(v => Number.isFinite(v))
    if (clean.length === 0) return NaN
    return clean.reduce((a, b) => a + b, 0) / clean.length
}
function stddev(values) {
    const clean = values.filter(v => Number.isFinite(v))
    if (clean.length < 2) return 0
    const m = mean(clean)
    const variance = clean.reduce((a, b) => a + (b - m) ** 2, 0) / (clean.length - 1)
    return Math.sqrt(variance)
}
function countDefined(values) {
    return values.filter(v => Number.isFinite(v)).length
}

function aggregate(runs) {
    const keys = [
        'minDistanceToGas',
        'timeToMinDistance',
        'startDistanceToGas',
        'finalDistanceToGas',
        'meanDistanceToGas',
        'maxGasReading',
        'totalDistanceTraveled',
        'totalTurning',
        'everEngaged',
        'gasFollowEpisodes',
        'timeInGasFollow',
        'distanceInGasFollow',
        'timeToFirstEngage',
        'timeToFirstWithin50',
        'fractionWithin50',
        'fractionWithin100',
        'routeCompletionFraction',
        'routeWaypointsHit',
        'waypointsHitPerMinute',
        'timeToCompleteRoute',
    ]
    const agg = {}
    for (const k of keys) {
        const vals = runs.map(r => r[k])
        agg[k] = {
            mean: mean(vals),
            std: stddev(vals),
            n: countDefined(vals),
            total: vals.length,
        }
    }
    agg.crashed = runs.filter(r => r.crashed).length
    return agg
}

// ── Table output ────────────────────────────────────────────────────
const METRIC_DEFS = [
    { key: 'startDistanceToGas',    label: 'start distance to gas',     lowerIsBetter: null,  fmt: 'fixed1' },
    { key: 'minDistanceToGas',      label: 'min distance to gas',       lowerIsBetter: true,  fmt: 'fixed1' },
    { key: 'everEngaged',           label: 'engaged (found a scent)',   lowerIsBetter: false, fmt: 'pct' },
    { key: 'timeInGasFollow',       label: 'time spent gas-following',  lowerIsBetter: null,  fmt: 'fixed0' },
    { key: 'distanceInGasFollow',   label: 'distance gas-following',    lowerIsBetter: null,  fmt: 'fixed0' },
    { key: 'finalDistanceToGas',    label: 'final distance to gas',     lowerIsBetter: true,  fmt: 'fixed1' },
    { key: 'meanDistanceToGas',     label: 'mean distance to gas',      lowerIsBetter: true,  fmt: 'fixed1' },
    { key: 'maxGasReading',         label: 'peak gas (fraction of max)',  lowerIsBetter: false, fmt: 'fixed3' },
    { key: 'totalDistanceTraveled', label: 'total distance traveled',   lowerIsBetter: null,  fmt: 'fixed0' },
    { key: 'timeToCompleteRoute',   label: 'time to complete route',    lowerIsBetter: true,  fmt: 'timeHit' },
    { key: 'routeWaypointsHit',     label: 'route waypoints hit',       lowerIsBetter: false, fmt: 'fixed1' },
    { key: 'waypointsHitPerMinute', label: 'waypoints hit per minute',  lowerIsBetter: false, fmt: 'fixed2' },
    { key: 'timeToFirstWithin50',   label: 'time to first within 50',   lowerIsBetter: true,  fmt: 'timeHit' },
]

function formatValue(agg, fmt) {
    if (fmt === 'timeHit') {
        const hitCount = agg.n
        const total = agg.total
        if (hitCount === 0) return `never (0/${total})`
        return `${agg.mean.toFixed(1)}s (${hitCount}/${total})`
    }
    if (!Number.isFinite(agg.mean)) return 'NaN'
    const meanStr = fmt === 'fixed0' ? agg.mean.toFixed(0)
                  : fmt === 'fixed1' ? agg.mean.toFixed(1)
                  : fmt === 'fixed2' ? agg.mean.toFixed(2)
                  : fmt === 'fixed3' ? agg.mean.toFixed(3)
                  : fmt === 'pct'    ? (agg.mean * 100).toFixed(0) + '%'
                  : String(agg.mean)
    const stdStr  = fmt === 'fixed0' ? agg.std.toFixed(0)
                  : fmt === 'fixed1' ? agg.std.toFixed(1)
                  : fmt === 'fixed2' ? agg.std.toFixed(2)
                  : fmt === 'fixed3' ? agg.std.toFixed(3)
                  : fmt === 'pct'    ? (agg.std * 100).toFixed(0) + '%'
                  : String(agg.std)
    return `${meanStr} ± ${stdStr}`
}

function pickWinnerLetter(means, lowerIsBetter) {
    if (lowerIsBetter === null) return '-'
    const valid = means
        .map((m, i) => ({ m, i }))
        .filter(x => Number.isFinite(x.m))
    if (valid.length === 0) return '-'
    valid.sort((a, b) => lowerIsBetter ? a.m - b.m : b.m - a.m)
    if (valid.length > 1 && valid[0].m === valid[1].m) return '='
    return String.fromCharCode(65 + valid[0].i)
}

function printTable({ results, runs, seconds, seed }) {
    const visibleLength = text => text.replace(/\x1b\[[0-9;]*m/g, '').length
    const padEnd = (text, width) => text + ' '.repeat(Math.max(0, width - visibleLength(text)))
    const padStart = (text, width) => ' '.repeat(Math.max(0, width - visibleLength(text))) + text
    const labelWidth = Math.max(...METRIC_DEFS.map(m => m.label.length))
    const colHeaders = results.map((r, i) => `${String.fromCharCode(65 + i)} ${r.name}`)
    const valsByAgent = results.map(r => METRIC_DEFS.map(m => formatValue(r.agg[m.key], m.fmt)))
    const colWidths = colHeaders.map((h, i) => Math.max(h.length, ...valsByAgent[i].map(v => v.length)))
    const rule = dim('─'.repeat(labelWidth) + '─┼─' + colWidths.map(w => '─'.repeat(w)).join('─┼─'))

    console.log()
    console.log(bold(`Results`) + dim(`  ${runs} runs × ${seconds}s, seed ${seed}  ·  mean ± std  ·  `) + green('best') + dim(' / ') + red('worst'))
    console.log()
    console.log([padEnd('', labelWidth), ...colHeaders.map((h, i) => bold(cyan(padStart(h, colWidths[i]))))].join(dim(' │ ')))
    console.log(rule)
    METRIC_DEFS.forEach((m, mi) => {
        const means = results.map(r => r.agg[m.key].mean).filter(Number.isFinite)
        const best = m.lowerIsBetter == null || means.length < 2 ? null : (m.lowerIsBetter ? Math.min : Math.max)(...means)
        const worst = m.lowerIsBetter == null || means.length < 2 ? null : (m.lowerIsBetter ? Math.max : Math.min)(...means)
        const cells = results.map((r, i) => {
            const text = padStart(valsByAgent[i][mi], colWidths[i])
            const mean = r.agg[m.key].mean
            return mean === best ? bold(green(text)) : mean === worst ? red(text) : m.lowerIsBetter == null ? dim(text) : text
        })
        console.log([padEnd(m.label, labelWidth), ...cells].join(dim(' │ ')))
    })
    results.forEach((r, i) => {
        if (r.agg.crashed > 0) {
            console.log(red(`⚠ ${String.fromCharCode(65 + i)} ${r.name} crashed on ${r.agg.crashed}/${runs} runs`))
        }
    })
    console.log()
}

// Turn each `--set [agent.]param=value` into per-agent create() overrides.
// Without an agent prefix the value goes to every agent that has that param.
// A value ending in "deg" is converted to radians (e.g. turnAngle=30deg).
function parseSettings({ sets, modules, names }) {
    const agentConfigs = names.map(() => ({}))
    for (const set of sets ?? []) {
        const match = String(set).match(/^(?:([\w-]+)\.)?(\w+)=(.+)$/)
        if (!match) {
            throw new Error(`--set ${set}: expected [agent.]param=value`)
        }
        const [, agentName, param, rawValue] = match
        const value = rawValue.endsWith('deg') ? Number(rawValue.slice(0, -3)) * Math.PI / 180 : Number(rawValue)
        if (!Number.isFinite(value)) {
            throw new Error(`--set ${set}: ${rawValue} is not a number`)
        }
        if (agentName && !names.includes(agentName)) {
            throw new Error(`--set ${set}: no agent named ${agentName} (have: ${names.join(', ')})`)
        }
        const targets = names.map((name, a) => a).filter(a => !agentName || names[a] == agentName)
        const accepting = targets.filter(a => typeof modules[a].default.defaults?.[param] == 'number')
        if (accepting.length == 0) {
            const known = targets.map(a => `${names[a]}: ${Object.keys(modules[a].default.defaults ?? {}).filter(k => typeof modules[a].default.defaults[k] == 'number').join(', ')}`)
            throw new Error(`--set ${set}: no agent has a numeric setting "${param}"\n  ${known.join('\n  ')}`)
        }
        for (const a of accepting) {
            agentConfigs[a][param] = value
        }
    }
    return agentConfigs
}

// ── Main ────────────────────────────────────────────────────────────
async function main() {
    const args = parseArgs(Deno.args, {
        string: ['seed', 'runs', 'seconds', 'output', 'set'],
        collect: ['set'],
        boolean: ['verbose', 'record', 'curves'],
        alias: { v: 'verbose' },
        default: { runs: '20', seconds: '100', seed: '42', output: 'metrics' },
    })
    const positional = args._.map(String)
    if (positional.length < 2) {
        console.error('Usage: deno run -A benchmark/evaluate.js <agent1.js> <agent2.js> [agent3.js ...] [--runs 20] [--seconds 100] [--seed 42] [--set [agent.]param=value ...] [--verbose]')
        Deno.exit(1)
    }
    const runs = parseInt(args.runs, 10)
    const seconds = parseFloat(args.seconds)
    const seed = parseInt(args.seed, 10)

    const absPaths = positional.map(p => p.startsWith('/') ? p : join(Deno.cwd(), p))
    const urls = absPaths.map(p => new URL('file://' + p).href)

    const modules = await Promise.all(urls.map(u => import(u)))
    const names = absPaths.map(p => basename(p, '.js'))
    const agentConfigs = parseSettings({ sets: args.set, modules, names })
    names.forEach((name, a) => {
        const changed = Object.entries(agentConfigs[a]).map(([k, v]) => `${k}=${v}`).join(' ')
        if (changed) {
            console.log(`${yellow('--set')} ${name}: ${changed}`)
        }
    })

    const maps = await loadMaps()
    console.log(`${bold('Benchmark')} ${dim(`${runs} runs × ${seconds}s, seed ${seed}, maps:`)} ${maps.map(m => m.name).join(', ')}`)

    const scenarios = generateScenarios({ maps, count: runs, seed })

    const gitHash = await getGitHash()

    const config = {
        decisionRate: 0.05,
        maxSeconds: seconds,
        gasRadius: 200,
        gasPeak: 1,
        verbose: args.verbose,
        record: args.record,
        curves: args.curves,
    }

    const curvesPath = join(REPO_ROOT, 'results', `${args.output}_curves.jsonl`)
    let curvesFile = null
    if (args.curves) {
        await Deno.mkdir(join(REPO_ROOT, 'results'), { recursive: true })
        curvesFile = await Deno.open(curvesPath, { write: true, create: true, truncate: true })
    }

    const isTerminal = Deno.stdout.isTerminal()
    const encoder = new TextEncoder()
    const writeLine = text => Deno.stdout.writeSync(encoder.encode((isTerminal ? '\r\x1b[K' : '') + text))
    const nameWidth = Math.max(...names.map(n => n.length))
    const padName = name => name.padEnd(nameWidth)
    const progressBar = (done, total, width = 24) => {
        const filled = Math.round(width * done / total)
        return cyan('█'.repeat(filled)) + dim('░'.repeat(width - filled))
    }
    const runSummary = agentRuns => {
        const distances = agentRuns.filter(r => !r.crashed).map(r => r.minDistanceToGas).sort((x, y) => x - y)
        const median = distances.length ? distances[Math.floor(distances.length / 2)] : NaN
        const success = distances.filter(d => d < 50).length / Math.max(1, distances.length)
        const crashes = agentRuns.filter(r => r.crashed).length
        return `median closest ${bold(median.toFixed(1).padStart(6))}  within 50 ${bold(`${(success * 100).toFixed(0)}%`.padStart(4))}${crashes ? red(`  ${crashes} crashed`) : ''}`
    }

    const results = []
    for (let a = 0; a < modules.length; a++) {
        const label = `${bold(cyan(String.fromCharCode(65 + a)))} ${padName(names[a])}`
        const startTime = performance.now()
        const agentRuns = []
        for (let i = 0; i < scenarios.length; i++) {
            const s = scenarios[i]
            const r = runScenario({ agentModule: modules[a], scenario: s, config: { ...config, agentConfig: agentConfigs[a] } })
            if (config.record) {
                await writeRunRecording({ testType: 'evaluate', agentName: names[a], runIndex: i, scenario: s, config, result: r, gitHash })
            }
            const { timeline, curves, ...rest } = r
            if (curvesFile && curves) {
                const line = JSON.stringify({ agent: names[a], scenarioIndex: i, ...curves }) + '\n'
                await curvesFile.write(new TextEncoder().encode(line))
            }
            agentRuns.push({ scenarioIndex: i, ...rest })
            if (r.crashed) {
                writeLine(`${red('crash')} ${names[a]} run ${i} (${s.mapName}): ${String(r.error).split('\n')[0]}\n`)
            }
            if (isTerminal && (i % 10 == 0 || i == scenarios.length - 1)) {
                writeLine(`${label} ${progressBar(i + 1, scenarios.length)} ${dim(`${i + 1}/${scenarios.length}`)}  ${runSummary(agentRuns)}`)
            }
        }
        writeLine(`${label} ${green('✓')} ${dim(`${scenarios.length} runs in ${`${((performance.now() - startTime) / 1000).toFixed(0)}s`.padStart(4)}`)}  ${runSummary(agentRuns)}\n`)
        results.push({ name: names[a], path: absPaths[a], settings: { ...modules[a].default.defaults, ...agentConfigs[a] }, runs: agentRuns, agg: aggregate(agentRuns) })
    }

    if (curvesFile) {
        curvesFile.close()
        console.log(`${dim('wrote')} ${relative(Deno.cwd(), curvesPath)}`)
    }

    printTable({ results, runs, seconds, seed })

    const metricsPath = join(REPO_ROOT, 'results', `${args.output}.json`)
    await writeMetricsJson(metricsPath, { results, scenarios, runs, seconds, seed, config })
    console.log(`${dim('wrote')} ${relative(Deno.cwd(), metricsPath)}`)
}

async function writeMetricsJson(outPath, { results, scenarios, runs, seconds, seed, config }) {
    await Deno.mkdir(join(REPO_ROOT, 'results'), { recursive: true })
    const scenariosMeta = scenarios.map((s, i) => ({
        index: i,
        mapName: s.mapName,
        gasPosition: s.gasPosition,
        start: s.start,
        startAngleDeg: s.startAngleDeg,
        runSeed: s.runSeed,
    }))
    const agentsJson = results.map(r => ({
        name: r.name,
        path: r.path,
        settings: r.settings,
        runs: r.runs.map(run => {
            // Drop bulky error stack; keep short summary if present
            const { error, ...rest } = run
            return error ? { ...rest, error: String(error).split('\n')[0] } : rest
        }),
        aggregate: r.agg,
    }))
    const json = {
        meta: {
            timestamp: new Date().toISOString(),
            runs,
            seconds,
            seed,
            seededAgents: scenarios.every(s => Number.isFinite(s.runSeed)),
            config: {
                decisionRate: config.decisionRate,
                gasRadius: config.gasRadius,
                gasPeak: config.gasPeak,
            },
        },
        scenarios: scenariosMeta,
        agents: agentsJson,
    }
    await Deno.writeTextFile(outPath, JSON.stringify(json, null, 2))
}

async function getGitHash() {
    try {
        const p = new Deno.Command('git', { args: ['rev-parse', '--short', 'HEAD'], cwd: REPO_ROOT, stdout: 'piped', stderr: 'null' })
        const { stdout } = await p.output()
        return new TextDecoder().decode(stdout).trim()
    } catch { return 'unknown' }
}

async function writeRunRecording({ testType, agentName, runIndex, scenario, config, result, gitHash }) {
    const dir = join(REPO_ROOT, 'results', 'recordings', testType)
    await Deno.mkdir(dir, { recursive: true })
    const filename = `${agentName}_run${String(runIndex).padStart(3, '0')}.json`
    const { timeline, curves, routeHitTimes, routeAdvanceTimes, error, ...metrics } = result
    const json = {
        meta: {
            gitHash,
            timestamp: new Date().toISOString(),
            testType,
            agent: agentName,
            runIndex,
            config: {
                decisionRate: config.decisionRate,
                maxSeconds: config.maxSeconds,
                gasRadius: config.gasRadius,
                gasPeak: config.gasPeak,
                gasCircleRate: config.gasCircleRate || 'gaussian',
                xSkew: config.xSkew || 1,
                gasNoiseStdDev: config.gasNoiseStdDev ?? 0,
            },
        },
        scenario: {
            mapName: scenario.mapName,
            gasPosition: scenario.gasPosition,
            start: scenario.start,
            startAngleDeg: scenario.startAngleDeg,
            routePoints: (scenario.mapData.routes?.[0]?.points) || [],
            obstacles: (scenario.mapData.obstacles || []).map(o => ({ x: o.x, y: o.y, w: o.w, h: o.h, angle: o.angle })),
            gasNodes: [{
                x: scenario.gasPosition.x,
                y: scenario.gasPosition.y,
                radius: config.gasRadius,
                peak: config.gasPeak,
                gasCircleRate: config.gasCircleRate || 'gaussian',
                xSkew: config.xSkew || 1,
            }],
        },
        metrics,
        timelineColumns: ['t', 'x', 'y', 'heading', 'trueGas', 'noisyGas', 'distToGas'],
        timeline: timeline || [],
    }
    await Deno.writeTextFile(join(dir, filename), JSON.stringify(json))
    return join(dir, filename)
}

export { loadMaps, generateScenarios, runScenario, aggregate, mean, stddev, getGitHash, writeRunRecording }

if (import.meta.main) await main()
