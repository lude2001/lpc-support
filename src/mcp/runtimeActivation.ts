import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';

export const MCP_RUNTIME_AUTH_ENV = 'LPC_MCP_AUTH_FILE';
const ACTIVATED_ACTIONS = new Set(['compile', 'test']);

interface RuntimeGrant {
    project?: unknown;
    allow?: unknown;
    [key: string]: unknown;
}

interface RuntimePolicy {
    instances?: unknown;
}

export interface RuntimeActivationResult {
    policyPath: string;
    sourcePolicyPath: string;
    instanceNames: string[];
    actions: string[];
    commandMode: 'system' | 'explicit';
}

export interface RuntimeActivationOptions {
    useSystemCommand: boolean;
    configuredLpccpPath?: string;
}

function samePath(left: string, right: string): boolean {
    const normalize = (value: string) => path.resolve(value).replace(/[\\/]+$/, '').toLowerCase();
    return normalize(left) === normalize(right);
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function activationPath(storagePath: string, projectRoot: string): string {
    const key = createHash('sha256')
        .update(path.resolve(projectRoot).toLowerCase())
        .digest('hex')
        .slice(0, 24);
    return path.join(storagePath, 'mcp-runtime', `${key}.json`);
}

export function getRuntimeActivationPath(storagePath: string, projectRoot: string): string {
    return activationPath(storagePath, projectRoot);
}

async function readPolicy(policyPath: string): Promise<RuntimePolicy> {
    const raw = await fs.promises.readFile(policyPath, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (!isRecord(parsed) || !isRecord(parsed.instances)) {
        throw new Error('The runtime policy must contain an instances object.');
    }
    return parsed as RuntimePolicy;
}

export async function activateLocalRuntimeTools(
    storagePath: string,
    projectRoot: string,
    sourcePolicyPath: string,
    options: RuntimeActivationOptions
): Promise<RuntimeActivationResult> {
    const sourcePath = path.resolve(sourcePolicyPath);
    const policy = await readPolicy(sourcePath);
    const instances = policy.instances as Record<string, unknown>;
    const selected: Record<string, RuntimeGrant> = {};

    for (const [name, value] of Object.entries(instances)) {
        if (!isRecord(value) || typeof value.project !== 'string' || !samePath(value.project, projectRoot)) {
            continue;
        }
        const allowed = Array.isArray(value.allow)
            ? value.allow.filter((action): action is string => typeof action === 'string' && ACTIVATED_ACTIONS.has(action))
            : [];
        if (allowed.length === 0) {
            continue;
        }
        if (!options.useSystemCommand) {
            if (!options.configuredLpccpPath
                || typeof value.lpccp !== 'string'
                || !samePath(value.lpccp, options.configuredLpccpPath)) {
                continue;
            }
        }
        const withoutDebug = Object.fromEntries(
            Object.entries(value).filter(([key]) => key !== 'debug' && key !== 'allow')
        );
        selected[name] = { ...withoutDebug, allow: [...new Set(allowed)] };
    }

    if (Object.keys(selected).length === 0) {
        throw new Error('The selected policy has no compile/test grant for this workspace.');
    }

    const targetPath = activationPath(storagePath, projectRoot);
    await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });
    const temporaryPath = `${targetPath}.${process.pid}.tmp`;
    await fs.promises.writeFile(
        temporaryPath,
        `${JSON.stringify({ instances: selected }, null, 2)}\n`,
        'utf8'
    );
    if (process.platform !== 'win32') {
        await fs.promises.chmod(temporaryPath, 0o600);
    }
    await fs.promises.rename(temporaryPath, targetPath);

    return {
        policyPath: targetPath,
        sourcePolicyPath: sourcePath,
        instanceNames: Object.keys(selected),
        actions: ['compile', 'test'],
        commandMode: options.useSystemCommand ? 'system' : 'explicit'
    };
}

export async function disableLocalRuntimeTools(storagePath: string, projectRoot: string): Promise<string> {
    const targetPath = activationPath(storagePath, projectRoot);
    await fs.promises.rm(targetPath, { force: true });
    return targetPath;
}
