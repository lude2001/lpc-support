import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { createMessageConnection, StreamMessageReader, StreamMessageWriter } from 'vscode-jsonrpc/node.js';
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

async function verifyOverlay(query) {
    const child = spawn(executable, [], { cwd: temp, windowsHide: true });
    const closed = once(child, 'close');
    const timer = setTimeout(() => child.kill(), 15000);
    const lsp = createMessageConnection(new StreamMessageReader(child.stdout), new StreamMessageWriter(child.stdin));
    lsp.listen();
    try {
        const uri = pathToFileURL(path.join(root, 'player.c')).href.replaceAll('~', '%7E');
        await lsp.sendRequest('initialize', { processId: process.pid, capabilities: {}, rootUri: null });
        lsp.sendNotification('initialized', {});
        const text = 'int unsaved() { return 42; }\nint test() { return unsaved(); }\n';
        lsp.sendNotification('textDocument/didOpen', { textDocument: { uri, version: 1, languageId: 'lpc', text } });
        const defs = await lsp.sendRequest('textDocument/definition', {
            textDocument: { uri }, position: { line: 1, character: 22 }
        });
        assert.equal(defs[0].uri, uri);
        assert.equal(defs[0].range.start.line, 0);
        assert.equal((await query({ query: 'unsaved' }, 'lpc_symbols')).status, 'not_found');
        assert.equal((await query()).items[0].file, 'base.c');
        await lsp.sendRequest('shutdown');
        await lsp.sendNotification('exit');
        child.stdin.end();
        assert.deepEqual(await closed, [0, null]);
    } finally {
        clearTimeout(timer);
        lsp.dispose();
        if (child.exitCode === null) child.kill();
        await closed;
    }
}

async function session(test, project = root, crash = false) {
    const child = spawn(executable, ['--mcp', '--project', project], {
        cwd: temp, windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'],
        env: { ...process.env, LPC_MCP_AUTH_FILE: '', LPC_INDEX_CACHE_ROOT: cache, LPC_MCP_CACHE_ROOT: path.join(temp, 'mcp-cache') }
    });
    const closed = once(child, 'close');
    const timer = setTimeout(() => child.kill(), 30000);
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    const states = [];
    const read = async id => {
        const { done, value } = await lines.next();
        assert.equal(done, false, 'MCP stream closed early');
        assert.ok(!value.includes(temp) && !value.includes('测试 project'), 'Absolute path in response');
        const message = JSON.parse(value);
        assert.equal(message.jsonrpc, '2.0');
        if (message.method === 'notifications/progress') {
            assert.equal(message.params.progressToken, 'test-progress');
            states.push(message.params.message);
            return read(id);
        }
        assert.equal(message.id, id);
        return message;
    };
    let sequence = 0;
    const send = data => child.stdin.write(data);
    const request = (method, params) => {
        send(frame(method, params, ++sequence));
        return read(sequence);
    };
    const query = async (args, name) => {
        const params = name ? { name, arguments: args } : call(args);
        const { result } = await request('tools/call', { ...params, _meta: { progressToken: 'test-progress' } });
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
        assert.deepEqual(tools.map(tool => tool.name), ['lpc_definition','lpc_references','lpc_hover','lpc_symbols','lpc_diagnostics']);
        for (const tool of tools) {
            assert.equal(tool.annotations.readOnlyHint, true);
            assert.equal((await request('tools/call', { name: tool.name, arguments: { project: temp } })).error.code, -32602);
        }
        assert.equal((await request('tools/call', { name: 'unknown' })).error.code, -32602);
        for (const name of ['lpc_compile','lpc_test','lpc_reload']) {
            const denied = await query({ instance: 'dev', file: 'player.c' }, name);
            assert.equal(denied.reason, 'not_authorized');
            assert.equal(denied.state, 'not_started');
        }
        assert.equal((await request('tools/call', call({ project: temp }))).error.code, -32602);
        await test(query, send, request, states);
        if (crash) {
            child.kill();
            await closed;
            return;
        }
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
        const point = { file: 'player.c', line: 6, column: 26 };
        const refs = await query(point, 'lpc_references');
        assert.deepEqual(refs.items.map(x => [x.file, x.range.start.column, x.isDeclaration]),
            [['base.c', 5, true], ['player.c', 24, false]]);
        const simul = await query({ ...point, column: 59, includeDeclaration: false }, 'lpc_references');
        assert.deepEqual(simul.items.map(x => [x.file, x.range.start.column]), [['player.c', 56]]);
        const hover = await query(point, 'lpc_hover');
        assert.match(hover.items[0].contents, /int recovery_deadline\(int now\)[\s\S]*恢复期限/);
        assert.equal(hover.items[0].range.start.column, 24);
        for (const name of ['lpc_references','lpc_hover']) {
            assert.equal((await query({ ...point, line: 3, column: 1 }, name)).status, 'not_found');
            assert.equal((await query({ ...point, column: 12 }, name)).reason, 'invalid_position');
        }
        const symbols = await query({ query: 'priority' }, 'lpc_symbols');
        assert.deepEqual(symbols.items.map(x => [x.file, x.kind]), [['base.c',12],['player.c',12]]);
        assert.equal((await query({ query: 'priority', file: 'player.c' }, 'lpc_symbols')).items.length, 1);
        assert.equal((await query({ query: 'absent_a2_symbol' }, 'lpc_symbols')).status, 'not_found');
        const diag = await query({}, 'lpc_diagnostics');
        assert.equal(diag.analysisComplete, true);
        assert.deepEqual(diag.items.map(x => [x.file, x.severity, x.code, x.range.start.column]), [['broken.c',1,'syntax-error',24]]);
        assert.equal(diag.items[0].message, 'Missing syntax element `;`');
        assert.deepEqual(diag.items[0].range.end, { line: 1, column: 25 });
        assert.deepEqual((await query({ file: 'broken.c' }, 'lpc_diagnostics')).items, diag.items);
        for (const name of ['lpc_symbols', 'lpc_diagnostics']) {
            const args = name === 'lpc_symbols' ? { query: 'priority' } : {};
            assert.equal((await query({ ...args, file: 'link/base.c' }, name)).reason, 'invalid_path');
        }
        assert.equal((await query({ file: 'player.c' }, 'lpc_diagnostics')).status, 'not_found');
        assert.equal(diag.snapshotVersion, 1);
        await verifyOverlay(query);
    });
    await session(async (query, _send, _request, states) => {
        const warm = await query();
        assert.deepEqual(states, ['building', 'ready', 'complete']);
        assert.equal(warm.cachedFiles, 5);
        const update = async (action, lookup, matches) => {
            action();
            for (let i = 0; i < 100; i++) {
                await new Promise(resolve => setTimeout(resolve, 40));
                const result = await lookup();
                if (result.snapshotVersion > warm.snapshotVersion && matches(result)) {
                    warm.snapshotVersion = result.snapshotVersion;
                    return;
                }
            }
            assert.fail('No matching updated snapshot: ' + action.toString());
        };
        const macro = () => query({ file:'player.c', line:6, column:44 }, 'lpc_hover');
        await update(() => writeFileSync(path.join(root, 'rules.h'), '#define START_TIME 123\n'),
            macro, r => r.items[0]?.contents.includes('123'));
        await update(() => renameSync(path.join(root, 'base.c'), path.join(root, 'moved.c')),
            () => query(), r => r.items[0]?.file === 'moved.c');
        await update(() => rmSync(path.join(root, 'moved.c')),
            () => query(), r => r.status === 'not_found');
        await update(() => writeFileSync(path.join(root, 'config.hell'), 'simulated efun file : /other\n'),
            () => query({ column: 59 }), r => r.status === 'uncertain');
        assert.ok(states.includes('invalidated') && states.includes('rebuilding'));
        copyFileSync(path.join(fixture, 'base.c'), path.join(root, 'base.c'));
    });
    // Two projects deliberately use the same cache parent and the same source filename.
    writeFileSync(path.join(outside,'base.c'),'int only_in_second_root() { return 9; }\n');
    const symbol = query => query({query:'only_in_second_root'},'lpc_symbols');
    await Promise.all([
        session(async query => assert.equal((await symbol(query)).status,'not_found')),
        session(async query => assert.equal((await symbol(query)).items.length,1),outside,true)
    ]);
    const store = path.join(temp,'mcp-cache');
    for (const dir of readdirSync(store)) {
        writeFileSync(path.join(store,dir,'analysis.json'), '{"truncated":');
    }
    await session(async query => {
        const rebuilt = await symbol(query);
        assert.equal(rebuilt.cachedFiles,0);
        assert.equal(rebuilt.items.length,1);
    },outside);
    await session(async query => assert.ok((await symbol(query)).cachedFiles>0),outside);
    await session(async query => assert.equal((await symbol(query)).status,'not_found'));
    for (let i = 0; i < 51; i++) {
        const dir = path.join(root, String(i));
        mkdirSync(dir);
        writeFileSync(path.join(dir, 'shared.c'), 'int shared() { return 0; }\n');
    }
    writeFileSync(path.join(root, 'lookup.c'), 'inherit "/shared";\nint probe() { return deadline(); }\n');
    const directive = { file: 'lookup.c', line: 1, column: 11 };
    let cursor;
    await session(async query => {
        // A delayed filesystem event from fixture creation can invalidate a cursor.
        // Restart only after proving that the snapshot actually advanced.
        let first = await query(directive);
        let last;
        for (let attempt = 0; attempt < 5; attempt++) {
            assert.equal(first.status, 'uncertain');
            assert.equal(first.items.length, 50);
            assert.equal(first.truncated, true);
            cursor = first.nextCursor;
            assert.ok(cursor);
            last = await query({ ...directive, cursor });
            if (last.reason !== 'invalid_cursor') break;
            const next = await query(directive);
            assert.equal(next.projectId, first.projectId);
            assert.ok(next.snapshotVersion > first.snapshotVersion, 'Cursor rejected on the same snapshot');
            first = next;
        }
        assert.equal(last.status, 'uncertain', last.reason);
        assert.equal(last.snapshotVersion, first.snapshotVersion);
        assert.equal(last.truncated, false);
        assert.equal(new Set([...first.items, ...last.items].map(item => item.file)).size, 51);
        assert.equal((await query({ ...directive, cursor, column: 12 })).reason, 'invalid_cursor');
        const fallback = await query({ file: 'lookup.c', line: 2, column: 24 });
        assert.equal(fallback.status, 'uncertain');
        assert.equal(fallback.items[0].source, 'workspace_fallback');
        writeFileSync(path.join(root, 'other.c'), 'int another() { return 0; }\n');
        let current = await query(directive);
        for (let i = 0; i < 100 && current.snapshotVersion === first.snapshotVersion; i++) {
            await new Promise(resolve => setTimeout(resolve, 40));
            current = await query(directive);
        }
        assert.ok(current.snapshotVersion > first.snapshotVersion, 'No filesystem invalidation observed');
        assert.equal((await query({ ...directive, cursor })).reason, 'invalid_cursor');
    });
    await session(async query => assert.equal((await query({ ...directive, cursor })).reason, 'invalid_cursor'));
    assert.equal(existsSync(cache), false, 'MCP wrote to the editor cache');
    writeFileSync(path.join(root, 'lpc-support.json'), JSON.stringify({
        version: 1, configHellPath: 'link/config.hell'
    }));
    await session(async query => assert.equal((await query()).reason, 'invalid_config'));
    console.log('MCP lifecycle, five tools, cancellation, incremental updates, cache and LSP isolation passed.');
} finally {
    rmSync(temp, { recursive: true, force: true });
}
