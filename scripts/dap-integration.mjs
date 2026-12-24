import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';

assert.equal(process.platform, 'win32', 'Requires the Windows FluffOS compile service');
const [dist, suite] = process.argv.slice(2).filter(arg=>!arg.startsWith('--'));
const soak = process.argv.includes('--soak');
const interactive = process.argv.includes('--interactive');
assert.ok(dist && suite, 'Usage: npm run test:dap-smoke -- <driver-dist> <FluffOS-testsuite>');
const binary = path.resolve(process.env.LPC_RUST_SERVER_PATH || 'dist/bin/lpc-language-server.exe');
const driver = path.resolve(dist, 'driver.exe');
const lpccp = path.resolve(dist, 'lpccp.exe');
const temp = mkdtempSync(path.join(tmpdir(), 'lpc-runtime-'));
const root = path.join(temp, 'suite');
const config = path.join(root, 'etc', 'config.test');
const auth = path.join(temp, 'policy.json');
const write = (name, data) => writeFileSync(path.join(root, name), data, 'utf8');
const port = 45000 + (process.pid % 1000);
let child, closed;
const drivers = [];
const watchdog = setTimeout(() => {
    child?.kill();
    for (const { process } of drivers) process.kill();
}, soak ? 7500000 : interactive ? 1200000 : 120000+Number(process.env.LPC_DAP_CYCLES||0)*6000);
async function boot(cwd, configFile) {
    const process = spawn(driver, [configFile], { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    drivers.push({ process, closed: once(process, 'close') });
    let startup = '';
    for (const stream of [process.stdout, process.stderr]) {
        stream.on('data', bytes => { startup = (startup + bytes).slice(-8192); });
    }
    for (let i = 0; i < 200 && !startup.includes('Initializations complete') && process.exitCode === null; i++) {
        await delay(100);
    }
    assert.ok(startup.includes('Initializations complete'), 'Isolated driver did not start');
    return process;
}

const debugPort = port + 3000;
const token = randomBytes(24).toString('hex');
const file = 'checks/timer.c';
const timer = fixed => `#include "/checks/limit.h"
int deadline;
int recoveries;
string password = "redaction-marker";
mapping nested = (["rows": ({ 17, 22 })]);
int expiry(int now) {
    int target = limit(now);
    return target;
}
void hit(int now) {
    int old = deadline;
    ${fixed ? 'if (now < deadline) return;' : ''}
    deadline = expiry(now);
    old++;
}
void recover(int now) {
    if (deadline && deadline <= now) {
        deadline = 0;
        recoveries++;
    }
}
int query_deadline() { return deadline; }
string dev_test() {
    int actual, ok;
    object other;
    deadline = recoveries = 0;
    hit(100);
    ok = deadline == 110;
    hit(103);
    actual = deadline;
    recover(109);
    ok = ok && deadline == 110;
    recover(110);
    recover(110);
    ok = ok && !deadline && recoveries == 1;
    hit(120);
    other = clone_object("/checks/timer");
    other->hit(128);
    ok = ok && deadline == 130 && other->query_deadline() == 138;
    destruct(other);
    return efun::json_encode((["ok": ok && actual == 110, "actual": actual, "expected": 110]));
}
`;
const line = timer(false).split('\n').findIndex(s=>s.includes('deadline = expiry'))+1;
const master = 'single/master.lpc';
const heartbeat = 'data/dap-pulse';
const pulse = () => Number(readFileSync(path.join(root,heartbeat),'utf8'));

async function run() {
    cpSync(path.resolve(suite), root, { recursive: true });
    mkdirSync(path.join(root, 'checks'));
    const cfg = readFileSync(config, 'utf8')
        .replace(/^mud ip\s*:.*$/m, 'mud ip : 127.0.0.1')
        .replace(/^port number\s*:.*$/m, 'port number : ' + port)
        .replace(/^external_(?:port|cmd)_.*$/gm, '')
        .replace(/^debugger .*$/gm, '')
        .replace(/^websocket http dir\s*:.*$/m, 'websocket http dir : /')
        .replace(/^mudlib directory\s*:.*$/m, 'mudlib directory : ' + root.replaceAll('\\', '/'));
    assert.ok(cfg.includes('mud ip : 127.0.0.1') && cfg.includes('port number : ' + port));
    // Bind a port owned by the harness to check that a wrong PID is rejected.
    const fakeConfig=path.join(root,'etc','unsupported.test');
    const fakePort=port-2000;
    writeFileSync(fakeConfig,cfg+'\ndebugger port : '+fakePort+'\ndebugger password : placeholder\n');
    writeFileSync(config, cfg+'\ndebugger port : '+debugPort+'\ndebugger password : '+token+'\n');
    write(master,readFileSync(path.join(root,master),'utf8').replace('if (remote_ip == "DENY_ME_DEBUGGER")','if (file_size("/data/deny-dap") >= 0 || remote_ip == "DENY_ME_DEBUGGER")').replace('return items;', 'load_object("/checks/pulse"); return items;'));
    write('checks/pulse.c',`int ticks;
void tick(){write_file("/data/dap-pulse",sprintf("%d", ++ticks),1);call_out("tick",1);}
void create(){tick();}`);
    write('checks/limit.h','int limit(int now) {\n    return now + 10;\n}\n');
    write('checks/swap.c', 'string dev_test(){ recompile_object(find_object("/checks/timer")); return "{\\"ok\\":true}"; }');
    if (interactive) {
        const { challenge } = await import('./ai-acceptance.mjs');
        challenge(write,timer(false));
    } else write(file,timer(soak));
    const server = await boot(root, config);
    const started = execFileSync('powershell.exe',['-NoProfile','-Command',
        '(Get-Process -Id '+server.pid+').StartTime.ToUniversalTime().ToFileTimeUtc()'],{windowsHide:true,encoding:'utf8'}).trim();
    const grant = { project:root, driver, lpccp, config, pid:server.pid, started,
        directories:['checks'], allow:['compile','test','reload'] };
    const authorize = overrides => writeFileSync(auth, JSON.stringify({instances:{dev:{...grant,...overrides}}}));
    const debug={port:debugPort,token,heartbeat,pauseSeconds:interactive?30:15};
    authorize({debug});
    async function client(){
        child = spawn(binary,['--mcp','--project',root],{cwd:temp,windowsHide:true,
            env:{...process.env,LPC_MCP_AUTH_FILE:auth},stdio:['pipe','pipe','inherit']});
        closed = once(child,'close');
        const lines = createInterface({input:child.stdout})[Symbol.asyncIterator]();
        let sequence=0;
        async function ask(method,params) {
            child.stdin.write(JSON.stringify({jsonrpc:'2.0',method,params,id:++sequence})+'\n');
            const message=JSON.parse((await lines.next()).value);
            assert.equal(message.id,sequence);
            assert.ok(!message.error,JSON.stringify(message.error));
            return message.result;
        }
        await ask('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'dap-test',version:'1'}});
        child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
        assert.equal((await ask('tools/list',{})).tools.length,21);
        return async (op,args={},ok=true)=>{
            const reply=await ask('tools/call',{name:'lpc_'+op,arguments:args});
            const data=reply.structuredContent;
            assert.ok(!JSON.stringify(data).includes(token)&&!JSON.stringify(data).includes('redaction-marker'),'sensitive field leaked');
            assert.equal(reply.isError,!ok,op+' '+data.reason);
            return data;
        };
    }
    async function codexClient(){
        const home=path.join(temp,'codex');
        mkdirSync(home);
        writeFileSync(path.join(home,'config.toml'),[
            '[mcp_servers.lpc]',
            'command = '+JSON.stringify(binary),
            'args = '+JSON.stringify(['--mcp','--project',root]),
            '[mcp_servers.lpc.env]',
            'LPC_MCP_AUTH_FILE = '+JSON.stringify(auth)
        ].join('\n'));
        child=spawn('codex.exe',['app-server'],{cwd:home,windowsHide:true,
            env:{...process.env,CODEX_HOME:home},stdio:['pipe','pipe','ignore']});
        closed=once(child,'close');
        const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
        let id=0;
        const send=(method,params,id)=>child.stdin.write(JSON.stringify({jsonrpc:'2.0',method,params,id})+'\n');
        async function rpc(method,params){
            send(method,params,++id);
            for(;;){
                const msg=JSON.parse((await lines.next()).value);
                if(msg.id!==id)continue;
                assert.ok(!msg.error,'Codex RPC failed: '+method);
                return msg.result;
            }
        }
        await rpc('initialize',{clientInfo:{name:'lpc_dap_test',version:'1'},capabilities:{experimentalApi:true}});
        send('initialized',{});
        const {thread}=await rpc('thread/start',{ephemeral:true,cwd:home,sandbox:'read-only',approvalPolicy:'never'});
        return async(op,args={},ok=true)=>{
            const result=await rpc('mcpServer/tool/call',{threadId:thread.id,server:'lpc',tool:'lpc_'+op,arguments:args});
            const data=result.structuredContent??JSON.parse(result.content[0].text);
            assert.equal(!!result.isError,!ok,op+' '+data.reason);
            return data;
        };
    }
    let call=await (process.argv.includes('--codex')?codexClient():client());
    const instance='dev';
    const target={instance,file};
    let session;
    const cmd=(op,args={},ok=true)=>call(op,{session,...args},ok);
    async function attach(){
        ({session}=await call('attach',{instance}));
    }
    async function wait(predicate){
        for(let i=0;i<150;i++){
            const status=await cmd('debug_status');
            if(predicate(status))return status;
            if(!status.testRunning&&!status.paused) throw Error('Unexpected test end: '+status.test?.reason);
            await delay(30);
        }
        throw Error('No state transition');
    }
    const stop=async()=>{
        await cmd('test',target);
        return wait(s=>s.paused);
    };
    const done=()=>wait(s=>!s.testRunning);
    const bp={file,line};
    if (interactive) {
        const { drive } = await import('./ai-acceptance.mjs');
        return drive(root,call);
    }
    if (soak) {
        const { soakTest } = await import('./release-soak.mjs');
        return soakTest({call, attach, cmd, stop, done, bp, file, line, pulse,
            binary, pids:[child.pid,server.pid]});
    }
    if (process.argv.includes('--editor')) {
        write('lpc-support.json', JSON.stringify({version:1,configHellPath:'etc/config.test'}));
        write('checks/fault.lpc','string dev_test(){error("fixture fault");return "{}";}');
        write('checks/中文 sample.lpc','int sample(){return 1;}');
        const { host } = await import('./editor-host.mjs');
        return host({ root,temp,lpccp,config,auth });
    }
    if (process.argv.includes('--handoff')) {
        const { handoff } = await import('./editor-handoff.mjs');
        return handoff({ binary, root, auth, call, line, file, lpccp, config });
    }
    if(!process.argv.includes('--codex')){
        const fake=createServer(socket=>socket.on('error',()=>{}).resume());
        fake.listen(fakePort,'127.0.0.1');
        await once(fake,'listening');
        try{
            authorize({debug:{...debug,port:fakePort},config:fakeConfig});
            assert.equal((await call('attach',{instance},false)).reason,'dap_busy_or_instance_mismatch');
        }finally{fake.close();}
        assert.equal((await call('attach',{instance},false)).reason,'dap_port_closed');
        authorize({debug:{...debug,token:'wrong'}});
        assert.equal((await call('attach',{instance},false)).reason,'authentication_failed');
        await delay(1100); // FluffOS throttles this peer after a rejection.
        authorize({debug});
        write('data/deny-dap','x');
        assert.equal((await call('attach',{instance},false)).reason,'master_denied');
        await delay(1100);
        rmSync(path.join(root,'data/deny-dap'));
        authorize({debug:{...debug,port:debugPort+1}});
        assert.equal((await call('attach',{instance},false)).reason,'debugger_disabled_or_unprotected');
        authorize({debug});
    }
    const hits=await call('symbols',{query:'hit',file});
    assert.ok(hits.items.length>0);
    const refs=await call('references',{file,line:timer(false).split('\n').findIndex(s=>s.includes('hit(103)'))+1,column:6});
    assert.ok(refs.items.length>=2);
    console.log('Static candidates and references',hits.items.length,refs.items.length);
    await attach();
    console.log('DAP connected');
    assert.equal((await call('attach',{instance},false)).reason,'session_busy');
    const pending=await cmd('breakpoint',{...bp,condition:'now == 103'});
    assert.equal(pending.breakpoints[0].verified,false);
    let {generation}=await stop();
    const stack=await cmd('stack',{generation});
    assert.equal(stack.stackFrames[0].line,line);
    assert.match(stack.stackFrames[0].source.path,/checks\/timer.c$/);
    assert.ok(stack.stackFrames.some(f=>f.name.includes('dev_test')));
    const vars=async variablesReference=>(await cmd('variables',{generation,variablesReference})).variables;
    const locals=[];
    for(const scope of stack.scopes) locals.push(...await vars(scope.variablesReference));
    const find=name=>locals.find(v=>v.name===name);
    assert.equal(find('old').value,'110');
    assert.equal(find('now').value,'103');
    assert.equal(find('password').value,'[redacted]');
    const rows=await vars(find('nested').variablesReference);
    assert.equal((await vars(rows[0].variablesReference))[1].value,'22');
    const evalArgs={generation,frameId:stack.frameId,expression:'now + 10'};
    assert.equal((await cmd('evaluate',evalArgs)).result,'113');
    assert.equal((await cmd('evaluate',{...evalArgs,expression:'hit(4)'},false)).reason,'unsafe_expression');
    assert.equal((await call('compile',target,false)).reason,'driver_paused');
    await cmd('clear_breakpoints');
    for(const kind of ['in','over','out']){
        const next=await cmd('step',{generation,kind});
        assert.ok(next.paused && next.generation>generation,kind);
        generation=next.generation;
    }
    await cmd('continue',{generation});
    const before=await done();
    assert.equal(before.test.observations.actual,113);
    assert.equal(before.test.reason,'assertion_failed');
    assert.ok(before.test.debug_wait_ms>0);
    assert.equal((await cmd('evaluate',evalArgs,false)).reason,'stale_pause');
    console.log('C3: stack, nested variables, read-only evaluation, steps, 113');
    const objects=await cmd('objects',{filter:'checks/timer',count:1});
    assert.equal(objects.objects[0].name,'/checks/timer');
    assert.equal((await cmd('inspect',{name:'/checks/timer'})).found,true);
    await cmd('logpoint',{...bp,hitCondition:'== 2',logMessage:'now={now} old={old}'});
    await cmd('test',target);
    await done();
    let logged=await cmd('debug_status');
    for(let i=0;i<50&&!logged.events.some(e=>e.log);i++){
        await delay(20);
        logged=await cmd('debug_status');
    }
    assert.equal(logged.events.filter(e=>e.log?.includes('now=103 old=110')).length,1);
    await cmd('clear_breakpoints');
    await cmd('breakpoint',{file:'checks/limit.h',line:2,hitCondition:'== 2'});
    ({generation}=await stop());
    assert.match((await cmd('stack',{generation})).stackFrames[0].source.path,/limit.h$/);
    await cmd('continue',{generation});
    await done();
    await cmd('clear_breakpoints');
    await cmd('breakpoint',{...bp,hitCondition:'== 1'});
    await cmd('test',{instance,file:'checks/swap.c'});
    assert.equal((await done()).test.ok,true);
    ({generation}=await stop());
    await cmd('continue',{generation});
    await done();
    await cmd('breakpoint',{...bp,hitCondition:'== 1'});
    write(file,timer(true));
    assert.equal((await call('compile',target,false)).reason,'already_loaded');
    await call('reload',target);
    ({generation}=await stop());
    await cmd('clear_breakpoints');
    await cmd('continue',{generation});
    const fixed=await done();
    assert.equal(fixed.test.ok,true);
    assert.equal(fixed.test.observations.actual,110);
    assert.ok((await cmd('disconnect')).heartbeatVerified);
    console.log('C2/C5: header, logpoint, hit count, reload, 110 and recovery checks');
    if (!process.argv.includes('--codex')) {
        for(const mode of ['kill','watchdog','eof','revoked','disconnect','cancel']){
            authorize({debug:{...debug,pauseSeconds:mode==='watchdog'?1:15}});
            await attach();
            await cmd('breakpoint',bp);
            const paused=await stop();
            const base=pulse();
            const start=Date.now();
            if(mode==='watchdog') await delay(1100);
            if(mode==='cancel'){
                const msg={jsonrpc:'2.0',id:'cancelled',method:'tools/call',params:{name:'lpc_continue',arguments:{session,generation:paused.generation}}};
                const cancel={jsonrpc:'2.0',method:'notifications/cancelled',params:{requestId:msg.id}};
                child.stdin.write(JSON.stringify(msg)+'\n'+JSON.stringify(cancel)+'\n');
            }
            if(mode==='kill') child.kill();
            if(mode==='eof') child.stdin.end();
            if(mode==='revoked') authorize({});
            if(mode==='disconnect') assert.ok((await cmd('disconnect')).heartbeatVerified);
            while(pulse()<=base && Date.now()-start<5000) await delay(40);
            if(pulse()<=base)console.log({mode,base,current:pulse(),driverExit:server.exitCode,childExit:child.exitCode,signal:child.signalCode});
            assert.ok(pulse()>base && Date.now()-start<5000,mode);
            if(mode==='eof'||mode==='kill'){
                await closed;
                call=await client();
            }else if(mode!=='disconnect'){
                const last=await cmd('debug_status',{},false);
                assert.equal(last.attached,false);
                assert.equal(last.heartbeatVerified,true);
            }
            authorize({debug});
            assert.equal((await call('test',target)).observations.actual,110);
            console.log('C4',mode,Date.now()-start,'ms incl. command');
        }
        for(let i=0;i<Number(process.env.LPC_DAP_CYCLES||0);i++){
            await attach();
            await cmd('breakpoint',{...bp,hitCondition:'== 1'});
            const paused=await stop();
            await cmd('continue',{generation:paused.generation});
            assert.equal((await done()).test.ok,true);
            assert.ok((await cmd('disconnect')).heartbeatVerified);
            if((i+1)%10===0)console.log('Cycles:',i+1);
        }
    }
}

try {
    await run();
    child.stdin.end();
    await closed;
} finally {
    clearTimeout(watchdog);
    if(child?.exitCode===null) child.kill();
    for (const { process } of drivers) if (process.exitCode === null) process.kill();
    await Promise.allSettled([closed, ...drivers.map(d => d.closed)]);
    rmSync(temp,{recursive:true,force:true});
}
