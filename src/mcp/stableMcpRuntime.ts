import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

export interface StableMcpRuntimePathOptions {
    platform?: NodeJS.Platform;
    env?: NodeJS.ProcessEnv;
    homeDir?: string;
    dataRoot?: string;
    extensionRoot?: string;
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

async function fileDigest(filePath: string): Promise<{ size: number; sha256: string }> {
    const content = await fs.promises.readFile(filePath);
    return {
        size: content.length,
        sha256: crypto.createHash('sha256').update(content).digest('hex')
    };
}

async function cleanupStaleBackups(stableCommand: string): Promise<void> {
    const dir = path.dirname(stableCommand);
    const prefix = `${path.basename(stableCommand)}.old.`;
    const entries = await fs.promises.readdir(dir).catch(() => [] as string[]);
    await Promise.all(
        entries
            .filter((name) => name.startsWith(prefix))
            .map((name) => fs.promises.rm(path.join(dir, name), { force: true }).catch(() => undefined))
    );
}

export async function syncStableMcpRuntime(
    sourceCommand: string,
    options: StableMcpRuntimePathOptions = {}
): Promise<string> {
    const platform = options.platform ?? process.platform;
    const stableCommand = getStableMcpRuntimeCommand(options);
    if (path.resolve(sourceCommand) === path.resolve(stableCommand)) {
        return stableCommand;
    }

    const sourceStat = await fs.promises.stat(sourceCommand);
    if (!sourceStat.isFile()) {
        throw new Error(`MCP sidecar is not a file: ${sourceCommand}`);
    }

    await fs.promises.mkdir(path.dirname(stableCommand), { recursive: true });
    await cleanupStaleBackups(stableCommand);

    // Avoid touching the installed binary (especially a running Windows exe) when unchanged.
    try {
        const targetStat = await fs.promises.stat(stableCommand);
        if (targetStat.isFile() && targetStat.size === sourceStat.size) {
            const [sourceDigest, targetDigest] = await Promise.all([
                fileDigest(sourceCommand),
                fileDigest(stableCommand)
            ]);
            if (sourceDigest.sha256 === targetDigest.sha256) {
                await syncBundledEfunDocs(sourceCommand, stableCommand, options.extensionRoot);
                return stableCommand;
            }
        }
    } catch {
        // Target does not exist yet; proceed with copy.
    }

    const temporaryCommand = `${stableCommand}.${process.pid}.${Date.now()}.tmp`;
    const backupCommand = `${stableCommand}.old.${process.pid}.${Date.now()}`;
    let movedExisting = false;
    try {
        await fs.promises.copyFile(sourceCommand, temporaryCommand);
        if (platform !== 'win32') {
            await fs.promises.chmod(temporaryCommand, sourceStat.mode & 0o777);
            await fs.promises.rename(temporaryCommand, stableCommand);
        } else {
            // On Windows, a running executable cannot be unlinked but can usually be renamed aside.
            try {
                await fs.promises.rename(temporaryCommand, stableCommand);
            } catch (error) {
                const code = (error as NodeJS.ErrnoException).code;
                if (code !== 'EEXIST' && code !== 'EPERM' && code !== 'EACCES' && code !== 'EBUSY') {
                    throw error;
                }
                if (fs.existsSync(stableCommand)) {
                    await fs.promises.rename(stableCommand, backupCommand);
                    movedExisting = true;
                }
                await fs.promises.rename(temporaryCommand, stableCommand);
                await fs.promises.rm(backupCommand, { force: true }).catch(() => undefined);
            }
        }
    } catch (error) {
        if (movedExisting && !fs.existsSync(stableCommand)) {
            await fs.promises.rename(backupCommand, stableCommand).catch(() => undefined);
        }
        const code = (error as NodeJS.ErrnoException).code;
        if (code === 'EPERM' || code === 'EBUSY' || code === 'EACCES') {
            throw new Error(
                `Failed to update LPC MCP runtime at ${stableCommand} because it is in use (${code}). Close active MCP clients and reload the window.`
            );
        }
        throw error;
    } finally {
        await fs.promises.rm(temporaryCommand, { force: true }).catch(() => undefined);
    }

    await syncBundledEfunDocs(sourceCommand, stableCommand, options.extensionRoot);
    return stableCommand;
}

function findEfunDocsDir(sourceCommand: string, extensionRoot?: string): string | undefined {
    const candidates: string[] = [];
    if (extensionRoot) {
        candidates.push(extensionRoot);
    }
    let current = path.dirname(path.resolve(sourceCommand));
    for (let i = 0; i < 6; i++) {
        candidates.push(current);
        const parent = path.dirname(current);
        if (parent === current) {
            break;
        }
        current = parent;
    }
    for (const candidate of candidates) {
        const docsRoot = path.join(candidate, 'config', 'efun-docs');
        if (fs.existsSync(path.join(docsRoot, 'docs'))) {
            return docsRoot;
        }
    }
    return undefined;
}

async function directoryManifestDigest(root: string): Promise<string> {
    const hash = crypto.createHash('sha256');
    const entries: string[] = [];
    const walk = async (dir: string): Promise<void> => {
        const children = await fs.promises.readdir(dir, { withFileTypes: true });
        children.sort((a, b) => a.name.localeCompare(b.name));
        for (const child of children) {
            const full = path.join(dir, child.name);
            if (child.isDirectory()) {
                await walk(full);
            } else if (child.isFile()) {
                const stat = await fs.promises.stat(full);
                const rel = path.relative(root, full).replace(/\\/g, '/');
                entries.push(`${rel}:${stat.size}`);
            }
        }
    };
    await walk(root);
    hash.update(entries.join('\n'));
    return hash.digest('hex');
}

async function syncBundledEfunDocs(
    sourceCommand: string,
    stableCommand: string,
    extensionRoot?: string
): Promise<void> {
    const sourceDocs = findEfunDocsDir(sourceCommand, extensionRoot);
    if (!sourceDocs) {
        return;
    }
    const targetConfigDir = path.join(path.dirname(stableCommand), 'config');
    const targetDocs = path.join(targetConfigDir, 'efun-docs');
    const sourceDigest = await directoryManifestDigest(sourceDocs);
    if (fs.existsSync(path.join(targetDocs, 'docs'))) {
        const targetDigest = await directoryManifestDigest(targetDocs).catch(() => '');
        if (targetDigest === sourceDigest) {
            return;
        }
    }
    await fs.promises.mkdir(targetConfigDir, { recursive: true });
    const tempDocs = `${targetDocs}.${process.pid}.${Date.now()}.tmp`;
    const backupDocs = `${targetDocs}.old.${process.pid}.${Date.now()}`;
    try {
        await fs.promises.cp(sourceDocs, tempDocs, { recursive: true });
        if (fs.existsSync(targetDocs)) {
            await fs.promises.rename(targetDocs, backupDocs);
        }
        await fs.promises.rename(tempDocs, targetDocs);
        await fs.promises.rm(backupDocs, { recursive: true, force: true }).catch(() => undefined);
    } catch (error) {
        if (!fs.existsSync(targetDocs) && fs.existsSync(backupDocs)) {
            await fs.promises.rename(backupDocs, targetDocs).catch(() => undefined);
        }
        throw error;
    } finally {
        await fs.promises.rm(tempDocs, { recursive: true, force: true }).catch(() => undefined);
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
