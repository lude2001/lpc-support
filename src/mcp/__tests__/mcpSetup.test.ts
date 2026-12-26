import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import {
    createMcpServerEntry,
    clearMcpRuntimeEnvironment,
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

    test('serializes runtime environment only when explicitly enabled', () => {
        const entry = createMcpServerEntry('lpc-language-server', root, {
            LPC_MCP_AUTH_FILE: 'C:/Users/test/AppData/lpc-runtime.json'
        });

        expect(JSON.parse(serializeMcpConfig(entry)).mcpServers.lpc.env).toEqual({
            LPC_MCP_AUTH_FILE: 'C:/Users/test/AppData/lpc-runtime.json'
        });
    });

    test('removes only the runtime environment from an existing configuration', async () => {
        const configPath = getMcpConfigPath(root, 'workspace');
        fs.writeFileSync(configPath, JSON.stringify({
            mcpServers: {
                lpc: {
                    command: 'lpc-language-server',
                    args: ['--mcp'],
                    env: {
                        LPC_MCP_AUTH_FILE: 'C:/Users/test/runtime.json',
                        KEEP_ME: '1'
                    }
                }
            }
        }));

        await clearMcpRuntimeEnvironment(configPath);

        expect(JSON.parse(fs.readFileSync(configPath, 'utf8'))).toEqual({
            mcpServers: {
                lpc: {
                    command: 'lpc-language-server',
                    args: ['--mcp'],
                    env: { KEEP_ME: '1' }
                }
            }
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
            configHellPath: 'config/config.hell'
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
