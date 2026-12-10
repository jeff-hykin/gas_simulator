# 📬 Answers to Dr. Murphy's open ICRA questions

Recovered from the code, the git history and the review sheet — **nothing here was taken from memory.**
Every parameter claim cites `file:line`; every count cites the sheet row it came from.

Covers three emails:

| Msg | Date | Subject | Questions |
|---|---|---|---|
| `1a08df28392b694c` | Thu 9/10 5:51pm ET | ICRA: partial feedback | slide 5 (lit review), slide 7 ("arrival"), slide 15 (plant map) |
| `1a090e1306357d0f` | Fri 9/11 7:30am PT | slides 10 and 11 | the three parameter questions |
| `1a0913827c94c978` | Fri 9/11 9:05am PT | Check out these diagrams | her `behaviors.pptx` |

> ⚠️ **The handoff only listed slide 5 and slides 10/11.** Her 9/10 email also asks about **slide 7** and **slide 15**; both are answered below, and the slide 15 answer is the one to read first.

---

## 🚨 Read this first: the chemical plant basemap is AI-generated

**Her instinct is right.** `maps/chemical_plant_original.png` still carries its C2PA content-credentials manifest:

```
claim_generator_info  name: ChatGPT
c2pa.actions.v2       softwareAgent: GPT-4o
                      digitalSourceType: .../trainedAlgorithmicMedia
```

`maps/chemical_plant.png` — the file the deck actually renders — is a greyscaled copy of that same 1024×1024 image. It also does not depict a chemical plant: it is a cluster of barn/warehouse roofs on dry grassland, with no tanks, stacks or pipe racks.

**Slide 15 currently says:** *"The rail derailment **and the chemical plant** are traced from overhead imagery of real incident locations."* That sentence is false for the chemical plant and it is in front of an advisor, three days from an ICRA deadline.

The other two sites are fine:

| Site | Basemap | Provenance |
|---|---|---|
| Rail derailment | `maps/train.jpeg` | ✅ Real. Google Maps capture, *"Imagery ©2026 Airbus, Maxar Technologies"*, street label **Emergency Response Dr** → TEEX Disaster City. Almost certainly the one she gave you. |
| Chemical plant | `maps/chemical_plant.png` | ❌ GPT-4o generated, then greyscaled. |
| Pipeline break | *(none)* | ✅ Already correctly described as synthetic. |

**Decision needed from you** — either swap in a real overhead image of a plant, or relabel it the way `pipeline_break` is already labelled. Relabelling is a one-sentence edit; it moves the site count from "two traced, one synthetic" to "one traced, two synthetic".

Separately: `train.jpeg` is a Google/Airbus/Maxar screenshot, so an ICRA figure using it needs an attribution line.

---

## 1️⃣ Slides 10/11 — where the parameters came from

### First, three corrections to the question as asked

She wrote: *"Does smart start at 45% and then narrow by 1% fifteen times? Why 1%?"*

- Smart's random turn is **30°** (`turnAngle = Math.PI / 6`), not 45°. 45° is the **naive** lobster's.
- The narrowing is a **different mechanism** from the random turn. It starts at **5°**, not 45°, and steps down 1° at a time — so it can narrow at most **five** times before it hits zero.
- The **15** is the random-turn budget (`maxRandomTurns`), i.e. how many random turns end the chase. It is not the number of narrowing steps.

### (a) 0.10 vs 0.12 — why two numbers?

| Agent | Constant | Where |
|---|---|---|
| Naive lobster | `gasThreshold = 0.120` | `main/agents/neo/dumb_lobster_agent.js:18` |
| Gradient follower | `gasThreshold = 0.120` | `main/agents/neo/gradient_agent.js:18` |
| Smart lobster | `minGasToEnter = 0.1` | `main/agents/neo/smart_lobster_agent.js:23` |

**They are different because they are doing different jobs.**

- Naive and gradient trigger on a **level alone**: `maxGasReading > 0.120`, plus a 20 % re-trigger margin so one plume does not re-fire repeatedly (`dumb:124–129`, `gradient:109–114`). The level is the *only* discriminator, so it has to sit high enough to not fire on the tail of the plume.
- Smart's 0.1 is a **gate on a two-part test**: `maxGasReading >= 0.1` **and** `bestGasThisLeg − prevGas > 0.005` (`smart:145–146`). The *rise* does the discriminating, so the level gate can afford to sit lower.
- 0.1 also does **double duty** in smart — it is the zero point of the productivity metric that decides when to give up: `(peakGasInFollow − minGasToEnter) / (timeSpent + 10)` (`smart:286`). Changing it changes the exit rule too, which is why it is not interchangeable with 0.12.

**In distance, the gap is small.** The plume is `peak·exp(−d²/2r²)` with `peak = 1.0`, `r = 200 m` (`run/evaluate.js:685–686`):

| Threshold | Trigger distance from source |
|---|---|
| 0.10 | **429 m** |
| 0.12 | **412 m** |

So the two thresholds differ by 17 m of trigger radius — about 4 %.

> ⚠️ **Units caveat worth pre-empting.** `peak` is 1.0 by construction, so these are **fractions of the source concentration**, not parts per million. The deck's "ppm" label is a label, not a unit. She will ask.

**Provenance:** both numbers were typed the same day, **2026-03-25** (`69ececb` for naive, `5eb3b84` for smart), and neither has been edited since. There is no paper behind either one. They were **chosen by eye and never justified** — but see the sweep table below, which gives 0.12 post-hoc support and does *not* support 0.1.

### (b) 15 m vs 30 m — why do they move different distances?

**This one has a clean, honest answer: it is not a designed contrast.**

Both agents were born on **2026-03-25 with the same `stepDistance = 30` and the same `turnAngle = Math.PI/6` (30°).** The asymmetry appeared four weeks later in commit **`1d7f8fe` (2026-04-19)**, whose own message reads:

> *fix dumb lobster jiggling, add mediocre_lobster agent*
> *— dumb_lobster: jiggle on waypointReached not every tick, shorter steps (15), wider turns (45°), faster sampling (1s)*

Before that commit the naive lobster re-drew its random turn on **every tick** rather than on each waypoint, so the waypoint logic never took effect. The three numbers — 15 m, 45°, 1 s — were changed **together, in one commit,** to make the coin-flip recovery behave like a proper random walk at a finer granularity.

So: **the naive lobster steps 15 m because its recovery is a random walk and a random walk needs short legs to be a search rather than a lunge.** The smart lobster kept the original 30 m because its recovery is directed, not random.

### (c) 45° cast vs smart's sweep — and "why 1 degree?"

**The actual smart-lobster mechanism** (`smart_lobster_agent.js:209–262`), in order:

1. A 30 m drive **improves** the reading → adopt/keep a ±5° steering bias (`steerStep`, `:29`); heading += bias.
2. A drive **does not improve** → shrink the bias 1° toward zero (`steerDecrement`, `:30`, applied `:242`).
3. Bias reaches **0** and still no improvement → random **±30°** turn (`turnAngle = π/6`, `:25`, applied `:256`), and `randomTurnCount++`.
4. At **10** consecutive random turns → drive back to the stored `lostScentPos` (`returnsAfterRandomTurns`, `:27`).
5. Past **15** → leave the chase (`maxRandomTurns`, `:28`). The productivity check exits through the same door by setting the counter past the limit (`:286–294`).

**The naive lobster** (`dumb_lobster_agent.js:152–159`): on each waypoint, *if the reading did not change*, one random ±45° turn. No stored position, so a wrong turn cannot be undone.

> 📌 Note the shape of the difference: **it is not "recovery vs no recovery".** Both lobsters detect the stall and both react. Naive does one memoryless coin flip; smart relaxes its steer, then sweeps, then returns to a remembered position. That is a stronger claim than the deck was making — see the defect note at the end.

**Why 45 vs 30, and why 1°?** — **arbitrary.** `turnAngle`, `steerStep` and `steerDecrement` were written on 2026-03-25, never changed, never justified, and had **never been in the parameter sweep**. There was no source and no experiment behind 30°, 5° or 1°. They have now been added to `run/param_sweep.js` and measured — see the table below.

Rather than leave that as a shrug, the sweep was extended to cover exactly these three (see below).

### 📊 Which constants are actually defensible

200 seeded runs per point, one-at-a-time around each shipped value. Lower closest-approach is better.
Source: `logs/sweep_dumb.json`, `logs/sweep_smart_{a,b,c}.json`, `logs/sweep_smart_steering.json`.

| Agent | Constant | Shipped | Swept (value → median closest approach) | Verdict |
|---|---|---|---|---|
| Naive lobster | `gasThreshold` | 0.12 | 0.04→61.3m, 0.12→52.8m, 0.3→65.5m | ✅ best of the three tested |
| Naive lobster | `gasFollowDuration` | 600 | 200→70.1m, 600→52.8m, 1800→46.4m | ⚠️ 1800 is better (46.4m vs 52.8m) |
| Naive lobster | `stepDistance` | 15 | 15→52.8m, 30→64.4m, 60→81.4m | ✅ best of the three tested |
| Naive lobster | `turnAngle` | 45.0° | 22.5°→67.8m, 45.0°→52.8m, 90.0°→56.5m | ✅ best of the three tested |
| Smart lobster | `minGasToEnter` | 0.1 | 0.02→40.6m, 0.1→41.9m, 0.3→49.8m | ⚠️ 0.02 is better (40.6m vs 41.9m) |
| Smart lobster | `gasIncreaseThreshold` | 0.005 | 0.001→40.1m, 0.005→41.9m, 0.02→46.0m | ⚠️ 0.001 is better (40.1m vs 41.9m) |
| Smart lobster | `stepDistance` | 30 | 15→40.6m, 30→41.9m, 60→71.1m | ⚠️ 15 is better (40.6m vs 41.9m) |
| Smart lobster | `maxRandomTurns` | 15 | 5→58.0m, 15→41.9m, 30→40.6m | ⚠️ 30 is better (40.6m vs 41.9m) |
| Smart lobster | `minProductivity` | 0.03 | 0.01→32.6m, 0.03→41.9m, 0.1→65.3m | ⚠️ 0.01 is better (32.6m vs 41.9m) |
| Smart lobster | `returnsAfterRandomTurns` | 10 | 3→33.3m, 10→41.9m, 25→53.3m | ⚠️ 3 is better (33.3m vs 41.9m) |
| Smart lobster | `turnAngle` | 30.0° | 22.5°→41.7m, 30.0°→41.9m, 45.0°→38.3m | ⚠️ 45.0° is better (38.3m vs 41.9m) |
| Smart lobster | `steerStep` | 5.0° | 2.0°→45.7m, 5.0°→41.9m, 15.0°→71.2m | ✅ best of the three tested |
| Smart lobster | `steerDecrement` | 1.0° | 0.5°→52.1m, 1.0°→41.9m, 3.0°→29.8m | ⚠️ 3.0° is better (29.8m vs 41.9m) |

`steerStep`, `steerDecrement` and smart's `turnAngle` had **never been swept before this**; they were added to `run/param_sweep.js` and run at 200 seeded runs per point to answer "why 1 degree?" with a measurement instead of a shrug.

**How to state this to her, honestly:** no constant in either agent was tuned against the evaluation. `run/evaluate.js:273` builds every agent as `create(config.agentConfig ?? {})`, and the headline runs set no `agentConfig`, so every agent runs at its in-file defaults. The sweep was run *afterwards*, to find out whether the result survives the choice of constants.

⭐ **The result is better for the paper than "both are untuned" would be.** Read the verdict column:

- **The naive lobster is essentially tuned.** Three of its four constants — `gasThreshold`, `stepDistance`, `turnAngle` — are the best of the three values tested. Its only improvable knob is `gasFollowDuration`, and buying that improvement (600→1800) means letting it chase far longer.
- **The smart lobster is essentially untuned.** Only **one of its eleven** constants (`steerStep`) is best-of-three. `minProductivity` 0.03→0.01 alone would take it from 41.9 m to **32.6 m**, and `returnsAfterRandomTurns` 10→3 to 33.3 m.

So the comparison is **a near-tuned naive lobster losing to a badly-configured smart lobster** — 52.8 m against 41.9 m on the same 200 seeded scenarios. The claim to defend is *"the margin is a floor, not a ceiling"*, which is much stronger than *"neither was tuned"* and is exactly the kind of statement Murphy rewards for being conservative in the right direction.

> 🙂 **One to hand her directly:** she guessed 45° for the smart lobster's cast. It is 30° — but **45° actually measures better** (38.3 m vs 41.9 m). Her instinct was right and the shipped constant is not.

> ⚠️ **Do not quote these against the deck's headline.** These are 200 seeded scenarios; the deck's 36 m is 5,000. The sweep answers "does the ranking survive the constants", not "what is the number".

> ⚠️ **A stale-data catch worth knowing about.** The August sweep files (`logs/sweep_dumb.json`, `logs/sweep_smart_{a,b,c}.json`) were generated at `gitHash 82247b5` — **before** the per-run seeding fix — and they put smart's default at 33.6 m where current code puts it near 42 m. Any sweep number quoted from `~/Downloads/murphy_crib.md` is therefore from a different build. The table above was regenerated from scratch on current code (`76152be`) so that every cell is one code version.

---

## 2️⃣ Slide 5 — PRISMA summary, categories, and references

### The search, as actually run

Recovered from `bib_summary_v2.pdf` (the infographic sent to her 2025-09-23) and the `Counts` tab of sheet `1kUrYcn6tJiAGd-ttFamhe9jbqziLOfgGm78g3pdmOrA`.

| Stage | Value |
|---|---|
| **Databases** | **ScienceDirect** and **ACM Digital Library** — only these two |
| **Raw results** | ~**7,000** |
| **Search terms** | robot, aerial robot, UAV, UGV, ground vehicle, detection, gas, chemical, localization, plume, odor, leak, physical, real |
| **Screened to** | top **30** by best query / top results → full PDF read |
| **Statistical sample** | **33** |
| **Full sheet** | **41** papers (the 33, plus relevant experiments cited by the surveys) |
| **Split of the sample** | 22 experiments · 7 surveys · 1 inaccessible |
| **Hit rate** | only **1 of 22** experiments met all four literature objectives → **~5 %** |

The four literature objectives were: (1) uses physical robots, (2) with chemical sensor(s), (3) with strategic sensing, (4) in real-world field tests.

> ⚠️ **This is not yet a PRISMA diagram and should not be called one.** Missing, and each would have to be reconstructed or re-run: the search dates; any database beyond those two (no IEEE Xplore, Scopus, Web of Science or Google Scholar — a real gap for a robotics review); the exact query strings as opposed to the term list; duplicate-removal counts; and per-stage exclusion counts with reasons. Presenting the numbers above **as** PRISMA would overclaim. They are honest as "how the search was done".

### How the sample was evaluated — answers her per-reference question for all 41

Derived from the sheet's own flag rows, so this needs no re-reading of papers:

| Evaluation | Papers |
|---|---|
| Real robot, **operational-grade field conditions** | **5** |
| Real robot, outdoors but not operational-grade | 2 |
| Real robot, **laboratory / indoor only** | 11 |
| **Computer simulation only** | 7 |
| No robot experiment (survey / analysis) | 16 |

Totals across the 41: 18 used a physical bot · 14 included a simulation · 11 included outdoor tests · 10 operational-grade · 11 surveys.

> ⭐ **The line worth putting in the paper.** On the stricter 30-paper pass, exactly **three** papers are marked operational-grade, and each fails a *different* one of the three conditions. Quoting the sheet's own notes verbatim:
>
> | Paper | Op-grade | Autonomy | The sheet's note |
> |---|---|---|---|
> | A Multi-UAV Indoor Air Real-Time Detection | yes – **indoor** | Fully autonomous | *"Borderline operational: no obstacles or complex air…"* (a 3 m × 3 m room) |
> | Kim 2025, UAV greenhouse-gas plumes | yes – outdoor | Fully autonomous | *"**fixed path**, ground truth simulated"* |
> | Kaliszewski, Multi-Gas Sensor UAV/UGV | yes – outdoor | **Human operated** | tested sensor mounting, tubing, maneuverability |
>
> So: outdoor + autonomous + operational is **empty**. **Nobody has demonstrated autonomous outdoor operational gas source discovery.** That is the cleanest single justification for the work, and it is defensible line-by-line rather than as an impression.

### 🧪 Plume models — mostly answerable after all

This one was nearly written off. It turns out **`oNose Annotated Bib Table.xlsx` already holds the answer**: the `Short` tab has a column literally named **"Simulation Type"**, and the `Full And Short` tab answers *"was the robot and sensor real or a computer simulation?"* in prose for 17 papers. Neither had been looked at for this question.

**16 of the 41 references now have an answer to her simulation question** — **10 with a named plume model** and **6 confirmed as physical experiments with no simulated plume**. 13 came from the review's own notes, 3 from reading the PDFs directly:

| # | Reference | Plume in the evaluation | Cross-checked against the PDF |
|---|-----------|--------------------------|---|
| 1 | Enhancing Uncrewed Aerial Vehicle Techniques for Monitoring Greenh | Gaussian plume with Pasquill-Gifford dispersion coefficients (Seinfeld & Pandis) | ✅ |
| 2 | A Multi-UAV Indoor Air Real-Time Detection and Gas Source Localiza | Gaussian plume; Turbulent concentration field |  |
| 7 | A knowledge-driven framework for Robotic Odor Source Localization  | Plume maps from Particle Image Velocimetry data |  |
| 9 | Research on leakage detection technology of natural gas pipeline b | Modified Gaussian plume; Monte Carlo |  |
| 10 | Building synergetic consensus for dynamic gas-plume tracking appli | CFD (ANSYS Fluent) |  |
| 14 | Portable methane sensor system using miniature multi-pass cell for | No simulated plume — physical experiments only |  |
| 15 | The Multi-Gas Sensor for Remote UAV and UGV Missions—Development a | No simulated plume — physical experiments only |  |
| 16 | Using controlled subsurface releases to investigate the effect of  | No simulated plume — physical experiments only |  |
| 19 | An advanced gas leakage traceability & dispersion prediction metho | Gaussian plume |  |
| 21 | Lightweight instance segmentation for integrated measurement and d | No simulated plume — physical experiments only |  |
| 27 | Odor source localization in outdoor building environments through  | GADEN 3-D gas dispersion simulator |  |
| 30 | Odor source localization using a mobile robot in outdoor airflow e | No computer-generated plume — real outdoor releases in natural airflow |  |
| 32 | Information-Driven Gas Source Localization Exploiting Gas and Wind | GADEN 3-D gas dispersion simulator |  |
| 34 | Learn to Trace Odors: Robotic Odor Source Localization via Deep Le | No simulated plume — physical experiments only |  |
| 35 | Entrotaxis-Jump as a hybrid search algorithm for seeking an unknow | Monte Carlo |  |
| 41 | Collaborative gas source localization strategy with networked nano | Filament / puff model via **PomPy** (the Python implementation of Farrell et al.) | ✅ |

**Two of these were cross-checked independently** by reading the PDF rather than the sheet — Kim 2025 (Gaussian plume, Pasquill–Gifford coefficients) and Tran 2024 (PomPy plume parameter table: puff diffusion scaling σ_v, initial puff radius). **Both matched the sheet exactly**, which is decent evidence the column is trustworthy.

#### ⭐ The answer to "gaussian concentration like ours?"

Among the papers that actually generate a plume, the models are:

| Model | Papers |
|---|---|
| Gaussian plume (incl. one modified) | 1, 2, 9, 19 |
| GADEN 3-D gas dispersion simulator | 27, 32 |
| Monte Carlo | 9, 35 |
| CFD (ANSYS Fluent) | 10 |
| Filament / puff (PomPy, after Farrell et al.) | 41 |
| Plume maps from Particle Image Velocimetry data | 7 |

So: **a Gaussian concentration field is the single most common choice, but it is not the majority** — several papers use a materially more detailed model (GADEN, CFD, filament/puff). That is worth conceding in the paper before a reviewer raises it, and it is a clean sentence for her: *"the Gaussian field matches the most common choice in the reviewed literature, while GADEN, CFD and filament models are also represented."*

**What is still missing:** 25 papers have no named model, and where the notes say only "Monte Carlo" that describes the *trial structure*, not the dispersion physics. Closing those needs the full texts — and **every one of the 14 simulation papers was checked against Unpaywall: zero have an open-access copy** (all Elsevier, IEEE or SSRN). The TAMU proxy is the only route and it needs your CAS sign-in first. Estimate ~2 h once the browser session is authenticated.

### Categories and BibTeX

**A mismatch to be aware of before she reads the list.** Slide 5's three families (gradient/chemotaxis, moth-inspired casting and surge, infotaxis) are a *narrative* taxonomy chosen to explain what a burnable sensor breaks. They are **not** the review's own categories. The review coded a sensing strategy for only the ~10 burnable-relevant papers, in **six** buckets: gradient (2), moth-inspired (2), information-theory (2), swarm (2), pipe-following (1), manual (1).

In the table below, `Family` comes from the best source available for each paper, in this order: **hand-coded in the review sheet** → **the review's own long-form sensing-strategy answer** → **inferred from title/abstract and flagged unverified**. 9 of 41 still have nothing and need a full-text read alongside the plume-model pass.

> ⭐ **A finding for slide 5 that fell out of this.** Once the long-form sensing-strategy answers are classified, **most of the reviewed corpus is not doing plume tracing at all.** The largest non-survey group is *pre-planned survey / fixed transect* (5) — boundary flights around a stack, transects parallel to a pipeline, a vehicle driven along a route — followed by *imaging / remote sensing with no plume strategy* (2). Only a handful implement a reactive strategy of any kind. That is a much stronger version of the "literature gap" claim than the 5 % hit rate alone, and it supports the framing that a patrol route with an opportunistic search on top is closer to current practice than a dedicated plume-tracing robot is.
>
> ⚠️ **One trap worth recording**, because it nearly produced a wrong table: these long-form answers routinely restate the question (*"…some way of staying in the plume?"*) and describe what a paper did **not** do (*"…rather than reactive plume tracking"*). A naive keyword match put 8 papers in "plume tracking" when only 1 belonged there. The classifier now strips the echoed prompt and every negated clause, and all 17 notes were read by eye afterwards.

All **41 of 41** references resolved to real Crossref DOIs, and each resolved title was checked against the sheet title (Jaccard ≥ 0.75) before being accepted. Full BibTeX: **`onose_review.bib`**.

### Every reference, with how it was evaluated

`Evaluation` is derived from the review sheet's own flag rows (`(2) Used a physical bot?`, `Included a simulation?`, `Included indoor tests?`, `Included outdoors tests?`, `Tests were operational-grade?`). `Plume model` is resolved from my own full-text read where one exists, otherwise from the review's own `Simulation Type` column and long-form notes, otherwise marked **not recorded**. A paper can carry a plume model with `Sim? = —` when the model is used analytically on real data rather than to generate a synthetic plume (paper 1 is the example).

| # | Reference | Year | Family | Evaluation | Sim? | Plume model | bibkey |
|---|-----------|------|--------|------------|------|-------------|--------|
| 1 | Enhancing Uncrewed Aerial Vehicle Techniques for Monitoring Greenhouse Gas Plu | 2025 | Pre-planned survey / fixed transect | real robot, operational-grade field conditions | — | Gaussian plume with Pasquill-Gifford dispersion coefficients (Seinfeld & Pandis) | `kim2025_p1` |
| 2 | A Multi-UAV Indoor Air Real-Time Detection and Gas Source Localization Method  | 2024 | Swarm / multi-robot | real robot, laboratory / indoor only | yes | Gaussian plume; Turbulent concentration field | `yang2024_p2` |
| 3 | UAV-AGV cooperated remote toxic gas sensing and automated alarming scheme in s | 2024 | Unclassified | no robot experiment (survey / analysis) | — | **not recorded** | `masuduzzaman2024_p3` |
| 4 | Bringing Mobile Robot Olfaction to the Next Dimension – UAV-based Remote Sensi | 2017 | Unclassified | real robot, operational-grade field conditions | — | **not recorded** | `neumann2017_p4` |
| 5 | Control and perception techniques for aerial robotics | 2004 | Unclassified | real robot, operational-grade field conditions | yes | **not recorded** | `ollero2004_p5` |
| 6 | Building gas concentration gridmaps with a mobile robot | 2004 | Unclassified | real robot, laboratory / indoor only | — | **not recorded** | `lilienthal2004_p6` |
| 7 | A knowledge-driven framework for Robotic Odor Source Localization using large  | 2025 | Learned / knowledge-driven policy | computer simulation only | yes | Plume maps from Particle Image Velocimetry data | `mahmud2025_p7` |
| 8 | A review of landfill odors assessment: Advancing from stationary measurement t | 2025 | Survey / review | no robot experiment (survey / analysis) | — | **not recorded** | `hassan2025_p8` |
| 9 | Research on leakage detection technology of natural gas pipeline based on modi | 2024 | Pipe following | computer simulation only | yes | Modified Gaussian plume; Monte Carlo | `zhao2024_p9` |
| 10 | Building synergetic consensus for dynamic gas-plume tracking applications usin | 2021 | Plume tracking (cooperative) | computer simulation only | yes | CFD (ANSYS Fluent) | `kapoutsis2021_p10` |
| 11 | Open-sector rapid-reactive collision avoidance: Application in aerial robot na | 2019 | Unclassified | real robot, operational-grade field conditions | yes | **not recorded** | `steiner2019_p11` |
| 12 | Flying ant robot for chemical trail detection and localization | 2021 | Pre-planned survey / fixed transect | real robot, laboratory / indoor only | — | **not recorded** | `neumann2021_p12` |
| 13 | Significant Advancements in UAV Technology for Reliable Oil and Gas Pipeline M | 2025 | Survey / review | no robot experiment (survey / analysis) | — | **not recorded** | `aromoye2025_p13` |
| 14 | Portable methane sensor system using miniature multi-pass cell for mobile moni | 2025 | Pre-planned survey / fixed transect | no robot experiment (survey / analysis) | — | No simulated plume — physical experiments only | `wang2025_p14` |
| 15 | The Multi-Gas Sensor for Remote UAV and UGV Missions—Development and Tests | 2021 | Manual teleoperation | real robot, operational-grade field conditions | — | No simulated plume — physical experiments only | `kaliszewski2021_p15` |
| 16 | Using controlled subsurface releases to investigate the effect of leak variati | 2023 | Pre-planned survey / fixed transect | no robot experiment (survey / analysis) | — | No simulated plume — physical experiments only | `mbua2023_p16` |
| 17 | Current Status, Challenges, and Prospects for New Types of Aerial Robots | 2024 | Survey / review | no robot experiment (survey / analysis) | — | **not recorded** | `zhou2024_p17` |
| 18 | Detection of Gas Drifting Near the Ground by Drone Hovering Over: Using Airflo | 2020 | Unclassified | real robot, laboratory / indoor only | — | **not recorded** | `sato2020_p18` |
| 19 | An advanced gas leakage traceability & dispersion prediction methodology using | 2024 | Unclassified | computer simulation only | yes | Gaussian plume | `sheng2024_p19` |
| 20 | Lidar-based gas analyzer for remote sensing of atmospheric methane | 2025 | Imaging / remote sensing (no plume strategy) | no robot experiment (survey / analysis) | — | **not recorded** | `meshcherinov2025_p20` |
| 21 | Lightweight instance segmentation for integrated measurement and diagnosis of  | 2025 | Imaging / remote sensing (no plume strategy) | computer simulation only | yes | No simulated plume — physical experiments only | `xiao2025_p21` |
| 22 | Mobile Robot Gas Source Localization Using SLAM-GDM with a Graphene-Based Gas  | 2022 | Unclassified | real robot, laboratory / indoor only | — | **not recorded** | `norzam2022_p22` |
| 23 | Communication and Motion Coordination Awareness in Networked Aerial Robot Team | 2025 | Survey / review | no robot experiment (survey / analysis) | — | **not recorded** | `conceio2025_p23` |
| 24 | Performance of mobile survey solutions for natural gas pipeline leaks under di | 2025 | Pre-planned survey / fixed transect | no robot experiment (survey / analysis) | — | **not recorded** | `gundapuneni2025_p24` |
| 25 | Gas source localization and mapping with mobile robots: A review | 2022 | Survey / review | no robot experiment (survey / analysis) | — | **not recorded** | `francis2022_p25` |
| 26 | Environmental chemical sensing using small drones- A review | 2020 | Survey / review | no robot experiment (survey / analysis) | — | **not recorded** | `burgus2020_p26` |
| 27 | Odor source localization in outdoor building environments through distributed  | 2024 | Random search then tracking | computer simulation only | yes | GADEN 3-D gas dispersion simulator | `jabeen2024_p27` |
| 28 | Recent developments on aerial lab-on-a-drone platforms for remote environmenta | 2025 | Survey / review | no robot experiment (survey / analysis) | — | **not recorded** | `silvaneto2025_p28` |
| 29 | Time-variant gas distribution mapping with obstacle information | 2015 | Unclassified | real robot, laboratory / indoor only | yes | **not recorded** | `gmonroy2015_p29` |
| 30 | Odor source localization using a mobile robot in outdoor airflow environments  | 2011 | Infotaxis / information-theoretic | real robot, outdoors (not operational-grade) | — | No computer-generated plume — real outdoor releases in natural airflow | `li2011_p30` |
| 31 | Cyber-physical-human systems for mobile robots in energy asset management- Cur | 2025 | Survey / review | no robot experiment (survey / analysis) | — | **not recorded** | `mitchell2025_p31` |
| 32 | Information-Driven Gas Source Localization Exploiting Gas and Wind Local Measu | 2021 | Gradient / chemotaxis | real robot, laboratory / indoor only | yes | GADEN 3-D gas dispersion simulator | `ojeda2021_p32` |
| 33 | Robotic odor source localization via adaptive bio-inspired navigation using fu | 2022 | Moth-inspired casting & surge | real robot, laboratory / indoor only | yes | **not recorded** | `wang2022_p33` |
| 34 | Learn to Trace Odors: Robotic Odor Source Localization via Deep Learning Metho | 2023 | Moth-inspired casting & surge | real robot, laboratory / indoor only | — | No simulated plume — physical experiments only | `wang2023_p34` |
| 35 | Entrotaxis-Jump as a hybrid search algorithm for seeking an unknown emission s | 2020 | Infotaxis / information-theoretic | computer simulation only | yes | Monte Carlo | `zhao2020_p35` |
| 36 | A Kalman Filter Based Approach to Probabilistic Gas Distribution Mapping | 2013 | Infotaxis / information-theoretic | real robot, laboratory / indoor only | — | **not recorded** | `blanco2013_p36` |
| 37 | Odor source localization algorithms on mobile robots: A review and future outl | 2019 | Survey / review | no robot experiment (survey / analysis) | — | **not recorded** | `chen2019_p37` |
| 38 | Directional Aptitude Analysis in Odor Source Localization Techniques for Rescu | 2011 | Gradient / chemotaxis | real robot, laboratory / indoor only | — | **not recorded** | `villarreal2011_p38` |
| 39 | A Review: Research and Application of Pipeline Robots in the Oil and Gas Indus | 2026 | Survey / review | no robot experiment (survey / analysis) | — | **not recorded** | `xu2026_p39` |
| 40 | The use of unmanned ground vehicles (mobile robots) and unmanned aerial vehicl | 2023 | Survey / review | no robot experiment (survey / analysis) | — | **not recorded** | `hu2023_p40` |
| 41 | Collaborative gas source localization strategy with networked nano-drones in u | 2024 | Swarm / multi-robot | real robot, outdoors (not operational-grade) | yes | Filament / puff model via **PomPy** (the Python implementation of Farrell et al.) | `tran2024_p41` |

### BibTeX, grouped by category

#### Gradient / chemotaxis — 2 papers

_2 of 2 hand-coded in the review sheet; the rest are keyword inferences from title/abstract and need a full-text check._

```bibtex
@article{ojeda2021_p32,
    title = {Information-Driven Gas Source Localization Exploiting Gas and Wind Local Measurements for Autonomous Mobile Robots},
    author = {Ojeda, Pepe and Monroy, Javier and Gonzalez-Jimenez, Javier},
    journal = {IEEE Robotics and Automation Letters},
    year = {2021},
    volume = {6},
    pages = {1320-1326},
    publisher = {Institute of Electrical and Electronics Engineers (IEEE)},
    doi = {10.1109/lra.2021.3057290}
}

@inproceedings{villarreal2011_p38,
    title = {Directional Aptitude Analysis in Odor Source Localization Techniques for Rescue Robots Applications},
    author = {Villarreal, B. Lorena and Gordillo, J. L.},
    booktitle = {2011 10th Mexican International Conference on Artificial Intelligence},
    year = {2011},
    pages = {109-114},
    publisher = {IEEE},
    doi = {10.1109/micai.2011.29}
}

```

#### Imaging / remote sensing (no plume strategy) — 2 papers

_0 of 2 hand-coded in the review sheet; the rest are keyword inferences from title/abstract and need a full-text check._

```bibtex
@article{meshcherinov2025_p20,
    title = {Lidar-based gas analyzer for remote sensing of atmospheric methane},
    author = {Meshcherinov, Viacheslav and Kazakov, Viktor and Spiridonov, Maxim and Suvorov, Gennady and Rodin, Alexander},
    journal = {Sensors and Actuators B: Chemical},
    year = {2025},
    volume = {424},
    pages = {136899},
    publisher = {Elsevier BV},
    doi = {10.1016/j.snb.2024.136899}
}

@article{xiao2025_p21,
    title = {Lightweight Instance Segmentation for Integrated Measurement and Diagnosis of Natural Gas Pipeline Leaks},
    author = {Xiao, Jiale and Ji, Xiaoyu and Zhang, Yibo and Xu, Lei and Li, Changyun and Ou, Bihua},
    year = {2025},
    publisher = {Elsevier BV},
    doi = {10.2139/ssrn.5201210}
}

```

#### Infotaxis / information-theoretic — 3 papers

_1 of 3 hand-coded in the review sheet; the rest are keyword inferences from title/abstract and need a full-text check._

```bibtex
@article{li2011_p30,
    title = {Odor source localization using a mobile robot in outdoor airflow environments with a particle filter algorithm},
    author = {Li, Ji-Gong and Meng, Qing-Hao and Wang, Yang and Zeng, Ming},
    journal = {Autonomous Robots},
    year = {2011},
    volume = {30},
    pages = {281-292},
    publisher = {Springer Science and Business Media LLC},
    doi = {10.1007/s10514-011-9219-2}
}

@article{zhao2020_p35,
    title = {Entrotaxis-Jump as a hybrid search algorithm for seeking an unknown emission source in a large-scale area with road network constraint},
    author = {Zhao, Yong and Chen, Bin and Zhu, Zhengqiu and Chen, Feiran and Wang, Yiduo and Ma, Denglong},
    journal = {Expert Systems with Applications},
    year = {2020},
    volume = {157},
    pages = {113484},
    publisher = {Elsevier BV},
    doi = {10.1016/j.eswa.2020.113484}
}

@inproceedings{blanco2013_p36,
    title = {A Kalman filter based approach to probabilistic gas distribution mapping},
    author = {Blanco, Jose Luis and Monroy, Javier G. and Lilienthal, Achim and Gonzalez-Jimenez, Javier},
    booktitle = {Proceedings of the 28th Annual ACM Symposium on Applied Computing},
    year = {2013},
    pages = {217-222},
    publisher = {ACM},
    doi = {10.1145/2480362.2480409}
}

```

#### Learned / knowledge-driven policy — 1 paper

_0 of 1 hand-coded in the review sheet; the rest are keyword inferences from title/abstract and need a full-text check._

```bibtex
@article{mahmud2025_p7,
    title = {A knowledge-driven framework for Robotic Odor Source Localization using large language models},
    author = {Mahmud, Khan Raqib and Wang, Lingxiao and Hassan, Sunzid and Zhang, Zheng},
    journal = {Robotics and Autonomous Systems},
    year = {2025},
    volume = {186},
    pages = {104915},
    publisher = {Elsevier BV},
    doi = {10.1016/j.robot.2025.104915}
}

```

#### Manual teleoperation — 1 paper

_1 of 1 hand-coded in the review sheet; the rest are keyword inferences from title/abstract and need a full-text check._

```bibtex
@article{kaliszewski2021_p15,
    title = {The Multi-Gas Sensor for Remote UAV and UGV Missions—Development and Tests},
    author = {Kaliszewski, Miron and Włodarski, Maksymilian and Młyńczak, Jarosław and Jankiewicz, Bartłomiej and Auer, Lukas and Bartosewicz, Bartosz and Liszewska, Malwina and Budner, Bogusław and Szala, Mateusz and Schneider, Bernhard and Povoden, Günter and Kopczyński, Krzysztof},
    journal = {Sensors},
    year = {2021},
    volume = {21},
    pages = {7608},
    publisher = {MDPI AG},
    doi = {10.3390/s21227608}
}

```

#### Moth-inspired casting & surge — 2 papers

_2 of 2 hand-coded in the review sheet; the rest are keyword inferences from title/abstract and need a full-text check._

```bibtex
@article{wang2022_p33,
    title = {Robotic odor source localization via adaptive bio-inspired navigation using fuzzy inference methods},
    author = {Wang, Lingxiao and Pang, Shuo},
    journal = {Robotics and Autonomous Systems},
    year = {2022},
    volume = {147},
    pages = {103914},
    publisher = {Elsevier BV},
    doi = {10.1016/j.robot.2021.103914}
}

@inproceedings{wang2023_p34,
    title = {Learn to Trace Odors: Robotic Odor Source Localization via Deep Learning Methods with Real-world Experiments},
    author = {Wang, Lingxiao and Yin, Ziyu and Pang, Shuo},
    booktitle = {SoutheastCon 2023},
    year = {2023},
    pages = {524-531},
    publisher = {IEEE},
    doi = {10.1109/southeastcon51012.2023.10115175}
}

```

#### Pipe following — 1 paper

_1 of 1 hand-coded in the review sheet; the rest are keyword inferences from title/abstract and need a full-text check._

```bibtex
@article{zhao2024_p9,
    title = {Research on leakage detection technology of natural gas pipeline based on modified Gaussian plume model and Markov chain Monte Carlo method},
    author = {Zhao, Jinpeng and Li, Junlei and Bai, Yunlong and Zhou, Wenjing and Zhang, Yonghai and Wei, Jinjia},
    journal = {Process Safety and Environmental Protection},
    year = {2024},
    volume = {182},
    pages = {314-326},
    publisher = {Elsevier BV},
    doi = {10.1016/j.psep.2023.11.082}
}

```

#### Plume tracking (cooperative) — 1 paper

_0 of 1 hand-coded in the review sheet; the rest are keyword inferences from title/abstract and need a full-text check._

```bibtex
@article{kapoutsis2021_p10,
    title = {Building synergetic consensus for dynamic gas-plume tracking applications using UAV platforms},
    author = {Kapoutsis, Athanasios Ch. and Michailidis, Iakovos T. and Boutalis, Yiannis and Kosmatopoulos, Elias B.},
    journal = {Computers &amp; Electrical Engineering},
    year = {2021},
    volume = {91},
    pages = {107029},
    publisher = {Elsevier BV},
    doi = {10.1016/j.compeleceng.2021.107029}
}

```

#### Pre-planned survey / fixed transect — 5 papers

_0 of 5 hand-coded in the review sheet; the rest are keyword inferences from title/abstract and need a full-text check._

```bibtex
@article{kim2025_p1,
    title = {Enhancing Uncrewed Aerial Vehicle Techniques for Monitoring Greenhouse Gas Plumes at Point Sources},
    author = {Kim, Horim and Kim, Keun Taek and Jeong, Sangjae and Lee, Young Su and Zhao, Xin and Kim, Jae Young},
    journal = {Atmospheric Environment},
    year = {2025},
    volume = {342},
    pages = {120924},
    publisher = {Elsevier BV},
    doi = {10.1016/j.atmosenv.2024.120924}
}

@inproceedings{neumann2021_p12,
    title = {Flying Ant Robot – Aerial Chemical Trail Detection and Localization},
    author = {Neumann, Patrick P. and Hirschberger, Paul and Bartholmai, Matthias},
    booktitle = {2021 IEEE Sensors},
    year = {2021},
    pages = {1-4},
    publisher = {IEEE},
    doi = {10.1109/sensors47087.2021.9639857}
}

@article{wang2025_p14,
    title = {Portable methane sensor system using miniature multi-pass cell for mobile monitoring of natural gas leaks},
    author = {Wang, Gang and Cui, Ruyue and Di, Jin and Wang, Jiapeng and Wang, Yong and Shang, Zhijin and Liu, Xiaoli and Tian, Qingyuan and Wu, Hongpeng and Dong, Lei},
    journal = {Sensors and Actuators B: Chemical},
    year = {2025},
    volume = {431},
    pages = {137457},
    publisher = {Elsevier BV},
    doi = {10.1016/j.snb.2025.137457}
}

@article{mbua2023_p16,
    title = {Using controlled subsurface releases to investigate the effect of leak variation on above-ground natural gas detection},
    author = {Mbua, Mercy and Riddick, Stuart N. and Tian, Shanru and Cheptonui, Fancy and Houlihan, Cade and Smits, Kathleen M. and Zimmerle, Daniel J.},
    journal = {Gas Science and Engineering},
    year = {2023},
    volume = {120},
    pages = {205153},
    publisher = {Elsevier BV},
    doi = {10.1016/j.jgsce.2023.205153}
}

@article{gundapuneni2025_p24,
    title = {Performance of Mobile Survey Solutions for Natural Gas Pipeline Leaks Under Different Soil Type and Moisture Conditions},
    author = {Gundapuneni, Venkata Rao and Kolodziej, Richard  S. and Zimmerle, Daniel  J. and Smits, Kathleen  M.},
    year = {2025},
    publisher = {Elsevier BV},
    doi = {10.2139/ssrn.5093103}
}

```

#### Random search then tracking — 1 paper

_0 of 1 hand-coded in the review sheet; the rest are keyword inferences from title/abstract and need a full-text check._

```bibtex
@article{jabeen2024_p27,
    title = {Odor source localization in outdoor building environments through distributed cooperative control of a fleetof UAVs},
    author = {Jabeen, Meh and Meng, Qing-Hao and Hou, Hui-Rang and Li, Hong-Yue},
    journal = {Expert Systems with Applications},
    year = {2024},
    volume = {247},
    pages = {123332},
    publisher = {Elsevier BV},
    doi = {10.1016/j.eswa.2024.123332}
}

```

#### Survey / review — 11 papers

_0 of 11 hand-coded in the review sheet; the rest are keyword inferences from title/abstract and need a full-text check._

```bibtex
@article{hassan2025_p8,
    title = {A review of landfill odors assessment: Advancing from stationary measurement to spatiotemporal monitoring},
    author = {Hassan, Syed Zohaib and Sun, Peng Patrick and Chen, Jiannan and Reinhart, Debra},
    journal = {Waste Management},
    year = {2025},
    volume = {206},
    pages = {115086},
    publisher = {Elsevier BV},
    doi = {10.1016/j.wasman.2025.115086}
}

@article{aromoye2025_p13,
    title = {Significant Advancements in UAV Technology for Reliable Oil and Gas Pipeline Monitoring},
    author = {Aromoye, Ibrahim Akinjobi and Lo, Hai Hiung and Sebastian, Patrick and Ayinla, Shehu Lukman and Abro, Ghulam E Mustafa},
    journal = {Computer Modeling in Engineering &amp; Sciences},
    year = {2025},
    volume = {142},
    pages = {1155-1197},
    publisher = {Tech Science Press},
    doi = {10.32604/cmes.2025.058598}
}

@article{zhou2024_p17,
    title = {Current Status, Challenges, and Prospects for New Types of Aerial Robots},
    author = {Zhou, Xidong and Zhong, Hang and Zhang, Hui and He, Wei and Hua, Hean and Wang, Yaonan},
    journal = {Engineering},
    year = {2024},
    volume = {41},
    pages = {19-34},
    publisher = {Elsevier BV},
    doi = {10.1016/j.eng.2024.05.008}
}

@article{conceio2025_p23,
    title = {Communication and Motion Coordination Awareness in Networked Aerial Robot Teams},
    author = {Conceição, Maria Inês and Grilo, António and Basiri, Meysam},
    journal = {Ad Hoc Networks},
    year = {2025},
    volume = {176},
    pages = {103875},
    publisher = {Elsevier BV},
    doi = {10.1016/j.adhoc.2025.103875}
}

@article{francis2022_p25,
    title = {Gas source localization and mapping with mobile robots: A review},
    author = {Francis, Adam and Li, Shuai and Griffiths, Christian and Sienz, Johann},
    journal = {Journal of Field Robotics},
    year = {2022},
    volume = {39},
    pages = {1341-1373},
    publisher = {Wiley},
    doi = {10.1002/rob.22109}
}

@article{burgus2020_p26,
    title = {Environmental chemical sensing using small drones: A review},
    author = {Burgués, Javier and Marco, Santiago},
    journal = {Science of The Total Environment},
    year = {2020},
    volume = {748},
    pages = {141172},
    publisher = {Elsevier BV},
    doi = {10.1016/j.scitotenv.2020.141172}
}

@article{silvaneto2025_p28,
    title = {Recent developments on aerial lab-on-a-drone platforms for remote environmental monitoring: A review},
    author = {Silva-Neto, Habdias A. and da Silva Sousa, Danielle and Duarte, Lucas C. and da Silveira Petruci, João Flávio and Coltro, Wendell K.T.},
    journal = {Analytica Chimica Acta},
    year = {2025},
    volume = {1337},
    pages = {343544},
    publisher = {Elsevier BV},
    doi = {10.1016/j.aca.2024.343544}
}

@article{mitchell2025_p31,
    title = {Cyber-physical-human systems for mobile robots in energy asset management: Current practices and future opportunities},
    author = {Mitchell, Daniel and Baniqued, Paul Dominick E. and Kivrak, Hasan and Blanche, Jamie and Bremner, Paul A. and Harper, Samuel and Jiang, Zhengyi and Pulgarin, Erwin Jose Lopez and Paterson, Jessica and Carrasco, Joaquin and Groves, Keir and Giuliani, Manuel and Herrmann, Guido and Lennox, Barry and Lim, Theodore and Watson, Simon and Flynn, David},
    journal = {Energy and AI},
    year = {2025},
    volume = {21},
    pages = {100570},
    publisher = {Elsevier BV},
    doi = {10.1016/j.egyai.2025.100570}
}

@article{chen2019_p37,
    title = {Odor source localization algorithms on mobile robots: A review and future outlook},
    author = {Chen, Xin-xing and Huang, Jian},
    journal = {Robotics and Autonomous Systems},
    year = {2019},
    volume = {112},
    pages = {123-136},
    publisher = {Elsevier BV},
    doi = {10.1016/j.robot.2018.11.014}
}

@article{xu2026_p39,
    title = {A review: Research and application of pipeline robots in the oil and gas industry},
    author = {Xu, Chaojie and Jiang, Wenming and Ma, Hongzhang and Liu, Yang and Men, Huiyun and Xu, Xining and Li, Zhixin},
    journal = {Journal of Pipeline Science and Engineering},
    year = {2026},
    volume = {6},
    pages = {100356},
    publisher = {Elsevier BV},
    doi = {10.1016/j.jpse.2025.100356}
}

@article{hu2023_p40,
    title = {The use of unmanned ground vehicles (mobile robots) and unmanned aerial vehicles (drones) in the civil infrastructure asset management sector: Applications, robotic platforms, sensors, and algorithms},
    author = {Hu, Xi and Assaad, Rayan H.},
    journal = {Expert Systems with Applications},
    year = {2023},
    volume = {232},
    pages = {120897},
    publisher = {Elsevier BV},
    doi = {10.1016/j.eswa.2023.120897}
}

```

#### Swarm / multi-robot — 2 papers

_2 of 2 hand-coded in the review sheet; the rest are keyword inferences from title/abstract and need a full-text check._

```bibtex
@article{yang2024_p2,
    title = {A Multi-UAV Indoor Air Real-Time Detection and Gas Source Localization Method Based on Improved Teaching–Learning-Based Optimization},
    author = {Yang, Jianqi and Ding, Tao and Deng, Qin and Li, Zesong and Wang, Yimin and Wu, Jingjing and Shi, Mingjuan},
    journal = {Atmospheric Environment},
    year = {2024},
    volume = {318},
    pages = {120200},
    publisher = {Elsevier BV},
    doi = {10.1016/j.atmosenv.2023.120200}
}

@article{tran2024_p41,
    title = {Collaborative gas source localization strategy with networked nano-drones in unknown cluttered environments},
    author = {Tran, Vu Phi and Garratt, Matthew A. and Anavatti, Sreenatha G. and Ravi, Sridhar},
    journal = {Swarm and Evolutionary Computation},
    year = {2024},
    volume = {89},
    pages = {101615},
    publisher = {Elsevier BV},
    doi = {10.1016/j.swevo.2024.101615}
}

```

#### Unclassified — 9 papers

_0 of 9 hand-coded in the review sheet; the rest are keyword inferences from title/abstract and need a full-text check._

```bibtex
@article{masuduzzaman2024_p3,
    title = {UAV-AGV cooperated remote toxic gas sensing and automated alarming scheme in smart factory},
    author = {Masuduzzaman, Md and Nugraha, Ramdhan and Shin, Soo Young},
    journal = {Computer Communications},
    year = {2024},
    volume = {226-227},
    pages = {107923},
    publisher = {Elsevier BV},
    doi = {10.1016/j.comcom.2024.08.005}
}

@inproceedings{neumann2017_p4,
    title = {Bringing Mobile Robot Olfaction to the next dimension — UAV-based remote sensing of gas clouds and source localization},
    author = {Neumann, Patrick P. and Kohlhoff, Harald and Hullmann, Dino and Lilienthal, Achim J. and Kluge, Martin},
    booktitle = {2017 IEEE International Conference on Robotics and Automation (ICRA)},
    year = {2017},
    pages = {3910-3916},
    publisher = {IEEE},
    doi = {10.1109/icra.2017.7989450}
}

@article{ollero2004_p5,
    title = {Control and perception techniques for aerial robotics},
    author = {Ollero, Aníbal and Merino, Luís},
    journal = {Annual Reviews in Control},
    year = {2004},
    volume = {28},
    pages = {167-178},
    publisher = {Elsevier BV},
    doi = {10.1016/j.arcontrol.2004.05.003}
}

@article{lilienthal2004_p6,
    title = {Building gas concentration gridmaps with a mobile robot},
    author = {Lilienthal, Achim and Duckett, Tom},
    journal = {Robotics and Autonomous Systems},
    year = {2004},
    volume = {48},
    pages = {3-16},
    publisher = {Elsevier BV},
    doi = {10.1016/j.robot.2004.05.002}
}

@article{steiner2019_p11,
    title = {Open-sector rapid-reactive collision avoidance: Application in aerial robot navigation through outdoor unstructured environments},
    author = {Steiner, Jake A. and He, Xiang and Bourne, Joseph R. and Leang, Kam K.},
    journal = {Robotics and Autonomous Systems},
    year = {2019},
    volume = {112},
    pages = {211-220},
    publisher = {Elsevier BV},
    doi = {10.1016/j.robot.2018.11.016}
}

@article{sato2020_p18,
    title = {Detection of Gas Drifting Near the Ground by Drone Hovering Over: Using Airflow Generated by Two Connected Quadcopters},
    author = {Sato, Ryohei and Tanaka, Kento and Ishida, Hanako and Koguchi, Saki and Pauline Ramos Ramirez, Jane and Matsukura, Haruka and Ishida, Hiroshi},
    journal = {Sensors},
    year = {2020},
    volume = {20},
    pages = {1397},
    publisher = {MDPI AG},
    doi = {10.3390/s20051397}
}

@article{sheng2024_p19,
    title = {An advanced gas leakage traceability &amp; dispersion prediction methodology using unmanned aerial vehicle},
    author = {Sheng, Hao and Chen, Guohua and Xu, Qiming and Li, Xiaofeng and Men, Jinkun and Zhou, Lixing and Zhao, Jie},
    journal = {Journal of Loss Prevention in the Process Industries},
    year = {2024},
    volume = {88},
    pages = {105276},
    publisher = {Elsevier BV},
    doi = {10.1016/j.jlp.2024.105276}
}

@article{norzam2022_p22,
    title = {Mobile Robot Gas Source Localization Using SLAM-GDM with a Graphene-Based Gas Sensor},
    author = {Norzam, Wan Abdul Syaqur and Hawari, Huzein Fahmi and Kamarudin, Kamarulzaman and Juffry, Zaffry Hadi Mohd and Hussein, Nurul Athirah Abu and Gupta, Monika and Abdullah, Abdulnasser Nabil},
    journal = {Electronics},
    year = {2022},
    volume = {12},
    pages = {171},
    publisher = {MDPI AG},
    doi = {10.3390/electronics12010171}
}

@article{gmonroy2015_p29,
    title = {Time-variant gas distribution mapping with obstacle information},
    author = {G. Monroy, Javier and Blanco, Jose-Luis and Gonzalez-Jimenez, Javier},
    journal = {Autonomous Robots},
    year = {2015},
    volume = {40},
    pages = {1-16},
    publisher = {Springer Science and Business Media LLC},
    doi = {10.1007/s10514-015-9437-0}
}

```


---

## 3️⃣ Slide 7 — the quantitative definition of "arrival"

**Arrival = closest approach ≤ 50 m**, i.e. `minDistanceToGas < foundThreshold` with `foundThreshold = 50` (`run/burnable_deck.js:58`, `159`).

Three ways to give her the scale she is asking for:

- **As a fraction of the problem:** the robot starts a median **587 m** from the source (range 100–1,612 m, n = 5,000), so 50 m is **~8.5 %** of the starting distance.
- **In concentration terms:** at 50 m the true concentration is **97 % of peak** (`exp(−50²/2·200²) = 0.969`), and the plume radius is 200 m. So "arrival" means *essentially on top of the source*, not merely "in the plume".
- **Robustness:** the ranking does not depend on the number. Recomputed from `logs/metrics_5000_inbuilding.json`, the percentage of runs arriving within each radius is:

  | Radius | 10 m | 25 m | 50 m | 75 m | 100 m | 150 m |
  |---|---|---|---|---|---|---|
  | Route-only baseline | 4.7 | 11.9 | 22.6 | 32.9 | 42.5 | 59.3 |
  | Gradient follower | 6.6 | 15.5 | 28.5 | 39.4 | 49.1 | 67.1 |
  | Naive lobster | 10.6 | 23.0 | 39.8 | 51.5 | 61.1 | 75.4 |
  | **Smart lobster** | **20.7** | **37.3** | **54.8** | **64.8** | **72.2** | **81.7** |

  Smart > naive > gradient > baseline at **every** threshold, and smart's margin *widens* as the threshold tightens — at 10 m it is 2.0× naive and 4.4× baseline. **50 m is not load-bearing.**

> ⚠️ **Answer her "i.e. within 10%" directly:** it is a **fixed absolute radius, not a percentage.** It does not scale with the start distance or with the plume radius. A literal "within 10 % of the starting distance" would be ~59 m at the median but would vary run to run, which is why a fixed radius was used. Worth one sentence on the slide either way — right now the slide never states the number at all.

---

## 4️⃣ Her `behaviors.pptx` — what to keep and what to fix

Her file has two slides, and **the split is a genuine improvement**: slide 1 shows route-following vs casting and the *difference in recovery* without casting detail; slide 2 details the sweeping. Folding surge+chase into "tracking" to match the lit review's vocabulary is also right.

**Keep her structure.** But four things in it do not match the code:

| Her slide says | The code says | Where |
|---|---|---|
| Smart: "drive forward **10m**" | **30 m** | `smart_lobster_agent.js:26` |
| Smart sweep: "**45°** random, then decrements of 1°" | random turn is **30°**; the 1° decrement belongs to a *separate* ±**5°** steering bias | `:25`, `:29`, `:30` |
| Naive: "drive forward 15m" | ✅ correct | `dumb_lobster_agent.js:22` |
| Smart exit shown only as "# cast limit" | there are **two** exits — 15 random turns **and** a productivity floor (`minProductivity = 0.03`) that fires through the same door | `:28`, `:286–294` |
| "10 tries" → Return to Loc | ✅ correct (`returnsAfterRandomTurns = 10`) | `:27` |

**Recommendation: adopt her two-slide split and redraw it with the corrected numbers,** rather than regenerating the old four Mermaid PNGs. Her framing is better and she has already committed to it. That supersedes the "4 behavior-diagram PNGs" item from the handoff.

---

## 🐛 Defect found in the shipped deck while answering this

**Slide 7's naive-lobster row was wrong in both columns, and it contradicted slide 10 of the same deck.**

It read:

| Approach | Following | Recovery |
|---|---|---|
| Naive lobster | Random ±45° redrawn every 15 m | **None.** Runs out a fixed 600-tick budget. |

The naive lobster only turns when the reading **did not change** (`dumb_lobster_agent.js:152`) — the code itself toasts *"Scent lost, starting random movement."* So the ±45° turn is its **recovery**, not its following; while the reading climbs it holds heading. The two columns were swapped, and "None" was false. Slide 10 of the same deck already said *"It does react to losing the scent — a 45° turn, direction by coin flip"*, so the deck contradicted itself on the page she was reading.

Fixed in `run/burnable_deck.js:718` →

| Approach | Following | Recovery |
|---|---|---|
| Naive lobster | Latched heading, held while the reading climbs | One memoryless ±45° coin flip per 15 m drive, until a fixed 600-tick budget runs out. |

Gradient's "None" was checked and **is** correct — it latches heading at entry (`gradient_agent.js:120`) and contains no `Math.random` at all.

> ⚠️ **This fix is in the HTML generator only.** Per the standing rule, `burnable_sensor_deck_v4.pptx` is the source of truth and must not be regenerated — say the word and the corrected text gets ported onto your hand-laid-out copy with python-pptx instead.

---

## ✅ / ❌ Where this leaves the five questions

| Question | Status |
|---|---|
| 0.10 vs 0.12 | ✅ Answered with file:line, distance math and provenance. Both arbitrary at birth; the sweep supports 0.12 and does not support 0.1. |
| 15 m vs 30 m | ✅ Answered. A 2026-04-19 repair commit, not a designed contrast. |
| 45° / "why 1 degree" | ✅ Mechanism answered exactly. The numbers were arbitrary and had never been swept — now swept, and 45° beats the shipped 30°. |
| Slide 7 "arrival" | ✅ 50 m; framed three ways; her "within 10 %" answered directly. |
| Slide 15 plant map | ✅ Answered — and it is AI-generated. **Needs your decision.** |
| PRISMA summary | ✅ Databases, terms, counts recovered. ⚠️ Not a real PRISMA diagram; gaps listed. |
| BibTeX per category | ✅ 41/41 DOIs resolved and verified. ⚠️ 9 papers still have no verified category. |
| Real robot / lab / sim per reference | ✅ All 41, from the sheet's own flags. |
| Plume model per simulated paper | ✅ **16 of 41 answered** (10 named models, 6 physical-only) from the annotated-bib table (a column nobody had opened for this); 2 cross-checked against the PDFs and both matched. ⚠️ 25 still unrecorded, and no simulation paper has an open-access copy — needs your CAS sign-in, then ~2 h. |
| Behavior diagrams | ✅ Her version reviewed; 4 mismatches found. Recommend adopting her split. |
