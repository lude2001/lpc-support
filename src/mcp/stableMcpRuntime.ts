import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

export interface StableMcpRuntimePathOptions {
    platform?: NodeJS.Platform;
    env?: NodeJS.ProcessEnv;
    homeDir?: string;
    dataRoot?: string;
}

export function getStableMcpRuntimeCommand(options: StableMcpRuntimePathOptions = {}): string {
    const platform = options.platform ?? process.platform;
    const env = options.env ?? process.env;
    const homeDir = options.homeDir ?? os.homedir();
    const root = options.dataRoot ?? getStableDataRoot(platform, env, homeDir);
    const executableName = platform === 'win32'
        ? 'lpc-language-server.exe'
        : 'lpc-language-server';
    return path.join(root, executableName);
}

export async function syncStableMcpRuntime(
    sourceCommand: string,
    options: StableMcpRuntimePathOptions = {}
): Promise<string> {
    const stableCommand = getStableMcpRuntimeCommand(options);
    if (path.resolve(sourceCommand) === path.resolve(stableCommand)) {
        return stableCommand;
    }

    const sourceStat = await fs.promises.stat(sourceCommand);
    if (!sourceStat.isFile()) {
        throw new Error(`MCP sidecar is not a file: ${sourceCommand}`);
    }

    await fs.promises.mkdir(path.dirname(stableCommand), { recursive: true });
    const temporaryCommand = `${stableCommand}.${process.pid}.${Date.now()}.tmp`;
    try {
        await fs.promises.copyFile(sourceCommand, temporaryCommand);
        if (process.platform !== 'win32') {
            await fs.promises.chmod(temporaryCommand, sourceStat.mode & 0o777);
        }
        if (process.platform === 'win32') {
            await fs.promises.rm(stableCommand, { force: true });
        }
        await fs.promises.rename(temporaryCommand, stableCommand);
        return stableCommand;
    } finally {
        await fs.promises.rm(temporaryCommand, { force: true }).catch(() => undefined);
    }
}

function getStableDataRoot(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, homeDir: string): string {
    if (platform === 'win32') {
        return path.join(env.LOCALAPPDATA ?? path.join(homeDir, 'AppData', 'Local'), 'LpcSupport', 'mcp-runtime');
    }

    if (platform === 'darwin') {
        return path.join(homeDir, 'Library', 'Application Support', 'LpcSupport', 'mcp-runtime');
    }

    return path.join(env.XDG_DATA_HOME ?? path.join(homeDir, '.local', 'share'), 'lpc-support', 'mcp-runtime');
}
