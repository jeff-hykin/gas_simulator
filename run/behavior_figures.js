#!/usr/bin/env -S deno run -A

// Schema-theory behavior diagrams, one per algorithm, drawn in the notation of
// Murphy, "Introduction to AI Robotics", Figure 3.11: a releaser at the top,
// the motor and perceptual schemas it activates, and a shaded behavior box
// holding the instantiated schemas, with the percept flowing into the motor
// side and an action coming out the bottom.
//
// SVG inside HTML so the geometry is exact but every colour, weight and font
// still comes from figures/style.css and can be restyled without regenerating.

import { join } from 'https://deno.land/std@0.224.0/path/mod.ts'

const FIG_DIR = join(new URL('..', import.meta.url).pathname, 'figures')

const W = 760
const BOX = { w: 210, h: 52 }
const SI = { w: 168, h: 46 }

const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

// Two-line text centred in a box.
const label = (x, y, lines, cls = 'bx-text') => lines
    .map((t, i) => `<text class="${cls}" x="${x}" y="${y + i * 15 - (lines.length - 1) * 7.5}">${esc(t)}</text>`)
    .join('')

const box = (x, y, w, h, lines, cls = '') =>
    `<rect class="bx ${cls}" x="${x}" y="${y}" width="${w}" height="${h}"/>` +
    label(x + w / 2, y + h / 2 + 4, lines)

const arrow = (x1, y1, x2, y2, cls = '') =>
    `<line class="ar ${cls}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" marker-end="url(#head)"/>`

const note = (x, y, lines, anchor = 'middle') => lines
    .map((t, i) => `<text class="nt" text-anchor="${anchor}" x="${x}" y="${y + i * 13}">${esc(t)}</text>`)
    .join('')

// One diagram. `behaviors` is 1 or 2 columns of {siMotor, siPercept, action}.
function diagram({ stimulus, releaser, motorSchema, perceptualSchema, behaviors, coordination, height }) {
    const cx = W / 2
    const parts = []

    // The releaser is drawn as its own labelled box. Loose text under a bare
    // "activation condition" heading read as decoration rather than a gate.
    parts.push(note(cx, 16, [stimulus], 'middle'))
    parts.push(`<line class="ar plain" x1="${cx}" y1="22" x2="${cx}" y2="30"/>`)
    const relH = 22 + releaser.length * 15
    const relW = 470
    parts.push(`<rect class="releaser" x="${cx - relW / 2}" y="30" width="${relW}" height="${relH}" rx="5"/>`)
    parts.push(`<text class="rel-tag" text-anchor="middle" x="${cx}" y="46">RELEASER &mdash; when this behavior switches on</text>`)
    releaser.forEach((line, i) => {
        parts.push(`<text class="rel-text" text-anchor="middle" x="${cx}" y="${64 + i * 15}">${esc(line)}</text>`)
    })

    // the two schema boxes
    const sy = 30 + relH + 52
    const releaserBottom = 30 + relH + 4
    const mx = cx - BOX.w - 26
    const px = cx + 26
    parts.push(box(mx, sy, BOX.w, BOX.h, motorSchema))
    parts.push(box(px, sy, BOX.w, BOX.h, perceptualSchema))
    // One stem down to a bar spanning both boxes, then a short arrow into each:
    // standard AND-fork, so neither branch reads as an alternative to the other.
    const forkY = releaserBottom + 16
    parts.push(`<line class="ar plain" x1="${cx}" y1="${releaserBottom}" x2="${cx}" y2="${forkY}"/>`)
    parts.push(`<line class="ar plain" x1="${mx + BOX.w / 2}" y1="${forkY}" x2="${px + BOX.w / 2}" y2="${forkY}"/>`)
    parts.push(arrow(mx + BOX.w / 2, forkY, mx + BOX.w / 2, sy - 5))
    parts.push(arrow(px + BOX.w / 2, forkY, px + BOX.w / 2, sy - 5))
    parts.push(note(cx, forkY - 8, ['both, together']))

    // behavior panels
    const by = sy + BOX.h + (behaviors.length > 1 ? 108 : 60)
    const panelW = behaviors.length === 1 ? 470 : 356
    const gap = behaviors.length === 1 ? 0 : 24
    const totalW = panelW * behaviors.length + gap * (behaviors.length - 1)
    let bx = cx - totalW / 2

    behaviors.forEach((b, i) => {
        const panelH = SI.h + 44
        // The two instantiations plus the percept arrow have to fit the panel;
        // with two behaviors a fixed SI width overlapped them and reversed the
        // arrow, so the width is derived from the panel instead.
        const pad = 14
        const arrowGap = 40
        const siW = Math.min(SI.w, (panelW - pad * 2 - arrowGap) / 2)
        parts.push(`<rect class="panel" x="${bx}" y="${by}" width="${panelW}" height="${panelH}"/>`)
        parts.push(`<text class="panel-tag" x="${bx + 10}" y="${by + 16}">behavior</text>`)
        const siy = by + 26
        const smx = bx + pad
        const spx = bx + panelW - siW - pad
        parts.push(box(smx, siy, siW, SI.h, b.siMotor, 'si'))
        parts.push(box(spx, siy, siW, SI.h, b.siPercept, 'si'))
        // percept flows INTO the motor side, as in Murphy's figure
        parts.push(arrow(spx - 5, siy + SI.h / 2, smx + siW + 7, siy + SI.h / 2, 'thick'))
        parts.push(note((spx + smx + siW) / 2, siy - 4, ['percept, gain']))

        // With one behavior the schemas instantiate straight into it, crossed
        // like Murphy's figure. With more than one, which behavior runs is a
        // real decision, so the arrows leave a single junction and each one
        // carries its condition ON the edge.
        if (behaviors.length === 1) {
            parts.push(arrow(mx + BOX.w / 2, sy + BOX.h + 4, smx + siW / 2, by - 6))
            parts.push(arrow(px + BOX.w / 2, sy + BOX.h + 4, spx + siW / 2, by - 6))
        }

        // action out of the bottom
        const ay = by + panelH + 10
        // The action caption is wider than the box it hangs under, so keep it
        // inside the viewBox rather than letting it clip at the edge.
        const stem = smx + siW / 2
        const textX = Math.max(150, Math.min(W - 150, stem))
        parts.push(`<line class="ar thick" x1="${stem}" y1="${by + panelH}" x2="${stem}" y2="${ay + 6}" marker-end="url(#headthick)"/>`)
        parts.push(note(textX, ay + 26, ['action, intensity']))
        parts.push(note(textX, ay + 42, b.action))
        bx += panelW + gap
    })

    const contentBottom = by + SI.h + 44 + 10 + 42 + 18
    let bottom = contentBottom
    // The decision point, drawn once, with one labelled edge per behavior.
    if (behaviors.length > 1) {
        const jy = sy + BOX.h + 34
        parts.push(arrow(mx + BOX.w / 2, sy + BOX.h + 4, cx - 6, jy - 4))
        parts.push(arrow(px + BOX.w / 2, sy + BOX.h + 4, cx + 6, jy - 4))
        parts.push(`<circle class="junction" cx="${cx}" cy="${jy}" r="5"/>`)
        let jbx = cx - (panelW * behaviors.length + gap * (behaviors.length - 1)) / 2
        behaviors.forEach((b) => {
            const target = jbx + panelW / 2
            parts.push(arrow(cx, jy + 5, target, by - 6))
            if (b.when) {
                const midX = (cx + target) / 2
                const midY = (jy + 5 + by - 6) / 2
                parts.push(`<text class="edge-label" text-anchor="middle" x="${midX}" y="${midY - 6}">${esc(b.when)}</text>`)
            }
            jbx += panelW + gap
        })
    }

    if (coordination) {
        parts.push(note(cx, contentBottom + 10, coordination))
        bottom = contentBottom + 10 + (coordination.length - 1) * 13 + 12
    }
    return { svg: parts.join('\n    '), height: Math.round(bottom) }
}

function page(title, figNo, caption, body, height) {
    return `<link rel="stylesheet" href="style.css">
<title>${esc(title)}</title>
<div class="figure">
  <svg class="behavior" viewBox="0 0 ${W} ${height}" width="${W}" height="${height}">
    <defs>
      <marker id="head" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
        <path d="M 0 0 L 10 5 L 0 10 z"/>
      </marker>
      <marker id="headthick" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
        <path d="M 0 0 L 10 5 L 0 10 z"/>
      </marker>
    </defs>
    ${body}
  </svg>
  <div class="caption"><b>Fig. ${figNo}.</b> ${caption}</div>
</div>
`
}

const FIGURES = [
    {
        file: 'fig_behavior_alg1',
        title: 'Behavior diagram — route-only baseline',
        figNo: '3a',
        height: 400,
        caption: 'Route-only baseline. The gas sensor is read and logged but has no entry test, so it activates nothing: the only behavior is route following, and a run’s closest approach is explained entirely by where the planned route goes.',
        spec: {
            stimulus: 'the assigned patrol route',
            releaser: ['Always on, until the route is finished.', 'The gas reading is logged but tested against nothing.'],
            motorSchema: ['motor schema', 'move-to-waypoint'],
            perceptualSchema: ['perceptual schema', 'locate-next-waypoint'],
            behaviors: [{
                siMotor: ['motor SI', 'move-to(wᵢ)'],
                siPercept: ['perceptual SI', 'locate(wᵢ)'],
                action: ['drive toward wᵢ at the speed cap'],
            }],
            coordination: ['The gas reading is recorded but never gates anything.'],
        },
    },
    {
        file: 'fig_behavior_alg2',
        title: 'Behavior diagram — gradient follower',
        figNo: '3b',
        height: 470,
        caption: 'Gradient follower. The releaser is a concentration above 0.12 ppm. The perceptual schema fits a plane through the recent readings once, and the heading it produces is latched: under an increasing-only sensor the estimated slope can never turn negative, so nothing ever revises it.',
        spec: {
            stimulus: 'the ratcheted gas reading, g — the highest concentration seen so far',
            releaser: ['The reading passes 0.12 ppm.', 'g ≥ 0.12 ppm'],
            motorSchema: ['motor schema', 'drive-latched-heading'],
            perceptualSchema: ['perceptual schema', 'estimate-gradient'],
            behaviors: [{
                siMotor: ['motor SI', 'drive(φ̂)'],
                siPercept: ['perceptual SI', 'plane-fit(g₁…gₙ)'],
                action: ['30 m legs along φ̂, never revised'],
            }],
            coordination: ['Competing with route following: gas-follow suppresses it until a 400-tick budget expires.'],
        },
    },
    {
        file: 'fig_behavior_alg3',
        title: 'Behavior diagram — naive lobster',
        figNo: '3c',
        height: 470,
        caption: 'Naive lobster. The releaser is a reading above 0.12 ppm that also beats the last trigger by 20%. The perceptual schema reports only that the reading rose; the motor schema redraws its heading at random within ±45° after every leg, so the percept sets when to chase but never where.',
        spec: {
            stimulus: 'the ratcheted gas reading, g — the highest concentration seen so far',
            releaser: ['The reading passes 0.12 ppm AND beats the reading that', 'started the previous chase by 20%.'],
            motorSchema: ['motor schema', 'leg-and-random-turn'],
            perceptualSchema: ['perceptual schema', 'detect-rise'],
            behaviors: [{
                siMotor: ['motor SI', 'leg(15 m), turn ±45°'],
                siPercept: ['perceptual SI', 'rise(g)'],
                action: ['15 m legs, heading redrawn each leg'],
            }],
            coordination: ['Exits on a fixed 600-tick timer, with no memory of where the reading last improved.'],
        },
    },
    {
        file: 'fig_behavior_alg4',
        title: 'Behavior diagram — smart lobster',
        figNo: '3d',
        height: 500,
        caption: 'Smart lobster. Two behaviors share one releaser. Surge runs while the reading climbs, narrowing its turn; when it stops climbing the same percept activates recover, which casts and then drives back to lostScentPos — a pose the agent stored itself. Supplying that “getting colder” signal internally is the one addition that separates this from the naive lobster.',
        spec: {
            stimulus: 'the ratcheted gas reading, g — the highest concentration seen so far',
            releaser: ['The reading is above 0.10 ppm AND has risen since', 'the previous sample by more than 0.005 ppm.'],
            motorSchema: ['motor schema', 'surge / cast / return'],
            perceptualSchema: ['perceptual schema', 'detect-rise, mark-best'],
            behaviors: [
                {
                    when: 'while the reading is still rising',
                    siMotor: ['motor SI', 'surge, turn ±5°'],
                    siPercept: ['perceptual SI', 'rise(g)'],
                    action: ['30 m legs, turn relaxes 1° per bad leg'],
                },
                {
                    when: 'once it stops rising',
                    siMotor: ['motor SI', 'cast ±30°, goto m'],
                    siPercept: ['perceptual SI', 'lostScentPos m'],
                    action: ['after 10 casts, drive back to m'],
                },
            ],
            coordination: ['Exits on measured productivity — peak gained per second below 0.03 — rather than on a clock.'],
        },
    },
]

for (const f of FIGURES) {
    const { svg, height } = diagram(f.spec)
    await Deno.writeTextFile(join(FIG_DIR, `${f.file}.html`), page(f.title, f.figNo, f.caption, svg, height))
    console.log(`${f.file}.html`)
}
