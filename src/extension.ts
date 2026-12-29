import * as vscode from 'vscode';
import { registerDebugger } from './debug/registerDebugger';
import { ServiceRegistry } from './core/ServiceRegistry';
import { FunctionDocPanel } from './functionDocPanel';
import { activateLspClient } from './lsp/client/activateLspClient';
import { registerWorkspaceIndexController } from './lsp/client/workspaceIndexController';
import { WORKSPACE_INDEX_CHANGED_NOTIFICATION } from './lsp/shared/protocol/workspaceIndex';
import { registerCommands, registerWorkspaceIndexRebuildCommand } from './modules/commandModule';
import { getRegisteredProjectConfigService, registerCoreServices } from './modules/coreModule';
import { registerDiagnostics } from './modules/diagnosticsModule';
import { registerUI } from './modules/uiModule';
import { resolveLanguageServerRuntime } from './lsp/client/languageServerRuntime';
import { syncStableMcpRuntime } from './mcp/stableMcpRuntime';

export async function activate(context: vscode.ExtensionContext): Promise<void> {
    const registry = new ServiceRegistry();
    context.subscriptions.push(registry);

    await refreshStableMcpRuntime(context);

    await registerCoreServices(registry, context);
    registerUI(registry, context);
    registerDebugger(context);
    const lspClientManager = await activateLspClient(context);
    registerDiagnostics(registry, context, lspClientManager);
    registerCommands(registry, context, lspClientManager);
    const projectConfigService = getRegisteredProjectConfigService();
    if (lspClientManager && projectConfigService) {
        context.subscriptions.push(lspClientManager.onNotification(
            WORKSPACE_INDEX_CHANGED_NOTIFICATION,
            () => FunctionDocPanel.refreshAfterIndexChange()
        ));
        registerWorkspaceIndexController({
            context,
            manager: lspClientManager,
            projectConfigService,
            registerRebuildCommand: (handler) => registerWorkspaceIndexRebuildCommand(context, handler),
            onIndexReady: () => FunctionDocPanel.refreshCurrent()
        });
    }
}

async function refreshStableMcpRuntime(context: vscode.ExtensionContext): Promise<void> {
    if (typeof context.asAbsolutePath !== 'function') {
        return;
    }

    try {
        const runtime = resolveLanguageServerRuntime(context);
        await syncStableMcpRuntime(runtime.command, { extensionRoot: context.extensionPath });
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.warn('LPC MCP stable runtime refresh failed.', error);
        void vscode.window.showWarningMessage(message);
    }
}

export function deactivate(): void {
    // VS Code disposes all registered services through context.subscriptions.
}
