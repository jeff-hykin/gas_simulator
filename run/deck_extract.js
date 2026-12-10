#!/usr/bin/env -S deno run -A

// Walks the rendered deck in a real browser and writes out, per slide, the
// position and styling of every leaf element plus a PNG of anything that is not
// text (charts, diagrams, maps). run/deck_to_pptx_editable.py turns that into a
// pptx whose text is native and editable, rather than one flat image per page.

import { dirname, fromFileUrl, join } from 'https://deno.land/std@0.224.0/path/mod.ts'

const REPO = dirname(dirname(fromFileUrl(import.meta.url)))
const DECK = Deno.args[0] ?? join(Deno.env.get('HOME'), 'Downloads/burnable_sensor_deck.html')
const OUT = Deno.args[1] ?? '/tmp/deck_extract'
const PORT = 9333
const CHROME = Deno.env.get('CHROMIUM_PATH') ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const SLIDE_W = 1280, SLIDE_H = 720

async function waitForDevtools(timeoutMs = 20000) {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
        try {
            const res = await fetch(`http://127.0.0.1:${PORT}/json/version`)
            if (res.ok) return await res.json()
        } catch { /* not up yet */ }
        await new Promise(r => setTimeout(r, 150))
    }
    throw new Error(`devtools did not come up on :${PORT}`)
}

function cdpClient(wsUrl) {
    const socket = new WebSocket(wsUrl)
    const pending = new Map()
    let nextId = 1
    const ready = new Promise((resolve, reject) => {
        socket.onopen = () => resolve()
        socket.onerror = reject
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
        send(method, params = {}, sessionId) {
            const id = nextId++
            return new Promise((resolve, reject) => {
                const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)) }, 30000)
                pending.set(id, {
                    resolve: v => { clearTimeout(timer); resolve(v) },
                    reject: e => { clearTimeout(timer); reject(e) },
                })
                socket.send(JSON.stringify({ id, method, params, sessionId }))
            })
        },
    }
}

await Deno.mkdir(OUT, { recursive: true })
const profile = await Deno.makeTempDir({ prefix: 'deckextract-' })
const chrome = new Deno.Command(CHROME, {
    args: ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
           '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--disable-gpu'],
    stdout: 'null', stderr: 'null',
}).spawn()

try {
    const version = await waitForDevtools()
    const client = cdpClient(version.webSocketDebuggerUrl)
    await client.ready
    const { targetId } = await client.send('Target.createTarget', { url: 'about:blank' })
    const { sessionId } = await client.send('Target.attachToTarget', { targetId, flatten: true })
    const send = (m, p) => client.send(m, p, sessionId)

    await send('Page.enable')
    await send('Emulation.setDeviceMetricsOverride', { width: SLIDE_W, height: SLIDE_H, deviceScaleFactor: 2, mobile: false })
    await send('Page.navigate', { url: `file://${DECK}` })
    await new Promise(r => setTimeout(r, 4000))   // let Plotly finish

    // Ask the page to describe itself. Text nodes come back with their box and
    // the styling we need; anything visual is tagged for a screenshot instead.
    const { result } = await send('Runtime.evaluate', {
        returnByValue: true,
        expression: `(() => {
            const TEXT = 'h1,h2,h3,h4,p,li,td,th,.kicker,.stat-label,.stat-value'
            const VISUAL = '.chart-box > div[id], svg, img'
            // The card and panel boxes are pure CSS, so they disappear unless we
            // emit them as real shapes behind the text.
            const BOX = '.card,.chart-box,.stat,.figbox,.releaser'
            const out = []
            document.querySelectorAll('.slide').forEach((slide, index) => {
                const base = slide.getBoundingClientRect()
                const items = []
                slide.querySelectorAll(BOX).forEach(el => {
                    const r = el.getBoundingClientRect()
                    if (r.width < 8 || r.height < 8) return
                    const cs = getComputedStyle(el)
                    const invisible = (cs.backgroundColor === 'rgba(0, 0, 0, 0)' || cs.backgroundColor === 'transparent')
                        && (parseFloat(cs.borderTopWidth) || 0) < 0.5
                        && (parseFloat(cs.borderLeftWidth) || 0) < 0.5
                    if (invisible) return
                    items.push({ kind: 'box',
                        x: r.left - base.left, y: r.top - base.top, w: r.width, h: r.height,
                        fill: cs.backgroundColor, line: cs.borderTopColor,
                        lineWidth: parseFloat(cs.borderTopWidth) || 0,
                        accent: parseFloat(cs.borderTopWidth) > 2 ? cs.borderTopColor : null,
                        radius: parseFloat(cs.borderTopLeftRadius) || 0 })
                })
                slide.querySelectorAll(VISUAL).forEach((el, n) => {
                    const r = el.getBoundingClientRect()
                    if (r.width < 8 || r.height < 8) return
                    el.dataset.grab = index + '_' + n
                    items.push({ kind: 'visual', id: el.dataset.grab,
                        x: r.left - base.left, y: r.top - base.top, w: r.width, h: r.height })
                })
                slide.querySelectorAll(TEXT).forEach(el => {
                    if (el.closest('svg')) return
                    if (el.querySelector(TEXT)) return          // keep leaves only
                    const text = el.innerText.trim()
                    if (!text) return
                    const r = el.getBoundingClientRect()
                    const cs = getComputedStyle(el)
                    // Walk the children so <strong> and <em> keep their own
                    // weight and colour instead of being flattened into one run.
                    const runs = []
                    const walk = (node, style) => {
                        if (node.nodeType === 3) {
                            if (node.textContent) runs.push({ text: node.textContent, ...style })
                            return
                        }
                        if (node.nodeType !== 1) return
                        const s2 = getComputedStyle(node)
                        const inner = {
                            bold: (parseInt(s2.fontWeight, 10) || 400) >= 600,
                            italic: s2.fontStyle === 'italic',
                            color: s2.color,
                            size: parseFloat(s2.fontSize) || style.size,
                            mono: /mono|Menlo|Consolas/i.test(s2.fontFamily),
                        }
                        node.childNodes.forEach(c => walk(c, inner))
                    }
                    walk(el, {
                        bold: (parseInt(cs.fontWeight, 10) || 400) >= 600,
                        italic: cs.fontStyle === 'italic',
                        color: cs.color, size: parseFloat(cs.fontSize),
                        mono: /mono|Menlo|Consolas/i.test(cs.fontFamily),
                    })
                    items.push({ kind: 'text', text, runs,
                        x: r.left - base.left, y: r.top - base.top, w: r.width, h: r.height,
                        size: parseFloat(cs.fontSize), weight: parseInt(cs.fontWeight, 10) || 400,
                        italic: cs.fontStyle === 'italic', color: cs.color,
                        align: cs.textAlign, tag: el.tagName.toLowerCase(),
                        cls: el.className && el.className.baseVal === undefined ? el.className : '' })
                })
                out.push({ index, height: base.height, items })
            })
            return out
        })()`,
    })
    const slides = result.value

    // Screenshot every visual element at its own box.
    let grabbed = 0
    for (const slide of slides) {
        for (const item of slide.items) {
            if (item.kind !== 'visual') continue
            const { result: box } = await send('Runtime.evaluate', {
                returnByValue: true,
                expression: `(() => {
                    const el = document.querySelector('[data-grab="${item.id}"]')
                    el.scrollIntoView({block:'center'})
                    const r = el.getBoundingClientRect()
                    return { x: r.left + scrollX, y: r.top + scrollY, width: r.width, height: r.height }
                })()`,
            })
            const shot = await send('Page.captureScreenshot', {
                format: 'png',
                clip: { ...box.value, scale: 2 },
                captureBeyondViewport: false,
            })
            const file = join(OUT, `${item.id}.png`)
            await Deno.writeFile(file, Uint8Array.from(atob(shot.data), c => c.charCodeAt(0)))
            item.file = file
            grabbed++
        }
    }

    await Deno.writeTextFile(join(OUT, 'manifest.json'),
        JSON.stringify({ slideWidth: SLIDE_W, slideHeight: SLIDE_H, slides }, null, 1))
    console.log(`${slides.length} slides, ${grabbed} images -> ${OUT}`)
    client.close()
} finally {
    chrome.kill()
    await chrome.status
    await Deno.remove(profile, { recursive: true }).catch(() => {})
}
