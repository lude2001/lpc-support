import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { definitionCases } from './query-baseline.mjs';

const executable = path.resolve(process.env.LPC_RUST_SERVER_PATH ||
    path.join(import.meta.dirname, '../dist/bin', process.platform === 'win32'
        ? 'lpc-language-server.exe' : 'lpc-language-server'));
assert.ok(existsSync(executable), 'Build the Rust sidecar before testing.');
const temp = mkdtempSync(path.join(tmpdir(), 'lpc-mcp-'));
const root = path.join(temp, '测试 project');
const cache = path.join(temp, 'editor-cache');
const init = {
    protocolVersion: '2025-11-25', capabilities: {},
    clientInfo: { name: 'lpc-smoke', version: '1' }
};
const frame = (method, params, id) => JSON.stringify({ jsonrpc: '2.0', method, params, id }) + '\n';
const call = args => ({ name: 'lpc_definition', arguments: { file: 'player.c', line: 6, column: 26, ...args } });

async function session(test) {
    const child = spawn(executable, ['--mcp', '--project', root], {
        cwd: temp, windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'],
        env: { ...process.env, LPC_INDEX_CACHE_ROOT: cache }
    });
    const closed = once(child, 'close');
    const timer = setTimeout(() => child.kill(), 30000);
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    const read = async id => {
        const { done, value } = await lines.next();
        assert.equal(done, false, 'MCP stream closed early');
        assert.ok(!value.includes(temp) && !value.includes('测试 project'), 'Absolute path in response');
        const message = JSON.parse(value);
        assert.equal(message.jsonrpc, '2.0');
        assert.equal(message.id, id);
        return message;
    };
    let sequence = 0;
    const send = data => child.stdin.write(data);
    const request = (method, params) => {
        send(frame(method, params, ++sequence));
        return read(sequence);
    };
    const query = async args => {
        const { result } = await request('tools/call', call(args));
        assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
        assert.equal(result.isError, result.structuredContent.status === 'error');
        return result.structuredContent;
    };
    try {
        send('bad JSON\n');
        assert.equal((await read(null)).error.code, -32700);
        assert.equal((await request('tools/list')).error.code, -32002);
        const { result } = await request('initialize', init);
        assert.equal(result.protocolVersion, init.protocolVersion);
        assert.deepEqual(result.capabilities, { tools: {} });
        assert.equal((await request('tools/list')).error.code, -32002);
        send(frame('notifications/initialized', {}));
        assert.equal((await request('initialize', init)).error.code, -32600);
        const { tools } = (await request('tools/list')).result;
        assert.deepEqual(tools.map(tool => tool.name), ['lpc_definition']);
        assert.equal(tools[0].annotations.readOnlyHint, true);
        assert.equal((await request('tools/call', { name: 'unknown' })).error.code, -32602);
        assert.equal((await request('tools/call', call({ project: temp }))).error.code, -32602);
        await test(query, send, request);
        child.stdin.end();
        assert.deepEqual(await closed, [0, null]);
        assert.equal((await lines.next()).done, true);
    } finally {
        clearTimeout(timer);
        if (child.exitCode === null) child.kill();
        await closed;
    }
}

try {
    const fixture = path.resolve(import.meta.dirname, '../test/ai-query');
    const outside = path.join(temp, 'outside');
    for (const dir of [root, outside]) {
        mkdirSync(dir);
        for (const file of readdirSync(fixture)) copyFileSync(path.join(fixture, file), path.join(dir, file));
    }
    symlinkSync(outside, path.join(root, 'link'), process.platform === 'win32' ? 'junction' : 'dir');
    const missing = spawnSync(executable, ['--mcp'], { timeout: 5000, encoding: 'utf8', windowsHide: true });
    assert.equal(missing.status, 1);
    assert.equal(missing.stdout, '');
    await session(async (query, send, request) => {
        send(frame('tools/call', call(), 'cold') +
            frame('notifications/cancelled', { requestId: 'cold' }));
        assert.deepEqual((await request('ping')).result, {});
        let projectId;
        for (const [line, column, expected] of definitionCases) {
            const data = await query({ line, column });
            assert.equal(data.status, expected ? 'ok' : 'not_found', JSON.stringify(data));
            assert.ok(data.projectId);
            projectId ??= data.projectId;
            assert.equal(data.projectId, projectId);
            assert.equal(data.snapshotVersion, 1);
            assert.equal(data.source, 'disk');
            assert.equal(data.truncated, false);
            assert.equal(data.nextCursor, null);
            const [file, row, start, end] = expected ?? [];
            const origin = { 'base.c': 'visible', 'rules.h': 'macro', 'simul_efun.c': 'visible', 'player.c': 'local' };
            assert.deepEqual(data.items, expected ? [{
                file, source: origin[file],
                range: { start: { line: row, column: start }, end: { line: row, column: end } }
            }] : []);
        }
        for (const file of ['/base.c', '../outside/base.c', 'link/base.c', 'C:/base.c', 'missing.c']) {
            assert.equal((await query({ file })).reason, 'invalid_path');
        }
        for (const point of [{ line: 0 }, { column: 0 }, { column: 12 }, { line: 999 }, { column: 999 }]) {
            assert.equal((await query(point)).reason, 'invalid_position');
        }
        assert.equal((await query({ cursor: 'invalid' })).reason, 'invalid_cursor');
        assert.equal((await query()).status, 'ok');
    });
    for (let i = 0; i < 51; i++) {
        const dir = path.join(root, String(i));
        mkdirSync(dir);
        writeFileSync(path.join(dir, 'shared.c'), 'int shared() { return 0; }\n');
    }
    writeFileSync(path.join(root, 'lookup.c'), 'inherit "/shared";\nint probe() { return deadline(); }\n');
    const directive = { file: 'lookup.c', line: 1, column: 11 };
    let cursor;
    await session(async query => {
        const first = await query(directive);
        assert.equal(first.status, 'uncertain');
        assert.equal(first.items.length, 50);
        assert.equal(first.truncated, true);
        cursor = first.nextCursor;
        assert.ok(cursor);
        const last = await query({ ...directive, cursor });
        assert.equal(last.truncated, false);
        assert.equal(new Set([...first.items, ...last.items].map(item => item.file)).size, 51);
        assert.equal((await query({ ...directive, cursor, column: 12 })).reason, 'invalid_cursor');
        const fallback = await query({ file: 'lookup.c', line: 2, column: 24 });
        assert.equal(fallback.status, 'uncertain');
        assert.equal(fallback.items[0].source, 'workspace_fallback');
    });
    await session(async query => assert.equal((await query({ ...directive, cursor })).reason, 'invalid_cursor'));
    assert.equal(existsSync(cache), false, 'MCP wrote to the editor cache');
    writeFileSync(path.join(root, 'lpc-support.json'), JSON.stringify({
        version: 1, configHellPath: 'link/config.hell'
    }));
    await session(async query => assert.equal((await query()).reason, 'invalid_config'));
    console.log('MCP lifecycle, cancellation, A2 definitions and project isolation passed.');
} finally {
    rmSync(temp, { recursive: true, force: true });
}
