import { once } from 'events';
import { spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { createInterface } from 'readline';

export const STATIC_MCP_TOOL_NAMES = [
    'lpc_definition',
    'lpc_references',
    'lpc_hover',
    'lpc_symbols',
    'lpc_diagnostics'
] as const;

export type McpConfigTarget = 'cursor' | 'workspace';

export interface McpServerEntry {
    command: string;
    args: string[];
    env?: Record<string, string>;
}

export interface McpCheck {
    id: 'workspace' | 'sidecar' | 'project-config' | 'config-hell' | 'static-mcp';
    status: 'pass' | 'warn' | 'fail';
    detail: string;
}

export interface McpValidationResult {
    ok: boolean;
    projectRoot: string;
    sidecarCommand: string;
    checks: McpCheck[];
}

export interface McpProbeResult {
    ok: boolean;
    detail: string;
    toolNames?: string[];
}

export type StaticMcpProbe = (
    command: string,
    projectRoot: string
) => Promise<McpProbeResult>;

export function createMcpServerEntry(
    command: string,
    projectRoot: string,
    env?: Record<string, string>
): McpServerEntry {
    return {
        command,
        args: ['--mcp', '--project', projectRoot],
        ...(env ? { env } : {})
    };
}

export async function clearMcpRuntimeEnvironment(configPath: string): Promise<void> {
    if (!fs.existsSync(configPath)) {
        return;
    }
    const raw = await fs.promises.readFile(configPath, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('MCP configuration must be a JSON object.');
    }
    const config = parsed as Record<string, unknown>;
    const servers = config.mcpServers;
    if (servers === undefined) {
        return;
    }
    if (!servers || typeof servers !== 'object' || Array.isArray(servers)) {
        throw new Error('MCP configuration mcpServers must be a JSON object.');
    }
    const lpc = (servers as Record<string, unknown>).lpc;
    if (!lpc || typeof lpc !== 'object' || Array.isArray(lpc)) {
        return;
    }
    const entry = lpc as Record<string, unknown>;
    const env = entry.env;
    if (!env || typeof env !== 'object' || Array.isArray(env)) {
        return;
    }
    const nextEnv = { ...(env as Record<string, unknown>) };
    delete nextEnv.LPC_MCP_AUTH_FILE;
    if (Object.keys(nextEnv).length > 0) {
        entry.env = nextEnv;
    } else {
        delete entry.env;
    }
    await fs.promises.writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
}

export function serializeMcpConfig(entry: McpServerEntry): string {
    return `${JSON.stringify({ mcpServers: { lpc: entry } }, null, 2)}\n`;
}

export function getMcpConfigPath(projectRoot: string, target: McpConfigTarget): string {
    return target === 'cursor'
        ? path.join(projectRoot, '.cursor', 'mcp.json')
        : path.join(projectRoot, '.mcp.json');
}

export async function writeMcpConfigFile(
    configPath: string,
    entry: McpServerEntry
): Promise<void> {
    let config: Record<string, unknown> = {};
    if (fs.existsSync(configPath)) {
        const raw = await fs.promises.readFile(configPath, 'utf8');
        const parsed = JSON.parse(raw) as unknown;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            throw new Error('MCP configuration must be a JSON object.');
        }
        config = parsed as Record<string, unknown>;
    }

    const existingServers = config.mcpServers;
    if (existingServers !== undefined
        && (!existingServers || typeof existingServers !== 'object' || Array.isArray(existingServers))) {
        throw new Error('MCP configuration mcpServers must be a JSON object.');
    }

    config.mcpServers = {
        ...(existingServers as Record<string, unknown> | undefined),
        lpc: entry
    };
    await fs.promises.mkdir(path.dirname(configPath), { recursive: true });
    await fs.promises.writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
}

export async function validateMcpSetup(options: {
    projectRoot: string;
    sidecarCommand: string;
    probe?: StaticMcpProbe;
}): Promise<McpValidationResult> {
    const { projectRoot, sidecarCommand } = options;
    const checks: McpCheck[] = [];
    let projectRootIsValid = false;
    try {
        projectRootIsValid = (await fs.promises.stat(projectRoot)).isDirectory();
    } catch {
        projectRootIsValid = false;
    }
    checks.push({
        id: 'workspace',
        status: projectRootIsValid ? 'pass' : 'fail',
        detail: projectRootIsValid ? 'workspace root exists' : 'workspace root is missing or not a directory'
    });

    let sidecarIsValid = false;
    try {
        sidecarIsValid = (await fs.promises.stat(sidecarCommand)).isFile();
    } catch {
        sidecarIsValid = false;
    }
    checks.push({
        id: 'sidecar',
        status: sidecarIsValid ? 'pass' : 'fail',
        detail: sidecarIsValid ? 'Rust sidecar exists' : 'Rust sidecar is missing'
    });

    const projectConfigPath = path.join(projectRoot, 'lpc-support.json');
    let projectConfig: { configHellPath?: unknown } | undefined;
    if (!fs.existsSync(projectConfigPath)) {
        checks.push({
            id: 'project-config',
            status: 'warn',
            detail: 'lpc-support.json is missing; MCP will use its default config.hell lookup'
        });
    } else {
        try {
            const parsed = JSON.parse(await fs.promises.readFile(projectConfigPath, 'utf8')) as unknown;
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                throw new Error('not an object');
            }
            projectConfig = parsed as { configHellPath?: unknown };
            checks.push({ id: 'project-config', status: 'pass', detail: 'lpc-support.json is valid' });
        } catch {
            checks.push({ id: 'project-config', status: 'fail', detail: 'lpc-support.json is not valid JSON' });
        }
    }

    if (projectConfig?.configHellPath === undefined) {
        checks.push({
            id: 'config-hell',
            status: 'warn',
            detail: 'configHellPath is not configured; the default config.hell path will be used'
        });
    } else if (typeof projectConfig.configHellPath !== 'string' || !projectConfig.configHellPath.trim()) {
        checks.push({ id: 'config-hell', status: 'fail', detail: 'configHellPath is not a usable path' });
    } else {
        const configHellPath = path.resolve(projectRoot, projectConfig.configHellPath);
        let configHellExists = false;
        try {
            configHellExists = (await fs.promises.stat(configHellPath)).isFile();
        } catch {
            configHellExists = false;
        }
        checks.push({
            id: 'config-hell',
            status: configHellExists ? 'pass' : 'fail',
            detail: configHellExists ? 'configHellPath exists' : 'configHellPath does not point to a file'
        });
    }

    if (projectRootIsValid && sidecarIsValid) {
        const probe = options.probe ?? probeStaticMcp;
        try {
            const probeResult = await probe(sidecarCommand, projectRoot);
            checks.push({
                id: 'static-mcp',
                status: probeResult.ok ? 'pass' : 'fail',
                detail: probeResult.detail
            });
        } catch (error) {
            checks.push({
                id: 'static-mcp',
                status: 'fail',
                detail: error instanceof Error ? error.message : String(error)
            });
        }
    } else {
        checks.push({
            id: 'static-mcp',
            status: 'warn',
            detail: 'static MCP probe was skipped because the workspace or sidecar check failed'
        });
    }

    return {
        ok: checks.every((check) => check.status !== 'fail'),
        projectRoot,
        sidecarCommand,
        checks
    };
}

export function formatMcpValidationReport(result: McpValidationResult): string {
    return [
        `projectRoot=${result.projectRoot}`,
        `sidecar=${result.sidecarCommand}`,
        ...result.checks.map((check) => `${check.status.toUpperCase()} ${check.id}: ${check.detail}`)
    ].join('\n');
}

export async function probeStaticMcp(
    command: string,
    projectRoot: string,
    timeoutMs = 7000
): Promise<McpProbeResult> {
    const child = spawn(command, ['--mcp', '--project', projectRoot], {
        cwd: projectRoot,
        stdio: ['pipe', 'pipe', 'ignore'],
        windowsHide: true
    });
    const close = once(child, 'close');
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    const timer = setTimeout(() => child.kill(), timeoutMs);
    let requestId = 0;

    const readResponse = async (expectedId: number): Promise<any> => {
        while (true) {
            const next = await lines.next();
            if (next.done) {
                throw new Error('MCP server closed before returning a response');
            }
            let message: any;
            try {
                message = JSON.parse(next.value);
            } catch {
                continue;
            }
            if (message.id === expectedId) {
                return message;
            }
        }
    };

    const request = async (method: string, params: unknown): Promise<any> => {
        const id = ++requestId;
        child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
        return readResponse(id);
    };

    try {
        const initialized = await request('initialize', {
            protocolVersion: '2025-11-25',
            capabilities: {},
            clientInfo: { name: 'lpc-support-mcp-validator', version: '1' }
        });
        if (initialized.error) {
            return { ok: false, detail: `initialize failed: ${initialized.error.message || initialized.error.code}` };
        }
        child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} })}\n`);
        const listed = await request('tools/list', {});
        if (listed.error) {
            return { ok: false, detail: `tools/list failed: ${listed.error.message || listed.error.code}` };
        }
        const toolNames = Array.isArray(listed.result?.tools)
            ? listed.result.tools.map((tool: { name?: unknown }) => tool.name).filter((name: unknown): name is string => typeof name === 'string')
            : [];
        const missing = STATIC_MCP_TOOL_NAMES.filter((name) => !toolNames.includes(name));
        if (missing.length > 0) {
            return { ok: false, detail: `static MCP tools are missing: ${missing.join(', ')}`, toolNames };
        }
        return { ok: true, detail: `static MCP is ready with ${toolNames.length} tools`, toolNames };
    } catch (error) {
        return {
            ok: false,
            detail: error instanceof Error ? `MCP probe failed: ${error.message}` : `MCP probe failed: ${String(error)}`
        };
    } finally {
        clearTimeout(timer);
        child.stdin.end();
        if (child.exitCode === null) {
            child.kill();
        }
        await Promise.race([close, new Promise((resolve) => setTimeout(resolve, 1000))]);
    }
}
