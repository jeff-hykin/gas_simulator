#!/usr/bin/env -S deno run -A
// Faceted histograms of the per-run metric distributions, one row per approach so
// outliers and tail shape are visible rather than buried in an overlay.
import { parseArgs } from 'https://deno.land/std@0.224.0/cli/parse_args.ts'
import { dirname, fromFileUrl, join } from 'https://deno.land/std@0.224.0/path/mod.ts'

const REPO_ROOT = dirname(dirname(fromFileUrl(import.meta.url)))
const args = parseArgs(Deno.args, {
    string: ['report', 'outDir', 'budget', 'bins'],
    default: { report: 'logs/budget_metrics.json', outDir: 'logs/charts', budget: 'Infinity', bins: '40' },
})

const report = JSON.parse(await Deno.readTextFile(join(REPO_ROOT, args.report)))
const binCount = Number(args.bins)
const colors = ['#8c8c8c', '#e08214', '#2b83ba', '#1a9641']

const scoreSeries = report.budgets[args.budget].perRunScore
const cellSeries = report.budgets[args.budget].perRunCells
const efficiencySeries = Object.fromEntries(Object.entries(report.spaceEfficiency).map(([name, v]) => [name, v.perRun]))

const quantile = (sorted, q) => {
    const position = (sorted.length - 1) * q
    const low = Math.floor(position)
    return sorted[low] + (sorted[Math.min(low + 1, sorted.length - 1)] - sorted[low]) * (position - low)
}

function facetedHistogram({ series, title, subtitle, xLabel, clipQuantile }) {
    const names = Object.keys(series)
    const all = names.flatMap(n => series[n]).filter(Number.isFinite).sort((a, b) => a - b)
    // Clip the top tail for the axis only; clipped runs still land in the last bin,
    // so nothing is dropped from the counts.
    const xMax = clipQuantile ? quantile(all, clipQuantile) : all.at(-1)
    const xMin = 0
    const binWidth = (xMax - xMin) / binCount

    const histograms = names.map(name => {
        const counts = new Array(binCount).fill(0)
        let overflow = 0
        for (const value of series[name]) {
            if (!Number.isFinite(value)) { continue }
            const index = Math.floor((value - xMin) / binWidth)
            if (index >= binCount) { counts[binCount - 1]++; overflow++ } else { counts[Math.max(0, index)]++ }
        }
        const sorted = series[name].filter(Number.isFinite).sort((a, b) => a - b)
        return { name, counts, overflow, median: quantile(sorted, 0.5), p95: quantile(sorted, 0.95), max: sorted.at(-1), n: sorted.length }
    })
    const yMax = Math.max(...histograms.flatMap(h => h.counts))

    const plotWidth = 900
    const rowHeight = 130
    const left = 190
    const top = 86
    const gap = 22
    const height = top + histograms.length * (rowHeight + gap) + 60
    const width = left + plotWidth + 150

    let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" font-family="Helvetica, Arial, sans-serif">`
    svg += `<rect width="${width}" height="${height}" fill="#ffffff"/>`
    svg += `<text x="${left}" y="34" font-size="24" font-weight="600" fill="#1a1a1a">${title}</text>`
    svg += `<text x="${left}" y="58" font-size="14" fill="#666">${subtitle}</text>`

    histograms.forEach((histogram, row) => {
        const y0 = top + row * (rowHeight + gap)
        const baseline = y0 + rowHeight
        svg += `<rect x="${left}" y="${y0}" width="${plotWidth}" height="${rowHeight}" fill="#fafafa" stroke="#e4e4e4"/>`
        histogram.counts.forEach((count, i) => {
            if (count === 0) { return }
            const barHeight = (count / yMax) * (rowHeight - 6)
            const barWidth = plotWidth / binCount
            svg += `<rect x="${(left + i * barWidth).toFixed(2)}" y="${(baseline - barHeight).toFixed(2)}" width="${(barWidth - 0.7).toFixed(2)}" height="${barHeight.toFixed(2)}" fill="${colors[row % colors.length]}"/>`
        })
        const medianX = left + ((histogram.median - xMin) / (xMax - xMin)) * plotWidth
        svg += `<line x1="${medianX.toFixed(2)}" y1="${y0}" x2="${medianX.toFixed(2)}" y2="${baseline}" stroke="#c0392b" stroke-width="2" stroke-dasharray="5 3"/>`
        svg += `<text x="${left - 14}" y="${y0 + 26}" font-size="15" font-weight="600" text-anchor="end" fill="#1a1a1a">${histogram.name.replace(/_agent$/, '')}</text>`
        svg += `<text x="${left - 14}" y="${y0 + 46}" font-size="12" text-anchor="end" fill="#777">n=${histogram.n}</text>`
        svg += `<text x="${left + plotWidth + 12}" y="${y0 + 24}" font-size="12" fill="#c0392b">med ${histogram.median.toFixed(2)}</text>`
        svg += `<text x="${left + plotWidth + 12}" y="${y0 + 42}" font-size="12" fill="#777">p95 ${histogram.p95.toFixed(2)}</text>`
        svg += `<text x="${left + plotWidth + 12}" y="${y0 + 60}" font-size="12" fill="#777">max ${histogram.max.toFixed(2)}</text>`
        if (histogram.overflow > 0) {
            svg += `<text x="${left + plotWidth + 12}" y="${y0 + 78}" font-size="12" fill="#999">${histogram.overflow} past axis</text>`
        }
        svg += `<line x1="${left}" y1="${baseline}" x2="${left + plotWidth}" y2="${baseline}" stroke="#999"/>`
    })

    const axisY = top + histograms.length * (rowHeight + gap) - gap + 20
    for (let tick = 0; tick <= 5; tick++) {
        const x = left + (tick / 5) * plotWidth
        const value = xMin + (tick / 5) * (xMax - xMin)
        svg += `<text x="${x.toFixed(2)}" y="${axisY}" font-size="12" text-anchor="middle" fill="#555">${value.toFixed(value < 5 ? 2 : 0)}</text>`
    }
    svg += `<text x="${left + plotWidth / 2}" y="${axisY + 26}" font-size="14" text-anchor="middle" fill="#333">${xLabel}</text>`
    svg += `<text x="${left - 14}" y="${top + histograms.length * (rowHeight + gap) - gap + 2}" font-size="12" text-anchor="end" fill="#777">bar height = run count</text>`
    svg += `</svg>`
    return svg
}

const charts = [
    {
        file: 'score_distribution.svg',
        svg: facetedHistogram({
            series: scoreSeries,
            title: 'Decayed coverage score — distribution over runs',
            subtitle: `${Object.values(scoreSeries)[0].length} scenarios per approach. Cell worth = plume strength at its centre, halved every 60 s. Dashed line = median.`,
            xLabel: 'total decayed score (higher is better)',
        }),
    },
    {
        file: 'cells_visited_distribution.svg',
        svg: facetedHistogram({
            series: cellSeries,
            title: 'Ground coverage — grid cells visited, distribution over runs',
            subtitle: `${Object.values(cellSeries)[0].length} scenarios per approach. One cell = 18.87 units, the robot's diagonal. Dashed line = median.`,
            xLabel: 'distinct grid cells entered',
        }),
    },
    {
        file: 'space_efficiency_distribution.svg',
        svg: facetedHistogram({
            series: efficiencySeries,
            title: 'Space efficiency — distribution over runs',
            subtitle: 'Closest approach to the source ÷ cells visited, whole run, no time factor. Lower is better. Dashed line = median.',
            xLabel: 'distance per cell visited (lower is better)',
            clipQuantile: 0.99,
        }),
    },
]

await Deno.mkdir(join(REPO_ROOT, args.outDir), { recursive: true })
for (const chart of charts) {
    const svgPath = join(REPO_ROOT, args.outDir, chart.file)
    await Deno.writeTextFile(svgPath, chart.svg)
    const htmlPath = svgPath.replace(/\.svg$/, '.html')
    await Deno.writeTextFile(htmlPath, `<html><body style="margin:0">${chart.svg}</body></html>`)
    const pngPath = svgPath.replace(/\.svg$/, '.png')
    const sizeMatch = chart.svg.match(/width="(\d+)" height="(\d+)"/)
    const command = new Deno.Command('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', {
        args: ['--headless=new', '--disable-gpu', `--screenshot=${pngPath}`, `--window-size=${sizeMatch[1]},${sizeMatch[2]}`, '--force-device-scale-factor=2', `file://${htmlPath}`],
        stdout: 'null',
        stderr: 'null',
    })
    await command.output()
    console.log(`Wrote ${pngPath}`)
}
