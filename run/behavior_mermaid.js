#!/usr/bin/env -S deno run -A

// Behavior diagrams as state machines, in Mermaid.
//
// The earlier schema-theory drawing kept producing unlabelled edges: readers
// could not tell what decided one branch over another. A state machine forces
// every transition to carry its condition, which is the thing that was missing.
// The states are the modes the robot is actually in; the labels are the exact
// tests in the agent source.

import { join } from 'https://deno.land/std@0.224.0/path/mod.ts'

const FIG_DIR = join(new URL('..', import.meta.url).pathname, 'docs', 'figures')

const FIGURES = [
    {
        file: 'fig_state_alg1',
        title: 'Route-only baseline',
        figNo: '3a',
        caption: 'Route-only baseline. The agent does not take the gas reading as an input at all, so nothing it does can depend on the plume. A run’s closest approach is decided entirely by where the planned route happens to go.',
        chart: `flowchart LR
    classDef st fill:#fff,stroke:#000,stroke-width:1.6px,color:#000
    classDef q fill:#fff,stroke:#000,stroke-width:1px,color:#000
    classDef dot fill:#000,stroke:#000
    S(( )):::dot --> RF["Route following<br>drive to the next waypoint"]:::st
    RF --> Q{"waypoints<br>left?"}:::q
    Q -->|yes| RF
    Q -.->|no| DONE["Route complete"]:::st
    linkStyle 3 stroke:#000,stroke-dasharray: 5 4`,
    },
    {
        file: 'fig_state_alg2',
        title: 'Gradient follower',
        figNo: '3b',
        caption: 'Gradient follower. The heading is fitted once, on entry, and never revised: with an increasing-only sensor the estimated slope can never turn negative, so no later reading can contradict the direction the robot committed to. Only the timer ends the climb. Its entry test is the same as the naive lobster\'s.',
        chart: `flowchart LR
    classDef st fill:#fff,stroke:#000,stroke-width:1.6px,color:#000
    classDef q fill:#fff,stroke:#000,stroke-width:1px,color:#000
    classDef dot fill:#000,stroke:#000
    S(( )):::dot --> RF["Route following"]:::st
    RF -->|"0.12 ppm, and 20%<br>above the last chase"| CL["Climbing<br>drive 30 m, heading fixed"]:::st
    CL --> Q{"20 s of<br>climbing?"}:::q
    Q -->|no| CL
    Q -.->|yes| RF
    linkStyle 4 stroke:#000,stroke-dasharray: 5 4`,
    },
    {
        file: 'fig_state_alg3',
        title: 'Naive lobster',
        figNo: '3c',
        caption: 'Naive lobster. It does react to losing the scent: when the ratcheted reading stops moving it turns 45° one way or the other and carries on. What it never does is remember where the reading was highest, so a wrong turn cannot be undone. Only the timer ends the chase.',
        chart: `flowchart LR
    classDef st fill:#fff,stroke:#000,stroke-width:1.6px,color:#000
    classDef q fill:#fff,stroke:#000,stroke-width:1px,color:#000
    classDef dot fill:#000,stroke:#000
    S(( )):::dot --> RF["Route following"]:::st
    RF -->|"0.12 ppm, and 20%<br>above the last chase"| DS["Chasing<br>drive 15 m at a time"]:::st
    DS --> Q1{"reading<br>moved?"}:::q
    Q1 -->|yes| DS
    Q1 -->|no| RT["Turn 45°<br>left or right"]:::st
    RT -->|"drive on"| DS
    RT -.->|"30 s of chasing"| RF
    linkStyle 6 stroke:#000,stroke-dasharray: 5 4`,
    },
    {
        file: 'fig_state_alg4',
        title: 'Smart lobster',
        figNo: '3d',
        caption: 'Smart lobster. Losing the scent is a state here rather than a timer. Sweeping sideways and, failing that, returning to the last position that set a record is what supplies the "getting colder" signal a burnable sensor cannot report. Its entry test differs from the other two: 0.10 ppm and still rising, against 0.12 ppm and 20% above the last chase. The productivity test also applies while surging, not only during recovery.',
        chart: `flowchart LR
    classDef st fill:#fff,stroke:#000,stroke-width:1.6px,color:#000
    classDef q fill:#fff,stroke:#000,stroke-width:1px,color:#000
    classDef dot fill:#000,stroke:#000
    S(( )):::dot --> RF["Route following"]:::st
    RF -->|"0.10 ppm<br>and rising"| SU["Surging<br>drive 30 m at a time"]:::st
    SU --> Q1{"new record<br>reading?"}:::q
    Q1 -->|yes| SU
    Q1 -->|no| SW["Sweeping sideways<br>narrowing 1° each time"]:::st
    SW --> Q2{"10 sweeps,<br>no record?"}:::q
    Q2 -->|no| SW
    Q2 -->|yes| RE["Returning to the<br>stored position"]:::st
    RE -->|"resume from there"| SU
    SW -.->|"15 sweeps, or the record rises<br>slower than 0.03 per second"| RF
    linkStyle 9 stroke:#000,stroke-dasharray: 5 4`,
    },
]

const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

for (const f of FIGURES) {
    const html = `<link rel="stylesheet" href="style.css">
<title>${esc(f.title)}</title>
<script src="https://cdnjs.cloudflare.com/ajax/libs/mermaid/10.9.1/mermaid.min.js"></script>
<div class="figure">
  <pre class="mermaid">${esc(f.chart)}</pre>
  <div class="caption"><b>Fig. ${f.figNo}.</b> ${f.caption}</div>
</div>
<script>
// Styled after the figures in Murphy, "Introduction to AI Robotics": black on
// white, serif throughout, hairline rules, no fills. Nothing decorative.
mermaid.initialize({
  startOnLoad: true,
  securityLevel: 'loose',
  theme: 'base',
  fontFamily: '"Times New Roman", Times, serif',
  flowchart: { curve: 'step', nodeSpacing: 58, rankSpacing: 96, useMaxWidth: false, padding: 14 },
  themeVariables: {
    primaryColor: '#ffffff',
    primaryTextColor: '#000000',
    primaryBorderColor: '#000000',
    lineColor: '#000000',
    noteBkgColor: '#ffffff',
    noteTextColor: '#000000',
    noteBorderColor: '#000000',
    fontSize: '16px',
    labelBackgroundColor: '#ffffff',
    compositeBackground: '#ffffff',
    compositeBorder: '#000000',
    altBackground: '#ffffff',
  },
})
<\/script>
`
    await Deno.writeTextFile(join(FIG_DIR, `${f.file}.html`), html)
    console.log(`${f.file}.html`)
}
