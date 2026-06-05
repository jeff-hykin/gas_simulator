import { loadMaps, generateScenarios, runScenario } from './evaluate.js'

const maps = await loadMaps()
const scenarios = generateScenarios({ maps, count: 20, seed: 42 })

const agents = [
    { path: '../main/agents/neo/greedy_gas_agent.js', name: 'greedy' },
    { path: '../main/agents/neo/gas_agent.js', name: 'smart_lobster' },
]

const modules = await Promise.all(agents.map(a => import(a.path)))

const config = {
    decisionRate: 0.05,
    maxSeconds: 2000,
    gasRadius: 200,
    gasPeak: 1,
    gasNoiseStdDev: 0.3,
    record: true,
}

const scenarioIndices = [0, 2, 6]

for (const si of scenarioIndices) {
    const s = scenarios[si]
    console.log(`\nScenario ${si}: ${s.mapName}  gas=(${s.gasPosition.x.toFixed(0)}, ${s.gasPosition.y.toFixed(0)})`)
    
    for (let ai = 0; ai < agents.length; ai++) {
        const r = runScenario({ agentModule: modules[ai], scenario: s, config })
        console.log(`  ${agents[ai].name}: meanDist=${r.meanDistanceToGas.toFixed(1)} f100=${(r.fractionWithin100*100).toFixed(1)}% minDist=${r.minDistanceToGas.toFixed(1)}`)
        
        const outPath = `/tmp/trace_s${si}_${agents[ai].name}.json`
        await Deno.writeTextFile(outPath, JSON.stringify({
            scenario: si,
            map: s.mapName,
            agent: agents[ai].name,
            gasPosition: s.gasPosition,
            start: s.start,
            routePoints: s.mapData.routes?.[0]?.points || [],
            obstacles: (s.mapData.obstacles || []).map(o => ({x:o.x, y:o.y, w:o.w, h:o.h})),
            metrics: {
                meanDist: r.meanDistanceToGas,
                minDist: r.minDistanceToGas,
                f100: r.fractionWithin100,
                f50: r.fractionWithin50,
            },
            trajectory: r.timeline.filter((_, i) => i % 20 === 0).map(t => ({x: t[1], y: t[2]})),
        }))
    }
}
