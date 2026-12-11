Needs only [Deno](https://deno.com). Older experiments and scripts are on the `archive` branch.

```sh
curl -fsSL https://deno.land/install.sh | sh   # install Deno
```

## Run

```sh
./run/sim          # the interactive simulator, at http://localhost:8765/sim/
./run/benchmark    # the default 5,000-run benchmark -> results/
deno run -A run/paper_numbers.js   # results -> results/paper_numbers.md
deno run -A run/report.js          # results -> results/report.html (charts)
deno run -A run/paper_figures.js && deno run -A run/shoot_figures.js   # data figures -> docs/figures/png/
```


# Gas Simulator

A 2D gas-leak simulator for comparing how robots find a leak with a gas sensor that can only go up, and the four search agents from the paper.

![The simulator: a robot leaving its survey route to chase a gas plume](docs/sim_screenshot.jpg)

| dir | what |
|---|---|
| `sim/` | The simulator: physics, plume, sensor, the local planner, and the browser UI. |
| `agents/` | The four agents from the paper. Each folder has an `explanation.png` flowchart. |
| `benchmark/` | The benchmark and its maps. See `benchmark/README.md`. |
| `results/` | Benchmark output and `paper_numbers.md`. |
| `run/` | Scripts to run things. |
| `docs/` | Slides, figures, and paper material. |
