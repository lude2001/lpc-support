import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, jest, test } from '@jest/globals';
import type * as vscode from 'vscode';
import { activateLspClient, createLspClientErrorHandler } from '../client/activateLspClient';
import {
    initializeConfigurationBridge,
    WORKSPACE_CONFIG_SYNC_NOTIFICATION
} from '../client/bridges/configurationBridge';
import type { ConfigurationBridgeOptions } from '../client/bridges/configurationBridge';
import {
    initializeSourceFileChangeBridge,
    SOURCE_FILE_CHANGE_NOTIFICATION
} from '../client/bridges/sourceFileChangeBridge';
import { LspClientManager } from '../client/LspClientManager';
import { getRegisteredProjectConfigService } from '../../modules/coreModule';
import type { LpcProjectConfig } from '../../projectConfig/LpcProjectConfig';

const mockLanguageClientSendNotification = jest.fn();
const mockLanguageClientSendRequest = jest.fn<(method: string, payload: unknown) => Promise<unknown>>();
const mockLanguageClientOnNotification = jest.fn<(method: string, handler: (payload: unknown) => void) => vscode.Disposable>();
const mockLanguageClientStart = jest.fn<() => Promise<void>>().mockResolvedValue(undefined);
const mockLanguageClientStop = jest.fn<() => Promise<void>>().mockResolvedValue(undefined);
const mockLanguageClientDispose = jest.fn();
const mockLanguageClientConstructor = jest.fn();

jest.mock('vscode-languageclient/node', () => ({
    CloseAction: {
        DoNotRestart: 1,
        Restart: 2
    },
    ErrorAction: {
        Continue: 1,
        Shutdown: 2
    },
    TransportKind: {
        ipc: 'ipc'
    },
    LanguageClient: jest.fn().mockImplementation((...args: unknown[]) => {
        mockLanguageClientConstructor(...args);
        return {
            start: mockLanguageClientStart,
            stop: mockLanguageClientStop,
            onNotification: mockLanguageClientOnNotification,
            sendNotification: mockLanguageClientSendNotification,
            sendRequest: mockLanguageClientSendRequest,
            dispose: mockLanguageClientDispose
        };
    })
}));

jest.mock('../client/bridges/configurationBridge', () => ({
    WORKSPACE_CONFIG_SYNC_NOTIFICATION: 'lpc/workspaceConfigSync',
    initializeConfigurationBridge: jest.fn()
}));

jest.mock('../client/bridges/sourceFileChangeBridge', () => ({
    SOURCE_FILE_CHANGE_NOTIFICATION: 'lpc/sourceFileChange',
    initializeSourceFileChangeBridge: jest.fn()
}));

jest.mock('../../modules/coreModule', () => ({
    getRegisteredProjectConfigService: jest.fn()
}));

const actualConfigurationBridge = jest.requireActual('../client/bridges/configurationBridge') as typeof import('../client/bridges/configurationBridge');
const actualSourceFileChangeBridge = jest.requireActual('../client/bridges/sourceFileChangeBridge') as typeof import('../client/bridges/sourceFileChangeBridge');

jest.mock('vscode', () => ({
    l10n: jest.requireActual<typeof import('vscode')>('vscode').l10n,
    env: jest.requireActual<typeof import('vscode')>('vscode').env,
    workspace: {
        workspaceFolders: [],
        getConfiguration: jest.fn(),
        onDidChangeConfiguration: jest.fn(() => ({ dispose: jest.fn() })),
        onDidChangeWorkspaceFolders: jest.fn(() => ({ dispose: jest.fn() })),
        createFileSystemWatcher: jest.fn()
    },
    window: {
        createOutputChannel: jest.fn(() => ({ dispose: jest.fn() }))
    }
}), { virtual: true });

type WatcherRegistration = {
    onDidChange: jest.Mock;
    onDidCreate: jest.Mock;
    onDidDelete: jest.Mock;
    dispose: jest.Mock;
    __changeHandler?: (uri?: vscode.Uri) => void;
    __createHandler?: (uri?: vscode.Uri) => void;
    __deleteHandler?: (uri?: vscode.Uri) => void;
};

const vscodeMock = jest.requireMock('vscode') as {
    env: { language: string };
    workspace: {
        workspaceFolders: Array<{ uri: { fsPath: string } }>;
        getConfiguration: jest.Mock;
        onDidChangeConfiguration: jest.Mock;
        onDidChangeWorkspaceFolders: jest.Mock;
        createFileSystemWatcher: jest.Mock;
    };
    window: {
        createOutputChannel: jest.Mock;
    };
};

describe('LspClientManager activation', () => {
    afterEach(() => { (vscodeMock.env as { language: string }).language = 'zh-cn'; });
    beforeEach(() => {
        vscodeMock.workspace.workspaceFolders = [];
        vscodeMock.workspace.getConfiguration.mockReset();
        vscodeMock.workspace.onDidChangeConfiguration.mockReset().mockReturnValue({ dispose: jest.fn() });
        vscodeMock.workspace.onDidChangeWorkspaceFolders.mockReset().mockReturnValue({ dispose: jest.fn() });
        vscodeMock.workspace.createFileSystemWatcher.mockReset().mockImplementation(() => {
            const watcher: WatcherRegistration = {
                onDidChange: jest.fn<(handler: (uri?: vscode.Uri) => void) => { dispose(): void }>(handler => {
                    watcher.__changeHandler = handler;
                    return { dispose: jest.fn() };
                }),
                onDidCreate: jest.fn<(handler: (uri?: vscode.Uri) => void) => { dispose(): void }>(handler => {
                    watcher.__createHandler = handler;
                    return { dispose: jest.fn() };
                }),
                onDidDelete: jest.fn<(handler: (uri?: vscode.Uri) => void) => { dispose(): void }>(handler => {
                    watcher.__deleteHandler = handler;
                    return { dispose: jest.fn() };
                }),
                dispose: jest.fn()
            };
            return watcher;
        });
        vscodeMock.window.createOutputChannel.mockReset().mockReturnValue({ dispose: jest.fn() });
        mockLanguageClientConstructor.mockReset();
        mockLanguageClientOnNotification.mockReset().mockReturnValue({ dispose: jest.fn() });
        mockLanguageClientSendNotification.mockReset();
        mockLanguageClientSendRequest.mockReset();
        mockLanguageClientStart.mockReset().mockResolvedValue(undefined);
        mockLanguageClientStop.mockReset().mockResolvedValue(undefined);
        mockLanguageClientDispose.mockReset();
        (initializeConfigurationBridge as jest.Mock).mockReset().mockImplementation(async () => ({ dispose: jest.fn() }));
        (initializeSourceFileChangeBridge as jest.Mock).mockReset().mockReturnValue({ dispose: jest.fn() });
        (getRegisteredProjectConfigService as jest.Mock).mockReset().mockReturnValue({
            getProjectConfigPath: jest.fn(),
            loadForWorkspace: jest.fn()
        });
    });

    test('activateLspClient starts and tracks a manager on the public LSP path', async () => {
        const context = { subscriptions: [] } as unknown as vscode.ExtensionContext;
        const startSpy = jest.fn<(manager: LspClientManager) => Promise<void>>().mockResolvedValue(undefined);
        const stopSpy = jest.fn<(manager: LspClientManager) => Promise<void>>().mockResolvedValue(undefined);
        const managerFactory = () => new LspClientManager({
            start: startSpy,
            stop: stopSpy
        });

        const manager = await activateLspClient(context, managerFactory);

        expect(manager).toBeInstanceOf(LspClientManager);
        expect(startSpy).toHaveBeenCalledTimes(1);
        expect(context.subscriptions).toContain(manager);

        context.subscriptions[0].dispose();
        expect(stopSpy).toHaveBeenCalledTimes(1);
    });

    test('activateLspClient initializes the configuration bridge on the production path', async () => {
        const context = {
            subscriptions: [],
            asAbsolutePath: jest.fn(() => process.execPath)
        } as unknown as vscode.ExtensionContext;
        const bridgeDisposable = { dispose: jest.fn() };
        const projectConfigService = {
            getProjectConfigPath: jest.fn(),
            loadForWorkspace: jest.fn()
        };

        (initializeConfigurationBridge as jest.Mock<(options: { client: unknown }) => Promise<vscode.Disposable>>).mockResolvedValue(bridgeDisposable);
        (getRegisteredProjectConfigService as jest.Mock).mockReturnValue(projectConfigService);

        const manager = await activateLspClient(context);

        expect(manager).toBeInstanceOf(LspClientManager);
        expect(mockLanguageClientConstructor).toHaveBeenCalledTimes(1);
        expect(mockLanguageClientConstructor.mock.calls[0][3]).toEqual(expect.objectContaining({
            connectionOptions: {
                maxRestartCount: 3
            },
            errorHandler: expect.objectContaining({
                error: expect.any(Function),
                closed: expect.any(Function)
            })
        }));
        expect(initializeSourceFileChangeBridge).toHaveBeenCalledWith({
            client: expect.any(Object)
        });
        expect(initializeConfigurationBridge).toHaveBeenCalledWith({
            client: expect.any(Object),
            projectConfigService
        });

        const bridgeClient = (initializeConfigurationBridge as jest.Mock<(options: { client: unknown }) => Promise<unknown>>).mock.calls[0][0].client as {
            sendNotification: (method: string, payload: unknown) => Promise<void>;
        };
        const payload = { workspaceRoots: ['D:/workspace'], workspaces: [] };
        await bridgeClient.sendNotification(WORKSPACE_CONFIG_SYNC_NOTIFICATION, payload);

        expect(mockLanguageClientSendNotification).toHaveBeenCalledWith(
            WORKSPACE_CONFIG_SYNC_NOTIFICATION,
            payload
        );
        expect(mockLanguageClientStart).toHaveBeenCalledTimes(1);

        await manager?.stop();
        expect(mockLanguageClientStop).toHaveBeenCalledTimes(1);
        expect(((initializeSourceFileChangeBridge as jest.Mock<() => { dispose(): void }>).mock.results[0].value as { dispose(): void }).dispose).toHaveBeenCalledTimes(1);
        expect(bridgeDisposable.dispose).toHaveBeenCalledTimes(1);
    });

    test('initializeSourceFileChangeBridge sends lightweight source file change notifications', async () => {
        const sendNotification = jest.fn<(method: string, payload: unknown) => Promise<void>>();

        const disposable = actualSourceFileChangeBridge.initializeSourceFileChangeBridge({
            client: { sendNotification }
        });

        expect(vscodeMock.workspace.createFileSystemWatcher).toHaveBeenCalledWith('**/*.{c,h,lpc}');
        const watcher = vscodeMock.workspace.createFileSystemWatcher.mock.results[0].value as WatcherRegistration;

        watcher.__createHandler?.({ toString: () => 'file:///D:/workspace/new.c' } as vscode.Uri);
        watcher.__changeHandler?.({ toString: () => 'file:///D:/workspace/changed.h' } as vscode.Uri);
        watcher.__deleteHandler?.({ toString: () => 'file:///D:/workspace/deleted.c' } as vscode.Uri);
        await Promise.resolve();

        expect(sendNotification).toHaveBeenCalledWith(SOURCE_FILE_CHANGE_NOTIFICATION, {
            uri: 'file:///D:/workspace/new.c',
            changeType: 'created'
        });
        expect(sendNotification).toHaveBeenCalledWith(SOURCE_FILE_CHANGE_NOTIFICATION, {
            uri: 'file:///D:/workspace/changed.h',
            changeType: 'changed'
        });
        expect(sendNotification).toHaveBeenCalledWith(SOURCE_FILE_CHANGE_NOTIFICATION, {
            uri: 'file:///D:/workspace/deleted.c',
            changeType: 'deleted'
        });

        disposable.dispose();
        expect(watcher.dispose).toHaveBeenCalled();
    });

    test('manager stop is idempotent after start', async () => {
        const startSpy = jest.fn<(manager: LspClientManager) => Promise<void>>().mockResolvedValue(undefined);
        const stopSpy = jest.fn<(manager: LspClientManager) => Promise<void>>().mockResolvedValue(undefined);
        const manager = new LspClientManager({
            start: startSpy,
            stop: stopSpy
        });

        await manager.start();
        await manager.stop();
        await manager.stop();

        expect(startSpy).toHaveBeenCalledTimes(1);
        expect(stopSpy).toHaveBeenCalledTimes(1);
    });

    test('manager can restart after a completed stop', async () => {
        const startSpy = jest.fn<(manager: LspClientManager) => Promise<void>>().mockResolvedValue(undefined);
        const stopSpy = jest.fn<(manager: LspClientManager) => Promise<void>>().mockResolvedValue(undefined);
        const manager = new LspClientManager({
            start: startSpy,
            stop: stopSpy
        });

        await manager.start();
        await manager.stop();
        await manager.start();

        expect(startSpy).toHaveBeenCalledTimes(2);
        expect(stopSpy).toHaveBeenCalledTimes(1);
    });

    test.each([
        ['en', 'crashed 4 times'],
        ['zh-cn', '崩溃了 4 次']
    ])('preserves the crash restart limit and localizes its explanation in %s', async (language, message) => {
        (vscodeMock.env as { language: string }).language = language;
        let timestamp = 1_000;
        const handler = createLspClientErrorHandler('LPC[FluffOS] Language Server', 3, () => timestamp);

        expect(await handler.error(new Error('stream destroyed'), undefined, 1)).toEqual({
            action: 1,
            handled: true
        });
        expect(await handler.closed()).toEqual({ action: 2, handled: true });
        expect(await handler.closed()).toEqual({ action: 2, handled: true });
        expect(await handler.closed()).toEqual({ action: 2, handled: true });
        expect(await handler.closed()).toEqual(expect.objectContaining({
            action: 1,
            message: expect.stringContaining(message)
        }));

        timestamp += 3 * 60 * 1000 + 1;
        expect(await handler.closed()).toEqual({ action: 2, handled: true });
    });

    test('sendRequest forwards custom LSP requests when the client supports them', async () => {
        const manager = new LspClientManager({
            client: {
                sendRequest: mockLanguageClientSendRequest as unknown as <T>(method: string, payload: unknown) => Promise<T>
            }
        });
        mockLanguageClientSendRequest.mockResolvedValue({ status: 'ready' });

        const result = await manager.sendRequest('lpc/workspaceIndex/rebuild', { workspaceRoots: [] });

        expect(mockLanguageClientSendRequest).toHaveBeenCalledWith(
            'lpc/workspaceIndex/rebuild',
            { workspaceRoots: [] }
        );
        expect(result).toEqual({ status: 'ready' });
    });

    test('onNotification registers custom LSP notification handlers when the client supports them', () => {
        const handler = jest.fn();
        const disposable = { dispose: jest.fn() };
        const manager = new LspClientManager({
            client: {
                onNotification: mockLanguageClientOnNotification
            }
        });
        mockLanguageClientOnNotification.mockReturnValue(disposable);

        const result = manager.onNotification('lpc/workspaceIndex/progress', handler);

        expect(mockLanguageClientOnNotification).toHaveBeenCalledWith(
            'lpc/workspaceIndex/progress',
            handler
        );
        expect(result).toBe(disposable);
    });

    test('dispose waits for an in-flight start and shuts down exactly once', async () => {
        let resolveStart: (() => void) | undefined;
        const startSpy = jest.fn<(manager: LspClientManager) => Promise<void>>().mockImplementation(async () => {
            await new Promise<void>(resolve => {
                resolveStart = resolve;
            });
        });
        const stopSpy = jest.fn<(manager: LspClientManager) => Promise<void>>().mockResolvedValue(undefined);
        const manager = new LspClientManager({
            start: startSpy,
            stop: stopSpy
        });

        const startPromise = manager.start();
        manager.dispose();

        resolveStart?.();
        await startPromise;
        await manager.stop();

        expect(startSpy).toHaveBeenCalledTimes(1);
        expect(stopSpy).toHaveBeenCalledTimes(1);
    });

    test('initializeConfigurationBridge sends a synchronized config snapshot on the public LSP path', async () => {
        vscodeMock.workspace.workspaceFolders = [{ uri: { fsPath: 'D:/workspace' } }];

        const sendNotification = jest.fn<(method: string, payload: unknown) => Promise<void>>();
        const projectConfigService = {
            getProjectConfigPath: jest.fn((workspaceRoot: string) => `${workspaceRoot}/lpc-support.json`),
            loadForWorkspace: jest.fn<(workspaceRoot: string) => Promise<LpcProjectConfig | undefined>>().mockResolvedValue({
                version: 1,
                configHellPath: 'config.hell',
                preprocessorDefines: ['__PACKAGE_DB__'],
                resolved: {
                    includeDirectories: ['include']
                },
                lastSyncedAt: '2026-04-10T00:00:00.000Z'
            })
        };

        const disposable = await actualConfigurationBridge.initializeConfigurationBridge({
            client: { sendNotification },
            projectConfigService
        });

        expect(projectConfigService.loadForWorkspace).toHaveBeenCalledWith('D:/workspace');
        expect(sendNotification).toHaveBeenCalledWith(
            WORKSPACE_CONFIG_SYNC_NOTIFICATION,
            {
                workspaceRoots: ['D:/workspace'],
                formatting: { indentSize: 4, printWidth: 100, braceStyle: 'allman' },
                workspaces: [
                    {
                        workspaceRoot: 'D:/workspace',
                        projectConfigPath: 'D:/workspace/lpc-support.json',
                        configHellPath: 'config.hell',
                        preprocessorDefines: ['__PACKAGE_DB__'],
                        resolvedConfig: {
                            includeDirectories: ['include']
                        },
                        lastSyncedAt: '2026-04-10T00:00:00.000Z',
                        searchEfunDefinitionInInheritanceChain: false,
                        enableTypeChecking: true,
                        enableUnusedGlobalVarCheck: false,
                        enableUnusedParameterCheck: false,
                        enforceLocalVariableDeclarationAtBlockStart: false,
                        formatIndentSize: 4
                    }
                ]
            }
        );
        expect(vscodeMock.workspace.onDidChangeConfiguration).toHaveBeenCalledTimes(1);
        expect(vscodeMock.workspace.onDidChangeWorkspaceFolders).toHaveBeenCalledTimes(1);
        expect(vscodeMock.workspace.createFileSystemWatcher).toHaveBeenCalledWith('D:/workspace/lpc-support.json');
        expect(vscodeMock.workspace.createFileSystemWatcher).toHaveBeenCalledWith('D:/workspace/config.hell');

        disposable.dispose();
    });

    test('formatter preferences resync live even without workspace folders', async () => {
        let preferences = { 'format.indentSize': 2, 'format.printWidth': 60, 'format.braceStyle': 'kr' };
        vscodeMock.workspace.getConfiguration.mockImplementation(() => ({
            get: (key: string, fallback: unknown) => preferences[key as keyof typeof preferences] ?? fallback
        }));
        const sendNotification = jest.fn<(method: string, payload: unknown) => Promise<void>>();
        const projectConfigService = {
            getProjectConfigPath: jest.fn<(workspaceRoot: string) => string>(),
            loadForWorkspace: jest.fn<(workspaceRoot: string) => Promise<LpcProjectConfig | undefined>>()
        };
        const disposable = await actualConfigurationBridge.initializeConfigurationBridge({
            client: { sendNotification }, projectConfigService
        });
        expect(sendNotification).toHaveBeenLastCalledWith(WORKSPACE_CONFIG_SYNC_NOTIFICATION, {
            workspaceRoots: [], workspaces: [], formatting: { indentSize: 2, printWidth: 60, braceStyle: 'kr' }
        });
        preferences = { 'format.indentSize': 4, 'format.printWidth': 0, 'format.braceStyle': 'allman' };
        const handler = vscodeMock.workspace.onDidChangeConfiguration.mock.calls[0][0] as () => Promise<void>;
        await handler();
        expect(sendNotification).toHaveBeenLastCalledWith(WORKSPACE_CONFIG_SYNC_NOTIFICATION, {
            workspaceRoots: [], workspaces: [], formatting: { indentSize: 4, printWidth: 0, braceStyle: 'allman' }
        });
        expect(projectConfigService.loadForWorkspace).not.toHaveBeenCalled();
        disposable.dispose();
    });

    test('formatter settings normalize invalid or extreme user values before Rust synchronization', async () => {
        const values: Record<string, unknown> = { 'format.indentSize': 1e100, 'format.printWidth': '80', 'format.braceStyle': false };
        vscodeMock.workspace.getConfiguration.mockImplementation(() => ({ get: (key: string) => values[key] }));
        const projectConfigService = {
            getProjectConfigPath: jest.fn<(workspaceRoot: string) => string>(),
            loadForWorkspace: jest.fn<(workspaceRoot: string) => Promise<LpcProjectConfig | undefined>>()
        };
        const payload = await actualConfigurationBridge.createWorkspaceConfigSyncPayload(projectConfigService);
        expect(payload.formatting).toEqual({ indentSize: 16, printWidth: 100, braceStyle: 'allman' });
        values['format.indentSize'] = Number.NaN;
        values['format.printWidth'] = -5;
        expect((await actualConfigurationBridge.createWorkspaceConfigSyncPayload(projectConfigService)).formatting)
            .toEqual({ indentSize: 4, printWidth: 0, braceStyle: 'allman' });
    });

    test('initializeConfigurationBridge resyncs when workspace roots change and cleans up watchers on dispose', async () => {
        vscodeMock.workspace.workspaceFolders = [{ uri: { fsPath: 'D:/workspace-a' } }];

        const sendNotification = jest.fn<(method: string, payload: unknown) => Promise<void>>();
        const projectConfigService = {
            getProjectConfigPath: jest.fn((workspaceRoot: string) => `${workspaceRoot}/lpc-support.json`),
            loadForWorkspace: jest.fn<(workspaceRoot: string) => Promise<LpcProjectConfig | undefined>>().mockResolvedValue({
                version: 1,
                configHellPath: 'config.hell'
            })
        };

        const disposable = await actualConfigurationBridge.initializeConfigurationBridge({
            client: { sendNotification },
            projectConfigService
        });

        const workspaceFoldersHandler = vscodeMock.workspace.onDidChangeWorkspaceFolders.mock.calls[0][0] as () => void;
        vscodeMock.workspace.workspaceFolders = [{ uri: { fsPath: 'D:/workspace-b' } }];

        await workspaceFoldersHandler();

        expect(sendNotification).toHaveBeenNthCalledWith(2, WORKSPACE_CONFIG_SYNC_NOTIFICATION, {
            workspaceRoots: ['D:/workspace-b'],
            formatting: { indentSize: 4, printWidth: 100, braceStyle: 'allman' },
            workspaces: [
                {
                    workspaceRoot: 'D:/workspace-b',
                    projectConfigPath: 'D:/workspace-b/lpc-support.json',
                    configHellPath: 'config.hell',
                    resolvedConfig: undefined,
                    lastSyncedAt: undefined,
                    searchEfunDefinitionInInheritanceChain: false,
                    enableTypeChecking: true,
                    enableUnusedGlobalVarCheck: false,
                    enableUnusedParameterCheck: false,
                    enforceLocalVariableDeclarationAtBlockStart: false,
                    formatIndentSize: 4,
                    instanceResolutionFunctions: undefined,
                    preprocessorDefines: undefined
                }
            ]
        });

        const firstWatcher = vscodeMock.workspace.createFileSystemWatcher.mock.results[0].value as WatcherRegistration;
        disposable.dispose();

        expect(firstWatcher.dispose).toHaveBeenCalled();
    });

    test('initializeConfigurationBridge normalizes and deduplicates nested multi-workspace sync payloads', async () => {
        vscodeMock.workspace.workspaceFolders = [
            { uri: { fsPath: 'D:\\workspace-a\\' } },
            { uri: { fsPath: 'D:/workspace-a/nested/' } },
            { uri: { fsPath: 'D:/workspace-a' } }
        ];

        const sendNotification = jest.fn<(method: string, payload: unknown) => Promise<void>>();
        const projectConfigService = {
            getProjectConfigPath: jest.fn((workspaceRoot: string) => `${workspaceRoot}\\lpc-support.json`),
            loadForWorkspace: jest.fn<(workspaceRoot: string) => Promise<LpcProjectConfig | undefined>>((workspaceRoot: string) => Promise.resolve({
                version: 1,
                configHellPath: workspaceRoot.includes('nested')
                    ? '.vscode\\nested.hell'
                    : 'config.hell'
            }))
        };

        const disposable = await actualConfigurationBridge.initializeConfigurationBridge({
            mode: 'lsp',
            client: { sendNotification },
            projectConfigService
        } as ConfigurationBridgeOptions);

        expect(sendNotification).toHaveBeenCalledWith(WORKSPACE_CONFIG_SYNC_NOTIFICATION, {
            workspaceRoots: ['D:/workspace-a', 'D:/workspace-a/nested'],
            formatting: { indentSize: 4, printWidth: 100, braceStyle: 'allman' },
            workspaces: [
                {
                    workspaceRoot: 'D:/workspace-a',
                    projectConfigPath: 'D:/workspace-a/lpc-support.json',
                    configHellPath: 'config.hell',
                    resolvedConfig: undefined,
                    lastSyncedAt: undefined,
                    searchEfunDefinitionInInheritanceChain: false,
                    enableTypeChecking: true,
                    enableUnusedGlobalVarCheck: false,
                    enableUnusedParameterCheck: false,
                    enforceLocalVariableDeclarationAtBlockStart: false,
                    formatIndentSize: 4,
                    instanceResolutionFunctions: undefined,
                    preprocessorDefines: undefined
                },
                {
                    workspaceRoot: 'D:/workspace-a/nested',
                    projectConfigPath: 'D:/workspace-a/nested/lpc-support.json',
                    configHellPath: '.vscode\\nested.hell',
                    resolvedConfig: undefined,
                    lastSyncedAt: undefined,
                    searchEfunDefinitionInInheritanceChain: false,
                    enableTypeChecking: true,
                    enableUnusedGlobalVarCheck: false,
                    enableUnusedParameterCheck: false,
                    enforceLocalVariableDeclarationAtBlockStart: false,
                    formatIndentSize: 4,
                    instanceResolutionFunctions: undefined,
                    preprocessorDefines: undefined
                }
            ]
        });
        expect(vscodeMock.workspace.createFileSystemWatcher.mock.calls.map(call => call[0])).toEqual([
            'D:/workspace-a/lpc-support.json',
            'D:/workspace-a/config.hell',
            'D:/workspace-a/nested/lpc-support.json',
            'D:/workspace-a/nested/.vscode/nested.hell'
        ]);

        disposable.dispose();
    });

    test('initializeConfigurationBridge resyncs on watched file changes and reports async errors', async () => {
        vscodeMock.workspace.workspaceFolders = [{ uri: { fsPath: 'D:/workspace' } }];

        const sendNotification = jest.fn<(method: string, payload: unknown) => Promise<void>>();
        const syncError = new Error('sync failed');
        const onError = jest.fn();
        const projectConfigService = {
            getProjectConfigPath: jest.fn((workspaceRoot: string) => `${workspaceRoot}/lpc-support.json`),
            loadForWorkspace: jest.fn<(workspaceRoot: string) => Promise<LpcProjectConfig | undefined>>()
                .mockResolvedValueOnce({
                    version: 1,
                    configHellPath: 'config.hell',
                    resolved: {
                        includeDirectories: ['include']
                    }
                })
                .mockRejectedValueOnce(syncError)
        };

        const disposable = await actualConfigurationBridge.initializeConfigurationBridge({
            client: { sendNotification },
            projectConfigService,
            onError
        });

        const projectConfigWatcher = vscodeMock.workspace.createFileSystemWatcher.mock.results[0].value as WatcherRegistration;

        await projectConfigWatcher.__changeHandler?.();

        expect(onError).toHaveBeenCalledWith(syncError);
        expect(sendNotification).toHaveBeenCalledTimes(1);

        disposable.dispose();
    });

});
