# Agents

All four follow the map's survey route and differ only in what they do once they smell gas.
Each folder has the agent and an `explanation.png` flowchart of how it works.

| folder | paper name | what it adds |
|---|---|---|
| `1_route_baseline/` | Route baseline (Alg 1) | Nothing. Ignores the gas and just drives the route. |
| `2_gradient_follower/` | Gradient follower (Alg 2) | Fits a gas slope once, drives up it on a timer. |
| `3_naive_lobster/` | Naive lobster (Alg 3) | Drives while the reading rises; turns 45° at random when it stops rising, on a timer. |
| `4_smart_lobster/` | Smart lobster (Alg 4) | Sweeps sideways when the reading stops rising, then returns to the best spot. Stops when progress stalls. |

`simple_route_agent.js` is the shared route follower they all use.
The naive lobster's file is still `dumb_lobster_agent.js` because the results files are keyed by that name.

The flowcharts are made by `run/behavior_mermaid.js` (into `docs/figures/`). After editing an agent, update that script and copy the new PNGs here.
