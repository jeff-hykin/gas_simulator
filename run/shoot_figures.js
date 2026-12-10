// Renders every figures/*.html to figures/png/*.png at 2x.
//
// Style lives in figures/style.css, so restyling a figure is an edit + a re-run
// of this script; the HTML itself only needs regenerating when the data changes.
//
//   deno run -A run/shoot_figures.js              # all figures
//   deno run -A run/shoot_figures.js alg1 fig_leak # only names containing these
//
// Drives its own Chromium on port 9333. Jeff's chrome_agent browser sits on 9222
// and must not be touched.

import { dirname, fromFileUrl, join, basename } from 'https://deno.land/std@0.224.0/path/mod.ts'

const REPO_ROOT = dirname(dirname(fromFileUrl(import.meta.url)))
const FIG_DIR = join(REPO_ROOT, 'docs', 'figures')
const OUT_DIR = join(FIG_DIR, 'png')
const PORT = 9333
// Chrome, not Chromium: on Chrome 148's Chromium build Page.captureScreenshot
// never returns, so the run hangs with no output. Override with CHROMIUM_PATH.
const CHROMIUM = Deno.env.get('CHROMIUM_PATH') ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

async function waitForDevtools(timeoutMs = 15000) {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
        try {
            const res = await fetch(`http://127.0.0.1:${PORT}/json/version`)
            if (res.ok) return await res.json()
        } catch { /* not up yet */ }
        await new Promise(r => setTimeout(r, 120))
    }
    throw new Error(`Chromium devtools did not come up on :${PORT}`)
}

// Minimal CDP client: one websocket, id-matched responses.
function cdpClient(wsUrl) {
    const socket = new WebSocket(wsUrl)
    const pending = new Map()
    let nextId = 1
    const ready = new Promise((resolve, reject) => {
        socket.onopen = () => resolve()
        socket.onerror = (e) => reject(e)
    })
    socket.onmessage = (event) => {
        const msg = JSON.parse(event.data)
        if (msg.id && pending.has(msg.id)) {
            const { resolve, reject } = pending.get(msg.id)
            pending.delete(msg.id)
            msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result)
        }
    }
    return {
        ready,
        close: () => socket.close(),
        // A CDP call that never answers used to hang the whole run with no
        // output. Fail loudly and name the method instead.
        send(method, params = {}, sessionId) {
            const id = nextId++
            return new Promise((resolve, reject) => {
                const timer = setTimeout(() => {
                    pending.delete(id)
                    reject(new Error(`CDP timeout after 20s: ${method}`))
                }, 20000)
                pending.set(id, {
                    resolve: v => { clearTimeout(timer); resolve(v) },
                    reject: e => { clearTimeout(timer); reject(e) },
                })
                socket.send(JSON.stringify({ id, method, params, sessionId }))
            })
        },
    }
}

async function shoot(client, htmlPath, outPath) {
    const { targetId } = await client.send('Target.createTarget', { url: 'about:blank' })
    const { sessionId } = await client.send('Target.attachToTarget', { targetId, flatten: true })
    const send = (m, p) => client.send(m, p, sessionId)

    await send('Page.enable')
    await send('Emulation.setDeviceMetricsOverride', {
        width: 1400, height: 1200, deviceScaleFactor: 2, mobile: false,
    })
    const loaded = new Promise(r => setTimeout(r, 700))
    await send('Page.navigate', { url: `file://${htmlPath}` })
    await loaded

    // Clip to the .figure box plus the body padding, so the PNG has an even margin
    // and no trailing whitespace regardless of how tall the content turned out.
    const { result } = await send('Runtime.evaluate', {
        returnByValue: true,
        expression: `(() => {
            const figure = document.querySelector('.figure')
            const box = figure.getBoundingClientRect()
            const pad = parseFloat(getComputedStyle(document.body).paddingLeft) || 0
            return {
                x: Math.max(0, box.left - pad),
                y: Math.max(0, box.top - pad),
                width: box.width + pad * 2,
                height: box.height + pad * 2,
            }
        })()`,
    })
    const clip = { ...result.value, scale: 2 }

    // captureBeyondViewport hangs on Chrome 148 headless. Resize the viewport to
    // the measured figure instead, so the whole thing is on screen and an
    // ordinary clipped capture is enough.
    await send('Emulation.setDeviceMetricsOverride', {
        width: Math.ceil(clip.x + clip.width) + 20,
        height: Math.ceil(clip.y + clip.height) + 20,
        deviceScaleFactor: 2,
        mobile: false,
    })
    const shot = await send('Page.captureScreenshot', { format: 'png', clip })
    await Deno.writeFile(outPath, Uint8Array.from(atob(shot.data), c => c.charCodeAt(0)))
    await client.send('Target.closeTarget', { targetId })
    return clip
}

const filters = Deno.args.filter(a => !a.startsWith('-'))
const pages = [...Deno.readDirSync(FIG_DIR)]
    .filter(e => e.isFile && e.name.endsWith('.html'))
    .map(e => e.name)
    .filter(name => filters.length === 0 || filters.some(f => name.includes(f)))
    .sort()

if (pages.length === 0) {
    console.error('No matching figures/*.html')
    Deno.exit(1)
}

await Deno.mkdir(OUT_DIR, { recursive: true })
const profile = await Deno.makeTempDir({ prefix: 'figshot-' })
const chromium = new Deno.Command(CHROMIUM, {
    args: [
        '--headless=new',
        `--remote-debugging-port=${PORT}`,
        `--user-data-dir=${profile}`,
        '--no-first-run', '--no-default-browser-check',
        '--hide-scrollbars', '--disable-gpu',
    ],
    stdout: 'null', stderr: 'null',
}).spawn()

try {
    const version = await waitForDevtools()
    const client = cdpClient(version.webSocketDebuggerUrl)
    await client.ready
    for (const name of pages) {
        const out = join(OUT_DIR, basename(name, '.html') + '.png')
        const clip = await shoot(client, join(FIG_DIR, name), out)
        console.log(`${name}  ->  png/${basename(out)}  ${Math.round(clip.width)}x${Math.round(clip.height)} @2x`)
    }
    client.close()
} finally {
    chromium.kill()
    await chromium.status
    await Deno.remove(profile, { recursive: true }).catch(() => {})
}
