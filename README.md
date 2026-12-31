# ZoneCarry

[Open ZoneCarry](https://loaff123.github.io/zonecarry/) · [简体中文](#简体中文)

Five flow readings above the centre line carry into the next shift. With all four Western Electric rules enabled, the model gives a **31.46%** chance of a signal over the next 25 readings from a stable process. Clearing the chart gives **21.95%**. The difference comes from the unfinished runs and windows at handover.

Use ZoneCarry to compare proposed monitoring protocols before adoption. It computes first-signal probabilities locally in your browser or in Node, including overlapping tests, tied readings, simultaneous signals and an optional change in gauge resolution.

## Try it

```sh
node cli.mjs demo --csv
```

Node 24 needs no packages or internet access. Run `node cli.mjs examples/flow.json` for the complete curves or pipe a case to `node cli.mjs -`. To use the browser interface from a checkout, run `python3 -m http.server 8080 --bind 127.0.0.1` and visit [the local site](http://127.0.0.1:8080/). Use HTTP for JavaScript modules. The interface can save and reload inputs. Treat downloaded files as process records.

Try seven positive readings of 0.2σ, a horizon of one and R4 alone. The chance of an eighth positive under a stable process is 50%. Set future resolution to 1σ and the chance drops to 30.85% because a reading rounded to zero breaks the run. The recorded history stays fixed.

## Read the comparison

The [NIST flow example](https://www.itl.nist.gov/div898/handbook/pmc/section3/pmc322.htm) uses ten published readings. The table assumes independent normal observations, known limits, continuous future readings and a sustained shift starting at the next reading. A signal under the stable model counts as a false alarm. Detection is the chance of any signal under the shifted model, regardless of which side triggers it.

| Protocol | Stable | Shift −1σ | Shift +1σ |
|---|---:|---:|---:|
| All four | 31.46% | 97.35% | 98.62% |
| R2 + R3 | 11.24% | 90.19% | 90.58% |
| R1 + R2 | 10.32% | 72.52% | 72.52% |

For the illustrative 12% cap, R2 + R3 maximises the lower detection probability across the two directions. This choice drops single-point protection. If R1 is mandatory, the separate constrained comparison picks R1 + R2. A historical signal under any of the four rules suspends both selections. Investigate signals under the agreed protocol. Do not clear history or change rules to dismiss an alarm.

### Input and output

Supply only the five fields below as UTF-8 JSON up to 64 KiB. Use a fixed reference centre and standard deviation to calculate each z score.

```json
{"history":[0.2,0.2,0.2,0.2,0.2,0.2,0.2],"step":0,"horizon":1,"shift":1,"cap":0.12}
```

- `history` holds 0–200 recorded z scores in chronological order, each within ±100. Start at a known chart restart. Omitting older observations can hide alarms.
- `step` is an integer from 0 to 100 in **hundredths of σ**. Zero means continuous. The browser displays σ units. Nonzero steps round future values to the nearest tick on a grid centred at zero.
- `horizon` is 1–100 future observations. `shift` is the magnitude in σ from 0.1 to 3. `cap` is a probability from 0 to 1, displayed as a percentage.

Add rule bits to decode a policy mask. R1 (1) requires one point beyond ±3σ. R2 (2) needs at least two of three beyond 2σ on the same side. R3 (4) needs at least four of five beyond 1σ on the same side. R4 (8) needs eight in a row strictly on one side of zero. Only complete windows count. Equality never crosses a limit.

`best` and `bestWithR1` are masks or null. Each policy reports its first historical signal as `prior` with a one-based index and triggering mask, or returns `steady`, `reset`, `up` and `down`. A curve starts at observation one and accumulates first hits. At the horizon, `hits[0]` is survival and `hits[1..15]` separate mutually exclusive first-hit groups. CSV summarises all 15 policies. Blank probabilities indicate a prior hit.

### Scope and checks

The example estimates its limits from the same ten values for illustration. Use independently validated limits in practice. Correlation, uncertain calibration, drifting means, offset grids and repeated adaptive rule changes fall outside the model. No plant performance claim is implied.

Run `node --test test.mjs` and `python3 -B reference.py`. See [technical report and reproduction guide](REPORT.md), [full example output](evidence/flow.json) and [MIT licence](LICENSE).

## 简体中文

交班时，流量控制图上已经连续五点高于中心线。假定过程稳定、未来读数独立且服从正态分布，四条规则全开时，接下来 25 点至少报警一次的概率为 **31.46%**。清空历史后算出的概率为 **21.95%**。差异来自跨班次的连续同侧读数和重叠窗口。

用 Node 24 运行 `node cli.mjs demo --csv` 即可离线比较全部 15 种组合。运行 `node cli.mjs examples/flow.json` 可查看完整曲线。也可在源码目录运行 `python3 -m http.server 8080 --bind 127.0.0.1`，打开[本机页面](http://127.0.0.1:8080/)并切换中文。数据在浏览器内计算，导出文件需要妥善保管。

试着输入七个 0.2，观察未来一点，单看 R4。连续测量时，下一点仍在中心线上方的概率为 50%。把未来分辨率设成 1σ 后，部分读数会舍入为零并中断连续计数，概率降至 30.85%。历史读数保持原样。

JSON 的 history 按时间顺序填写从已知重启点开始的标准化读数，最多 200 点。step 以 0.01σ 为单位，零表示连续读数。horizon 为未来 1–100 点，shift 为持续均值偏移的绝对值，cap 为误报概率上限，12% 写成 0.12。规则掩码按位相加。R1 为单点越过 3σ，R2 为三点中至少两点同侧越过 2σ，R3 为五点中至少四点同侧越过 1σ，R4 为连续八点严格同侧。只检查完整窗口，压线不算越界。

默认案例设定 12% 误报上限和 ±1σ 偏移。R2 + R3 的较弱方向检出率为 90.19%，但会失去单点越界保护。要求保留 R1 时，R1 + R2 的较弱方向检出率为 72.52%。已有历史报警时暂停推荐，应按既定规程调查。

示例使用 NIST 公开的十个流量读数，同一组读数估计的基准只供演示。生产使用前应独立验证控制限。模型未覆盖自相关、基准不确定性、漂移或反复动态选规。运行 `node --test test.mjs` 和 `python3 -B reference.py` 可复核核心结果。详见[技术报告](REPORT.md)和 [MIT 许可](LICENSE)。
