import { spawn } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { pathToFileURL } from 'url';
import {
    createMessageConnection,
    StreamMessageReader,
    StreamMessageWriter
} from 'vscode-jsonrpc/node.js';
import { verifySyntaxCoverage } from './syntax-coverage-smoke.mjs';
import { verifyFormatterUpgrade } from './formatter-upgrade-smoke.mjs';
import { DiagnosticsInbox } from './diagnostics-inbox.mjs';
import { verifyQueryBaseline } from './query-baseline.mjs';

const repositoryRoot = path.resolve(import.meta.dirname, '..');
const executableName = process.platform === 'win32'
    ? 'lpc-language-server.exe'
    : 'lpc-language-server';
const executable = process.env.LPC_RUST_SERVER_PATH
    ? path.resolve(process.env.LPC_RUST_SERVER_PATH)
    : path.join(repositoryRoot, 'dist', 'bin', executableName);

if (!existsSync(executable)) {
    throw new Error(`Rust LSP binary not found at ${executable}. Run npm run build:rust first.`);
}

const child = spawn(executable, [], {
    cwd: repositoryRoot,
    stdio: ['pipe', 'pipe', 'inherit'],
    windowsHide: true
});
const connection = createMessageConnection(
    new StreamMessageReader(child.stdout),
    new StreamMessageWriter(child.stdin)
);
let semanticRefreshCount = 0;
const workspaceIndexReadyNotifications = [];
const workspaceIndexChangedNotifications = [];
connection.onRequest('workspace/semanticTokens/refresh', () => {
    semanticRefreshCount += 1;
    return null;
});
connection.onNotification('lpc/workspaceIndex/ready', (payload) => {
    workspaceIndexReadyNotifications.push(payload);
});
connection.onNotification('lpc/workspaceIndex/changed', (payload) => {
    workspaceIndexChangedNotifications.push(payload);
});
connection.listen();

const diagnosticsInbox = new DiagnosticsInbox();
connection.onNotification('textDocument/publishDiagnostics', (params) => {
    diagnosticsInbox.accept(params);
});
const smokeWorkspace = mkdtempSync(path.join(tmpdir(), 'lpc-rust-smoke-'));

try {
    const initialize = await connection.sendRequest('initialize', {
        processId: process.pid,
        rootUri: null,
        capabilities: {
            workspace: {
                semanticTokens: {
                    refreshSupport: true
                }
            }
        }
    });
    if (initialize?.serverInfo?.name !== 'lpc-language-server') {
        throw new Error(`Unexpected server info: ${JSON.stringify(initialize?.serverInfo)}`);
    }
    if (!initialize.capabilities.workspaceSymbolProvider || !initialize.capabilities.documentHighlightProvider) {
        throw new Error('Rust server did not advertise workspace symbols and document highlights.');
    }
    const completionTriggers = initialize?.capabilities?.completionProvider?.triggerCharacters ?? [];
    for (const trigger of ['.', '>', ':', '#', '"', '<', '/']) {
        if (!completionTriggers.includes(trigger)) {
            throw new Error(`Rust server missed completion trigger ${JSON.stringify(trigger)}: ${JSON.stringify(completionTriggers)}`);
        }
    }
    const signatureRetriggers = initialize?.capabilities?.signatureHelpProvider?.retriggerCharacters ?? [];
    if (!signatureRetriggers.includes(',')) {
        throw new Error(`Rust server missed signature-help retrigger comma: ${JSON.stringify(signatureRetriggers)}`);
    }
    connection.sendNotification('initialized', {});

    const callerSource = '#include "macros.h"\nstring root = ROOT_DIR;\nint package_enabled = __PACKAGE_DB__;\nint private_leak = PRIVATE_FEATURE;\nint caller(mixed value) { return helper() + sizeof(value) + simul_call() + MAX(1, 2); }\n';
    const simulatedDirectory = path.join(smokeWorkspace, 'adm', 'single');
    mkdirSync(simulatedDirectory, { recursive: true });
    writeFileSync(path.join(smokeWorkspace, 'helper.c'), 'int helper() { return 1; }\n');
    writeFileSync(path.join(smokeWorkspace, 'macros.h'), '/** Root directory. */\n#define ROOT_DIR "/data"\n#define MAX(left, right) ((left) > (right) ? (left) : (right))\n');
    writeFileSync(path.join(smokeWorkspace, 'private.h'), '#define PRIVATE_FEATURE 1\n');
    writeFileSync(path.join(smokeWorkspace, 'caller.c'), callerSource);
    writeFileSync(path.join(simulatedDirectory, 'simul_efun.c'), 'int simul_call() { return 1; }\n');
    const workspaceIndexRequest = {
        workspaceRoots: [smokeWorkspace],
        workspaces: [{
            workspaceRoot: smokeWorkspace,
            preprocessorDefines: ['__PACKAGE_DB__=1'],
            resolvedConfig: { simulatedEfunFile: '/adm/single/simul_efun' }
        }]
    };
    const rebuild = await connection.sendRequest('lpc/workspaceIndex/rebuild', workspaceIndexRequest);
    if (rebuild?.status !== 'ready' || rebuild?.indexedFiles !== 5) {
        throw new Error(`Rust server returned unexpected workspace rebuild result: ${JSON.stringify(rebuild)}`);
    }
    if (workspaceIndexReadyNotifications.length !== 1
        || workspaceIndexReadyNotifications[0]?.indexedFiles !== 5) {
        throw new Error(`Rust server missed the workspace-ready notification: ${JSON.stringify(workspaceIndexReadyNotifications)}`);
    }
    if (semanticRefreshCount !== 1) {
        throw new Error(`Rust server did not request semantic-token refresh after indexing: ${semanticRefreshCount}`);
    }
    const callerUri = pathToFileURL(path.join(smokeWorkspace, 'caller.c')).toString();
    connection.sendNotification('textDocument/didOpen', {
        textDocument: {
            uri: callerUri,
            languageId: 'lpc',
            version: 1,
            text: callerSource
        }
    });
    const indexedSymbols = await connection.sendRequest('workspace/symbol', { query: 'simul_call' });
    if (indexedSymbols.length !== 1 || !indexedSymbols[0].location.uri.endsWith('simul_efun.c')) {
        throw new Error(`Workspace symbol search missed a closed indexed file: ${JSON.stringify(indexedSymbols)}`);
    }
    const navigationUri = pathToFileURL(path.join(smokeWorkspace, 'navigation.c')).toString();
    const navigationSource = '#define FLAG 1\n#if 0\nint hidden_navigation;\n#endif\nint navigation_global;\nint navigation_probe(int value) { value++; return value; }\nint other_probe(int value) { return value; }\n';
    connection.sendNotification('textDocument/didOpen', {
        textDocument: { uri: navigationUri, languageId: 'lpc', version: 1, text: navigationSource }
    });
    const navigationSymbols = await connection.sendRequest('workspace/symbol', { query: 'navigation' });
    if (navigationSymbols.some(symbol => symbol.name === 'hidden_navigation') || !navigationSymbols.some(symbol => symbol.name === 'navigation_probe')) {
        throw new Error(`Workspace symbols did not respect the active editor snapshot: ${JSON.stringify(navigationSymbols)}`);
    }
    const highlights = await connection.sendRequest('textDocument/documentHighlight', {
        textDocument: { uri: navigationUri }, position: { line: 5, character: 26 }
    });
    if (highlights.length !== 3 || highlights.some(highlight => highlight.range.start.line !== 5)) {
        throw new Error(`Document highlights crossed a function scope: ${JSON.stringify(highlights)}`);
    }
    const inspection = await connection.sendRequest('lpc/analysisInspection', {
        textDocument: { uri: navigationUri }, position: { line: 5, character: 26 }
    });
    if (inspection?.version !== 1 || inspection.inactiveRanges.length !== 1
        || inspection.preprocessedText.includes('hidden_navigation') || inspection.macros[0]?.name !== 'FLAG'
        || inspection.analysis.symbol?.definitions[0]?.uri !== navigationUri) {
        throw new Error(`Unexpected analysis inspection snapshot: ${JSON.stringify(inspection)}`);
    }
    connection.sendNotification('textDocument/didChange', {
        textDocument: { uri: navigationUri, version: 2 }, contentChanges: [{ text: 'int replacement_navigation() { return 1; }\n' }]
    });
    const changedSymbols = await connection.sendRequest('workspace/symbol', { query: 'navigation' });
    if (changedSymbols.some(symbol => symbol.name === 'navigation_probe') || !changedSymbols.some(symbol => symbol.name === 'replacement_navigation')) {
        throw new Error(`Workspace symbols retained stale declarations: ${JSON.stringify(changedSymbols)}`);
    }
    const changedInspection = await connection.sendRequest('lpc/analysisInspection', {
        textDocument: { uri: navigationUri }, position: { line: 0, character: 7 }
    });
    if (changedInspection.version !== 2 || changedInspection.macros.length !== 0 || changedInspection.inactiveRanges.length !== 0) {
        throw new Error('Analysis inspection did not follow the edited version.');
    }
    connection.sendNotification('textDocument/didClose', { textDocument: { uri: navigationUri } });
    const crossFileDefinition = await connection.sendRequest('textDocument/definition', {
        textDocument: { uri: callerUri },
        position: { line: 4, character: callerSource.split('\n')[4].indexOf('helper') + 1 }
    });
    if (!Array.isArray(crossFileDefinition) || !crossFileDefinition[0]?.uri?.endsWith('helper.c')) {
        throw new Error(`Rust server missed indexed definition: ${JSON.stringify(crossFileDefinition)}`);
    }
    const helperUri = pathToFileURL(path.join(smokeWorkspace, 'helper.c')).toString();
    connection.sendNotification('textDocument/didOpen', {
        textDocument: { uri: helperUri, languageId: 'lpc', version: 1, text: 'int helper() { return 1; }\n' }
    });
    connection.sendNotification('textDocument/didChange', {
        textDocument: { uri: helperUri, version: 2 },
        contentChanges: [{ text: '/** Unsaved helper documentation. */\nint helper() { return 2; }\n' }]
    });
    connection.sendNotification('lpc/sourceFileChange', { uri: helperUri, changeType: 'changed' });
    await waitForIndexChange(helperUri, 2);
    const hoverAfterDiskEvent = await connection.sendRequest('textDocument/hover', {
        textDocument: { uri: callerUri },
        position: { line: 4, character: callerSource.split('\n')[4].indexOf('helper') + 1 }
    });
    if (!hoverAfterDiskEvent?.contents?.value?.includes('Unsaved helper documentation')) {
        throw new Error(`A disk watcher event overwrote an unsaved editor snapshot: ${JSON.stringify(hoverAfterDiskEvent)}`);
    }
    connection.sendNotification('textDocument/didClose', { textDocument: { uri: helperUri } });
    await waitForIndexChange(helperUri, 2);
    const definitionAfterClose = await connection.sendRequest('textDocument/definition', {
        textDocument: { uri: callerUri },
        position: { line: 4, character: callerSource.split('\n')[4].indexOf('helper') + 1 }
    });
    if (!Array.isArray(definitionAfterClose) || definitionAfterClose[0]?.uri !== helperUri) {
        throw new Error(`Rust server lost a workspace definition after closing its editor: ${JSON.stringify(definitionAfterClose)}`);
    }
    const lifecycleSource = 'int lifecycle_probe() { return added_helper(); }\n';
    const lifecycleUri = pathToFileURL(path.join(smokeWorkspace, 'lifecycle.c')).toString();
    const lifecyclePosition = {
        line: 0,
        character: lifecycleSource.indexOf('added_helper') + 1
    };
    connection.sendNotification('textDocument/didOpen', {
        textDocument: {
            uri: lifecycleUri,
            languageId: 'lpc',
            version: 1,
            text: lifecycleSource
        }
    });
    const definitionBeforeAdd = await connection.sendRequest('textDocument/definition', {
        textDocument: { uri: lifecycleUri },
        position: lifecyclePosition
    });
    if (Array.isArray(definitionBeforeAdd) && definitionBeforeAdd.length > 0) {
        throw new Error(`Rust server resolved a file before it was added: ${JSON.stringify(definitionBeforeAdd)}`);
    }
    const addedFile = path.join(smokeWorkspace, 'added.c');
    const addedUri = pathToFileURL(addedFile).toString();
    writeFileSync(addedFile, 'int added_helper() { return 2; }\n');
    connection.sendNotification('lpc/sourceFileChange', { uri: addedUri, changeType: 'created' });
    await waitForIndexChange(addedUri);
    const definitionAfterAdd = await connection.sendRequest('textDocument/definition', {
        textDocument: { uri: lifecycleUri },
        position: lifecyclePosition
    });
    if (!Array.isArray(definitionAfterAdd) || !definitionAfterAdd[0]?.uri?.endsWith('added.c')) {
        throw new Error(`Rust server did not expose an added file: ${JSON.stringify(definitionAfterAdd)}`);
    }
    rmSync(addedFile);
    const deletedWatcherUri = process.platform === 'win32' ? addedUri.replace(/^file:\/\/\/([a-z]):/i, 'file:///$1%3A') : addedUri;
    connection.sendNotification('lpc/sourceFileChange', { uri: deletedWatcherUri, changeType: 'deleted' });
    await waitForIndexChange(deletedWatcherUri);
    const definitionAfterDelete = await connection.sendRequest('textDocument/definition', {
        textDocument: { uri: lifecycleUri },
        position: lifecyclePosition
    });
    if (Array.isArray(definitionAfterDelete) && definitionAfterDelete.length > 0) {
        throw new Error(`Rust server resolved a deleted file: ${JSON.stringify(definitionAfterDelete)}`);
    }
    connection.sendNotification('textDocument/didClose', { textDocument: { uri: lifecycleUri } });

    const futureCallerFile = path.join(smokeWorkspace, 'future-caller.c');
    const futureCallerUri = pathToFileURL(futureCallerFile).toString();
    writeFileSync(futureCallerFile, '#include "future.h"\n#if FUTURE_FLAG\nint enabled_by_future() { return 1; }\n#else\nint disabled_by_future() { return 0; }\n#endif\n');
    connection.sendNotification('lpc/sourceFileChange', { uri: futureCallerUri, changeType: 'created' });
    await waitForIndexChange(futureCallerUri);
    const beforeFutureHeader = await connection.sendRequest('lpc/functionDocumentation', {
        textDocument: { uri: futureCallerUri }
    });
    if (!beforeFutureHeader?.currentFile?.entries?.some(entry => entry.name === 'disabled_by_future')) {
        throw new Error(`Closed caller did not index before its header existed: ${JSON.stringify(beforeFutureHeader)}`);
    }
    const futureHeaderFile = path.join(smokeWorkspace, 'future.h');
    const futureHeaderUri = pathToFileURL(futureHeaderFile).toString();
    writeFileSync(futureHeaderFile, '#define FUTURE_FLAG 1\n');
    connection.sendNotification('lpc/sourceFileChange', { uri: futureHeaderUri, changeType: 'created' });
    await waitForIndexChange(futureHeaderUri);
    const afterFutureHeader = await connection.sendRequest('lpc/functionDocumentation', {
        textDocument: { uri: futureCallerUri }
    });
    if (!afterFutureHeader?.currentFile?.entries?.some(entry => entry.name === 'enabled_by_future')
        || afterFutureHeader.currentFile.entries.some(entry => entry.name === 'disabled_by_future')) {
        throw new Error(`Creating a previously unresolved header did not refresh its closed consumer: ${JSON.stringify(afterFutureHeader)}`);
    }

    const headerUri = pathToFileURL(path.join(smokeWorkspace, 'macros.h')).toString();
    const diskHeader = '/** Root directory. */\n#define ROOT_DIR "/data"\n#define MAX(left, right) ((left) > (right) ? (left) : (right))\n';
    connection.sendNotification('textDocument/didOpen', {
        textDocument: { uri: headerUri, languageId: 'lpc', version: 1, text: diskHeader }
    });
    const changedHeader = diskHeader.replace('"/data"', '"/live"');
    connection.sendNotification('textDocument/didChange', {
        textDocument: { uri: headerUri, version: 2 }, contentChanges: [{ text: changedHeader }]
    });
    await waitForIndexChange(headerUri, 2);
    const liveRootHover = await connection.sendRequest('textDocument/hover', {
        textDocument: { uri: callerUri }, position: { line: 1, character: callerSource.split('\n')[1].indexOf('ROOT_DIR') + 1 }
    });
    if (!liveRootHover?.contents?.value?.includes('"/live"')) {
        throw new Error(`Unsaved header edit did not refresh dependent hover: ${JSON.stringify(liveRootHover)}`);
    }
    const liveInspection = await connection.sendRequest('lpc/analysisInspection', {
        textDocument: { uri: callerUri }, position: { line: 1, character: callerSource.split('\n')[1].indexOf('ROOT_DIR') + 1 }
    });
    if (liveInspection.analysis?.symbol?.macroValue !== '"/live"'
        || !liveInspection.analysis.dependencies.some(dependency => dependency.kind === 'simulatedEfun' && dependency.targets.length === 1)) {
        throw new Error('Analysis inspection did not follow an unsaved dependency or show the simulated-efun entry.');
    }
    connection.sendNotification('textDocument/didClose', { textDocument: { uri: headerUri } });
    await waitForHoverText({
        textDocument: { uri: callerUri }, position: { line: 1, character: callerSource.split('\n')[1].indexOf('ROOT_DIR') + 1 }
    }, '"/data"');

    const simulUri = pathToFileURL(path.join(simulatedDirectory, 'simul_efun.c')).toString();
    connection.sendNotification('textDocument/didOpen', {
        textDocument: { uri: simulUri, languageId: 'lpc', version: 1, text: 'int simul_call() { return 1; }\n' }
    });
    connection.sendNotification('textDocument/didChange', {
        textDocument: { uri: simulUri, version: 2 },
        contentChanges: [{ text: '/** Updated simulated call. */\nint simul_call() { return 2; }\n' }]
    });
    const liveSimulHover = await connection.sendRequest('textDocument/hover', {
        textDocument: { uri: callerUri }, position: { line: 4, character: callerSource.split('\n')[4].indexOf('simul_call') + 1 }
    });
    if (!liveSimulHover?.contents?.value?.includes('Updated simulated call')) {
        throw new Error(`Unsaved simulated-function edit did not refresh hover: ${JSON.stringify(liveSimulHover)}`);
    }
    connection.sendNotification('textDocument/didClose', { textDocument: { uri: simulUri } });
    const restoredSimulHover = await waitForHoverText({
        textDocument: { uri: callerUri }, position: { line: 4, character: callerSource.split('\n')[4].indexOf('simul_call') + 1 }
    }, 'int simul_call');
    if (restoredSimulHover?.contents?.value?.includes('Updated simulated call')) {
        throw new Error(`Closing unsaved simulated function did not restore disk semantics: ${JSON.stringify(restoredSimulHover)}`);
    }
    const callerSemanticTokens = await connection.sendRequest('textDocument/semanticTokens/full', {
        textDocument: { uri: callerUri }
    });
    const decodedCallerTokens = decodeSemanticTokens(callerSemanticTokens?.data ?? []);
    const expectedCallTokens = [
        ['helper', 5, 0],
        ['sizeof', 9, 4],
        ['simul_call', 15, 4]
    ];
    for (const [name, tokenType, modifiers] of expectedCallTokens) {
        const character = callerSource.indexOf(name) - callerSource.lastIndexOf('\n', callerSource.indexOf(name)) - 1;
        const line = callerSource.slice(0, callerSource.indexOf(name)).split('\n').length - 1;
        if (!decodedCallerTokens.some(token => token.line === line
            && token.character === character
            && token.length === name.length
            && token.tokenType === tokenType
            && token.modifiers === modifiers)) {
            throw new Error(`Rust server misclassified ${name}: ${JSON.stringify(decodedCallerTokens)}`);
        }
    }
    const sizeofHover = await connection.sendRequest('textDocument/hover', {
        textDocument: { uri: callerUri },
        position: { line: 4, character: callerSource.split('\n')[4].indexOf('sizeof') + 1 }
    });
    if (!sizeofHover?.contents?.value?.includes('sizeof')) {
        throw new Error(`Rust server missed sizeof efun hover: ${JSON.stringify(sizeofHover)}`);
    }
    const expectedMacros = ['ROOT_DIR', '__PACKAGE_DB__', 'MAX'];
    for (const name of expectedMacros) {
        const offset = callerSource.indexOf(name);
        const line = callerSource.slice(0, offset).split('\n').length - 1;
        const character = offset - callerSource.lastIndexOf('\n', offset) - 1;
        if (!decodedCallerTokens.some(token => token.line === line
            && token.character === character
            && token.length === name.length
            && token.tokenType === 8)) {
            throw new Error(`Rust server missed macro semantic token ${name}: ${JSON.stringify(decodedCallerTokens)}`);
        }
    }
    const privateOffset = callerSource.indexOf('PRIVATE_FEATURE');
    const privateLine = callerSource.slice(0, privateOffset).split('\n').length - 1;
    const privateCharacter = privateOffset - callerSource.lastIndexOf('\n', privateOffset) - 1;
    if (decodedCallerTokens.some(token => token.line === privateLine
        && token.character === privateCharacter
        && token.length === 'PRIVATE_FEATURE'.length
        && token.tokenType === 8)) {
        throw new Error(`Rust server highlighted a macro from an unrelated header: ${JSON.stringify(decodedCallerTokens)}`);
    }
    const unrelatedMacroHover = await connection.sendRequest('textDocument/hover', {
        textDocument: { uri: callerUri },
        position: { line: privateLine, character: privateCharacter + 1 }
    });
    if (unrelatedMacroHover) {
        throw new Error(`Rust server returned hover for a macro from an unrelated header: ${JSON.stringify(unrelatedMacroHover)}`);
    }
    const unrelatedMacroCompletion = await connection.sendRequest('textDocument/completion', {
        textDocument: { uri: callerUri },
        position: { line: privateLine, character: privateCharacter + 3 }
    });
    if (Array.isArray(unrelatedMacroCompletion)
        && unrelatedMacroCompletion.some(item => item.label === 'PRIVATE_FEATURE')) {
        throw new Error(`Rust server completed a macro from an unrelated header: ${JSON.stringify(unrelatedMacroCompletion)}`);
    }
    const rootOffset = callerSource.indexOf('ROOT_DIR');
    const rootDefinition = await connection.sendRequest('textDocument/definition', {
        textDocument: { uri: callerUri },
        position: { line: 1, character: rootOffset - callerSource.lastIndexOf('\n', rootOffset) }
    });
    if (!Array.isArray(rootDefinition) || !rootDefinition[0]?.uri?.endsWith('macros.h')) {
        throw new Error(`Rust server missed macro definition: ${JSON.stringify(rootDefinition)}`);
    }
    const rootHover = await connection.sendRequest('textDocument/hover', {
        textDocument: { uri: callerUri },
        position: { line: 1, character: rootOffset - callerSource.lastIndexOf('\n', rootOffset) }
    });
    if (!rootHover?.contents?.value?.includes('#define ROOT_DIR "/data"')
        || !rootHover.contents.value.includes('Root directory')) {
        throw new Error(`Rust server missed macro hover documentation: ${JSON.stringify(rootHover)}`);
    }
    const rootPosition = {
        line: 1,
        character: rootOffset - callerSource.lastIndexOf('\n', rootOffset)
    };
    const rootReferences = await connection.sendRequest('textDocument/references', {
        textDocument: { uri: callerUri },
        position: rootPosition,
        context: { includeDeclaration: true }
    });
    if (!Array.isArray(rootReferences)
        || rootReferences.length !== 2
        || !rootReferences.some(location => location.uri.endsWith('macros.h'))
        || !rootReferences.some(location => location.uri === callerUri)) {
        throw new Error(`Rust server missed macro references: ${JSON.stringify(rootReferences)}`);
    }
    const rootPrepareRename = await connection.sendRequest('textDocument/prepareRename', {
        textDocument: { uri: callerUri },
        position: rootPosition
    });
    if (!rootPrepareRename?.start || !rootPrepareRename?.end) {
        throw new Error(`Rust server rejected macro rename preparation: ${JSON.stringify(rootPrepareRename)}`);
    }
    const rootRename = await connection.sendRequest('textDocument/rename', {
        textDocument: { uri: callerUri },
        position: rootPosition,
        newName: 'DATA_ROOT'
    });
    const macroRenameChanges = rootRename?.changes ?? {};
    if (Object.values(macroRenameChanges).flat().length !== 2) {
        throw new Error(`Rust server missed macro rename edits: ${JSON.stringify(rootRename)}`);
    }
    const macroCompletion = await connection.sendRequest('textDocument/completion', {
        textDocument: { uri: callerUri },
        position: { line: 4, character: callerSource.split('\n')[4].indexOf('MAX') + 1 }
    });
    if (!Array.isArray(macroCompletion)
        || !macroCompletion.some(item => item.label === 'MAX' && item.insertTextFormat === 2)) {
        throw new Error(`Rust server missed macro completion: ${JSON.stringify(macroCompletion)}`);
    }
    const predefinedCompletion = await connection.sendRequest('textDocument/completion', {
        textDocument: { uri: callerUri },
        position: { line: 2, character: callerSource.split('\n')[2].indexOf('__PACKAGE_DB__') + 3 }
    });
    if (!Array.isArray(predefinedCompletion)
        || !predefinedCompletion.some(item => item.label === '__PACKAGE_DB__')) {
        throw new Error(`Rust server missed predefined macro completion: ${JSON.stringify(predefinedCompletion)}`);
    }
    connection.sendNotification('textDocument/didClose', { textDocument: { uri: callerUri } });

    const generatedMacroUri = 'file:///macro-generated.c';
    const generatedMacroSource = '#define RequestType(name, method) string name##_request_type = method;\nRequestType(pay_add, "POST")\nstring read_method() { return pay_add_request_type; }\n';
    connection.sendNotification('textDocument/didOpen', {
        textDocument: {
            uri: generatedMacroUri,
            languageId: 'lpc',
            version: 1,
            text: generatedMacroSource
        }
    });
    const generatedSymbols = await connection.sendRequest('textDocument/documentSymbol', {
        textDocument: { uri: generatedMacroUri }
    });
    if (!Array.isArray(generatedSymbols)
        || !generatedSymbols.some(symbol => symbol.name === 'pay_add_request_type')) {
        throw new Error(`Rust server missed macro-generated document symbol: ${JSON.stringify(generatedSymbols)}`);
    }
    const generatedUsageLine = generatedMacroSource.split('\n')[2];
    const generatedDefinition = await connection.sendRequest('textDocument/definition', {
        textDocument: { uri: generatedMacroUri },
        position: { line: 2, character: generatedUsageLine.indexOf('pay_add_request_type') + 1 }
    });
    if (!Array.isArray(generatedDefinition) || generatedDefinition[0]?.range?.start?.line !== 1) {
        throw new Error(`Rust server missed macro-generated definition: ${JSON.stringify(generatedDefinition)}`);
    }
    const generatedHover = await connection.sendRequest('textDocument/hover', {
        textDocument: { uri: generatedMacroUri },
        position: { line: 2, character: generatedUsageLine.indexOf('pay_add_request_type') + 1 }
    });
    if (!generatedHover?.contents?.value?.includes('pay_add_request_type')) {
        throw new Error(`Rust server missed macro-generated hover: ${JSON.stringify(generatedHover)}`);
    }
    connection.sendNotification('textDocument/didClose', { textDocument: { uri: generatedMacroUri } });

    writeFileSync(path.join(smokeWorkspace, 'feature.h'), '#define INCLUDED_FEATURE 1\n#define RequestType(name, method) \\\n    string name##_request_type = method;\n');
    const importedConditionalUri = pathToFileURL(path.join(smokeWorkspace, 'conditional.c')).toString();
    const importedConditionalSource = '#include "feature.h"\n#if INCLUDED_FEATURE\nint enabled_by_header() { return 1; }\n#else\nint disabled_by_header() { return 0; }\n#endif\nRequestType(imported_route, "GET")\nstring imported_method() { return imported_route_request_type; }\n';
    connection.sendNotification('textDocument/didOpen', {
        textDocument: {
            uri: importedConditionalUri,
            languageId: 'lpc',
            version: 1,
            text: importedConditionalSource
        }
    });
    const importedConditionalSymbols = await connection.sendRequest('textDocument/documentSymbol', {
        textDocument: { uri: importedConditionalUri }
    });
    if (!Array.isArray(importedConditionalSymbols)
        || !importedConditionalSymbols.some(symbol => symbol.name === 'enabled_by_header')
        || importedConditionalSymbols.some(symbol => symbol.name === 'disabled_by_header')
        || !importedConditionalSymbols.some(symbol => symbol.name === 'imported_route_request_type')) {
        throw new Error(`Rust server ignored imported macros in conditional compilation: ${JSON.stringify(importedConditionalSymbols)}`);
    }
    writeFileSync(path.join(smokeWorkspace, 'feature.h'), '#define INCLUDED_FEATURE 0\n#define RequestType(name, method) \\\n    string name##_request_type = method;\n');
    connection.sendNotification('lpc/sourceFileChange', {
        uri: pathToFileURL(path.join(smokeWorkspace, 'feature.h')).toString(),
        type: 'changed'
    });
    const refreshedConditionalSymbols = await connection.sendRequest('textDocument/documentSymbol', {
        textDocument: { uri: importedConditionalUri }
    });
    if (!Array.isArray(refreshedConditionalSymbols)
        || refreshedConditionalSymbols.some(symbol => symbol.name === 'enabled_by_header')
        || !refreshedConditionalSymbols.some(symbol => symbol.name === 'disabled_by_header')) {
        throw new Error(`Rust server kept stale imported macros after a header edit: ${JSON.stringify(refreshedConditionalSymbols)}`);
    }
    connection.sendNotification('textDocument/didClose', { textDocument: { uri: importedConditionalUri } });

    const macroLifecycleUri = 'file:///macro-lifecycle.c';
    const macroLifecycleSource = '#if 0\n#define DISABLED 1\n#endif\n#define LOCAL_FLAG 1\nint before = LOCAL_FLAG;\n#undef LOCAL_FLAG\nint after = LOCAL_FLAG;\nint disabled = DISABLED;\n';
    connection.sendNotification('textDocument/didOpen', {
        textDocument: {
            uri: macroLifecycleUri,
            languageId: 'lpc',
            version: 1,
            text: macroLifecycleSource
        }
    });
    const macroLifecycleTokens = decodeSemanticTokens((await connection.sendRequest(
        'textDocument/semanticTokens/full',
        { textDocument: { uri: macroLifecycleUri } }
    ))?.data ?? []);
    const localFlagTokens = macroLifecycleTokens.filter(token => token.tokenType === 8
        && macroLifecycleSource.split('\n')[token.line]?.slice(token.character, token.character + token.length) === 'LOCAL_FLAG');
    if (localFlagTokens.length !== 3
        || macroLifecycleTokens.some(token => token.tokenType === 8
            && macroLifecycleSource.split('\n')[token.line]?.slice(token.character, token.character + token.length) === 'DISABLED')) {
        throw new Error(`Rust server ignored macro source order or inactive branches: ${JSON.stringify(macroLifecycleTokens)}`);
    }
    const activeMacroHover = await connection.sendRequest('textDocument/hover', {
        textDocument: { uri: macroLifecycleUri },
        position: { line: 4, character: 15 }
    });
    const undefinedMacroHover = await connection.sendRequest('textDocument/hover', {
        textDocument: { uri: macroLifecycleUri },
        position: { line: 6, character: 14 }
    });
    if (!activeMacroHover?.contents?.value?.includes('#define LOCAL_FLAG 1') || undefinedMacroHover) {
        throw new Error(`Rust server returned stale macro hover after undef: ${JSON.stringify({ activeMacroHover, undefinedMacroHover })}`);
    }
    connection.sendNotification('textDocument/didClose', { textDocument: { uri: macroLifecycleUri } });

    const efunShadowUri = 'file:///std/efun-shadow.c';
    const efunCallerUri = 'file:///efun-shadow-caller.c';
    connection.sendNotification('textDocument/didOpen', {
        textDocument: {
            uri: efunShadowUri,
            languageId: 'lpc',
            version: 1,
            text: 'void write(mixed value) {}\n'
        }
    });
    connection.sendNotification('textDocument/didOpen', {
        textDocument: {
            uri: efunCallerUri,
            languageId: 'lpc',
            version: 1,
            text: 'inherit "/std/efun-shadow";\nvoid demo() { write("x"); }\n'
        }
    });
    const disabledEfunDefinition = await connection.sendRequest('textDocument/definition', {
        textDocument: { uri: efunCallerUri },
        position: { line: 1, character: 15 }
    });
    if (!Array.isArray(disabledEfunDefinition) || disabledEfunDefinition.length !== 0) {
        throw new Error(`Rust server ignored disabled efun inheritance search: ${JSON.stringify(disabledEfunDefinition)}`);
    }

    const uri = 'file:///rust-lsp-smoke.c';
    connection.sendNotification('textDocument/didOpen', {
        textDocument: {
            uri,
            languageId: 'lpc',
            version: 1,
            text: 'int total;\nint demo(int amount) { int local = amount; return local + total; }\nint answer = query(1);\n'
        }
    });
    connection.sendNotification('textDocument/didChange', {
        textDocument: { uri, version: 2 },
        contentChanges: [{
            range: {
                start: { line: 1, character: 4 },
                end: { line: 1, character: 8 }
            },
            text: 'query'
        }]
    });

    const semanticTokens = await connection.sendRequest('textDocument/semanticTokens/full', {
        textDocument: { uri }
    });
    if (!Array.isArray(semanticTokens?.data) || semanticTokens.data.length === 0) {
        throw new Error(`Rust server returned no semantic tokens: ${JSON.stringify(semanticTokens)}`);
    }
    const documentSymbols = await connection.sendRequest('textDocument/documentSymbol', {
        textDocument: { uri }
    });
    if (!Array.isArray(documentSymbols) || !documentSymbols.some(symbol => symbol.name === 'query')) {
        throw new Error(`Rust server returned unexpected document symbols: ${JSON.stringify(documentSymbols)}`);
    }
    const definition = await connection.sendRequest('textDocument/definition', {
        textDocument: { uri },
        position: { line: 1, character: 52 }
    });
    if (!Array.isArray(definition) || definition[0]?.range?.start?.character !== 28) {
        throw new Error(`Rust server returned unexpected definition: ${JSON.stringify(definition)}`);
    }
    const hover = await connection.sendRequest('textDocument/hover', {
        textDocument: { uri },
        position: { line: 1, character: 52 }
    });
    if (!hover?.contents?.value?.includes('int local')) {
        throw new Error(`Rust server returned unexpected hover: ${JSON.stringify(hover)}`);
    }
    const references = await connection.sendRequest('textDocument/references', {
        textDocument: { uri },
        position: { line: 1, character: 52 },
        context: { includeDeclaration: true }
    });
    if (!Array.isArray(references) || references.length !== 2) {
        throw new Error(`Rust server returned unexpected references: ${JSON.stringify(references)}`);
    }
    const prepareRename = await connection.sendRequest('textDocument/prepareRename', {
        textDocument: { uri },
        position: { line: 1, character: 52 }
    });
    if (prepareRename?.start?.character !== 51) {
        throw new Error(`Rust server returned unexpected prepare rename result: ${JSON.stringify(prepareRename)}`);
    }
    const rename = await connection.sendRequest('textDocument/rename', {
        textDocument: { uri },
        position: { line: 1, character: 52 },
        newName: 'result'
    });
    if (rename?.changes?.[uri]?.length !== 2) {
        throw new Error(`Rust server returned unexpected rename edits: ${JSON.stringify(rename)}`);
    }
    const signatureHelp = await connection.sendRequest('textDocument/signatureHelp', {
        textDocument: { uri },
        position: { line: 2, character: 20 }
    });
    if (signatureHelp?.signatures?.[0]?.parameters?.length !== 1) {
        throw new Error(`Rust server returned unexpected signature help: ${JSON.stringify(signatureHelp)}`);
    }
    const completion = await connection.sendRequest('textDocument/completion', {
        textDocument: { uri },
        position: { line: 1, character: 65 }
    });
    if (!Array.isArray(completion) || !completion.some(item => item.label === 'query')) {
        throw new Error(`Rust server returned unexpected completion: ${JSON.stringify(completion)}`);
    }
    const variables = await connection.sendRequest('lpc/documentVariables', {
        textDocument: { uri }
    });
    if (!Array.isArray(variables)
        || !variables.some(item => item.name === 'total' && item.local === false)
        || !variables.some(item => item.name === 'local' && item.local === true)) {
        throw new Error(`Rust server returned unexpected variable inspection data: ${JSON.stringify(variables)}`);
    }
    const enclosingFunction = await connection.sendRequest('lpc/enclosingFunction', {
        textDocument: { uri },
        position: { line: 1, character: 52 }
    });
    if (enclosingFunction?.name !== 'query' || enclosingFunction?.range?.start?.line !== 1) {
        throw new Error(`Rust server returned unexpected enclosing function: ${JSON.stringify(enclosingFunction)}`);
    }
    const functionDocumentation = await connection.sendRequest('lpc/functionDocumentation', {
        textDocument: { uri }
    });
    if (!functionDocumentation?.currentFile?.entries?.some(entry => entry.name === 'query')) {
        throw new Error(`Rust server returned unexpected function documentation: ${JSON.stringify(functionDocumentation)}`);
    }
    const workspaceDiagnostics = await connection.sendRequest('lpc/workspaceDiagnostics', {
        uriPrefix: 'file:///workspace/'
    });
    if (!Array.isArray(workspaceDiagnostics)) {
        throw new Error(`Rust server returned invalid workspace diagnostics: ${JSON.stringify(workspaceDiagnostics)}`);
    }
    const foldingRanges = await connection.sendRequest('textDocument/foldingRange', {
        textDocument: { uri }
    });
    if (!Array.isArray(foldingRanges)) {
        throw new Error(`Rust server returned invalid folding ranges: ${JSON.stringify(foldingRanges)}`);
    }
    const formatting = await connection.sendRequest('textDocument/formatting', {
        textDocument: { uri },
        options: { tabSize: 4, insertSpaces: true }
    });
    if (!Array.isArray(formatting) || !formatting[0]?.newText?.includes('int query(int amount)\n{')) {
        throw new Error(`Rust server returned unexpected formatting edits: ${JSON.stringify(formatting)}`);
    }
    const formattedDiagnostics = await diagnosticsInbox.waitFor(uri, 2);
    if (formattedDiagnostics.diagnostics.length !== 0) {
        throw new Error(`Rust server returned unexpected diagnostics: ${JSON.stringify(formattedDiagnostics)}`);
    }

    const refreshCountBeforeConfigSync = semanticRefreshCount;
    connection.sendNotification('lpc/workspaceConfigSync', {
        workspaceRoots: [],
        workspaces: [{
            enableTypeChecking: true,
            enableUnusedGlobalVarCheck: true,
            enableUnusedParameterCheck: true,
            enforceLocalVariableDeclarationAtBlockStart: true,
            searchEfunDefinitionInInheritanceChain: true,
            formatIndentSize: 2
        }]
    });
    const configuredFormatting = await connection.sendRequest('textDocument/formatting', {
        textDocument: { uri },
        options: { tabSize: 8, insertSpaces: true }
    });
    if (!configuredFormatting?.[0]?.newText?.includes('\n  int local = amount;')) {
        throw new Error(`Rust server ignored configured formatter indentation: ${JSON.stringify(configuredFormatting)}`);
    }
    const rangeFormatting = await connection.sendRequest('textDocument/rangeFormatting', {
        textDocument: { uri },
        range: {
            start: { line: 1, character: 0 },
            end: { line: 1, character: 'int query(int amount) { int local = amount; return local + total; }'.length }
        },
        options: { tabSize: 8, insertSpaces: true }
    });
    if (!Array.isArray(rangeFormatting) || rangeFormatting.length !== 1) {
        throw new Error(`Rust server returned unexpected range formatting edits: ${JSON.stringify(rangeFormatting)}`);
    }
    if (rangeFormatting[0]?.range?.start?.line !== 1 || rangeFormatting[0]?.range?.end?.line !== 1) {
        throw new Error(`Rust server range formatting escaped the requested function range: ${JSON.stringify(rangeFormatting)}`);
    }
    if (!rangeFormatting[0]?.newText?.includes('int query(int amount)\n{')) {
        throw new Error(`Rust server range formatting lost Allman braces: ${JSON.stringify(rangeFormatting)}`);
    }
    if (semanticRefreshCount <= refreshCountBeforeConfigSync) {
        throw new Error('Rust server did not refresh open-document semantic tokens after config sync.');
    }
    const enabledEfunDefinition = await connection.sendRequest('textDocument/definition', {
        textDocument: { uri: efunCallerUri },
        position: { line: 1, character: 15 }
    });
    if (!Array.isArray(enabledEfunDefinition) || enabledEfunDefinition[0]?.uri !== efunShadowUri) {
        throw new Error(`Rust server ignored enabled efun inheritance search: ${JSON.stringify(enabledEfunDefinition)}`);
    }
    connection.sendNotification('textDocument/didClose', { textDocument: { uri: efunCallerUri } });
    connection.sendNotification('textDocument/didClose', { textDocument: { uri: efunShadowUri } });
    const configuredDiagnosticsUri = 'file:///rust-lsp-configured-diagnostics.c';
    connection.sendNotification('textDocument/didOpen', {
        textDocument: {
            uri: configuredDiagnosticsUri,
            languageId: 'lpc',
            version: 1,
            text: 'int stale;\nvoid configured(int unused) { write("x"); int late; }\n'
        }
    });
    await connection.sendRequest('lpc/health');
    const configuredDiagnostics = await diagnosticsInbox.waitFor(configuredDiagnosticsUri, 1);
    const configuredCodes = new Set(configuredDiagnostics.diagnostics.map(item => item.code));
    for (const expectedCode of [
        'unusedGlobalVar',
        'unusedParam',
        'localVariableDeclarationPosition'
    ]) {
        if (!configuredCodes.has(expectedCode)) {
            throw new Error(`Rust server missed configured diagnostic ${expectedCode}: ${JSON.stringify(configuredDiagnostics)}`);
        }
    }
    const unusedGlobalDiagnostic = configuredDiagnostics.diagnostics
        ?.find(item => item.code === 'unusedGlobalVar');
    if (!unusedGlobalDiagnostic) {
        throw new Error(`Rust server did not publish an unusedGlobalVar diagnostic for quick fix: ${JSON.stringify(configuredDiagnostics)}`);
    }
    const quickFix = await connection.sendRequest('textDocument/codeAction', {
        textDocument: { uri: configuredDiagnosticsUri },
        range: unusedGlobalDiagnostic.range,
        context: { diagnostics: [unusedGlobalDiagnostic] }
    });
    const quickFixEdit = Array.isArray(quickFix) ? quickFix[0] : undefined;
    if (quickFixEdit?.kind !== 'quickfix' || quickFixEdit?.isPreferred !== true) {
        throw new Error(`Rust server returned unexpected quick fix: ${JSON.stringify(quickFix)}`);
    }
    const quickFixChanges = quickFixEdit?.edit?.changes?.[configuredDiagnosticsUri];
    if (!Array.isArray(quickFixChanges) || quickFixChanges[0]?.newText !== '_stale') {
        throw new Error(`Rust server quick fix did not mark the variable as intentional: ${JSON.stringify(quickFix)}`);
    }
    const unrelatedQuickFix = await connection.sendRequest('textDocument/codeAction', {
        textDocument: { uri: configuredDiagnosticsUri },
        range: unusedGlobalDiagnostic.range,
        context: {
            diagnostics: [{
                range: unusedGlobalDiagnostic.range,
                code: 'otherDiagnostic',
                message: 'not an unused symbol'
            }]
        }
    });
    if (!Array.isArray(unrelatedQuickFix) || unrelatedQuickFix.length !== 0) {
        throw new Error(`Rust server offered a quick fix for an unrelated diagnostic: ${JSON.stringify(unrelatedQuickFix)}`);
    }
    connection.sendNotification('textDocument/didClose', {
        textDocument: { uri: configuredDiagnosticsUri }
    });

    const asyncUri = 'file:///workspace/async_probe.c';
    const asyncSource = 'async void pause_async() { await async_yield(); }\nprivate async void drain() { await pause_async(); await async_yield(); }\n';
    connection.sendNotification('textDocument/didOpen', {
        textDocument: { uri: asyncUri, languageId: 'lpc', version: 1, text: asyncSource }
    });
    const asyncDiagnostics = await connection.sendRequest('lpc/workspaceDiagnostics', {
        uriPrefix: asyncUri
    });
    const asyncPublishedDiagnostics = await diagnosticsInbox.waitFor(asyncUri, 1);
    if (!Array.isArray(asyncDiagnostics) || asyncDiagnostics.some(entry => entry.diagnostics.length !== 0)
        || asyncPublishedDiagnostics.diagnostics.length !== 0) {
        throw new Error(`Rust server reported diagnostics for async/await: ${JSON.stringify({ asyncDiagnostics, asyncPublishedDiagnostics })}`);
    }
    const asyncDefinitions = await connection.sendRequest('textDocument/definition', {
        textDocument: { uri: asyncUri }, position: { line: 1, character: 36 }
    });
    if (asyncDefinitions.length !== 1 || asyncDefinitions[0].range.start.line !== 0) {
        throw new Error(`Rust server lost the awaited function definition: ${JSON.stringify(asyncDefinitions)}`);
    }
    const asyncFormatting = await connection.sendRequest('textDocument/formatting', {
        textDocument: { uri: asyncUri }, options: { tabSize: 4, insertSpaces: true }
    });
    if (!asyncFormatting[0]?.newText.includes('private async void drain()\n{\n  await pause_async();')) {
        throw new Error(`Rust server could not format async/await: ${JSON.stringify(asyncFormatting)}`);
    }
    connection.sendNotification('textDocument/didClose', { textDocument: { uri: asyncUri } });

    await verifySyntaxCoverage(connection, smokeWorkspace, (uri, version) => diagnosticsInbox.waitFor(uri, version));
    await verifyFormatterUpgrade(connection, smokeWorkspace);

    const stressIterations = 100;
    const answerLineEnd = 'int answer = query(1);'.length;
    const residentSamples = [];
    for (let iteration = 0; iteration < stressIterations; iteration += 1) {
        const inserting = iteration % 2 === 0;
        connection.sendNotification('textDocument/didChange', {
            textDocument: { uri, version: iteration + 3 },
            contentChanges: [{
                range: {
                    start: { line: 2, character: answerLineEnd },
                    end: {
                        line: 2,
                        character: answerLineEnd + (inserting ? 0 : 1)
                    }
                },
                text: inserting ? ' ' : ''
            }]
        });
        if ((iteration + 1) % 20 === 0) {
            const stressTokens = await connection.sendRequest('textDocument/semanticTokens/full', {
                textDocument: { uri }
            });
            if (!Array.isArray(stressTokens?.data) || stressTokens.data.length === 0) {
                throw new Error(`Rust server lost semantic tokens during edit stress at iteration ${iteration + 1}.`);
            }
            const stressHealth = await connection.sendRequest('lpc/health');
            const residentBytes = stressHealth?.performance?.processMemory?.residentBytes;
            if (Number.isFinite(residentBytes)) {
                residentSamples.push(residentBytes);
            }
        }
    }

    const health = await connection.sendRequest('lpc/health');
    if (health?.status !== 'ok' || health?.mode !== 'rust' || health?.documentCount !== 1) {
        throw new Error(`Unexpected health response: ${JSON.stringify(health)}`);
    }
    if (health?.performance?.documents?.incrementalEditCount !== stressIterations + 1) {
        throw new Error(`Incremental edit was not recorded: ${JSON.stringify(health)}`);
    }
    if (
        health?.performance?.syntax?.fullParseCount < 2
        || health?.performance?.syntax?.incrementalParseCount !== stressIterations + 1
    ) {
        throw new Error(`Incremental syntax parse was not recorded: ${JSON.stringify(health)}`);
    }
    if (residentSamples.length > 1
        && residentSamples.at(-1) - residentSamples[0] > 64 * 1024 * 1024) {
        throw new Error(`Rust server resident memory grew unexpectedly during edit stress: ${JSON.stringify(residentSamples)}`);
    }
    if (health?.performance?.analysisSnapshotBuildCount < 3) {
        throw new Error(`Analysis snapshots were not versioned correctly: ${JSON.stringify(health)}`);
    }

    await verifyQueryBaseline(connection);
    await connection.sendRequest('shutdown');
    await connection.sendNotification('exit');
    console.log(`Rust LSP smoke test passed (server ${health.serverVersion}).`);
} finally {
    diagnosticsInbox.dispose();
    connection.dispose();
    if (!child.killed) {
        child.kill();
    }
    rmSync(smokeWorkspace, { recursive: true, force: true });
}

function decodeSemanticTokens(data) {
    let line = 0;
    let character = 0;
    const tokens = [];
    for (let index = 0; index + 4 < data.length; index += 5) {
        line += data[index];
        character = data[index] === 0 ? character + data[index + 1] : data[index + 1];
        tokens.push({
            line,
            character,
            length: data[index + 2],
            tokenType: data[index + 3],
            modifiers: data[index + 4]
        });
    }
    return tokens;
}

async function waitForIndexChange(uri, expectedCount = 1) {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
        const matching = workspaceIndexChangedNotifications.filter(
            payload => payload?.uris?.includes(uri)
        );
        if (matching.length >= expectedCount) {
            for (let count = 0; count < expectedCount; count += 1) {
                const index = workspaceIndexChangedNotifications.findIndex(
                    payload => payload?.uris?.includes(uri)
                );
                workspaceIndexChangedNotifications.splice(index, 1);
            }
            return;
        }
        await new Promise(resolve => setTimeout(resolve, 20));
    }
    throw new Error(`Timed out waiting for ${expectedCount} index change notification(s) for ${uri}`);
}

async function waitForHoverText(params, expectedText) {
    const deadline = Date.now() + 5000;
    let last;
    while (Date.now() < deadline) {
        last = await connection.sendRequest('textDocument/hover', params);
        if (last?.contents?.value?.includes(expectedText)) return last;
        await new Promise(resolve => setTimeout(resolve, 20));
    }
    throw new Error(`Timed out waiting for updated hover ${expectedText}: ${JSON.stringify(last)}`);
}
