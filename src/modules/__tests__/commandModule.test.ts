import * as path from 'path';
import * as vscode from 'vscode';
import { ServiceRegistry } from '../../core/ServiceRegistry';
import { Services } from '../../core/ServiceKeys';
import { registerCommands } from '../commandModule';
import { FunctionDocPanel } from '../../functionDocPanel';
import { RustFunctionDocumentationLookupProvider } from '../../functionDocs/services/RustFunctionDocumentationLookupProvider';
import { createLpcCodeActionCommandHandlers } from '../../codeActions';
import { ErrorTreeDataProvider } from '../../errorTreeDataProvider';

type LooseMock = jest.Mock<(...args: any[]) => any>;

jest.mock('../../utils/lpcprj', () => ({
    hasLpcprjCommand: jest.fn(),
    getLpcprjStartCommand: jest.fn((configPath: string) => `lpcprj "${configPath}"`)
}), { virtual: true });

jest.mock('../../functionDocPanel', () => ({
    FunctionDocPanel: {
        createOrShow: jest.fn()
    }
}));

jest.mock('../../codeActions', () => ({
    createLpcCodeActionCommandHandlers: jest.fn().mockReturnValue([
        { id: 'lpc.renameVarToSnakeCase', handler: jest.fn() },
        { id: 'lpc.renameVarToCamelCase', handler: jest.fn() },
        { id: 'lpc.generateJavadoc', handler: jest.fn() }
    ])
}));

jest.mock('../../errorTreeDataProvider', () => ({
    ErrorTreeDataProvider: jest.fn()
}));

jest.mock('../../lsp/client/languageServerRuntime', () => ({
    resolveLanguageServerRuntime: jest.fn().mockReturnValue({
        kind: 'rust',
        command: 'D:/extension/dist/bin/lpc-language-server.exe'
    })
}));

jest.mock('../../mcp/mcpSetup', () => {
    const actual = jest.requireActual('../../mcp/mcpSetup') as typeof import('../../mcp/mcpSetup');
    return {
        ...actual,
        formatMcpValidationReport: jest.fn().mockReturnValue('MCP validation report'),
        validateMcpSetup: jest.fn(),
        writeMcpConfigFile: jest.fn(),
        clearMcpRuntimeEnvironment: jest.fn()
    };
});

jest.mock('../../mcp/runtimeActivation', () => ({
    MCP_RUNTIME_AUTH_ENV: 'LPC_MCP_AUTH_FILE',
    activateLocalRuntimeTools: jest.fn(),
    disableLocalRuntimeTools: jest.fn()
}));

describe('registerCommands', () => {
    let previousRuntimeAuthPath: string | undefined;
    afterEach(() => {
        (vscode.env as { language: string }).language = 'zh-cn';
        if (previousRuntimeAuthPath === undefined) {
            delete process.env.LPC_MCP_AUTH_FILE;
        } else {
            process.env.LPC_MCP_AUTH_FILE = previousRuntimeAuthPath;
        }
    });
    const expectedCommandIds = [
        'lpc.scanFolder',
        'lpc.showVariables',
        'lpc.showFunctionDoc',
        'lpc.showAnalysisInspector',
        'lpc.errorTree.refresh',
        'lpc.errorTree.clear',
        'lpc.errorTree.openErrorLocation',
        'lpc.errorTree.copyError',
        'lpc.compileFolder',
        'lpc.manageCompilation',
        'lpc.compileFile',
        'lpc.startDriver',
        'lpc.configureSimulatedEfuns',
        'lpc.initProjectConfig',
        'lpc.configureMcp',
        'lpc.validateMcpSetup',
        'lpc.enableLocalRuntimeTools',
        'lpc.disableLocalRuntimeTools',
        'lpc.confirmLocalRuntimeReload',
        'lpc.confirmLocalRuntimeDebug',
        'lpc.renameVarToSnakeCase',
        'lpc.renameVarToCamelCase',
        'lpc.generateJavadoc'
    ];

    let registry: ServiceRegistry;
    let context: vscode.ExtensionContext;
    let efunDocsManager: { id: string; configureSimulatedEfuns: jest.Mock };
    let diagnostics: { analyzeDocument: jest.Mock; scanFolder: jest.Mock; showVariables: jest.Mock };
    let compiler: { compileFile: jest.Mock; compileFolder: jest.Mock };
    let projectConfigService: {
        loadForWorkspace: LooseMock;
        ensureConfigForWorkspace: LooseMock;
        getCompileConfigForWorkspace: LooseMock;
        updateCompileConfigForWorkspace: LooseMock;
        toWorkspaceRelativePath: LooseMock;
        resolveWorkspacePath: LooseMock;
        readConfigFile: LooseMock;
        getProjectConfigPath: LooseMock;
    };
    let errorTreeProvider: {
        refresh: jest.Mock;
        clearErrors: jest.Mock;
    };
    let projectConfigSnapshotService: { getWorkspaceProjectConfig: jest.Mock };
    let projectConfigOnboardingService: { generateProjectConfig: jest.Mock };
    let lpcprj: {
        hasLpcprjCommand: jest.Mock;
        getLpcprjStartCommand: jest.Mock;
    };

    beforeEach(() => {
        previousRuntimeAuthPath = process.env.LPC_MCP_AUTH_FILE;
        delete process.env.LPC_MCP_AUTH_FILE;
        registry = new ServiceRegistry();
        context = {
            subscriptions: [],
            extensionPath: '/mock/extension',
            globalStoragePath: '/mock/storage',
            asAbsolutePath: (relativePath: string) => path.join('/mock/extension', relativePath)
        } as vscode.ExtensionContext;

        efunDocsManager = {
            id: 'efun-docs-manager',
            configureSimulatedEfuns: jest.fn()
        };
        diagnostics = {
            analyzeDocument: jest.fn(),
            scanFolder: jest.fn(),
            showVariables: jest.fn()
        };
        compiler = {
            compileFile: jest.fn(),
            compileFolder: jest.fn()
        };
        projectConfigService = {
            loadForWorkspace: jest.fn<(...args: any[]) => any>().mockResolvedValue({
                version: 1,
                configHellPath: 'config.hell'
            }),
            ensureConfigForWorkspace: jest.fn<(...args: any[]) => any>().mockResolvedValue(undefined),
            getCompileConfigForWorkspace: jest.fn<(...args: any[]) => any>().mockResolvedValue({
                mode: 'remote',
                local: {
                    useSystemCommand: false,
                    lpccpPath: ''
                },
                remote: {
                    activeServer: 'Alpha',
                    servers: [{ name: 'Alpha', url: 'http://127.0.0.1:8080', description: 'local' }]
                }
            }),
            updateCompileConfigForWorkspace: jest.fn<(...args: any[]) => any>().mockImplementation(async (_workspaceRoot: unknown, updater: (config: any) => any) => ({
                version: 1,
                configHellPath: 'config.hell',
                compile: updater({
                    mode: 'remote',
                    local: {
                        useSystemCommand: false,
                        lpccpPath: ''
                    },
                    remote: {
                        activeServer: 'Alpha',
                        servers: [{ name: 'Alpha', url: 'http://127.0.0.1:8080', description: 'local' }]
                    }
                })
            })),
            toWorkspaceRelativePath: jest.fn((workspaceRoot: string, targetPath: string) => path.relative(workspaceRoot, targetPath)),
            resolveWorkspacePath: jest.fn((workspaceRoot: string, targetPath: string) => path.resolve(workspaceRoot, targetPath)),
            readConfigFile: jest.fn<(...args: any[]) => any>().mockResolvedValue({ version: 1, configHellPath: 'config.hell' }),
            getProjectConfigPath: jest.fn().mockReturnValue('D:/workspace/lpc-support.json')
        };
        errorTreeProvider = {
            refresh: jest.fn(),
            clearErrors: jest.fn()
        };
        projectConfigSnapshotService = {
            getWorkspaceProjectConfig: jest.fn()
        };
        projectConfigOnboardingService = {
            generateProjectConfig: jest.fn<(...args: any[]) => any>().mockResolvedValue(true)
        };
        lpcprj = jest.requireMock('../../utils/lpcprj') as {
            hasLpcprjCommand: jest.Mock;
            getLpcprjStartCommand: jest.Mock;
        };
        lpcprj.hasLpcprjCommand.mockReset().mockReturnValue(true);
        lpcprj.getLpcprjStartCommand.mockReset().mockImplementation((configPath: string) => `lpcprj "${configPath}"`);

        registry.register(Services.EfunDocs, efunDocsManager as any);
        registry.register(Services.Diagnostics, diagnostics as any);
        registry.register(Services.Compiler, compiler as any);
        registry.register(Services.ProjectConfig, projectConfigService as any);
        registry.register(Services.ProjectConfigSnapshot, projectConfigSnapshotService as any);
        registry.register(Services.ProjectConfigOnboarding, projectConfigOnboardingService as any);
        registry.register(Services.ErrorTree, errorTreeProvider as any);
        registry.register(Services.TextDocumentHost, {
            openTextDocument: jest.fn(async (target: string | vscode.Uri) => {
                const filePath = typeof target === 'string' ? target : target.fsPath;
                return {
                    uri: vscode.Uri.file(filePath),
                    fileName: filePath,
                    languageId: 'lpc'
                } as unknown as vscode.TextDocument;
            }),
            fileExists: jest.fn().mockReturnValue(true),
            getWorkspaceFolder: jest.fn().mockReturnValue({ uri: { fsPath: 'D:/workspace' } })
        } as any);

        (ErrorTreeDataProvider as unknown as jest.Mock).mockReset().mockImplementation(() => errorTreeProvider);
        (createLpcCodeActionCommandHandlers as jest.Mock).mockClear();

        (vscode.commands.registerCommand as jest.Mock).mockClear();
        (vscode.commands.executeCommand as jest.Mock).mockClear();
        (vscode.window.createTreeView as jest.Mock).mockClear();
        (vscode.window.createStatusBarItem as jest.Mock).mockClear();
        (vscode.window.createTerminal as LooseMock).mockClear();
        (vscode.window.showInformationMessage as jest.Mock).mockClear();
        (vscode.window.showWarningMessage as jest.Mock).mockClear();
        (vscode.window.showErrorMessage as jest.Mock).mockClear();
        (vscode.env.clipboard.writeText as jest.Mock).mockClear();
        (vscode.window.showOpenDialog as jest.Mock).mockClear();
        (vscode.window.showQuickPick as jest.Mock).mockClear();
        (vscode.workspace.onDidChangeConfiguration as jest.Mock).mockClear();
        (vscode.workspace.getConfiguration as jest.Mock).mockImplementation((section?: string) => {
            if (section === 'lpc') {
                return {
                    get: jest.fn().mockReturnValue(undefined)
                };
            }

            return {
                get: jest.fn((key: string, defaultValue?: unknown) => defaultValue),
                update: jest.fn<(...args: any[]) => any>().mockResolvedValue(undefined)
            };
        });
        (vscode.workspace as any).workspaceFolders = [];
        (vscode.workspace.getWorkspaceFolder as jest.Mock).mockReturnValue({ uri: { fsPath: 'D:/workspace' } });
        (vscode.window as any).activeTextEditor = undefined;
    });

    function getRegisteredHandlers(): Map<string, (...args: any[]) => any> {
        const registerCommandMock = vscode.commands.registerCommand as jest.Mock<
            (commandId: string, handler: (...args: any[]) => any) => any
        >;
        return new Map(
            registerCommandMock.mock.calls.map(
                ([commandId, handler]): [string, (...args: any[]) => any] => [commandId, handler]
            )
        );
    }

    test('registers the expected command set using the registry error tree provider', () => {
        registerCommands(registry, context);

        const registeredCommandIds = (vscode.commands.registerCommand as jest.Mock).mock.calls
            .map(([commandId]) => commandId)
            .sort();

        expect(registeredCommandIds).toEqual([...expectedCommandIds].sort());
        expect(registry.get(Services.ErrorTree)).toBe(errorTreeProvider);
        expect(ErrorTreeDataProvider).not.toHaveBeenCalled();
        expect(vscode.window.createTreeView).not.toHaveBeenCalled();
        expect(vscode.workspace.onDidChangeConfiguration).not.toHaveBeenCalled();
        expect(vscode.window.createStatusBarItem).not.toHaveBeenCalled();
        expect(createLpcCodeActionCommandHandlers).toHaveBeenCalledWith(undefined);
        expect(registeredCommandIds).not.toContain('lpc.addServer');
        expect(registeredCommandIds).not.toContain('lpc.selectServer');
        expect(registeredCommandIds).not.toContain('lpc.removeServer');
    });

    test('delegates representative commands to registry services and helpers', async () => {
        registerCommands(registry, context, { sendRequest: jest.fn() } as any);
        const handlers = getRegisteredHandlers();
        (vscode.workspace as any).workspaceFolders = [{ uri: { fsPath: 'D:/workspace' } }];
        const activeDocument = {
            fileName: 'D:/code/lpc-support/test/example.c',
            languageId: 'lpc'
        } as vscode.TextDocument;
        (vscode.window as any).activeTextEditor = { document: activeDocument };

        handlers.get('lpc.scanFolder')?.();
        handlers.get('lpc.showVariables')?.();
        handlers.get('lpc.showFunctionDoc')?.();
        handlers.get('lpc.configureSimulatedEfuns')?.();
        await handlers.get('lpc.compileFile')?.();
        await handlers.get('lpc.compileFolder')?.({ fsPath: 'D:/workspace/project' } as vscode.Uri);
        handlers.get('lpc.errorTree.refresh')?.();

        expect(diagnostics.scanFolder).toHaveBeenCalledTimes(1);
        expect(diagnostics.showVariables).toHaveBeenCalledTimes(1);
        expect(efunDocsManager.configureSimulatedEfuns).toHaveBeenCalledTimes(1);
        expect(FunctionDocPanel.createOrShow).toHaveBeenCalledWith(
            context,
            expect.any(RustFunctionDocumentationLookupProvider),
            expect.objectContaining({
                openTextDocument: expect.any(Function)
            }),
            projectConfigSnapshotService
        );
        expect(compiler.compileFile).toHaveBeenCalledWith(activeDocument.fileName);
        expect((compiler as any).compileFolder).toHaveBeenCalledWith('D:/workspace/project');
        expect(projectConfigService.ensureConfigForWorkspace).toHaveBeenCalledWith('D:/workspace', 'config.hell');
        expect(projectConfigService.getCompileConfigForWorkspace).toHaveBeenCalledWith('D:/workspace');
        expect(errorTreeProvider.refresh).toHaveBeenCalledTimes(1);
    });

    test('compileFolder shows an error and skips compiler setup when no workspace folders are open', async () => {
        registerCommands(registry, context);
        const handlers = getRegisteredHandlers();
        (vscode.workspace as any).workspaceFolders = [];

        await handlers.get('lpc.compileFolder')?.();

        expect(vscode.window.showErrorMessage).toHaveBeenCalledWith('请先打开一个工作区');
        expect((compiler as any).compileFolder).not.toHaveBeenCalled();
    });

    test('initProjectConfig generates project config for the single workspace root', async () => {
        registerCommands(registry, context);
        const handlers = getRegisteredHandlers();
        (vscode.workspace as any).workspaceFolders = [{ uri: { fsPath: 'D:/workspace' } }];

        await handlers.get('lpc.initProjectConfig')?.();

        expect(projectConfigOnboardingService.generateProjectConfig).toHaveBeenCalledWith('D:/workspace');
        expect(vscode.window.showInformationMessage).toHaveBeenCalledWith(expect.stringContaining('lpc-support.json'));
    });

    test('configureMcp copies a read-only portable configuration without authorization fields', async () => {
        registerCommands(registry, context);
        const handlers = getRegisteredHandlers();
        (vscode.workspace as any).workspaceFolders = [{ uri: { fsPath: 'D:/workspace' } }];
        (vscode.window.showQuickPick as LooseMock).mockResolvedValueOnce({ target: 'clipboard' });

        await handlers.get('lpc.configureMcp')?.();

        expect(vscode.env.clipboard.writeText).toHaveBeenCalledWith(expect.stringContaining('"--mcp"'));
        expect((vscode.env.clipboard.writeText as jest.Mock).mock.calls[0][0]).not.toContain('LPC_MCP_AUTH_FILE');
        expect(vscode.window.showInformationMessage).toHaveBeenCalledWith(
            expect.stringContaining('LPC MCP')
        );
    });

    test('validateMcpSetup writes a report and shows the static MCP result', async () => {
        const mcpSetup = jest.requireMock('../../mcp/mcpSetup') as {
            validateMcpSetup: jest.MockedFunction<(...args: any[]) => Promise<any>>;
        };
        mcpSetup.validateMcpSetup.mockResolvedValueOnce({
            ok: true,
            projectRoot: 'D:/workspace',
            sidecarCommand: 'D:/extension/lpc-language-server.exe',
            checks: []
        });
        registerCommands(registry, context);
        const handlers = getRegisteredHandlers();
        (vscode.workspace as any).workspaceFolders = [{ uri: { fsPath: 'D:/workspace' } }];

        await handlers.get('lpc.validateMcpSetup')?.();

        expect(mcpSetup.validateMcpSetup).toHaveBeenCalledWith({
            projectRoot: 'D:/workspace',
            sidecarCommand: 'D:/extension/dist/bin/lpc-language-server.exe'
        });
        expect(vscode.window.showInformationMessage).toHaveBeenCalledWith(
            expect.stringContaining('LPC MCP')
        );
    });

    test('enableLocalRuntimeTools imports compile and test policy into user-local MCP config', async () => {
        const runtimeActivation = jest.requireMock('../../mcp/runtimeActivation') as {
            activateLocalRuntimeTools: jest.MockedFunction<(...args: any[]) => Promise<any>>;
        };
        const mcpSetup = jest.requireMock('../../mcp/mcpSetup') as {
            writeMcpConfigFile: jest.Mock;
        };
        projectConfigService.getCompileConfigForWorkspace.mockResolvedValueOnce({
            mode: 'local',
            local: { useSystemCommand: true }
        });
        runtimeActivation.activateLocalRuntimeTools.mockResolvedValueOnce({
            policyPath: 'C:/Users/test/mcp-runtime.json',
            sourcePolicyPath: 'C:/Users/test/legacy-policy.json',
            instanceNames: ['dev'],
            actions: ['compile', 'test'],
            commandMode: 'system'
        });
        registerCommands(registry, context);
        const handlers = getRegisteredHandlers();
        (vscode.workspace as any).workspaceFolders = [{ uri: { fsPath: 'D:/workspace' } }];
        (vscode.window.showOpenDialog as LooseMock).mockResolvedValueOnce([{ fsPath: 'D:/legacy-policy.json' }]);
        (vscode.window.showQuickPick as LooseMock).mockResolvedValueOnce({ target: 'workspace' });

        await handlers.get('lpc.enableLocalRuntimeTools')?.();

        expect(runtimeActivation.activateLocalRuntimeTools).toHaveBeenCalledWith(
            '/mock/storage',
            'D:/workspace',
            'D:/legacy-policy.json',
            {
                useSystemCommand: true,
                configuredLpccpPath: undefined,
                extraActions: [],
                preserveExistingActions: false
            }
        );
        expect(mcpSetup.writeMcpConfigFile).toHaveBeenCalledWith(
            path.join('D:/workspace', '.mcp.json'),
            expect.objectContaining({
                env: { LPC_MCP_AUTH_FILE: 'C:/Users/test/mcp-runtime.json' }
            })
        );
    });

    test('enableLocalRuntimeTools refuses remote compilation mode', async () => {
        registerCommands(registry, context);
        const handlers = getRegisteredHandlers();
        (vscode.workspace as any).workspaceFolders = [{ uri: { fsPath: 'D:/workspace' } }];

        await handlers.get('lpc.enableLocalRuntimeTools')?.();

        expect(vscode.window.showWarningMessage).toHaveBeenCalledWith(
            expect.stringContaining('compile.mode')
        );
        expect(vscode.window.showOpenDialog).not.toHaveBeenCalled();
    });

    test('disableLocalRuntimeTools removes the local activation and MCP environment', async () => {
        const runtimeActivation = jest.requireMock('../../mcp/runtimeActivation') as {
            disableLocalRuntimeTools: jest.Mock;
        };
        const mcpSetup = jest.requireMock('../../mcp/mcpSetup') as {
            clearMcpRuntimeEnvironment: jest.Mock;
        };
        registerCommands(registry, context);
        const handlers = getRegisteredHandlers();
        (vscode.workspace as any).workspaceFolders = [{ uri: { fsPath: 'D:/workspace' } }];
        (vscode.window.showQuickPick as LooseMock).mockResolvedValueOnce({ target: 'cursor' });

        await handlers.get('lpc.disableLocalRuntimeTools')?.();

        expect(runtimeActivation.disableLocalRuntimeTools).toHaveBeenCalledWith('/mock/storage', 'D:/workspace');
        expect(mcpSetup.clearMcpRuntimeEnvironment).toHaveBeenCalledWith(
            path.join('D:/workspace', '.cursor', 'mcp.json')
        );
    });

    test('confirmLocalRuntimeReload requires confirmation and adds reload to the activation', async () => {
        const runtimeActivation = jest.requireMock('../../mcp/runtimeActivation') as {
            activateLocalRuntimeTools: jest.MockedFunction<(...args: any[]) => Promise<any>>;
        };
        const mcpSetup = jest.requireMock('../../mcp/mcpSetup') as {
            writeMcpConfigFile: jest.Mock;
        };
        projectConfigService.getCompileConfigForWorkspace.mockResolvedValueOnce({
            mode: 'local',
            local: { useSystemCommand: true }
        });
        runtimeActivation.activateLocalRuntimeTools.mockResolvedValueOnce({
            policyPath: 'C:/Users/test/mcp-runtime.json',
            sourcePolicyPath: 'C:/Users/test/legacy-policy.json',
            instanceNames: ['dev'],
            actions: ['compile', 'test', 'reload'],
            commandMode: 'system'
        });
        registerCommands(registry, context);
        const handlers = getRegisteredHandlers();
        (vscode.workspace as any).workspaceFolders = [{ uri: { fsPath: 'D:/workspace' } }];
        (vscode.window.showWarningMessage as LooseMock).mockResolvedValueOnce(vscode.l10n.t('Confirm'));
        (vscode.window.showOpenDialog as LooseMock).mockResolvedValueOnce([{ fsPath: 'D:/legacy-policy.json' }]);
        (vscode.window.showQuickPick as LooseMock).mockResolvedValueOnce({ target: 'workspace' });

        await handlers.get('lpc.confirmLocalRuntimeReload')?.();

        expect(runtimeActivation.activateLocalRuntimeTools).toHaveBeenCalledWith(
            '/mock/storage',
            'D:/workspace',
            'D:/legacy-policy.json',
            {
                useSystemCommand: true,
                configuredLpccpPath: undefined,
                extraActions: ['reload'],
                preserveExistingActions: true
            }
        );
        expect(mcpSetup.writeMcpConfigFile).toHaveBeenCalledWith(
            path.join('D:/workspace', '.mcp.json'),
            expect.objectContaining({ env: { LPC_MCP_AUTH_FILE: 'C:/Users/test/mcp-runtime.json' } })
        );
    });

    test('confirmLocalRuntimeDebug stops before policy selection when not confirmed', async () => {
        registerCommands(registry, context);
        const handlers = getRegisteredHandlers();
        (vscode.workspace as any).workspaceFolders = [{ uri: { fsPath: 'D:/workspace' } }];
        (vscode.window.showWarningMessage as LooseMock).mockResolvedValueOnce(undefined);

        await handlers.get('lpc.confirmLocalRuntimeDebug')?.();

        expect(vscode.window.showOpenDialog).not.toHaveBeenCalled();
        expect((jest.requireMock('../../mcp/runtimeActivation') as any).activateLocalRuntimeTools)
            .not.toHaveBeenCalled();
    });

    test('manageCompilation toggles local system command in project config', async () => {
        registerCommands(registry, context);
        const handlers = getRegisteredHandlers();
        (vscode.workspace as any).workspaceFolders = [{ uri: { fsPath: 'D:/workspace' } }];
        (vscode.window.showQuickPick as LooseMock)
            .mockResolvedValueOnce({ value: 'local' })
            .mockResolvedValueOnce({ action: 'toggleSystemCommand' });

        await handlers.get('lpc.manageCompilation')?.();

        expect(projectConfigService.updateCompileConfigForWorkspace).toHaveBeenCalledWith(
            'D:/workspace',
            expect.any(Function)
        );
        const updater = projectConfigService.updateCompileConfigForWorkspace.mock.calls[1][1];
        expect(updater({
            mode: 'remote',
            local: {
                useSystemCommand: false,
                lpccpPath: ''
            },
            remote: {
                activeServer: 'Alpha',
                servers: []
            }
        })).toEqual({
            mode: 'local',
            local: {
                useSystemCommand: true,
                lpccpPath: ''
            },
            remote: {
                activeServer: 'Alpha',
                servers: []
            }
        });
    });

    test('manageCompilation writes remote server into project config', async () => {
        registerCommands(registry, context);
        const handlers = getRegisteredHandlers();
        (vscode.workspace as any).workspaceFolders = [{ uri: { fsPath: 'D:/workspace' } }];
        (vscode.window.showQuickPick as LooseMock)
            .mockResolvedValueOnce({ value: 'remote' })
            .mockResolvedValueOnce({ action: 'addServer' });
        (vscode.window.showInputBox as LooseMock)
            .mockResolvedValueOnce('Beta')
            .mockResolvedValueOnce('http://127.0.0.1:8081')
            .mockResolvedValueOnce('backup');

        await handlers.get('lpc.manageCompilation')?.();

        expect(projectConfigService.updateCompileConfigForWorkspace).toHaveBeenCalledWith(
            'D:/workspace',
            expect.any(Function)
        );
        const updater = projectConfigService.updateCompileConfigForWorkspace.mock.calls[1][1];
        expect(updater({
            mode: 'remote',
            local: {
                useSystemCommand: false,
                lpccpPath: ''
            },
            remote: {
                activeServer: 'Alpha',
                servers: [{ name: 'Alpha', url: 'http://127.0.0.1:8080', description: 'local' }]
            }
        })).toEqual({
            mode: 'remote',
            local: {
                useSystemCommand: false,
                lpccpPath: ''
            },
            remote: {
                activeServer: 'Alpha',
                servers: [
                    { name: 'Alpha', url: 'http://127.0.0.1:8080', description: 'local' },
                    { name: 'Beta', url: 'http://127.0.0.1:8081', description: 'backup' }
                ]
            }
        });
        expect(errorTreeProvider.refresh).toHaveBeenCalledTimes(1);
    });

    test('manageCompilation updates active remote server in project config and refreshes error tree', async () => {
        registerCommands(registry, context);
        const handlers = getRegisteredHandlers();
        (vscode.workspace as any).workspaceFolders = [{ uri: { fsPath: 'D:/workspace' } }];
        (vscode.window.showQuickPick as LooseMock)
            .mockResolvedValueOnce({ value: 'remote' })
            .mockResolvedValueOnce({ action: 'selectServer' })
            .mockResolvedValueOnce({
                label: 'Alpha',
                description: 'local',
                detail: 'http://127.0.0.1:8080'
            });

        await handlers.get('lpc.manageCompilation')?.();

        expect(projectConfigService.updateCompileConfigForWorkspace).toHaveBeenCalledWith(
            'D:/workspace',
            expect.any(Function)
        );
        expect(errorTreeProvider.refresh).toHaveBeenCalledTimes(1);
    });

    test('manageCompilation sets lpccp path via file picker and no longer exposes driver config action', async () => {
        registerCommands(registry, context);
        const handlers = getRegisteredHandlers();
        (vscode.workspace as any).workspaceFolders = [{ uri: { fsPath: 'D:/workspace' } }];
        (vscode.window.showQuickPick as LooseMock)
            .mockResolvedValueOnce({ value: 'local' })
            .mockResolvedValueOnce({ action: 'setLpccpPath' });
        (vscode.window.showOpenDialog as LooseMock).mockResolvedValueOnce([
            { fsPath: 'D:/workspace/tools/lpccp.exe' }
        ]);

        await handlers.get('lpc.manageCompilation')?.();

        const localActions = (vscode.window.showQuickPick as LooseMock).mock.calls[1][0];
        expect(localActions.some((entry: any) => entry.action === 'setDriverConfigPath')).toBe(false);
        expect(vscode.window.showOpenDialog).toHaveBeenCalled();

        const updater = projectConfigService.updateCompileConfigForWorkspace.mock.calls[1][1];
        expect(updater({
            mode: 'remote',
            local: {
                useSystemCommand: false,
                lpccpPath: ''
            },
            remote: {
                activeServer: 'Alpha',
                servers: []
            }
        })).toEqual({
            mode: 'local',
            local: {
                useSystemCommand: false,
                lpccpPath: path.join('tools', 'lpccp.exe')
            },
            remote: {
                activeServer: 'Alpha',
                servers: []
            }
        });
        expect(errorTreeProvider.refresh).toHaveBeenCalledTimes(1);
    });

    test('manageCompilation sets local lpccp compile mode in project config', async () => {
        registerCommands(registry, context);
        const handlers = getRegisteredHandlers();
        (vscode.workspace as any).workspaceFolders = [{ uri: { fsPath: 'D:/workspace' } }];
        (vscode.window.showQuickPick as LooseMock)
            .mockResolvedValueOnce({ value: 'local' })
            .mockResolvedValueOnce({ action: 'setCompileMode' })
            .mockResolvedValueOnce({ value: 'fresh-required' });

        await handlers.get('lpc.manageCompilation')?.();

        const updater = projectConfigService.updateCompileConfigForWorkspace.mock.calls[1][1];
        expect(updater({
            mode: 'local',
            local: {
                useSystemCommand: true,
                lpccpPath: '',
                compileMode: 'reload-loaded'
            },
            remote: {
                activeServer: 'Alpha',
                servers: []
            }
        })).toEqual({
            mode: 'local',
            local: {
                useSystemCommand: true,
                lpccpPath: '',
                compileMode: 'fresh-required'
            },
            remote: {
                activeServer: 'Alpha',
                servers: []
            }
        });
        expect(errorTreeProvider.refresh).toHaveBeenCalledTimes(1);
    });

    test('openErrorLocation shows an error when no workspace folders are open', async () => {
        registerCommands(registry, context);
        const handlers = getRegisteredHandlers();
        (vscode.workspace as any).workspaceFolders = [];

        await expect(
            handlers.get('lpc.errorTree.openErrorLocation')?.({
                file: 'errors/test.c',
                line: 12
            })
        ).resolves.toBeUndefined();

        expect(vscode.window.showErrorMessage).toHaveBeenCalledWith('请先打开一个工作区');
        expect(vscode.workspace.openTextDocument).not.toHaveBeenCalled();
        expect(vscode.window.showTextDocument).not.toHaveBeenCalled();
    });

    test.each([
        ['en', 'MUD Driver'],
        ['zh-cn', 'MUD 驱动']
    ])('starts the driver with the same config path and a localized terminal in %s', async (language, terminalName) => {
        (vscode.env as { language: string }).language = language;
        (vscode.workspace as any).workspaceFolders = [{ uri: { fsPath: 'D:/workspace' } }];

        registerCommands(registry, context);
        const handlers = getRegisteredHandlers();
        await handlers.get('lpc.startDriver')?.();

        const terminal = (vscode.window.createTerminal as LooseMock).mock.results[0].value;
        expect(lpcprj.hasLpcprjCommand).toHaveBeenCalledTimes(1);
        expect(projectConfigService.loadForWorkspace).toHaveBeenCalledWith('D:/workspace');
        expect(vscode.window.createTerminal).toHaveBeenCalledWith({
            name: terminalName,
            cwd: 'D:/workspace'
        });
        expect(lpcprj.getLpcprjStartCommand).toHaveBeenCalledWith('D:\\workspace\\config.hell');
        expect(terminal.sendText).toHaveBeenCalledWith('lpcprj "D:\\workspace\\config.hell"');
        expect(terminal.show).toHaveBeenCalledTimes(1);
    });

    test('warns and does not create a terminal when project config is missing configHellPath', async () => {
        projectConfigService.loadForWorkspace.mockResolvedValueOnce(undefined);
        (vscode.workspace as any).workspaceFolders = [{ uri: { fsPath: 'D:/workspace' } }];

        registerCommands(registry, context);
        const handlers = getRegisteredHandlers();

        await handlers.get('lpc.startDriver')?.();

        expect(vscode.window.showWarningMessage).toHaveBeenCalledWith(
            '当前工作区缺少可用的 `lpc-support.json` 或 `configHellPath`，无法启动开发驱动。'
        );
        expect(vscode.window.createTerminal).not.toHaveBeenCalled();
    });

    test('warns and does not create a terminal when lpcprj is unavailable', async () => {
        lpcprj.hasLpcprjCommand.mockReturnValue(false);
        (vscode.workspace as any).workspaceFolders = [{ uri: { fsPath: 'D:/workspace' } }];
        registerCommands(registry, context);
        const handlers = getRegisteredHandlers();

        await handlers.get('lpc.startDriver')?.();

        expect(vscode.window.showWarningMessage).toHaveBeenCalledWith(
            '未检测到系统命令 `lpcprj`。请前往 GitHub 获取并安装开发驱动环境（预览版）后，再使用“启动驱动”功能。'
        );
        expect(vscode.window.createTerminal).not.toHaveBeenCalled();
        expect(vscode.commands.executeCommand).not.toHaveBeenCalled();
    });

});
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, jest, test } from '@jest/globals';
