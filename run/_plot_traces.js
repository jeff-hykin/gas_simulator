const scenarios = [0, 2, 6]

for (const si of scenarios) {
    const greedy = JSON.parse(await Deno.readTextFile(`/tmp/trace_s${si}_greedy.json`))
    const lobster = JSON.parse(await Deno.readTextFile(`/tmp/trace_s${si}_smart_lobster.json`))
    
    const gas = greedy.gasPosition
    const route = greedy.routePoints
    const obstacles = greedy.obstacles
    const start = greedy.start
    
    // Compute view bounds from all trajectories + map elements
    const allPts = [
        ...greedy.trajectory, ...lobster.trajectory,
        ...route, gas, start,
        ...obstacles.flatMap(o => [
            {x: o.x - o.w/2, y: o.y - o.h/2},
            {x: o.x + o.w/2, y: o.y + o.h/2},
        ])
    ]
    let minX = Math.min(...allPts.map(p => p.x)) - 40
    let maxX = Math.max(...allPts.map(p => p.x)) + 40
    let minY = Math.min(...allPts.map(p => p.y)) - 40
    let maxY = Math.max(...allPts.map(p => p.y)) + 40
    
    const W = 900, H = 700
    const pad = { top: 70, right: 20, bottom: 40, left: 20 }
    const plotW = W - pad.left - pad.right
    const plotH = H - pad.top - pad.bottom
    
    // Maintain aspect ratio
    const dataAspect = (maxX - minX) / (maxY - minY)
    const plotAspect = plotW / plotH
    if (dataAspect > plotAspect) {
        const extra = (maxX - minX) / plotAspect - (maxY - minY)
        minY -= extra / 2; maxY += extra / 2
    } else {
        const extra = (maxY - minY) * plotAspect - (maxX - minX)
        minX -= extra / 2; maxX += extra / 2
    }
    
    function sx(x) { return pad.left + (x - minX) / (maxX - minX) * plotW }
    function sy(y) { return pad.top + plotH - (y - minY) / (maxY - minY) * plotH }
    
    let svg = `<rect width="${W}" height="${H}" fill="#0f172a" rx="8"/>\n`
    
    // Title
    svg += `<text x="${W/2}" y="25" text-anchor="middle" font-size="16" font-weight="bold" fill="#f1f5f9">Scenario ${si}: ${greedy.map} — noise=0.3</text>\n`
    svg += `<text x="${W/2}" y="45" text-anchor="middle" font-size="12" fill="#94a3b8">greedy meanDist=${greedy.metrics.meanDist.toFixed(0)} f100=${(greedy.metrics.f100*100).toFixed(1)}% | lobster meanDist=${lobster.metrics.meanDist.toFixed(0)} f100=${(lobster.metrics.f100*100).toFixed(1)}%</text>\n`
    
    // Obstacles
    for (const o of obstacles) {
        svg += `<rect x="${sx(o.x - o.w/2)}" y="${sy(o.y + o.h/2)}" width="${(o.w/(maxX-minX))*plotW}" height="${(o.h/(maxY-minY))*plotH}" fill="rgba(225,29,72,0.15)" stroke="#e11d48" stroke-width="1"/>\n`
    }
    
    // Gas radius circle (200 units)
    const gasR = 200
    const gasPxR = (gasR / (maxX - minX)) * plotW
    svg += `<circle cx="${sx(gas.x)}" cy="${sy(gas.y)}" r="${gasPxR}" fill="rgba(34,197,94,0.08)" stroke="#22c55e" stroke-width="1" stroke-dasharray="6,4"/>\n`
    
    // Gas source
    svg += `<circle cx="${sx(gas.x)}" cy="${sy(gas.y)}" r="10" fill="#22c55e" stroke="#f1f5f9" stroke-width="2"/>\n`
    svg += `<text x="${sx(gas.x)+14}" y="${sy(gas.y)+4}" font-size="11" fill="#22c55e" font-weight="bold">GAS (${gas.x.toFixed(0)},${gas.y.toFixed(0)})</text>\n`
    
    // Route
    if (route.length > 1) {
        let routePath = `M${sx(route[0].x)},${sy(route[0].y)}`
        for (let i = 1; i < route.length; i++) {
            routePath += ` L${sx(route[i].x)},${sy(route[i].y)}`
        }
        svg += `<path d="${routePath}" fill="none" stroke="#fbbf24" stroke-width="2" stroke-dasharray="8,4" opacity="0.6"/>\n`
        for (const p of route) {
            svg += `<circle cx="${sx(p.x)}" cy="${sy(p.y)}" r="3" fill="#fbbf24"/>\n`
        }
    }
    
    // Start
    svg += `<circle cx="${sx(start.x)}" cy="${sy(start.y)}" r="7" fill="#60a5fa" stroke="#f1f5f9" stroke-width="2"/>\n`
    svg += `<text x="${sx(start.x)+10}" y="${sy(start.y)+4}" font-size="10" fill="#60a5fa">START</text>\n`
    
    // Greedy trajectory (cyan)
    if (greedy.trajectory.length > 1) {
        let path = `M${sx(greedy.trajectory[0].x)},${sy(greedy.trajectory[0].y)}`
        for (let i = 1; i < greedy.trajectory.length; i++) {
            path += ` L${sx(greedy.trajectory[i].x)},${sy(greedy.trajectory[i].y)}`
        }
        svg += `<path d="${path}" fill="none" stroke="#22d3ee" stroke-width="1.5" opacity="0.7"/>\n`
    }
    
    // Lobster trajectory (orange)
    if (lobster.trajectory.length > 1) {
        let path = `M${sx(lobster.trajectory[0].x)},${sy(lobster.trajectory[0].y)}`
        for (let i = 1; i < lobster.trajectory.length; i++) {
            path += ` L${sx(lobster.trajectory[i].x)},${sy(lobster.trajectory[i].y)}`
        }
        svg += `<path d="${path}" fill="none" stroke="#fbbf24" stroke-width="1.5" opacity="0.7"/>\n`
    }
    
    // Legend
    svg += `<rect x="${W-200}" y="${H-60}" width="190" height="50" fill="rgba(15,23,42,0.85)" rx="6" stroke="#334155"/>\n`
    svg += `<line x1="${W-185}" y1="${H-40}" x2="${W-160}" y2="${H-40}" stroke="#22d3ee" stroke-width="2.5"/>\n`
    svg += `<text x="${W-155}" y="${H-36}" font-size="11" fill="#f1f5f9">greedy</text>\n`
    svg += `<line x1="${W-185}" y1="${H-22}" x2="${W-160}" y2="${H-22}" stroke="#fbbf24" stroke-width="2.5"/>\n`
    svg += `<text x="${W-155}" y="${H-18}" font-size="11" fill="#f1f5f9">smart_lobster</text>\n`
    
    const html = `<!DOCTYPE html><html><body style="background:#0f172a;display:flex;justify-content:center;padding:1em;">
<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">${svg}</svg></body></html>`
    
    const outPath = `/tmp/trace_plot_s${si}.html`
    await Deno.writeTextFile(outPath, html)
    console.log(`Wrote ${outPath}`)
}
