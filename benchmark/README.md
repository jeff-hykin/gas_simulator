# Benchmark

`./run/benchmark` runs the default benchmark, the one behind every number in the paper:

- **Agents:** the four in `agents/` (route baseline, gradient follower, naive lobster, smart lobster).
- **Runs:** 5,000 scenarios, seed 42. Every agent gets the same 5,000 scenarios.
- **Length:** 100 s of simulated time per run, one decision every 0.05 s (2,000 ticks).
- **Maps:** `maps/train_real.yaml`, `maps/pipeline_break.yaml`, `maps/chemical_plant.yaml`. Each run picks one at random.
- **Output:** `results/metrics_5000_inbuilding.json`, plus `_curves.jsonl` with each run's per-tick trace (159 MB, gitignored).

It takes about 4 minutes. The results are deterministic: the same seed and code give the same numbers.

## One scenario

1. Pick a map.
2. The robot starts at the map's `Start` marker, facing a random direction.
3. One gas leak is placed uniformly at random inside the map's bounding box, at least 100 units from the start.
   Leaks may sit inside buildings (about 20% do). The robot can't get to those leaks, so it is scored on how close it gets to the building.
4. Gas is a static Gaussian plume: `ppm = 1 · exp(−d² / (2 · 200²))`. The sensor has no noise by default.
5. The robot follows the map's survey route; an agent decides when to leave it to chase the gas.

## What is scored

- **Closest approach** to the leak (the main result; lower is better).
- **Success**: closest approach under 50 units.
- Also: engagement (did it ever chase gas), distance travelled, route completion, and time to first come within 50 units.

`run/paper_numbers.js` turns the output into `results/paper_numbers.md`, with confidence intervals. `run/report.js` turns it into `results/report.html`, an interactive chart page (`--input results/<name>.json` for any other run).

## Other options

Later flags win, so this is a quick 20-run check that does not overwrite the paper results:

```sh
./run/benchmark --runs 20 --output quick
```

Change an agent's settings with `--set` (repeatable). Each agent lists its settings in the `defaults` object at the top of its file:

```sh
# every agent that has stepDistance gets 30; only naive lobster gets a 30° turn
./run/benchmark --output same_step --set stepDistance=30 --set dumb_lobster_agent.turnAngle=30deg
```

A value ending in `deg` is converted to radians. A misspelled setting is an error, not ignored. Each agent's full settings are saved in the output JSON under `settings`.

Any agent file works too: `deno run -A benchmark/evaluate.js my_agent.js other_agent.js --runs 100`.
Add `--record` to save every run to `results/recordings/`.
