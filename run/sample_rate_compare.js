#!/usr/bin/env -S deno run -A

// Compare agents when the gas sensor is TWO-WAY and ACCURATE (no noise) but
// SLOW: we vary the interval between gas samples. Answers "if the sensor is
// perfect but only reports occasionally, which agent copes best?"
//
// Usage:
//   ./run/sample_rate_compare.js [agent1.js ...] [--runs 20] [--seconds 2000]
//     [--seed 42] [--intervals "0.05,1,2,5,10,20,40"] [--output sample_rate_compare]

import { parseArgs } from 'https://deno.land/std@0.224.0/cli/parse_args.ts'
import { basename, fromFileUrl, join } from 'https://deno.land/std@0.224.0/path/mod.ts'
import { loadMaps, generateScenarios, runScenario, aggregate, getGitHash } from '../benchmark/evaluate.js'

const REPO_ROOT = fromFileUrl(new URL('..', import.meta.url))

const DEFAULT_AGENTS = [
    'agents/4_smart_lobster/smart_lobster_agent.js',
    'agents/3_naive_lobster/dumb_lobster_agent.js',
    'agents/2_gradient_follower/gradient_agent.js',
]
const DEFAULT_INTERVALS = [0.05, 1, 2, 5, 10, 20, 40]

async function main() {
    const args = parseArgs(Deno.args, {
        string: ['seed', 'runs', 'seconds', 'intervals', 'output'],
        boolean: ['two-way'],
        default: { runs: '20', seconds: '2000', seed: '42', output: 'sample_rate_compare' },
    })
    const twoWaySensor = args['two-way']
    const agentPaths = (args._.length ? args._.map(String) : DEFAULT_AGENTS)
    const runs = parseInt(args.runs, 10)
    const seconds = parseFloat(args.seconds)
    const seed = parseInt(args.seed, 10)
    const intervals = args.intervals ? args.intervals.split(',').map(Number) : DEFAULT_INTERVALS

    const absPaths = agentPaths.map((p) => (p.startsWith('/') ? p : join(Deno.cwd(), p)))
    const urls = absPaths.map((p) => new URL('file://' + p).href)
    const modules = await Promise.all(urls.map((u) => import(u)))
    const names = absPaths.map((p) => basename(p, '.js'))

    const maps = await loadMaps()
    const scenarios = generateScenarios({ maps, count: runs, seed })
    const gitHash = await getGitHash()

    console.log(`${twoWaySensor ? 'Two-way' : 'Increasing-only (burnable)'} + noise-free sensor. Varying sample interval (seconds).`)
    console.log(`Intervals: ${intervals.join(', ')}`)
    console.log(`${runs} runs x ${seconds}s per point\n`)

    const allResults = []
    for (let a = 0; a < modules.length; a++) {
        const agentResults = []
        console.log(`Agent: ${names[a]}`)
        for (const interval of intervals) {
            Deno.stdout.writeSync(new TextEncoder().encode(`  interval=${interval}s ... `))
            const config = {
                decisionRate: 0.05,
                maxSeconds: seconds,
                gasRadius: 200,
                gasPeak: 1,
                gasNoiseStdDev: 0,
                twoWaySensor,
                gasSampleInterval: interval,
            }
            const agentRuns = []
            for (const s of scenarios) {
                const r = runScenario({ agentModule: modules[a], scenario: s, config })
                const { timeline, ...rest } = r
                agentRuns.push(rest)
            }
            const agg = aggregate(agentRuns)
            agentResults.push({
                interval,
                minDistMean: agg.minDistanceToGas.mean,
                minDistStd: agg.minDistanceToGas.std,
                minDistMedian: median(agentRuns.map((r) => r.minDistanceToGas)),
                foundRate: agentRuns.filter((r) => r.minDistanceToGas < 50).length / Math.max(1, agentRuns.length),
                fractionWithin50: agg.fractionWithin50,
            })
            console.log(`minDist=${agg.minDistanceToGas.mean.toFixed(1)} +/- ${agg.minDistanceToGas.std.toFixed(1)}  median=${agentResults[agentResults.length - 1].minDistMedian.toFixed(1)}`)
        }
        allResults.push({ name: names[a], data: agentResults })
    }

    // Table
    console.log('\n' + '='.repeat(70))
    console.log('SAMPLE INTERVAL (s) vs MIN DISTANCE TO GAS (mean)')
    console.log('='.repeat(70))
    console.log(['interval', ...names].join('\t'))
    for (let i = 0; i < intervals.length; i++) {
        const row = [intervals[i].toString()]
        for (const ar of allResults) row.push(`${ar.data[i].minDistMean.toFixed(1)}`)
        console.log(row.join('\t'))
    }

    await Deno.mkdir(join(REPO_ROOT, 'results'), { recursive: true })
    const jsonPath = join(REPO_ROOT, 'results', `${args.output}.json`)
    await Deno.writeTextFile(jsonPath, JSON.stringify({ meta: { runs, seconds, seed, intervals, gitHash, twoWaySensor, gasNoiseStdDev: 0 }, agents: allResults }, null, 2))
    console.log(`\nData written to ${jsonPath}`)
}

function median(xs) {
    const s = [...xs].sort((a, b) => a - b)
    const n = s.length
    if (n === 0) return NaN
    return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2
}

await main()
