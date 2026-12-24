import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';

assert.equal(process.platform, 'win32', 'Requires the Windows FluffOS compile service');
const [dist, suite] = process.argv.slice(2);
assert.ok(dist && suite, 'Usage: npm run test:driver-integration -- <driver-dist> <FluffOS-testsuite>');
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
const timer = setTimeout(() => {
    child?.kill();
    for (const { process } of drivers) process.kill();
}, 90000);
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
try {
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
    writeFileSync(config, cfg);
    const other=path.join(root,'etc','different.test');
    writeFileSync(other, cfg.replace('port number : ' + port, 'port number : ' + (port + 1000)));
    write('checks/state.c', `
int marker;
int calls;
void create() { marker = 37; }
string dev_test() {
    calls++;
    marker++;
    return sprintf("{\\"ok\\":true,\\"sentinel\\":%d,\\"calls\\":%d}", marker, calls);
}
`);
    write('checks/identity.c', 'object saved; int seen;\nstring dev_test(){object now=find_object("/checks/state"); if(!seen++) saved=now; return now && saved==now ? "{\\"ok\\":true}" : "{\\"ok\\":false}";}');
    write('checks/missing.c', 'int value() {return 1;}');
    write('checks/exception.c', 'string dev_test(){error("sensitive-test-marker");return "{}";}');
    write('checks/broken.c', 'int bad( {');
    write('checks/unknown.c', 'string dev_test(){return "{}";}');
    write('checks/denied.c', 'void create(){write_file("/data/forbidden", "unexpected");}');
    write('checks/observer.c', 'string dev_test(){return find_object("/checks/timer") ? "{\\"ok\\":false}" : "{\\"ok\\":true}";}');
    const timerSource = fixed => `
int deadline;
void hit(int now) {
    ${fixed ? 'if (now < deadline) return;' : ''}
    deadline = now + 10;
}
string dev_test() {
    write_file("/data/test-count","x");
    deadline = 0;
    hit(100);
    hit(103);
    return efun::json_encode((["ok": deadline == 110, "actual": deadline, "expected": 110]));
}
`;
    write('checks/timer.c', timerSource(false));
    const server = await boot(root, config);
    await boot(root, other);
    const started = execFileSync('powershell.exe',['-NoProfile','-Command',
        '(Get-Process -Id '+server.pid+').StartTime.ToUniversalTime().ToFileTimeUtc()'],{windowsHide:true,encoding:'utf8'}).trim();
    const grant = { project:root, driver, lpccp, config, pid:server.pid, started,
        directories:['checks'], allow:['compile','test','reload'] };
    const authorize = overrides => writeFileSync(auth, JSON.stringify({instances:{dev:{...grant,...overrides}}}));
    authorize({});
    child = spawn(binary,['--mcp','--project',root],{cwd:temp,windowsHide:true,
        env:{...process.env,LPC_MCP_AUTH_FILE:auth},stdio:['pipe','pipe','inherit']});
    closed = once(child,'close');
    const lines = createInterface({input:child.stdout})[Symbol.asyncIterator]();
    let sequence=0;
    function send(method,params,id) {child.stdin.write(JSON.stringify({jsonrpc:'2.0',method,params,id})+'\n');}
    async function ask(method,params) {
        send(method,params,++sequence);
        const message=JSON.parse((await lines.next()).value);
        assert.equal(message.id,sequence);
        assert.ok(!message.error);
        return message.result;
    }
    await ask('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'driver-test',version:'1'}});
    send('notifications/initialized',{});
    assert.equal((await ask('tools/list',{})).tools.length,8);
    async function run(op,file,success,instance='dev') {
        const reply=await ask('tools/call',{name:'lpc_'+op,arguments:{instance,file}});
        const data=reply.structuredContent;
        assert.equal(data.ok,success,JSON.stringify(data));
        assert.equal(reply.isError,!success);
        assert.equal(data.operation,'lpc_'+op);
        assert.equal(data.instance,instance);
        assert.doesNotMatch(JSON.stringify(data),/sensitive-test-marker|\\\\\.\\pipe|[a-z]:[\\/]/i);
        return data;
    }
    let invoke = run;
    const test = (file,ok)=>invoke('test','checks/'+file+'.c',ok);
    const reload = ok=>invoke('reload','checks/timer.c',ok);
    const denied = 'checks/denied.c';
    assert.equal((await run('compile',denied,false,'other')).reason,'not_authorized');
    authorize({pid:server.pid+1});
    assert.equal((await run('compile',denied,false)).reason,'instance_mismatch');
    authorize({config:other});
    assert.equal((await run('compile',denied,false)).reason,'instance_mismatch');
    authorize({started:(BigInt(started)+1n).toString()});
    assert.equal((await run('compile',denied,false)).reason,'instance_mismatch');
    authorize({lpccp:path.join(temp,'missing','lpccp.exe')});
    assert.equal((await run('compile',denied,false)).reason,'invalid_lpccp');
    authorize({allow:['compile','test']});
    assert.equal((await ask('tools/list',{})).tools.length,7);
    assert.equal((await run('reload',denied,false)).reason,'not_authorized');
    authorize({});
    symlinkSync(path.join(root,'clone'),path.join(root,'checks','link'),'junction');
    for (const file of ['checks/../checks/denied.c','--id','/checks/denied.c','checks/link/dap_fixture.lpc','single/master.lpc']) {
        assert.equal((await run('compile',file,false)).state,'not_started');
    }
    assert.equal((await run('compile','checks/state.c',true)).compile_status,'ok');
    assert.equal((await test('state',true)).observations.sentinel,38);
    await test('identity',true);
    assert.equal((await run('compile','checks/state.c',false)).compile_status,'unverified');
    await test('identity',true);
    assert.deepEqual((await test('state',true)).observations,{sentinel:39,calls:2});
    const broken=await run('compile','checks/broken.c',false);
    assert.equal(broken.compile_status,'failed');
    assert.ok(broken.diagnostics.length);
    const missing=await test('missing',false);
    assert.equal(missing.compile_status,'ok');
    assert.equal(missing.test_status,'missing');
    assert.equal((await test('exception',false)).reason,'runtime_error');
    assert.equal((await test('unknown',false)).test_status,'unverified');
    if (process.argv.includes('--codex')) {
        child.stdin.end();
        assert.deepEqual(await closed, [0, null]);
        const home = path.join(temp, 'codex');
        mkdirSync(home);
        writeFileSync(path.join(home, 'config.toml'), [
            '[mcp_servers.lpc]',
            'command = ' + JSON.stringify(binary),
            'args = ' + JSON.stringify(['--mcp','--project',root]),
            '[mcp_servers.lpc.env]',
            'LPC_MCP_AUTH_FILE = ' + JSON.stringify(auth)
        ].join('\n'));
        child = spawn('codex.exe', ['app-server'], {
            env: { ...process.env, CODEX_HOME: home }, cwd: home, windowsHide: true, stdio: ['pipe','pipe','ignore']
        });
        closed = once(child, 'close');
        const events = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
        async function rpc(method, params) {
            send(method, params, ++sequence);
            for (;;) {
                const message = JSON.parse((await events.next()).value);
                if (message.id !== sequence) continue;
                assert.ok(!message.error, 'Codex RPC failed: ' + method);
                return message.result;
            }
        }
        await rpc('initialize', {clientInfo:{name:'lpc_driver_test',version:'1'},capabilities:{experimentalApi:true}});
        send('initialized',{});
        const { thread } = await rpc('thread/start', { ephemeral:true,cwd:home,sandbox:'read-only',approvalPolicy:'never' });
        const scope = { threadId:thread.id, server:'lpc' };
        const list = await rpc('mcpServerStatus/list', {threadId:thread.id,serverName:'lpc'});
        assert.equal(Object.keys(list.data[0].tools).length,8);
        invoke = async (op,file,success) => {
            const reply = await rpc('mcpServer/tool/call', { ...scope, tool:'lpc_'+op, arguments:{instance:'dev',file} });
            const data = reply.structuredContent ?? JSON.parse(reply.content[0].text);
            assert.equal(data.ok,success,JSON.stringify(data));
            console.log('Codex',op,data.test_status,data.reason,data.observations?.actual ?? '');
            return data;
        };
    }
    const before=await test('timer',false);
    assert.equal(before.reason,'assertion_failed');
    assert.equal(before.observations.actual,113);
    write('checks/timer.c',timerSource(true));
    assert.equal((await reload(true)).instance_verified,true);
    const after=await test('timer',true);
    assert.equal(after.observations.actual,110);
    assert.equal(readFileSync(path.join(root,'data/test-count'),'utf8'),'xx');
    write('checks/timer.c','int bad( {');
    assert.equal((await reload(false)).instance_verified,true);
    await test('observer',true);
    writeFileSync(config, cfg + '\n# Changed after startup\n');
    assert.equal((await invoke('compile',denied,false)).reason,'config_changed_since_start');
    assert.throws(()=>readFileSync(path.join(root,'data/forbidden')), {code:'ENOENT'});
    child.stdin.end();
    assert.deepEqual(await closed,[0,null]);
    console.log('Isolated runtime B1-B5 passed. Timer 113 -> 110, 2 executions; failed reload verified separately.');
} finally {
    clearTimeout(timer);
    if(child?.exitCode===null) child.kill();
    for (const { process } of drivers) if (process.exitCode === null) process.kill();
    await Promise.allSettled([closed, ...drivers.map(d => d.closed)]);
    rmSync(temp,{recursive:true,force:true});
}
