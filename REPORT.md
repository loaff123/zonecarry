# What survives a shift change?

A log can end just before a rule fires. With R2 alone and recorded scores [2.5, 2.5], even a negative third point completes a qualifying window. A fresh chart cannot fire R2 in one observation. The tool asks how much these unfinished patterns change a proposed monitoring plan.

## Reference and assumptions

The [NIST/SEMATECH handbook](https://www.itl.nist.gov/div898/handbook/pmc/section3/pmc32.htm) describes the four zone tests and the trade-off between detection and false alarms. Its average run lengths provide useful checks from an empty chart. They cannot specify the probability for a particular handover. We require whole windows, use strict inequalities and stop on the first signal. Additional trend and alternation tests are outside this rule set.

[The individuals chart example](https://www.itl.nist.gov/div898/handbook/pmc/section3/pmc322.htm) supplies the ten flow values in demo.mjs. Each score is (flow − 50.81) / (1.8778 / 1.128), rounded to four decimals. We reuse its observations as history for a worked example. [Baseline estimation](https://www.itl.nist.gov/div898/handbook/mpc/section2/mpc221.htm) needs separate attention before use. The example is too short for independent validation. Future observations are modelled, with no new physical measurements.

## Architecture and numerical choices

1. Both interfaces call core.mjs. For each policy, enumerate reachable states from an empty history over nine letters, the centre and four magnitude bands on each side. Keep only enabled rules' memory. Store the last two signs beyond 2σ and last four beyond 1σ, using zero inside each band. Also keep the signed same-side run. Short lists retain startup length. Any triggering edge terminates with the bitwise union of all simultaneous hits.
2. Start with a single class of transient states. Repeatedly split by the vector of nine successor classes or terminal labels. At depth k this distinguishes any two states with different first-hit outputs within k further readings. At a fixed point induction extends the equivalence to all lengths. The full policy drops from 787 to 316 states. Cache by policy, independent of the observation distribution.
3. Replay the actual history once per forecast. Given a clean state, integrate future normal mass for each letter. For a positive step s in hundredths of σ, the effective cut for a strict boundary k in {0,100,200,300} is (floor(k/s) + 0.5) × s / 100. Reflect for negative boundaries. This includes mass at zero and on limits. For s = 0 use k / 100. The normal integral uses a same-sign series with arguments no larger than 6.5 in magnitude.
4. Propagate transient mass through each edge with that letter's probability. Accumulate absorbed mass by terminal label. Each path contributes once even if several rules fire together. For N reduced states and horizon H, one compiled forecast costs O(history length + 9NH) time and O(N + H) working space including curves. A mass discrepancy over 1e−10 raises an error. The finite-state recurrence is exact under the model. Floating-point tails and accumulated probabilities have rounding error.
5. For each subset, compare the horizon risk at mean zero with the cap. Among feasible policies with positive detection in both directions, maximise the smaller of the two shifted probabilities. Also compute a constrained optimum retaining R1. Use 1e−12 relative slack on the cap (zero stays strict), then absolute ties within 1e−12 for detection and risk. Prefer lower risk, then smaller mask. Historical signals block selection. This is a fixed-history comparison. Repeatedly choosing a new policy using the latest data has different operating characteristics.

## Validation and failure criteria

| Check | Gate | Recorded outcome |
|---|---|---|
| Node rules, input, CLI, symmetry and boundary tests | All pass | 23 passed |
| Independent raw-window reference | ≥400 cases, error ≤2e−10 and ≥12 damaged outputs rejected | 697 cases, max 5.31e−14, 15 rejected |
| Matched synthetic designs | ≥300, at least one discrepancy over 1 percentage point per shortcut | 450, both exposed |
| Direct simulation | ≥20 cases, each within 6 binomial standard errors + 0.001 | 30 passed, max absolute deviation 0.005396 |
| CPU and memory | 100 points, 15 policies, all scenarios, <3 s per job and <384 MiB peak per process | Cold 63.41 ms, 94.23 ms with startup, peak across runs 48,396 KiB |
| Browser | No failed resources, console errors, overflow or detected accessibility violations in tested states | Four viewport sizes and 12 axe scans passed |

For continuous, stable input from startup, summing survival through 14,000 steps gives average run lengths 370.39835 (R1) and 91.75282 (all). The handbook gives approximately 371 and 91.75. The omitted expectation is bounded by remaining survival divided by the R1 probability, at most 1.36e−14 here, excluding floating-point error.

The Python reference integrates individual rounding cells via erfc and tests sorted windows without the compiled transitions. Seed 173054 covers 540 generated histories and 150 short future trees, alongside seven fixed cases. There were 691,307 future branches and 337 cases with prior signals. The comparison also checks the first-hit groups. See [results](evidence/reference.json).

Independent review exposed a decision error. Of 16,384 equally likely sign sequences of length 14, exactly 512 contain a run of eight or more. The R4 probability computed as 0.03125000000000001 failed a strict 3.125% cap. The regression counts every sequence and checks the selected mask. Review also led to preserving an imported cap when the display shortens it and reporting the R1 constraint. A test expectation for a simultaneous signal originally omitted the opposite R1 tail. The corrected test includes it.

## Matched comparisons

[Raw measurements and cases](evidence/benchmark.json) use Node 24.22.3 on Linux x64, AMD EPYC 9V74, single-threaded solver. Mulberry32 seed 547031 varies horizon, rounding and shift across 15 masks × three mean directions × ten histories. Histories deliberately include near hits. Frequencies describe this design only. Each method receives the same case and budget, with execution order rotated after warm-up.

- Reset removes history and otherwise uses the same solver.
- Independent windows retain history, integrate normal bins with Simpson quadrature and enumerate the joint event at each end time. They multiply marginal survival probabilities across end times. This shortcut ignores overlap across time while preserving dependence among rules at a given time.

| Method | Mean absolute difference vs conditional model, all 450 | Stable 150 | Stable decisions differing at 20% | Warm median per forecast |
|---|---:|---:|---:|---:|
| Conditional | reference | reference | — | 0.0194 ms |
| Reset | 5.50 pp | 6.68 pp | 22 | 0.0174 ms |
| Independent windows | 4.91 pp | 4.19 pp | 8 | 0.4312 ms |

Reset was slightly faster and tied on 219 cases. Independent windows tied on 137 and underestimated on two, so they are unsafe as a guaranteed upper bound. In case 232, R4 with a single +2.5 in history, −1σ shift, 0.05σ resolution and 12 future points gave 39.29% conditional risk against 74.11% under independence. R1 alone needs no carry. Warm full comparisons took 14.93, 15.27 and 16.21 ms with histories of length 0, 7 and 200. Timings vary with host and runtime.

As a separate check, 40,000 Box–Muller paths for each of 30 specified cases (seed 858310 + case ID) tested the raw rules on rounded observations. These 1.2 million paths check computation under the assumed distribution. They cannot measure field accuracy or correct a misspecified baseline.

## Reproduction

Use the versions in runtime.lock. Core runs require only Node. Python uses its standard library for the reference and archives. From a clean checkout or extracted source run

```sh
node cli.mjs demo | cmp - evidence/flow.json
node cli.mjs examples/flow.json --csv > ../flow.csv
node --test test.mjs
python3 -B reference.py | cmp - evidence/reference.json
node benchmark.mjs > ../rerun.json
python3 -B release.py ../bundles
```

The benchmark exits unsuccessfully on a failed budget or simulation check. Compare numerical rows separately from timings and machine metadata. The full archives use fixed entry dates and an explicit MANIFEST. The site contains only the seven files listed in release.py.

For browser checks install Chromium on PATH and run

```sh
python3 -m venv ../qa-env
../qa-env/bin/python -m pip install -r requirements.txt
npm ci --prefix qa --ignore-scripts --no-fund --no-audit
../qa-env/bin/python -B browser.py ../shots --axe qa/node_modules/axe-core/axe.min.js
```

The test stages the site under /zonecarry/, checks response bytes, exercises keyboard input, reload, language changes, JSON and CSV downloads and import, and captures English and Chinese screens at 1366, 768, 390 and 320 pixel widths. It uses axe WCAG 2.0/2.1 A and AA checks, with additional colour contrast measurements for unresolved text. See [browser results](evidence/browser.txt). Viewport emulation and automated checks leave physical devices and assistive-technology testing open.

Project code and docs use MIT. The site uses system fonts and original interface assets. Playwright (Apache-2.0) and axe-core (MPL-2.0) are for tests only. The archives exclude installed packages and browser binaries. qa/wheels.sha256 records the Linux CPython 3.12 test wheel hashes. The static app does not transmit history or load third-party resources.
