# Simulator section — facts to write from

Murphy's note: the paper needs a lab-report-style description of the simulator — language, OS, assumptions, plume model, sensor model, route model, and whether the code is open source. This file is the raw material for that section, not the section itself.

## 🖥️ What it is and what it runs on

| | |
|---|---|
| Language | JavaScript (ES2022 modules). No build step, no transpiler, no bundler. |
| Size | ~14,300 lines across `main/`, `main.js`, and `run/`. |
| Headless evaluation runtime | Deno 2.5.0 (V8 14.0), invoked as `deno run -A run/evaluate.js`. |
| Interactive runtime | Any modern browser; `./run/serve` is a static file server. |
| OS used for the reported runs | macOS on Apple silicon (arm64); the current checkout is verified on macOS 26.3. |
| Portability | No native extensions and no OS-specific calls, so Linux and Windows work unchanged. Nothing in the results depends on the host. |
| Third-party dependencies | Deno standard library only (`path`, `yaml`, `streams`, `cli`). Plotly is loaded from a CDN for the report charts and plays no part in the simulation. |
| Robotics middleware | None. No ROS, no Gazebo, no Webots, no physics engine. |
| Provenance | Written from scratch for this work. It is not an extension of, or a wrapper around, an existing simulator. |

## 📦 Availability

- Repository: `github.com/jeff-hykin/gas_simulator` — currently **public**.
- ⚠️ **There is no LICENSE file.** A public repository with no license is "all rights reserved" by default, so as it stands nobody can legally reuse it. If the paper says the code is open source or available for others to build on, a license has to be added first. MIT or BSD-3 is the usual choice for this kind of release.
- The evaluation records the git hash of the working tree into its output, so any reported number can be traced to an exact revision.

## 🌫️ Plume model

Concentration at a point is a **static isotropic Gaussian field** centred on the source:

```
ppm(p) = peak · exp( −d² / (2 · radius²) )
d      = hypot( (pₓ − sₓ) / xSkew ,  p_y − s_y )
```

Reported configuration: single source, `peak = 1`, `radius = 200` map units, `xSkew = 1`.

Details that matter for the write-up:

- With multiple sources the field takes the **maximum** over sources, not the sum. (The repo's own `CLAUDE.md` says "summed" — that is wrong and should be corrected.)
- `xSkew` stretches the field along x to fake a downwind elongation. It is 1 in every reported run, so the field is circular.
- An `inverse_square` falloff is implemented as an alternative and was **not** used.
- The field clears the 0.12 ppm detection threshold out to 412 map units, and 0.10 ppm out to 429.

⚠️ **This is the assumption most likely to be challenged in review.** It is a concentration field, not a transported plume: there is no wind, no advection, no turbulence, and no intermittency. Real gas plumes are patchy and time-varying, and the intermittency is precisely what biological chemotaxis strategies evolved against. The honest framing is that this isolates the search-policy question from the plume-estimation question, and that a wind-driven filament model is the obvious next step.

## 📡 Sensor model

| property | reported setting |
|---|---|
| Reading | Point sample of the field at the robot centre. |
| Rate | Every decision tick, 20 Hz (`gasSampleInterval = 0`). |
| Noise | Additive zero-mean Gaussian via Box–Muller, clamped at zero. **σ = 0 in the headline runs**; noise is swept separately. |
| Directionality | None. A single scalar; the robot cannot sense a direction, only a magnitude at its own position. |
| Dynamics | None. No response time, no saturation, no drift, no cross-sensitivity. |

**The important one:** the headline sensor is **increasing-only**. Agents consume a running maximum of every reading taken so far, so the value they see can never go down. A robot that walks away from the source observes no decrease. This is why the "gradient follower" cannot actually estimate a gradient, and why the only usable evidence is *that* the reading rose, not *where* it rose fastest. A two-way (reversible) sensor is implemented behind a flag and is the easier case.

## 🗺️ Route model

- Each map carries one hand-authored polyline of waypoints, stored in the map YAML. It is **fixed across every run on that map** and is not generated, optimised, or adapted to the source position.
- Three maps: `pipeline_break.yaml` (15 waypoints, 31 obstacles, synthetic), `chemical_plant.yaml` (8 waypoints, 16 obstacles, traced from a plant photo), `train_real.yaml` (9 waypoints, 37 obstacles, traced from a derailment photo).
- The route stands in for a routine inspection patrol: the premise is that the robot is already going somewhere for another reason, and gas seeking is opportunistic on top of it.
- Sequencing is Algorithm 1. A waypoint is counted as reached inside 10 map units, and is abandoned if the robot fails to close on it faster than 10 units/second after a 0.5 s grace period and at least 40 ticks.
- Median distance from the fixed route to the source is 137 map units (IQR 58–246, range 0–575), so the route is often nowhere near the leak. That spread is what makes the comparison meaningful.

## 🤖 Robot and motion model

| property | value |
|---|---|
| Footprint | Rectangle, 16 x 10 map units. |
| Kinematics | Kinematic point with heading. No mass, no acceleration, no slip, no wheel model. |
| Command | `(v, ω)` applied once per tick; `v` is a **step length per tick**, not a velocity. |
| Step | 3 map units per tick. |
| Turn cap | 0.5 rad per tick at the planner, hard-capped at π by the simulator. |
| Obstacles | Rotated rectangles. Collision is resolved by `moveWithAvoidance`, which retries the commanded heading and then ±5° increments out to ±90°. |
| Localization | **Perfect.** The robot knows its own pose exactly — no odometry drift, no SLAM, no estimation error. |
| Obstacle knowledge | The motion layer queries true obstacle geometry, so avoidance is not perception-limited. |
| Decision loop | Fixed 20 Hz (`decisionRate = 0.05 s`), 2,000 simulated seconds per run. |

## 🎲 Determinism and experimental design

- 5,000 scenarios drawn once from a seeded generator (`seed = 42`), then replayed for **all four agents**. Every agent sees the identical set, so the comparison is paired rather than independently sampled.
- Each scenario fixes the map, the source position, the start heading, and a per-run agent seed. `Math.random` is swapped for that seeded stream for the duration of the run and restored afterwards, so stochastic agents are reproducible.
- What varies between runs on a given map: **source position and initial heading only**. The start position is a fixed marker on each map.
- Source position is drawn uniformly over the map bounding box and rejected if it lands inside an obstacle or within 100 units of the start. See the leak-location figure.
- Zero runs crashed across all 20,000 agent-runs.

## ⚠️ Assumptions to state plainly in the paper

1. Static, wind-free, isotropic Gaussian concentration field — no advection, turbulence, or intermittency.
2. Perfect self-localization and perfect obstacle geometry; nothing here is perception-limited.
3. Kinematic motion with no dynamics, no slip, and instantaneous command response.
4. Two dimensions; no terrain, no elevation, no stairs.
5. A single source per run.
6. The sensor is noiseless in the headline result; noise is a separate sweep rather than a baseline condition.
7. Distances are in abstract map units. See the units note in `paper_numbers.md` — the deck's "metres and seconds" labelling is not self-consistent and needs one decision before the paper quotes physical units.
