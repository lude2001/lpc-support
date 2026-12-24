import assert from 'node:assert/strict';

const KiB = 1024;

function hasStableHeap(trace) {
    return trace?.snapshots?.length === 21 && trace.snapshots.every(([cycle, count, bytes], i) =>
        cycle === i * 5 && Number.isSafeInteger(count) && count > 0 &&
        count === trace.snapshots[0][1] && Number.isSafeInteger(bytes) && bytes > 0 &&
        bytes - trace.snapshots[0][2] === String(5 + cycle).length - 1) &&
        Number.isSafeInteger(trace.reclaimedBytes) && trace.reclaimedBytes > 0;
}

export function checkMemory({ fingerprint, before, after, samples, continuous, trace }) {
    assert.equal(samples.length, 20, 'Expected one sample every five cycles');
    for (const pair of [before, after, ...samples]) {
        assert.ok(Array.isArray(pair) && pair.length === 2 &&
            pair.every(n => Number.isSafeInteger(n) && n > 0), 'Invalid memory sample');
    }
    const delta = after.map((n, i) => n - before[i]);
    const medians = [];
    for (let i = 0; i < samples.length; i += 4) {
        const block = samples.slice(i, i + 4).map(pair => pair[0]).sort((a, b) => a - b);
        medians.push((block[1] + block[2]) / 2);
    }
    const failures = [];
    if (delta[1] * 10 > before[1]) failures.push('Driver growth exceeds 10%');
    if (delta[0] > 768 * KiB) failures.push('MCP growth exceeds 768 KiB');
    if (medians.every((n, i) => i === 0 || n > medians[i - 1]) &&
        medians.at(-1) - medians[0] >= 128 * KiB) {
        failures.push('Sustained MCP growth across five blocks');
    }
    const needsEvidence = delta[0] * 10 > before[0];
    const evidence = needsEvidence && continuous && /^[a-f0-9]{64}$/.test(fingerprint) &&
        fingerprint === trace?.sha256 && hasStableHeap(trace)
        ? { sha256: fingerprint, reclaimedBytes: trace.reclaimedBytes } : null;
    if (needsEvidence && !evidence) failures.push('MCP growth exceeds 10% without matching heap investigation');
    return { delta, medians, evidence, failures };
}
