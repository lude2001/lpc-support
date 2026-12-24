import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

// Fixture coordinates are 1-based UTF-16, with exclusive ends.
const position = (line, column) => ({ line: line - 1, character: column - 1 });
const range = (line, start, end) => ({ start: position(line, start), end: position(line, end) });

// Shared human-checked targets, independent of either wire format.
export const definitionCases = [
    [6, 26, ['base.c', 2, 5, 22]],
    [6, 44, ['rules.h', 1, 9, 19]],
    [6, 59, ['simul_efun.c', 1, 5, 15]],
    [8, 23, ['player.c', 4, 5, 13]],
    // The dynamic name resolves to the parameter only.
    [10, 33, ['player.c', 9, 38, 44]],
    [3, 1, null]
];

export async function verifyQueryBaseline(connection) {
    const root = path.resolve(import.meta.dirname, '../test/ai-query');
    const uri = file => pathToFileURL(path.join(root, file)).href.replaceAll('~', '%7E');
    const location = (file, ...span) => ({ uri: uri(file), range: range(...span) });
    const request = (method, params) => connection.sendRequest(method, params);
    const index = await request('lpc/workspaceIndex/rebuild', {
        workspaceRoots: [root],
        workspaces: [{ workspaceRoot: root, resolvedConfig: { simulatedEfunFile: '/simul_efun' } }]
    });
    assert.equal(index.status, 'ready');
    assert.equal(index.indexedFiles, 5);
    assert.equal(index.failedFiles, 0);

    const at = (line, column) => ({
        textDocument: { uri: uri('player.c') }, position: position(line, column)
    });
    const inherited = at(6, 26);
    const declaration = location('base.c', 2, 5, 22);
    const call = location('player.c', 6, 24, 41);
    const blank = at(3, 1);
    for (const [line, column, expected] of definitionCases) {
        assert.deepEqual(await request('textDocument/definition', at(line, column)), expected ? [location(...expected)] : []);
    }

    const references = (point, includeDeclaration) =>
        request('textDocument/references', { ...point, context: { includeDeclaration } });
    const all = await references(inherited, true);
    assert.equal(all.length, 2);
    assert.deepEqual(all.sort((a, b) => a.uri.localeCompare(b.uri)), [declaration, call]);
    assert.deepEqual(await references(inherited, false), [call]);
    assert.deepEqual(await references(blank, true), []);
    assert.deepEqual(await references(at(6, 59), false), [location('player.c', 6, 56, 66)]);
    assert.deepEqual(await request('textDocument/hover', inherited), {
        contents: { kind: 'markdown', value: '```lpc\nint recovery_deadline(int now)\n```\n\n恢复期限。' },
        range: call.range
    });
    assert.equal(await request('textDocument/hover', blank), null);

    const symbols = await request('workspace/symbol', { query: 'priority' });
    const matches = symbols.map(({ name, kind, location }) => ({ name, kind, location }))
        .sort((a, b) => a.location.uri.localeCompare(b.location.uri));
    assert.deepEqual(matches, ['base.c', 'player.c'].map(file => ({
        name: 'priority', kind: 12, location: location(file, 4, 5, 13)
    })));
    assert.deepEqual(await request('workspace/symbol', { query: 'absent_a2_symbol' }), []);
    const diagnostics = uriPrefix => request('lpc/workspaceDiagnostics', { uriPrefix });
    assert.deepEqual(await diagnostics(uri('') + '/'), [{
        uri: uri('broken.c'),
        diagnostics: [{
            code: 'syntax-error', severity: 1, source: 'lpc-rust',
            message: 'Missing syntax element `;`', range: range(1, 24, 25)
        }]
    }]);
    assert.deepEqual(await diagnostics(uri('player.c')), []);
    console.log('A2 saved-file LSP baseline passed.');
}
