import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { checkMemory } from './release-memory.mjs';

const continuous = process.argv.includes('--continuous');
const duration = continuous ? 0 : 2 * 60 * 60 * 1000;
const cycles = 100;

function memory(pids) {
    const script = pids.map(pid => '(Get-Process -Id '+pid+').PrivateMemorySize64').join(';');
    const bytes = execFileSync('powershell.exe',['-NoProfile','-Command',script],
        {windowsHide:true,encoding:'utf8',timeout:10000}).trim().split(/\s+/).map(Number);
    assert.ok(bytes.length===pids.length && bytes.every(n=>n>0));
    return bytes;
}

export async function soakTest({call,attach,cmd,stop,done,bp,file,line,pulse,binary,pids}) {
    const fingerprint = createHash('sha256').update(readFileSync(binary)).digest('hex');
    let sets = 0;
    async function mixed() {
        const point = {file,line,column:17};
        const defs = await call('definition',point);
        assert.ok(defs.items.some(item=>item.file===file));
        const refs = await call('references',point);
        assert.ok(refs.items.length>=2);
        assert.ok((await call('hover',point)).items.length);
        assert.ok((await call('symbols',{file,query:'hit'})).items.length);
        assert.equal((await call('diagnostics',{file})).indexState,'ready');
        sets++;
    }
    async function cycle() {
        await attach();
        try {
            await cmd('breakpoint',{...bp,hitCondition:'== 1'});
            const {generation} = await stop();
            assert.equal((await cmd('stack',{generation})).stackFrames[0].line,line);
            await cmd('continue',{generation});
            const result = (await done()).test;
            assert.equal(result.ok,true);
            assert.equal(result.observations.actual,110);
        } finally {
            assert.equal((await cmd('disconnect')).heartbeatVerified,true);
        }
    }
    async function sample() {
        const samples=[];
        for(let i=0;i<5;i++){
            await mixed();
            samples.push(memory(pids));
        }
        return pids.map((_,j)=>samples.map(s=>s[j]).sort((a,b)=>a-b)[2]);
    }

    console.log('Starting warm-up',fingerprint);
    for(let i=0;i<5;i++){await mixed(); await cycle();}
    const before=await sample();
    const start=performance.now();
    const firstPulse=pulse();
    let completed=0;
    const samples=[];
    sets=0;
    console.log(JSON.stringify({started:new Date().toISOString(),before,continuous}));
    while(performance.now()-start<duration || completed<cycles){
        await mixed();
        if(completed<cycles && performance.now()-start>=completed*duration/cycles){
            await cycle();
            completed++;
            if(completed%5===0) {
                const bytes = memory(pids);
                samples.push(bytes);
                console.log(JSON.stringify({cycles:completed,sets,elapsed:Math.floor((performance.now()-start)/1000),bytes}));
            }
        }
        if (!continuous) await delay(1000);
    }
    const elapsed=Math.floor((performance.now()-start)/1000);
    const queries=sets*5;
    const after=await sample();
    const growth=after.map((bytes,i)=>+(100*(bytes/before[i]-1)).toFixed(2));
    const trace = JSON.parse(readFileSync(new URL('../docs/ai-064-heap.json', import.meta.url), 'utf8'));
    const assessment = checkMemory({ fingerprint, before, after, samples, continuous, trace });
    console.log(JSON.stringify({elapsed,queries,cycles:completed,before,after,growth,pulses:pulse()-firstPulse,assessment}));
    assert.ok(queries >= (continuous ? 5 * cycles : 30000),'Insufficient active sampling');
    assert.ok(pulse()-firstPulse >= (continuous ? cycles : 6000),'Insufficient heartbeat progress');
    assert.equal(assessment.failures.length, 0, assessment.failures.join('; '));
}
