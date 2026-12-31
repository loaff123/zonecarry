"""Check forecast() by reading raw windows and enumerating future paths.

Run with Python 3.12 and Node 24. No state merging, simulation or external modules.
"""
from copy import deepcopy
import json
from math import erfc, fsum, isfinite, sqrt
from pathlib import Path
from random import Random
import subprocess

SEED = 173054
TOL = 2e-10
BATCH = """
import {forecast} from './core.mjs'
import {readFileSync} from 'node:fs'
const inputs = JSON.parse(readFileSync(0,'utf8'))
console.log(JSON.stringify(inputs.map(args => forecast(...args))))
"""


def fired(z, end, enabled):
    """A rule is live only after its entire window is available."""
    signal = int(abs(z[end - 1]) > 3)
    if end >= 3 and abs(sorted(z[end - 3:end])[1]) > 2:
        signal |= 2
    if end >= 5:
        five = sorted(z[end - 5:end])
        if five[1] > 1 or five[3] < -1:
            signal |= 4
    if end >= 8:
        eight = z[end - 8:end]
        if min(eight) > 0 or max(eight) < 0:
            signal |= 8
    return signal & enabled


def outcomes(step, mean):
    """Integrate individual rounding cells first, then group by zone.

    A signed integer k in ±1..±3 represents magnitudes in (|k|-1, |k|].
    ±4 are unbounded tails. The exact centre has its own code 0.
    """
    def tail(x):
        return erfc(x / sqrt(2)) / 2

    buckets = {k: [] for k in range(-4, 5)}
    if step == 0:
        for sign in [-1, 1]:
            for k in range(1, 5):
                lo = tail(k - 1 - sign * mean)
                hi = tail(k - sign * mean) if k < 4 else 0
                buckets[sign * k].append(lo - hi)
    else:
        radius = step / 200
        buckets[0].append(tail(-radius - mean) - tail(radius - mean))
        for sign in [-1, 1]:
            centre = step
            while centre <= 300:
                k = (centre + 99) // 100
                u = centre / 100 - sign * mean
                buckets[sign * k].append(tail(u - radius) - tail(u + radius))
                centre += step
            buckets[sign * 4].append(tail(centre / 100 - radius - sign * mean))
    q = [(k, fsum(cells)) for k, cells in buckets.items() if cells]
    assert abs(fsum(p for _, p in q) - 1) < 2e-14 and all(p > 0 for _, p in q)
    return q


def oracle(x, enabled, mean):
    path = list(x['history'])
    for end in range(1, len(path) + 1):
        mask = fired(path, end, enabled)
        if mask:
            return {'at': end, 'mask': mask}, 0
    q = outcomes(x['step'], mean)
    hits = [0.] * 16
    first = [0.] * x['horizon']
    edges = 0

    def walk(t, mass):
        nonlocal edges
        for value, p in q:
            edges += 1
            path.append(value)
            signal = fired(path, len(path), enabled)
            if signal:
                first[t] += mass * p
                hits[signal] += mass * p
            elif t + 1 == len(first):
                hits[0] += mass * p
            else:
                walk(t + 1, mass * p)
            path.pop()

    walk(0, 1.)
    curve = [fsum(first[:t + 1]) for t in range(len(first))]
    assert abs(fsum(hits) - 1) < TOL
    return {'at': 0, 'hits': hits, 'curve': curve}, edges


def check(actual, reference):
    assert isinstance(actual, dict)
    assert type(actual.get('at')) is int and actual['at'] == reference['at']
    if reference['at']:
        assert type(actual.get('mask')) is int and actual['mask'] == reference['mask']
        return 0.
    worst = 0.
    for key in ('curve', 'hits'):
        values = actual.get(key)
        assert isinstance(values, list) and len(values) == len(reference[key])
        for a, b in zip(values, reference[key], strict=True):
            assert type(a) in (float, int) and isfinite(a) and -TOL <= a <= 1 + TOL
            worst = max(worst, abs(a - b))
    assert abs(fsum(actual['hits']) - 1) <= TOL
    assert worst <= TOL, worst
    return worst


def case(history, mask, horizon, step, mean):
    return (dict(history=history, horizon=horizon, step=step,
                 shift=abs(mean) or 1, cap=0.2), mask, mean)


def fixtures():
    # With seven positive observations, one extreme value can fire all four.
    prefix = [.1] * 4 + [1.1, 1.1, 2.1]
    yield 'fixed', case(prefix, 15, 5, 25, 1)
    yield 'fixed', case(prefix + [3.1], 15, 5, 25, 1)
    yield 'fixed', case([-v for v in prefix] + [-3.1], 15, 5, 25, -1)
    yield 'fixed', case([0] * 199 + [3.000000000000001], 15, 1, 100, 0)
    yield 'fixed', case([2.1, 2.1], 2, 3, 0, 0)
    yield 'fixed', case([1.1] * 4, 4, 3, 7, 0)
    yield 'fixed', case([.1] * 7 + [0], 8, 2, 100, 0)
    rng = Random(SEED)
    magnitudes = [0., .01, .99, 1., 1.01, 1.99, 2., 2.01, 2.99, 3., 3.01]
    for i in range(540):
        length = rng.randrange(201 if i % 3 == 0 else 17)
        z = [rng.choice((-1, 1)) * rng.choice(magnitudes) for _ in range(length)]
        yield 'path', case(z, i % 15 + 1, 1, rng.randrange(101), rng.choice((-3, 0, 3)))
    for i in range(150):
        mask = i % 15 + 1
        z = []
        for _ in range(rng.randrange(13)):
            for _ in range(10):
                z.append(rng.choice((-1, 1)) * rng.choice(magnitudes))
                if not fired(z, len(z), mask):
                    break
                z.pop()
            else:
                z.append(0.)
        step = rng.choice([0, 1, 3, 10, 20, 33, 50, 67, 99, 100, rng.randrange(101)])
        mean = rng.choice([-3, -1.7, -.1, 0, .1, .8, 3])
        yield 'tree', case(z, mask, 5 if i < 15 else rng.randrange(2, 5), step, mean)


def corruptions(reports, expected):
    assert expected[0]['hits'][15] > 0
    assert expected[1] == {'at': 8, 'mask': 15}
    assert expected[2] == expected[1]
    faults = [
        (1, 'at', None, 7), (1, 'mask', None, 1), (2, 'mask', None, 7),
        (0, 'at', None, 1), (0, 'hits', None, [1.] + [0.] * 14),
        (0, 'curve', None, []), (0, 'curve', 0, 0.), (0, 'curve', 1, None),
        (0, 'curve', 2, float('nan')), (0, 'hits', 0, 0.),
        (0, 'hits', 15, 0.), (0, 'hits', 1, -0.5), (0, 'hits', 2, False),
        (0, 'curve', 4, expected[0]['curve'][4] + 10 * TOL),
        (0, 'hits', None, list(reversed(expected[0]['hits']))),
    ]
    for i, k, sub, value in faults:
        broken = deepcopy(reports[i])
        if sub is None:
            broken[k] = value
        else:
            broken[k][sub] = value
        try:
            check(broken, expected[i])
        except AssertionError:
            continue
        raise ValueError(f'Undetected corruption {i}, {k}, {sub}')
    return len(faults)


def main():
    if not __debug__:
        raise RuntimeError('Run the verifier without -O')
    kinds, inputs = zip(*fixtures())
    output = subprocess.run(['node', '--input-type=module', '-e', BATCH],
                            cwd=Path(__file__).resolve().parent,
                            input=json.dumps(inputs), text=True, check=True,
                            stdout=subprocess.PIPE, timeout=90)
    reports = json.loads(output.stdout)
    expected, worst, edges = [], 0., 0
    for i, (job, result) in enumerate(zip(inputs, reports, strict=True)):
        ref, work = oracle(*job)
        expected.append(ref)
        edges += work
        try:
            worst = max(worst, check(result, ref))
        except AssertionError:
            print(json.dumps(dict(index=i, job=job, expected=ref, received=result)))
            raise
    print(json.dumps(dict(seed=SEED, cases=len(inputs), seeded_paths=kinds.count('path'),
                          seeded_trees=kinds.count('tree'), fixed=kinds.count('fixed'),
                          observed_signals=sum(r['at'] > 0 for r in expected),
                          future_branches=edges, max_error=worst, tolerance=TOL,
                          rejected=corruptions(reports, expected)), sort_keys=True))


if __name__ == '__main__':
    main()
