#!/usr/bin/env -S deno run -A

// The decoy is a second source the robot is never told about and never senses.
// Comparing closest-approach-to-gas against closest-approach-to-decoy separates
// "the sensor found it" from "it covered more ground and got lucky".

import { fromFileUrl, join } from 'https://deno.land/std@0.224.0/path/mod.ts'

const REPO_ROOT = fromFileUrl(new URL('..', import.meta.url))
const inputName = Deno.args[0] || 'decoy_control'
const metrics = JSON.parse(await Deno.readTextFile(join(REPO_ROOT, 'logs', `${inputName}.json`)))

const median = (xs) => {
    const sorted = [...xs].filter(x => Number.isFinite(x)).sort((a, b) => a - b)
    const middle = Math.floor(sorted.length / 2)
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}
const rate = (xs, threshold) => xs.filter(d => d < threshold).length / xs.length

const header = ['agent', 'gas median', 'decoy median', 'gas <50m', 'decoy <50m', 'distance']
console.log(header[0].padEnd(22) + header.slice(1).map(h => h.padStart(14)).join(''))

const baseline = metrics.agents.find(a => a.name === 'baseline_agent')
const baselineGas = median(baseline.runs.map(r => r.minDistanceToGas))
const baselineDecoy = median(baseline.runs.map(r => r.minDistanceToDecoy))

for (const agent of metrics.agents) {
    const gas = agent.runs.map(r => r.minDistanceToGas)
    const decoy = agent.runs.map(r => r.minDistanceToDecoy).filter(Number.isFinite)
    console.log(
        agent.name.padEnd(22) +
        `${median(gas).toFixed(1)}m`.padStart(14) +
        `${median(decoy).toFixed(1)}m`.padStart(14) +
        `${(rate(gas, 50) * 100).toFixed(0)}%`.padStart(14) +
        `${(rate(decoy, 50) * 100).toFixed(0)}%`.padStart(14) +
        `${median(agent.runs.map(r => r.totalDistanceTraveled)).toFixed(0)}m`.padStart(14)
    )
}

console.log('\nimprovement over baseline (positive = got closer than the baseline did)')
for (const agent of metrics.agents) {
    if (agent.name === 'baseline_agent') continue
    const gasGain = baselineGas - median(agent.runs.map(r => r.minDistanceToGas))
    const decoyGain = baselineDecoy - median(agent.runs.map(r => r.minDistanceToDecoy))
    console.log(`${agent.name.padEnd(22)}  real source ${gasGain.toFixed(1)}m   decoy ${decoyGain.toFixed(1)}m   attributable to sensing: ${(gasGain - decoyGain).toFixed(1)}m`)
}
