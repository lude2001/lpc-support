const vscode = require('vscode');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const fs = require('node:fs');
const path = require('node:path');

async function wait(test, label) {
    for (let i = 0; i < 300; i++) {
        if (test()) return;
        await delay(50);
    }
    throw Error('Timeout: ' + label);
}

async function run() {
    const env = process.env;
    const folder = vscode.workspace.workspaceFolders.find(f => f.uri.fsPath.toLowerCase() === env.LPC_TEST_ROOT.toLowerCase());
    assert.ok(folder);
    const ext = vscode.extensions.getExtension('ludexiang.lpc-support');
    assert.ok(ext);
    await ext.activate();
    const source = vscode.Uri.joinPath(folder.uri, 'checks', 'timer.c');
    const document = await vscode.workspace.openTextDocument(source);
    await vscode.window.showTextDocument(document);
    const line = document.getText().split('\n').findIndex(s => s.includes('deadline = expiry'));
    const breakpoint = new vscode.SourceBreakpoint(new vscode.Location(source,new vscode.Position(line,0)),true,'now == 103');
    vscode.debug.addBreakpoints([breakpoint]);
    const events = [];
    const tracker = vscode.debug.registerDebugAdapterTrackerFactory('lpc', {
        createDebugAdapterTracker() {
            return { onDidSendMessage(msg) { if(msg.type === 'event') events.push(msg.event); } };
        }
    });
    const manifest = ext.packageJSON.contributes.debuggers.find(d=>d.type==='lpc');
    const config = { ...manifest.initialConfigurations[0] };
    assert.equal(config.instance,'dev');
    assert.equal(config.request,'attach');
    assert.ok(await vscode.debug.startDebugging(folder,config));
    const session = vscode.debug.activeDebugSession;
    assert.equal(session.type,'lpc');
    const request = (name, data) => session.customRequest(name,data);
    async function trigger(file) {
        const child = spawn(env.LPC_TEST_LPCCP,['--dev-test','--compile-only',env.LPC_TEST_CONFIG,file],{windowsHide:true,stdio:'ignore'});
        const result = once(child,'close');
        await wait(()=>events.includes('stopped'),'breakpoint');
        events.length = 0;
        return {result};
    }
    try {
        for (const file of ['limit.h','中文 sample.lpc']) {
            const src = vscode.Uri.joinPath(folder.uri,'checks',file);
            const bp = await request('setBreakpoints',{source:{path:src.fsPath},breakpoints:[{line:1}]});
            assert.equal(bp.breakpoints.length,1);
            await request('setBreakpoints',{source:{path:src.fsPath},breakpoints:[]});
        }
        const wrong = vscode.workspace.workspaceFolders.find(f=>f!==folder);
        await assert.rejects(Promise.resolve(request('setBreakpoints',{
            source:{path:vscode.Uri.joinPath(wrong.uri,'checks','timer.c').fsPath},breakpoints:[{line:1}]
        })));
        const timer = await trigger('/checks/timer.c');
        const {stackFrames} = await request('stackTrace',{threadId:1});
        const frame = stackFrames[0];
        assert.equal(frame.line,line+1);
        assert.equal(path.normalize(frame.source.path).toLowerCase(),source.fsPath.toLowerCase());
        const {scopes} = await request('scopes',{frameId:frame.id});
        const {variables} = await request('variables',{variablesReference:scopes[0].variablesReference});
        assert.equal(variables.find(v=>v.name==='now').value,'103');
        for (const context of ['watch','hover']) {
            assert.equal((await request('evaluate',{context,frameId:frame.id,expression:'old'})).result,'110');
        }
        if (env.LPC_DEBUG_SCREENSHOT) {
            await vscode.commands.executeCommand('lpcObjects.focus');
            await delay(1000);
            await capture(env);
        }
        await request('next',{threadId:1});
        await wait(()=>events.includes('stopped'),'step');
        events.length=0;
        await request('continue',{threadId:1});
        assert.equal((await timer.result)[0],0);
        const {objects} = await request('lpc/objects',{filter:'checks/timer',count:1,start:0});
        assert.equal(objects[0].localPath.toLowerCase(),source.fsPath.toLowerCase());
        await vscode.commands.executeCommand('lpc.objects.refresh');
        await vscode.window.showTextDocument(vscode.Uri.joinPath(folder.uri,'checks','limit.h'));
        await vscode.commands.executeCommand('lpc.objects.open',{session,object:objects[0]});
        assert.equal(vscode.window.activeTextEditor.document.uri.fsPath.toLowerCase(),source.fsPath.toLowerCase());
        await request('setExceptionBreakpoints',{filters:['all']});
        const error = await trigger('/checks/fault.lpc');
        const info = await request('exceptionInfo',{threadId:1});
        assert.ok(info.exceptionId);
        const fault = await request('stackTrace',{threadId:1});
        assert.match(fault.stackFrames[0].source.path,/fault\.lpc$/);
        await request('setExceptionBreakpoints',{filters:[]});
        await request('continue',{threadId:1});
        await error.result;
    } finally {
        await vscode.debug.stopDebugging(session);
        tracker.dispose();
        vscode.debug.removeBreakpoints([breakpoint]);
    }
    await wait(()=>!vscode.debug.activeDebugSession,'disconnect');
    fs.writeFileSync(env.LPC_TEST_DONE, 'passed');
}

async function capture(env) {
    const port=Number(fs.readFileSync(path.join(path.dirname(env.LPC_TEST_DONE),'profile','DevToolsActivePort'),'utf8').split('\n')[0]);
    const targets=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
    const target=targets.find(t=>t.type==='page'&&t.url.includes('workbench'));
    const socket=new WebSocket(target.webSocketDebuggerUrl);
    try {
        await new Promise((resolve,reject)=>{
            socket.onopen=()=>socket.send(JSON.stringify({id:1,method:'Page.captureScreenshot',params:{format:'png'}}));
            socket.onerror=reject;
            socket.onmessage=e=>{
                const msg=JSON.parse(e.data);
                if(msg.id!==1)return;
                if(!msg.result?.data)return reject(Error('Screenshot unavailable'));
                fs.writeFileSync(env.LPC_DEBUG_SCREENSHOT,Buffer.from(msg.result.data,'base64'));
                resolve();
            };
        });
    } finally {socket.close();}
}

module.exports = {run};
