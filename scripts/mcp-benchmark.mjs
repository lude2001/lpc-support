import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';

// Report aggregate measurements only. Never write source, locations or query results.
const [project, file] = process.argv.slice(2);
assert.ok(project && file, 'Usage: node scripts/mcp-benchmark.mjs PROJECT RELATIVE_FILE');
const root = realpathSync(project);
const target = realpathSync(path.resolve(root, file));
assert.ok(!path.isAbsolute(file) && !path.relative(root, target).startsWith('..'));
const binary = process.env.LPC_RUST_SERVER_PATH ?? path.resolve(import.meta.dirname, '../dist/bin',
    process.platform === 'win32' ? 'lpc-language-server.exe' : 'lpc-language-server');
const positions = [];
const lines = readFileSync(target, 'utf8').split('\n');
for (const [line, text] of lines.entries()) {
    const match = /\b[A-Za-z_]\w*\b/.exec(text);
    if (match) positions.push({ file, line: line + 1, column: match.index + 1 });
}
assert.ok(positions.length >= 100, 'Choose a file with at least 100 nonempty identifier lines');
const points = Array.from({ length: 100 }, (_, i) => positions[Math.floor(i * positions.length / 100)]);
const latency = { lpc_definition: [], lpc_references: [], lpc_hover: [] };
function percentile(values, p) {
    return Number([...values].sort((a,b) => a-b)[Math.ceil(values.length*p)-1].toFixed(3));
}

function peakBytes(pid) {
    if (process.platform === 'win32') return Number(execFileSync('powershell.exe',
        ['-NoProfile', '-Command', '(Get-Process -Id ' + pid + ').PeakWorkingSet64'], { windowsHide: true }));
    if (process.platform === 'linux') return Number(/VmHWM:\s*(\d+)/.exec(readFileSync('/proc/' + pid + '/status','utf8'))[1])*1024;
    return null;
}

async function measure(cache, full) {
    const start = performance.now();
    const child = spawn(binary, ['--mcp','--project',root], {
        windowsHide:true, stdio:['pipe','pipe','ignore'], env:{...process.env,LPC_MCP_CACHE_ROOT:cache}
    });
    const exit = once(child,'close');
    const timeout = setTimeout(() => child.kill(), 600000);
    const stream = createInterface({ input:child.stdout })[Symbol.asyncIterator]();
    let id = 0;
    const send = (method, params, id) => child.stdin.write(JSON.stringify({jsonrpc:'2.0',method,params,id})+'\n');
    async function ask(method,params) {
        send(method,params,++id);
        const reply = JSON.parse((await stream.next()).value);
        assert.equal(reply.id,id);
        assert.ok(reply.result && !reply.result.isError, 'MCP request failed');
        return reply.result.structuredContent;
    }
    try {
        await ask('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'benchmark',version:'1'}});
        send('notifications/initialized',{});
        const first = await ask('tools/call',{name:'lpc_definition',arguments:points[0]});
        const readyMs = performance.now()-start;
        let last = first;
        if (full) {
            for (let round=0; round<10; round++) {
                for (const point of points) {
                    for (const [name, samples] of Object.entries(latency)) {
                        const before = performance.now();
                        last = await ask('tools/call',{name,arguments:point});
                        samples.push(performance.now()-before);
                    }
                }
            }
        }
        return {readyMs, cachedFiles:first.cachedFiles, peakBytes:peakBytes(child.pid), invalidations:last.invalidations};
    } finally {
        child.stdin.end();
        const [code] = await exit;
        clearTimeout(timeout);
        assert.equal(code,0);
    }
}

const cold = [], warm = [];
for (let i=0;i<5;i++) {
    const cache = mkdtempSync(path.join(tmpdir(),'lpc-mcp-bench-'));
    try {
        cold.push(await measure(cache,false));
        warm.push(await measure(cache,i===4));
        assert.ok(warm.at(-1).cachedFiles > 0, 'No snapshot restored');
        console.error('Completed startup pair', i+1);
    } finally {
        rmSync(cache,{recursive:true,force:true});
    }
}
const summary = runs => ({
    startupMedianMs:percentile(runs.map(r=>r.readyMs),0.5),
    peakBytes:runs[0].peakBytes===null ? null : Math.max(...runs.map(r=>r.peakBytes)),
    invalidations:runs.reduce((n,r)=>n+r.invalidations,0),
    restored:runs.at(-1).cachedFiles
});
console.log(JSON.stringify({cold:summary(cold),warm:summary(warm),
    queries:Object.fromEntries(Object.entries(latency).map(([key,samples])=>
        [key,{count:samples.length,p50Ms:percentile(samples,0.5),p95Ms:percentile(samples,0.95)}]))},null,2));
