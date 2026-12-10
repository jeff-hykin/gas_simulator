# Gas Simulator

2D gas simulator for testing robot exploration strategies, running in the browser. A robot navigates a map, follows routes, and detects/chases gas plumes.

## Architecture

See `README.md` for the layout. `sim/` is the simulator, `agents/` the four paper agents, `benchmark/` the headless evaluator and its maps, `results/` its output, `run/` the scripts, `docs/` reporting material. Older code (other agents, old sweeps, deck generators) is on the `archive` branch.

| File | Role |
|---|---|
| `sim/main.js` + `sim/index.html` | Browser UI. Sets up canvas, map, simulator, wires agents via pub/sub. |
| `sim/simulator.js` | Core engine: robot physics, gas sensing (Gaussian plumes), clock/tick loop. |
| `sim/canvas.js` | Generic 2D pan/zoom canvas rendering. |
| `sim/map.js` | Map data & UI (obstacles, gas nodes, routes, markers). Map YAML lives in `benchmark/maps/`. |
| `sim/pubsub.js` | Reactive pub/sub bus. `connectNeoAgent(pubsub, agent, getTime)` wires agents. |
| `sim/local_planner.js` | Movement controller shared by every agent. |
| `benchmark/evaluate.js` | Headless evaluation (the benchmark). `./run/benchmark` runs the default. |

## Simulator Lifecycle

1. **Init** — `createCanvasSystem()`, `createMapSystem()`, `createSimulator()` in `main.js`.
2. **Play** — User clicks Play; calls `sim.startAgentLoop(pubsub, config)`.
3. **Each tick** (via `requestAnimationFrame`):
   - Simulator publishes `odom` (x, y, heading), `gas_reading` (PPM), `time` on pub/sub.
   - Agents react: subscribe to channels, compute, publish outputs.
   - Simulator receives `movement` commands, updates robot with obstacle avoidance.
   - Canvas re-renders.
4. Gas sensing: `ppm = peak * exp(-d^2 / 2r^2)`, taking the **max** over all gas nodes (`maxGasAt`), optional Gaussian noise.

## Pub/Sub Channels

| Channel | Producer | Consumer | Data |
|---|---|---|---|
| `odom` | Simulator | local_planner, agents | `{x, y, heading}` |
| `position` | Bridge (odom→position) | gas/route agents | `{x, y, heading}` |
| `time` | Simulator | agents | `{virtualTime}` |
| `gas_reading` | Simulator | gas agents | PPM float |
| `targetWaypoint` | gas/route agents | local_planner | `{x, y}` |
| `movement` | local_planner | Simulator | `{linearVelocity, angularVelocity}` |
| `waypointReached` | local_planner | route/gas agents | `{waypoint}` |
| `routeUpdate` | UI/map | route/gas agents | route data |
| `logJson` | any agent | UI | arbitrary JSON |
| `visualizePoints`/`visualizeLines` | gas agents | UI | drawing data |

## Neo Agent Interface (`agents/`)

All neo agents follow this pattern:
```javascript
{
  initialArg: { updated: {}, state: {}, outputs: {} },
  info: { inputs: [...], outputs: [...] },
  update(getTime, { state, updated }) {
    // Pure function → returns { state, outputs }
  }
}
```

Connected via `connectNeoAgent(pubsub, agent, getTime)` in `pubsub.js`.

## Neo Agents

### `simple_route_agent.js` — Waypoint follower
- Follows a sequence of waypoints from a route.
- Skips waypoints if forward progress < `minProgress` (10 units/sec) after `gracePeriod` (0.5s).
- Inputs: `position`, `routeUpdate`, `waypointReached`. Outputs: `targetWaypoint`.

### `local_planner.js` — Movement controller
- Converts `targetWaypoint` → `movement` commands.
- **Greedy mode**: steer toward target (`angularGain=0.5`, `maxAngularVelocity=0.5`).
- **Stuck detection**: tracks last 10 odom samples; if progress < 0.1 units over 3s, switches to random walk.
- **Random mode**: picks random heading, moves up to 45 units or 2s, then back to greedy.
- Publishes `waypointReached` when distance < 0.1 units.

## Config (from sim/main.js)

```javascript
agentConfig = {
  decisionRate: 0.05,      // seconds between decisions
  samplingRate: 80,         // ticks between gas samples
  gasNoiseStdDev: 0,        // noise on gas readings
  maxMoveSpeed: 200,        // max linear velocity
}
```

## Dev Server

`./run/sim` starts a deno file server (default port 8765); open `/sim/`.

## Notes

- `proofshot-artifacts/` is gitignored.
- For proofshot verification, use `AGENT_BROWSER_EXECUTABLE_PATH="/Applications/Chromium.app/Contents/MacOS/Chromium"` and run proofshot via `deno run -A --config /Users/jeffhykin/.deno/bin/.proofshot/deno.json 'npm:proofshot'` (the plain `proofshot` command lacks `--allow-env`).
