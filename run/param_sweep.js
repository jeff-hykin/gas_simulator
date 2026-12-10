#!/usr/bin/env -S deno run -A

// One-at-a-time sensitivity sweep over each agent's meaningfully tunable
// constants, so we can say whether the smart-vs-naive result is a property of
// the algorithms or an artifact of the particular constants they ship with.
//
// Every point uses the same seeded scenarios, so differences are the parameter.
//
// Usage:
//   ./run/param_sweep.js --agent smart_lobster_agent [--only stepDistance]
//     [--runs 150] [--seconds 2000] [--seed 42] [--output name]

import { parseArgs } from 'https://deno.land/std@0.224.0/cli/parse_args.ts'
import { fromFileUrl, join } from 'https://deno.land/std@0.224.0/path/mod.ts'
import { existsSync } from 'https://deno.land/std@0.224.0/fs/mod.ts'
import { loadMaps, generateScenarios, runScenario, getGitHash } from '../benchmark/evaluate.js'

const REPO_ROOT = fromFileUrl(new URL('..', import.meta.url))

// Values are (low, default, high) around the constant each agent ships with.
const GRIDS = {
    smart_lobster_agent: {
        minGasToEnter: [0.02, 0.1, 0.3],
        gasIncreaseThreshold: [0.001, 0.005, 0.02],
        stepDistance: [15, 30, 60],
        maxRandomTurns: [5, 15, 30],
        minProductivity: [0.01, 0.03, 0.1],
        returnsAfterRandomTurns: [3, 10, 25],
        turnAngle: [Math.PI / 8, Math.PI / 6, Math.PI / 4],
        steerStep: [2 * Math.PI / 180, 5 * Math.PI / 180, 15 * Math.PI / 180],
        steerDecrement: [0.5 * Math.PI / 180, 1 * Math.PI / 180, 3 * Math.PI / 180],
    },
    dumb_lobster_agent: {
        gasThreshold: [0.04, 0.12, 0.3],
        gasFollowDuration: [200, 600, 1800],
        stepDistance: [15, 30, 60],
        turnAngle: [Math.PI / 8, Math.PI / 4, Math.PI / 2],
    },
}

const args = parseArgs(Deno.args, {
    string: ['agent', 'only', 'runs', 'seconds', 'seed', 'output'],
    default: { runs: '150', seconds: '2000', seed: '42' },
})

const agentName = args.agent
const grid = GRIDS[agentName]
if (!grid) {
    console.error(`no parameter grid for "${agentName}" (have: ${Object.keys(GRIDS).join(', ')})`)
    Deno.exit(1)
}

const runs = parseInt(args.runs, 10)
const seconds = parseFloat(args.seconds)
const seed = parseInt(args.seed, 10)
const paramNames = args.only ? args.only.split(',') : Object.keys(grid)

const agentDir = [...Deno.readDirSync(join(REPO_ROOT, 'agents'))].find(e => e.isDirectory && existsSync(join(REPO_ROOT, 'agents', e.name, `${agentName}.js`)))
if (!agentDir) throw new Error(`No agents/*/${agentName}.js`)
const agentModule = await import(new URL('file://' + join(REPO_ROOT, 'agents', agentDir.name, `${agentName}.js`)).href)
const maps = await loadMaps()
const scenarios = generateScenarios({ maps, count: runs, seed })
const gitHash = await getGitHash()

const median = (xs) => {
    const s = [...xs].sort((a, b) => a - b)
    if (s.length === 0) return NaN
    const middle = Math.floor(s.length / 2)
    return s.length % 2 ? s[middle] : (s[middle - 1] + s[middle]) / 2
}

function evaluateConfig(agentConfig) {
    const config = {
        decisionRate: 0.05,
        maxSeconds: seconds,
        gasRadius: 200,
        gasPeak: 1,
        gasNoiseStdDev: 0,
        agentConfig,
    }
    const minDistances = []
    const distances = []
    for (const scenario of scenarios) {
        const result = runScenario({ agentModule, scenario, config })
        minDistances.push(result.minDistanceToGas)
        distances.push(result.totalDistanceTraveled)
    }
    return {
        minDistMedian: median(minDistances),
        foundRate: minDistances.filter(d => d < 50).length / minDistances.length,
        distanceMedian: median(distances),
    }
}

console.log(`${agentName}: one-at-a-time sweep, ${runs} seeded runs per point\n`)

const results = []
for (const paramName of paramNames) {
    console.log(paramName)
    const points = []
    for (const value of grid[paramName]) {
        const summary = evaluateConfig({ [paramName]: value })
        points.push({ value, ...summary })
        console.log(`  ${paramName}=${typeof value === 'number' ? +value.toFixed(4) : value}  median=${summary.minDistMedian.toFixed(1)}m  found=${(summary.foundRate * 100).toFixed(0)}%  dist=${summary.distanceMedian.toFixed(0)}m`)
    }
    const medians = points.map(p => p.minDistMedian)
    console.log(`  → spread across this parameter: ${(Math.max(...medians) - Math.min(...medians)).toFixed(1)}m\n`)
    results.push({ param: paramName, points })
}

await Deno.mkdir(join(REPO_ROOT, 'results'), { recursive: true })
const outputName = args.output || `param_sweep_${agentName}${args.only ? '_' + args.only : ''}`
const path = join(REPO_ROOT, 'results', `${outputName}.json`)
await Deno.writeTextFile(path, JSON.stringify({ meta: { agentName, runs, seconds, seed, gitHash }, results }, null, 2))
console.log(`Wrote ${path}`)
