import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import {
    createMcpServerEntry,
    getMcpConfigPath,
    serializeMcpConfig,
    type StaticMcpProbe,
    validateMcpSetup,
    writeMcpConfigFile
} from '../mcpSetup';

describe('MCP setup helpers', () => {
    let root: string;

    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'lpc-mcp-setup-'));
    });

    afterEach(() => {
        fs.rmSync(root, { recursive: true, force: true });
    });

    test('serializes a read-only sidecar entry with an explicit project root', () => {
        const entry = createMcpServerEntry('D:/extension/lpc-language-server.exe', 'D:/mud project');

        expect(JSON.parse(serializeMcpConfig(entry))).toEqual({
            mcpServers: {
                lpc: {
                    command: 'D:/extension/lpc-language-server.exe',
                    args: ['--mcp', '--project', 'D:/mud project']
                }
            }
        });
    });

    test('writes a target configuration while preserving other MCP servers', async () => {
        const configPath = getMcpConfigPath(root, 'cursor');
        fs.mkdirSync(path.dirname(configPath), { recursive: true });
        fs.writeFileSync(configPath, JSON.stringify({
            mcpServers: {
                other: { command: 'other-server', args: [] }
            },
            metadata: { keep: true }
        }));

        await writeMcpConfigFile(configPath, createMcpServerEntry('lpc-language-server', root));

        expect(JSON.parse(fs.readFileSync(configPath, 'utf8'))).toEqual({
            mcpServers: {
                other: { command: 'other-server', args: [] },
                lpc: { command: 'lpc-language-server', args: ['--mcp', '--project', root] }
            },
            metadata: { keep: true }
        });
    });

    test('validates the sidecar, project config and static MCP tool list', async () => {
        const sidecar = path.join(root, 'lpc-language-server');
        const configHell = path.join(root, 'config', 'config.hell');
        fs.writeFileSync(sidecar, 'sidecar');
        fs.mkdirSync(path.dirname(configHell), { recursive: true });
        fs.writeFileSync(configHell, 'mudlib directory : .\n');
        fs.writeFileSync(path.join(root, 'lpc-support.json'), JSON.stringify({
            version: 1,
            configHellPath: 'config/config.hell',
            mcp: {
                server: 'lpc',
                transport: 'stdio',
                static: true,
                runtime: {
                    compile: 'opt-in',
                    test: 'opt-in',
                    reload: 'explicit',
                    debug: 'explicit'
                }
            }
        }));

        const probe: StaticMcpProbe = jest.fn(async () => ({
            ok: true,
            detail: 'static MCP is ready with 5 tools'
        }));
        const result = await validateMcpSetup({
            projectRoot: root,
            sidecarCommand: sidecar,
            probe
        });

        expect(result.ok).toBe(true);
        expect(result.checks.every((check) => check.status === 'pass')).toBe(true);
        expect(result.checks.find((check) => check.id === 'mcp-declaration')?.detail)
            .toContain('LPC MCP server');
    });

    test('warns when a legacy project has no MCP declaration', async () => {
        const sidecar = path.join(root, 'lpc-language-server');
        const configHell = path.join(root, 'config.hell');
        fs.writeFileSync(sidecar, 'sidecar');
        fs.writeFileSync(configHell, 'mudlib directory : .\n');
        fs.writeFileSync(path.join(root, 'lpc-support.json'), JSON.stringify({
            version: 1,
            configHellPath: 'config.hell'
        }));

        const result = await validateMcpSetup({
            projectRoot: root,
            sidecarCommand: sidecar,
            probe: jest.fn(async () => ({ ok: true, detail: 'static MCP is ready with 5 tools' }))
        });

        expect(result.ok).toBe(true);
        expect(result.checks.find((check) => check.id === 'mcp-declaration')).toEqual(expect.objectContaining({
            status: 'warn'
        }));
    });

    test('fails an invalid MCP declaration without attempting runtime authorization', async () => {
        const sidecar = path.join(root, 'lpc-language-server');
        fs.writeFileSync(sidecar, 'sidecar');
        fs.writeFileSync(path.join(root, 'lpc-support.json'), JSON.stringify({
            version: 1,
            configHellPath: 'config.hell',
            mcp: { server: 'other', transport: 'tcp' }
        }));

        const probe = jest.fn(async () => ({ ok: true, detail: 'static MCP is ready with 5 tools' }));
        const result = await validateMcpSetup({
            projectRoot: root,
            sidecarCommand: sidecar,
            probe
        });

        expect(result.ok).toBe(false);
        expect(result.checks.find((check) => check.id === 'mcp-declaration')?.status).toBe('fail');
        expect(probe).toHaveBeenCalledTimes(1);
    });

    test('reports invalid configHellPath without attempting runtime authorization', async () => {
        const sidecar = path.join(root, 'lpc-language-server');
        fs.writeFileSync(sidecar, 'sidecar');
        fs.writeFileSync(path.join(root, 'lpc-support.json'), JSON.stringify({
            version: 1,
            configHellPath: 'missing/config.hell'
        }));
        const probe: StaticMcpProbe = jest.fn(async () => ({
            ok: true,
            detail: 'static MCP is ready with 5 tools'
        }));

        const result = await validateMcpSetup({
            projectRoot: root,
            sidecarCommand: sidecar,
            probe
        });

        expect(result.ok).toBe(false);
        expect(result.checks.find((check) => check.id === 'config-hell')?.status).toBe('fail');
        expect(probe).toHaveBeenCalledTimes(1);
    });
});
