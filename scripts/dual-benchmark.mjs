import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { createMessageConnection, StreamMessageReader, StreamMessageWriter } from 'vscode-jsonrpc/node.js';
import { pathToFileURL } from 'node:url';

// Report aggregate measurements only. Never write source, locations or query results.
const [project, file] = process.argv.slice(2);
assert.equal(process.platform,'win32','PeakWorkingSet64 requires Windows');
assert.ok(project && file, 'Usage: node scripts/dual-benchmark.mjs PROJECT RELATIVE_FILE');
const root = realpathSync(project);
const target = realpathSync(path.resolve(root, file));
assert.ok(!path.isAbsolute(file) && !path.relative(root, target).startsWith('..'));
const candidate = process.env.LPC_RUST_SERVER_PATH ?? path.resolve(import.meta.dirname, '../dist/bin',
    process.platform === 'win32' ? 'lpc-language-server.exe' : 'lpc-language-server');
const positions = [];
const lines = readFileSync(target, 'utf8').split('\n');
for (const [line, text] of lines.entries()) {
    const match = /\b[A-Za-z_]\w*\b/.exec(text);
    if (match) positions.push({ file, line: line + 1, column: match.index + 1 });
}
assert.ok(positions.length >= 100, 'Choose a file with at least 100 nonempty identifier lines');
const points = Array.from({ length: 100 }, (_, i) => positions[Math.floor(i * positions.length / 100)]);

const settings = JSON.parse(readFileSync(path.join(root,'lpc-support.json'),'utf8'));
const resolvedConfig = {};
for (const line of readFileSync(path.resolve(root,settings.configHellPath ?? 'config.hell'),'utf8').split('\n')) {
    const sep = line.indexOf(':');
    const value = line.slice(sep+1).trim();
    switch (line.slice(0,sep).trim().toLowerCase()) {
        case 'include directories': resolvedConfig.includeDirectories=value.split(':').map(x=>x.trim()).filter(Boolean); break;
        case 'global include file': resolvedConfig.globalIncludeFile=value; break;
        case 'simulated efun file': resolvedConfig.simulatedEfunFile=value; break;
    }
}
const uri=pathToFileURL(target).href;
const methods=['definition','references','hover'];
async function client(protocol,cache,clients,binary) {
    const mcp=protocol==='mcp';
    const child=spawn(binary,mcp?['--mcp','--project',root]:[],{
        windowsHide:true,stdio:['pipe','pipe','ignore'],env:{...process.env,
            LPC_INDEX_CACHE_ROOT:path.join(cache,'editor'), LPC_MCP_CACHE_ROOT:path.join(cache,'ai'), LPC_MCP_AUTH_FILE:''}
    });
    const closed=once(child,'close');
    const timer=setTimeout(()=>child.kill(),600000);
    let conn, id=0, request, restored;
    clients.push({child,async close(){
        if(conn && child.exitCode===null){
            await conn.sendRequest('shutdown');
            await conn.sendNotification('exit');
            conn.dispose();
        }
        child.stdin.end();
        const [code]=await closed;
        clearTimeout(timer);
        assert.equal(code,0);
    }});
    if(mcp){
        const stream=createInterface({input:child.stdout})[Symbol.asyncIterator]();
        const send=(method,params,id)=>child.stdin.write(JSON.stringify({jsonrpc:'2.0',method,params,id})+'\n');
        async function ask(method,params){
            send(method,params,++id);
            const msg=JSON.parse((await stream.next()).value);
            assert.equal(msg.id,id);
            assert.ok(msg.result&&!msg.result.isError);
            return msg.result.structuredContent;
        }
        await ask('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'benchmark',version:'1'}});
        send('notifications/initialized',{});
        request=(method,point)=>ask('tools/call',{name:'lpc_'+method,arguments:point});
    }else{
        conn=createMessageConnection(new StreamMessageReader(child.stdout),new StreamMessageWriter(child.stdin));
        const ready=new Promise(resolve=>conn.onNotification('lpc/workspaceIndex/ready',resolve));
        conn.listen();
        await conn.sendRequest('initialize',{rootUri:pathToFileURL(root).href,processId:process.pid,capabilities:{}});
        await conn.sendNotification('initialized',{});
        await conn.sendNotification('lpc/workspaceConfigSync',{workspaceRoots:[root],workspaces:[{...settings,resolvedConfig}]});
        restored=(await Promise.race([ready,closed.then(()=>{throw Error('index exited')})])).cachedFiles;
        request=(method,point)=>conn.sendRequest('textDocument/'+method,{textDocument:{uri},
            position:{line:point.line-1,character:point.column-1},context:{includeDeclaration:true}});
    }
    const first=await request('definition',points[0]);
    return {protocol,request,restored:mcp?first.cachedFiles:restored};
}

function percentile(values,p){
    return +[...values].sort((a,b)=>a-b)[Math.ceil(values.length*p)-1].toFixed(3);
}
async function run(group,cache,full,binary=candidate){
    const clients=[];
    const start=performance.now();
    try{
        const ready=await Promise.all(group.map(protocol=>client(protocol,cache,clients,binary)));
        const ms=performance.now()-start;
        const latency={};
        if(full) await Promise.all(ready.map(async({protocol,request})=>{
            for(let i=0;i<10;i++) for(const point of points) for(const method of methods){
                const before=performance.now();
                await request(method,point);
                (latency[protocol+'.'+method]??=[]).push(performance.now()-before);
            }
        }));
        const ids=clients.map(c=>c.child.pid).join(',');
        const peakMiB=Number(execFileSync('powershell.exe',['-NoProfile','-Command',
            '(Get-Process -Id '+ids+' | Measure-Object PeakWorkingSet64 -Sum).Sum'],{windowsHide:true}))/1048576;
        return {ms,peakMiB,restored:ready.map(c=>c.restored),
            query:Object.fromEntries(Object.entries(latency).map(([k,v])=>[k,[percentile(v,.5),percentile(v,.95)]]))};
    }finally{
        await Promise.all(clients.map(c=>c.close()));
    }
}
// Recheck P95 with alternating binaries and fresh processes, excluding cold-index time.
async function compare(baseline) {
    const group=process.env.LPC_COMPARE_MODE==='lsp'?['lsp']:['lsp','mcp'];
    const cache=mkdtempSync(path.join(tmpdir(),'lpc-ab-'));
    const builds=[['baseline',baseline],['candidate',candidate]];
    try {
        for (const [key,binary] of builds) await run(group,path.join(cache,key),false,binary);
        for(let round=0;round<3;round++){
            for(const [key,binary] of builds){
                const result=await run(group,path.join(cache,key),true,binary);
                assert.ok(result.restored.every(n=>n>0));
                console.log(JSON.stringify({round,key,...result}));
            }
            builds.reverse();
        }
    } finally {
        rmSync(cache,{recursive:true,force:true});
    }
}
if (process.env.LPC_COMPARE_BINARY) {
    await compare(process.env.LPC_COMPARE_BINARY);
} else for(const group of [['lsp'],['mcp'],['lsp','mcp']]){
    const cold=[],warm=[];
    for(let i=0;i<5;i++){
        const cache=mkdtempSync(path.join(tmpdir(),'lpc-pair-'));
        try{
            cold.push(await run(group,cache,false));
            warm.push(await run(group,cache,i===4));
            assert.ok(warm.at(-1).restored.every(n=>n>0));
            console.error(group.join('+'),i+1);
        }finally{
            rmSync(cache,{recursive:true,force:true});
        }
    }
    const stats=r=>[percentile(r.map(s=>s.ms),.5),percentile(r.map(s=>s.peakMiB),1)];
    console.log(JSON.stringify({group,cold:stats(cold),warm:stats(warm),restored:warm[4].restored,query:warm[4].query}));
}
