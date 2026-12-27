import * as path from 'path';
import * as fs from 'fs';
import * as vscode from 'vscode';
import { resolveLanguageServerRuntime } from '../lsp/client/languageServerRuntime';

const type = 'lpc';
const pageSize = 50;

interface LoadedObject {
    name: string;
    program: string;
    localPath?: string;
}

interface Page {
    objects: LoadedObject[];
    total: number;
}

interface Row {
    session: vscode.DebugSession;
    object: LoadedObject;
}

export function launchArguments(folder: vscode.WorkspaceFolder | undefined, config: vscode.DebugConfiguration): string[] {
    if (!folder || folder.uri.scheme !== 'file' || config.request !== 'attach'
        || typeof config.instance !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(config.instance)
        || ['debugServer', 'port', 'host', 'token', 'password', 'localRoot', 'env'].some(key => key in config)) {
        throw new Error(vscode.l10n.t('Choose a local LPC workspace and an authorized instance alias. Do not put ports or secrets in launch.json.'));
    }
    return ['--dap', folder.uri.fsPath, config.instance, vscode.env.language];
}

export class ObjectBrowser implements vscode.TreeDataProvider<Row> {
    private readonly changed = new vscode.EventEmitter<void>();
    readonly onDidChangeTreeData = this.changed.event;
    private filter = '';
    private start = 0;
    private revision = 0;
    private more = false;

    dispose(): void { this.changed.dispose(); }

    refresh(reset = false): void {
        if (reset) {
            this.start = 0;
            this.filter = '';
        }
        this.more = false;
        this.revision++;
        this.changed.fire();
    }

    page(direction: number): void {
        if (direction > 0 && !this.more) return;
        this.start = Math.max(0, this.start + direction * pageSize);
        this.refresh();
    }

    async search(): Promise<void> {
        const query = await vscode.window.showInputBox({
            value: this.filter,
            prompt: vscode.l10n.t('Filter loaded LPC objects by path. Leave blank to show all.')
        });
        if (query !== undefined) {
            this.filter = query.trim().replace(/^\//, '');
            this.start = 0;
            this.refresh();
        }
    }

    async getChildren(parent?: Row): Promise<Row[]> {
        const session = vscode.debug.activeDebugSession;
        if (parent || session?.type !== type) return [];
        const revision = this.revision;
        const args = { filter: this.filter, start: this.start, count: pageSize };
        const result: Page = await session.customRequest('lpc/objects', args);
        if (revision !== this.revision || session !== vscode.debug.activeDebugSession) return [];
        this.more = this.start + result.objects.length < result.total;
        return result.objects.map(object => ({ session, object }));
    }

    getTreeItem(row: Row): vscode.TreeItem {
        const item = new vscode.TreeItem(row.object.name);
        item.description = row.object.program;
        item.command = { command: 'lpc.objects.open', title: vscode.l10n.t('Open LPC object source'), arguments: [row] };
        return item;
    }

    async open(row: Row): Promise<void> {
        const folder = row.session.workspaceFolder;
        const file = row.object.localPath;
        if (row.session === vscode.debug.activeDebugSession && folder && file && path.isAbsolute(file)) {
            try {
                const root = fs.realpathSync.native(folder.uri.fsPath);
                const local = fs.realpathSync.native(file);
                const relative = path.relative(root, local);
                if (!path.isAbsolute(relative) && !relative.startsWith('..') && /\.(c|lpc|h)$/.test(local)) {
                    await vscode.window.showTextDocument(vscode.Uri.file(local));
                    return;
                }
            } catch { /* The file may have disappeared since the last refresh. */ }
        }
        await vscode.window.showWarningMessage(vscode.l10n.t('No matching local source in this LPC debug session.'));
    }
}

export function registerDebugger(context: vscode.ExtensionContext): void {
    const objects = new ObjectBrowser();
    context.subscriptions.push(
        objects,
        vscode.debug.registerDebugConfigurationProvider(type, {
            resolveDebugConfiguration(folder, config) {
                if (!config.type && !config.request) {
                    config = { type, request: 'attach', name: vscode.l10n.t('Attach to FluffOS'), instance: 'project' };
                }
                launchArguments(folder, config);
                if (!vscode.workspace.isTrusted || process.platform !== 'win32' || vscode.env.remoteName) {
                    throw new Error(vscode.l10n.t('LPC debugging requires a trusted local Windows workspace.'));
                }
                return config;
            }
        }),
        vscode.debug.registerDebugAdapterDescriptorFactory(type, {
            createDebugAdapterDescriptor(session) {
                const args = launchArguments(session.workspaceFolder, session.configuration);
                const { command } = resolveLanguageServerRuntime(context, {});
                return new vscode.DebugAdapterExecutable(command, args);
            }
        }),
        vscode.window.registerTreeDataProvider('lpcObjects', objects),
        vscode.debug.onDidChangeActiveDebugSession(() => objects.refresh(true)),
        vscode.debug.onDidStartDebugSession(session => { if (session.type === type) objects.refresh(true); }),
        vscode.commands.registerCommand('lpc.objects.refresh', () => objects.refresh()),
        vscode.commands.registerCommand('lpc.objects.filter', () => objects.search()),
        vscode.commands.registerCommand('lpc.objects.next', () => objects.page(1)),
        vscode.commands.registerCommand('lpc.objects.previous', () => objects.page(-1)),
        vscode.commands.registerCommand('lpc.objects.open', (row: Row) => objects.open(row))
    );
}
