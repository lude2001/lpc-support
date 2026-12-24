import { writeFileSync,readFileSync,mkdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import assert from 'node:assert/strict';

// Run the extension installed in a dedicated test profile, with a separate empty test extension.
export async function host({ root,temp,lpccp,config,auth }) {
    const { VSCODE_EXECUTABLE_PATH:exe, LPC_DEBUG_EXTENSIONS_DIR:extensions } = process.env;
    assert.ok(exe && extensions);
    const helper=path.join(temp,'helper');
    const other=path.join(temp,'other');
    const workspace=path.join(temp,'editor.code-workspace');
    const done=path.join(temp,'passed');
    mkdirSync(helper);
    mkdirSync(path.join(other,'checks'),{recursive:true});
    writeFileSync(path.join(other,'checks','timer.c'),'int wrong_root;');
    writeFileSync(workspace,JSON.stringify({folders:[{path:other},{path:root}],settings:{
        'debug.openDebug':'openOnSessionStart','workbench.startupEditor':'none','chat.disableAIFeatures':true,
        'editor.minimap.enabled':false,'telemetry.telemetryLevel':'off','window.title':'LPC Debug'
    }}));
    writeFileSync(path.join(helper,'package.json'),JSON.stringify({name:'fixture',publisher:'local',version:'0.0.1',engines:{vscode:'*'}}));
    const child=spawn(exe,[workspace,'--new-window','--user-data-dir',path.join(temp,'profile'),'--extensions-dir',extensions,
        '--extensionDevelopmentPath='+helper,'--extensionTestsPath='+path.resolve(import.meta.dirname,'../tests/vscode-debug/index.cjs'),
        ...(process.env.LPC_DEBUG_SCREENSHOT ? ['--remote-debugging-port=0','--remote-debugging-address=127.0.0.1'] : []),
        '--disable-workspace-trust','--disable-updates','--skip-welcome','--skip-release-notes'],
        {windowsHide:true,stdio:['ignore','inherit','inherit'],env:{...process.env,LPC_TEST_ROOT:root,LPC_TEST_CONFIG:config,
            LPC_TEST_LPCCP:lpccp,LPC_MCP_AUTH_FILE:auth,LPC_TEST_DONE:done}});
    const timeout=setTimeout(()=>child.kill(),75000);
    try {
        const [code]=await once(child,'close');
        assert.equal(code,0);
        assert.equal(readFileSync(done,'utf8'),'passed');
        console.log('Installed extension debug test passed.');
    } finally { clearTimeout(timeout); }
}
