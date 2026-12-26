import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync } from 'node:fs';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import path from 'node:path';

const [projectRootArg, policyPath, elevatedPolicyPath, targetFile = 'temp/lpc-debug/checks/stage5.c'] = process.argv.slice(2);
assert.ok(projectRootArg && policyPath && elevatedPolicyPath, 'Usage: node scripts/mcp-real-project-smoke.mjs <project> <base-policy> <elevated-policy> [file]');
const projectRoot = path.resolve(projectRootArg);
const sidecar = path.resolve('dist/bin', process.platform === 'win32'
    ? 'lpc-language-server.exe'
    : 'lpc-language-server');
assert.ok(existsSync(sidecar), `Rust sidecar not found at ${sidecar}`);

const child = spawn(sidecar, ['--mcp', '--project', projectRoot], {
    cwd: projectRoot,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'inherit'],
    env: { ...process.env, LPC_MCP_AUTH_FILE: path.resolve(policyPath) }
});
const closed = once(child, 'close');
const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
let nextId = 0;

async function readResponse(id) {
    for (;;) {
        const next = await lines.next();
        assert.equal(next.done, false, 'MCP server closed before returning a response');
        const message = JSON.parse(next.value);
        if (message.method === 'notifications/progress') continue;
        if (message.id === id) return message;
    }
}

async function request(method, params) {
    const id = ++nextId;
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    const response = await readResponse(id);
    assert.ok(!response.error, `${method} failed: ${JSON.stringify(response.error)}`);
    return response.result;
}

async function listTools() {
    const result = await request('tools/list', {});
    return result.tools.map((tool) => tool.name);
}

async function callTool(name, argumentsValue) {
    const result = await request('tools/call', { name, arguments: argumentsValue });
    const data = result.structuredContent ?? JSON.parse(result.content[0].text);
    assert.equal(result.structuredContent?.operation, data.operation);
    return { result, data };
}

try {
    await request('initialize', {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 'lpc-support-real-project-smoke', version: '1' }
    });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} })}\n`);

    const baseTools = await listTools();
    for (const name of ['lpc_definition', 'lpc_references', 'lpc_hover', 'lpc_symbols', 'lpc_diagnostics', 'lpc_compile', 'lpc_test']) {
        assert.ok(baseTools.includes(name), `base policy did not expose ${name}`);
    }
    for (const name of ['lpc_reload', 'lpc_attach']) {
        assert.ok(!baseTools.includes(name), `base policy unexpectedly exposed ${name}`);
    }

    const compile = await callTool('lpc_compile', { instance: 'dev', file: targetFile });
    assert.equal(compile.data.operation, 'lpc_compile');
    assert.equal(compile.data.instance, 'dev');
    assert.equal(compile.data.instance_verified, true, JSON.stringify(compile.data));
    assert.equal(compile.data.ok, true, JSON.stringify(compile.data));

    await new Promise((resolve) => setTimeout(resolve, 750));
    const test = await callTool('lpc_test', { instance: 'dev', file: targetFile });
    assert.equal(test.data.operation, 'lpc_test');
    assert.equal(test.data.ok, true, JSON.stringify(test.data));
    assert.equal(test.data.test_status, 'passed', JSON.stringify(test.data));

    copyFileSync(path.resolve(elevatedPolicyPath), path.resolve(policyPath));
    const elevatedTools = await listTools();
    for (const name of ['lpc_reload', 'lpc_attach', 'lpc_debug_status']) {
        assert.ok(elevatedTools.includes(name), `elevated policy did not expose ${name}`);
    }

    const reload = await callTool('lpc_reload', { instance: 'dev', file: targetFile });
    assert.equal(reload.data.operation, 'lpc_reload');
    assert.equal(reload.data.ok, true, JSON.stringify(reload.data));
    assert.equal(reload.data.instance_verified, true, JSON.stringify(reload.data));

    const attach = await callTool('lpc_attach', { instance: 'dev' });
    assert.equal(attach.data.ok, true, JSON.stringify(attach.data));
    assert.ok(typeof attach.data.session === 'string' && attach.data.session.length > 0);
    const status = await callTool('lpc_debug_status', { session: attach.data.session });
    assert.equal(status.data.ok, true, JSON.stringify(status.data));
    const disconnect = await callTool('lpc_disconnect', { session: attach.data.session });
    assert.equal(disconnect.data.ok, true, JSON.stringify(disconnect.data));
    assert.equal(disconnect.data.heartbeatVerified, true, JSON.stringify(disconnect.data));

    console.log(JSON.stringify({
        project: 'jianghu-yingjiezhuan',
        staticTools: 5,
        baseTools: baseTools.length,
        elevatedTools: elevatedTools.length,
        compile: compile.data.compile_status,
        test: test.data.test_status,
        reload: reload.data.state,
        debug: 'attach-status-disconnect'
    }));
} finally {
    child.stdin.end();
    if (child.exitCode === null) child.kill();
    await closed;
}
