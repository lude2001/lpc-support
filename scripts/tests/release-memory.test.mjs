import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { checkMemory } from '../release-memory.mjs';

const KiB = 1024;
const trace = JSON.parse(readFileSync(new URL('../../docs/ai-064-heap.json', import.meta.url), 'utf8'));
const before = [3000 * KiB, 54000 * KiB];
const after = [3400 * KiB, before[1]];
const samples = Array.from({ length: 20 }, () => after);
const input = { before, after, samples, fingerprint: trace.sha256, continuous: true, trace };

test('verified heap evidence permits bounded growth only for the matching continuous run', () => {
    const result = checkMemory(input);
    assert.deepEqual(result.failures, []);
    assert.equal(result.evidence.reclaimedBytes, 412 * KiB);
    for (const override of [{ fingerprint: 'a'.repeat(64) }, { continuous: false }, { trace: null }]) {
        assert.match(checkMemory({ ...input, ...override }).failures[0], /heap investigation/);
    }
});

test('missing snapshots, accumulating allocations or absent reclamation invalidate evidence', () => {
    for (const change of [
        data => data.snapshots.pop(),
        data => data.snapshots[10][0]++,
        data => data.snapshots[10][1]++,
        data => data.snapshots[20][2]++,
        data => data.reclaimedBytes = 0,
    ]) {
        const copy = structuredClone(trace);
        change(copy);
        assert.equal(checkMemory({ ...input, trace: copy }).failures.length, 1);
    }
});

test('the absolute ceiling applies independently of percentage and heap evidence', () => {
    for (const baseline of [3000 * KiB, 10000 * KiB]) {
        const run = extra => checkMemory({ ...input, before: [baseline, before[1]],
            after: [baseline + 768 * KiB + extra, before[1]] });
        assert.deepEqual(run(0).failures, []);
        assert.match(run(1).failures[0], /768 KiB/);
    }
});

test('steady growth triggers even below 10%, while isolated peaks do not', () => {
    const run = step => checkMemory({ ...input, after: [before[0] + step * 4, before[1]],
        samples: samples.map((_, i) => [before[0] + Math.floor(i / 4) * step, before[1]]) });
    assert.match(run(32 * KiB).failures[0], /Sustained/);
    assert.deepEqual(run(32 * KiB - 1).failures, []);
    const spike = checkMemory({ ...input, samples: samples.map((p, i) => i === 19 ? [p[0] * 2, p[1]] : p) });
    assert.deepEqual(spike.medians, Array(5).fill(after[0]));
    assert.deepEqual(spike.failures, []);
});

test('10% is inclusive and comparisons do not round down fractional excess', () => {
    const run = (mcp, driver) => checkMemory({ ...input, trace: undefined,
        after: [3300 * KiB + mcp, 59400 * KiB + driver] });
    assert.deepEqual(run(0, 0).failures, []);
    assert.match(run(1, 0).failures[0], /MCP/);
    assert.match(run(0, 1).failures[0], /Driver/);
});

test('incomplete or invalid measurements fail closed', () => {
    assert.throws(() => checkMemory({ ...input, samples: samples.slice(1) }), /Expected/);
    assert.throws(() => checkMemory({ ...input, after: [NaN, 1] }), /Invalid/);
    assert.throws(() => checkMemory({ ...input, before: [1, 0] }), /Invalid/);
});

test('the second 0.64 run still raises a trend alert despite matching heap evidence', () => {
    const pair = kib => [kib * KiB, before[1]];
    const result = checkMemory({
        ...input, before: pair(2908), after: pair(3312),
        samples: [
            2924, 2920, 2892, 2888, 3096, 3100, 3168, 3172, 3172, 3240,
            3024, 3240, 3240, 3240, 3244, 3244, 3244, 3312, 3312, 3312,
        ].map(pair),
    });
    assert.deepEqual(result.medians.map(n => n / KiB), [2906, 3134, 3206, 3242, 3312]);
    assert.deepEqual(result.failures, ['Sustained MCP growth across five blocks']);
});
