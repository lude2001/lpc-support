import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { StreamMessageReader, StreamMessageWriter } from 'vscode-jsonrpc/node.js';
import { setTimeout as delay } from 'node:timers/promises';
import path from 'node:path';

function editor(binary, root, auth) {
    const proc = spawn(binary, ['--dap', root, 'dev', 'en'], {
        windowsHide: true, stdio: ['pipe','pipe','inherit'],
        env: { ...process.env, LPC_MCP_AUTH_FILE: auth }
    });
    const closed = once(proc, 'close');
    const reader = new StreamMessageReader(proc.stdout);
    const writer = new StreamMessageWriter(proc.stdin);
    const events = [];
    const pending = new Map();
    let seq = 0;
    reader.listen(msg => {
        if (msg.type === 'event') events.push(msg);
        else pending.get(msg.request_seq)?.(msg);
    });
    return {
        async ask(command, args = {}, expected = true) {
            const id = ++seq;
            const response = new Promise(resolve => pending.set(id, resolve));
            await writer.write({ type:'request', seq:id, command, arguments:args });
            const msg = await Promise.race([response, closed.then(() => { throw Error('Adapter exited: ' + command); })]);
            pending.delete(id);
            assert.equal(msg.success, expected, command + ' ' + msg.message);
            return expected ? msg.body : msg.message;
        },
        async stop() {
            for (let i=0;i<250;i++) {
                const at = events.findIndex(e => e.event === 'stopped');
                if (at >= 0) return events.splice(at,1)[0].body;
                await delay(20);
            }
            throw Error('No stop');
        },
        async close() {
            proc.stdin.end();
            const timer = setTimeout(() => proc.kill(), 7000);
            const [code] = await closed;
            clearTimeout(timer);
            assert.equal(code, 0);
        }
    };
}

export async function handoff({ binary, root, auth, call, line, file, lpccp, config }) {
    const instance = 'dev';
    for (let round=0;round<3;round++) {
        const ai = await call('attach', { instance });
        const rival = editor(binary, root, auth);
        try {
            await rival.ask('initialize');
            assert.match(await rival.ask('attach', {}, false), /busy|mismatch/i);
        } finally { await rival.close(); }
        assert.equal((await call('debug_status', { session:ai.session })).attached,true);
        assert.ok((await call('disconnect', { session:ai.session })).heartbeatVerified);
        const debug = editor(binary, root, auth);
        try {
            const caps = await debug.ask('initialize');
            assert.equal(caps.supportsSetVariable, undefined);
            await debug.ask('attach');
            await debug.ask('configurationDone');
            assert.match((await call('attach',{instance},false)).reason,/busy|mismatch/);
            await debug.ask('setBreakpoints',{source:{path:path.join(root,file)},breakpoints:[{line,condition:'now == 103'}]});
            const test = spawn(lpccp,['--dev-test','--compile-only',config,'/'+file],{windowsHide:true,stdio:'ignore'});
            const result = once(test,'close');
            assert.equal((await debug.stop()).reason,'breakpoint');
            const {stackFrames} = await debug.ask('stackTrace',{threadId:1});
            const top = stackFrames[0];
            assert.equal(top.line,line);
            assert.equal(path.normalize(top.source.path),path.join(root,file));
            const {scopes} = await debug.ask('scopes',{frameId:top.id});
            const {variables} = await debug.ask('variables',{variablesReference:scopes[0].variablesReference});
            assert.equal(variables.find(v=>v.name==='now').value,'103');
            for(const context of ['watch','hover']) {
                assert.equal((await debug.ask('evaluate',{frameId:top.id,expression:'old',context})).result,'110');
            }
            await debug.ask('setVariable',{},false);
            await debug.ask('next',{threadId:1});
            assert.equal((await debug.stop()).reason,'step');
            await debug.ask('continue',{threadId:1});
            assert.equal((await result)[0],0);
            const objects = await debug.ask('lpc/objects',{filter:'checks/timer',count:1,start:0});
            assert.equal(objects.objects[0].localPath,path.join(root,file));
            await debug.ask('disconnect');
        } finally { await debug.close(); }
        const next = await call('attach',{instance});
        await call('disconnect',{session:next.session});
        console.log('AI -> editor adapter -> AI', round+1);
    }
}
