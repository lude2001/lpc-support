import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { LpcProjectConfig } from '../LpcProjectConfig';
import { LpcProjectConfigService } from '../LpcProjectConfigService';

describe('LpcProjectConfigService', () => {
    test('project config shape stores only project-authored fields', () => {
        const config: LpcProjectConfig = {
            version: 1,
            configHellPath: 'config.hell',
            preprocessorDefines: ['__PACKAGE_DB__'],
            instanceResolutionFunctions: {
                this_player: ['/clone/user/user'],
                environment: ['/inherit/room/room']
            },
            compile: {
                mode: 'local',
                local: {
                    useSystemCommand: true,
                    driverConfigPath: 'etc/config.test'
                },
                remote: {
                    activeServer: 'Alpha',
                    servers: [
                        { name: 'Alpha', url: 'http://127.0.0.1:8080' }
                    ]
                }
            },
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
        };

        expect(config.version).toBe(1);
        expect(config.configHellPath).toBe('config.hell');
        expect(config.preprocessorDefines).toEqual(['__PACKAGE_DB__']);
        expect(config.instanceResolutionFunctions?.this_player).toEqual(['/clone/user/user']);
        expect(config.instanceResolutionFunctions?.environment).toEqual(['/inherit/room/room']);
        expect(config.compile?.mode).toBe('local');
        expect(config.compile?.local?.driverConfigPath).toBe('etc/config.test');
        expect(config.compile?.remote?.activeServer).toBe('Alpha');
        expect(config.mcp?.server).toBe('lpc');
        expect(config.mcp?.transport).toBe('stdio');
        expect(config.mcp?.runtime?.reload).toBe('explicit');
    });

    test('loads lpc-support.json, parses config.hell, and keeps synced resolved fields in memory only', async () => {
        const workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lpc-project-config-'));
        const configPath = path.join(workspaceRoot, 'lpc-support.json');
        const hellPath = path.join(workspaceRoot, 'config.hell');
        const service = new LpcProjectConfigService();

        fs.writeFileSync(configPath, JSON.stringify({
            version: 1,
            configHellPath: 'config.hell',
            preprocessorDefines: ['__PACKAGE_DB__'],
            instanceResolutionFunctions: {
                this_player: ['/clone/user/user']
            },
            compile: {
                mode: 'local',
                local: {
                    useSystemCommand: true,
                    driverConfigPath: 'etc/config.test'
                },
                remote: {
                    activeServer: 'Alpha',
                    servers: [{ name: 'Alpha', url: 'http://127.0.0.1:8080' }]
                }
            },
            mcp: {
                server: 'lpc',
                transport: 'stdio',
                static: true,
                runtime: { compile: 'opt-in', test: 'opt-in', reload: 'explicit', debug: 'explicit' }
            }
        }, null, 2));
        fs.writeFileSync(hellPath, [
            'name : 武侠黎明',
            'include directories : /include',
            'simulated efun file : /adm/single/simul_efun'
        ].join('\n'));

        const result = await service.loadForWorkspace(workspaceRoot);
        const written = JSON.parse(fs.readFileSync(configPath, 'utf8'));

        expect(result?.configHellPath).toBe('config.hell');
        expect(result?.compile?.mode).toBe('local');
        expect(result?.compile?.local?.useSystemCommand).toBe(true);
        expect(result?.compile?.remote?.servers).toEqual([{ name: 'Alpha', url: 'http://127.0.0.1:8080' }]);
        expect(result?.resolved?.includeDirectories).toEqual(['/include']);
        expect(result?.resolved?.simulatedEfunFile).toBe('/adm/single/simul_efun');
        expect(result?.lastSyncedAt).toBeDefined();
        expect(written.resolved).toBeUndefined();
        expect(written.lastSyncedAt).toBeUndefined();
        expect(written.instanceResolutionFunctions).toEqual({
            this_player: ['/clone/user/user']
        });
        expect(written.preprocessorDefines).toEqual(['__PACKAGE_DB__']);
        expect(written.compile.mode).toBe('local');
        expect(written.mcp).toEqual({
            server: 'lpc',
            transport: 'stdio',
            static: true,
            runtime: { compile: 'opt-in', test: 'opt-in', reload: 'explicit', debug: 'explicit' }
        });
    });

    test('resolves mudlib-relative include and simulated efun paths for consumers', async () => {
        const workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lpc-project-config-resolve-'));
        const configPath = path.join(workspaceRoot, 'lpc-support.json');
        const hellPath = path.join(workspaceRoot, 'config.hell');
        const service = new LpcProjectConfigService();

        fs.mkdirSync(path.join(workspaceRoot, 'include'));
        fs.mkdirSync(path.join(workspaceRoot, 'adm', 'single'), { recursive: true });
        fs.writeFileSync(path.join(workspaceRoot, 'adm', 'single', 'simul_efun.c'), 'int sim_helper() { return 1; }');
        fs.writeFileSync(configPath, JSON.stringify({
            version: 1,
            configHellPath: 'config.hell'
        }, null, 2));
        fs.writeFileSync(hellPath, [
            'mudlib directory : ./',
            'include directories : /include',
            'simulated efun file : /adm/single/simul_efun'
        ].join('\n'));

        await service.loadForWorkspace(workspaceRoot);

        await expect(service.getIncludeDirectoriesForWorkspace(workspaceRoot))
            .resolves.toEqual([path.join(workspaceRoot, 'include')]);
        await expect(service.getSimulatedEfunFileForWorkspace(workspaceRoot))
            .resolves.toBe(path.join(workspaceRoot, 'adm', 'single', 'simul_efun.c'));
    });

    test('resolves mudlibDirectory relative to configHellPath instead of workspace root', async () => {
        const workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lpc-project-config-confighell-base-'));
        const configDir = path.join(workspaceRoot, 'config');
        const configPath = path.join(workspaceRoot, 'lpc-support.json');
        const hellPath = path.join(configDir, 'config.dev');
        const service = new LpcProjectConfigService();

        fs.mkdirSync(configDir, { recursive: true });
        fs.mkdirSync(path.join(workspaceRoot, 'include'), { recursive: true });
        fs.mkdirSync(path.join(workspaceRoot, 'adm', 'single'), { recursive: true });
        fs.writeFileSync(path.join(workspaceRoot, 'adm', 'single', 'simul_efun.c'), 'int sim_helper() { return 1; }');
        fs.writeFileSync(configPath, JSON.stringify({
            version: 1,
            configHellPath: path.join('config', 'config.dev')
        }, null, 2));
        fs.writeFileSync(hellPath, [
            'mudlib directory : ../',
            'include directories : /include',
            'simulated efun file : /adm/single/simul_efun'
        ].join('\n'));

        await service.loadForWorkspace(workspaceRoot);

        await expect(service.getMudlibRootForWorkspace(workspaceRoot))
            .resolves.toBe(workspaceRoot);
        await expect(service.getIncludeDirectoriesForWorkspace(workspaceRoot))
            .resolves.toEqual([path.join(workspaceRoot, 'include')]);
        await expect(service.getSimulatedEfunFileForWorkspace(workspaceRoot))
            .resolves.toBe(path.join(workspaceRoot, 'adm', 'single', 'simul_efun.c'));
    });

    test('does not trust stale persisted resolved fields when config.hell is missing', async () => {
        const workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lpc-project-config-missing-'));
        const configPath = path.join(workspaceRoot, 'lpc-support.json');
        const service = new LpcProjectConfigService();

        fs.writeFileSync(configPath, JSON.stringify({
            version: 1,
            configHellPath: 'config.hell',
            resolved: {
                includeDirectories: ['/include']
            },
            lastSyncedAt: '2026-03-22T00:00:00.000Z'
        }, null, 2));

        const result = await service.loadForWorkspace(workspaceRoot);

        expect(result?.resolved).toBeUndefined();
        expect(result?.lastSyncedAt).toBeUndefined();
    });

    test('normalizes invalid MCP declarations instead of retaining unsafe values', async () => {
        const workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lpc-project-config-mcp-invalid-'));
        const configPath = path.join(workspaceRoot, 'lpc-support.json');
        const service = new LpcProjectConfigService();

        fs.writeFileSync(configPath, JSON.stringify({
            version: 1,
            configHellPath: 'config.hell',
            mcp: {
                server: 'other-server',
                transport: 'tcp',
                runtime: { debug: 'enabled' }
            }
        }, null, 2));

        const result = await service.loadForWorkspace(workspaceRoot);
        const written = JSON.parse(fs.readFileSync(configPath, 'utf8'));

        expect(result?.mcp).toBeUndefined();
        expect(written.mcp).toBeUndefined();
    });

    test('normalizes stale generated fields once while syncing config.hell facts into memory', async () => {
        const workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lpc-project-config-stable-'));
        const configPath = path.join(workspaceRoot, 'lpc-support.json');
        const hellPath = path.join(workspaceRoot, 'config.hell');
        const service = new LpcProjectConfigService();

        fs.writeFileSync(configPath, JSON.stringify({
            version: 1,
            configHellPath: 'config.hell',
            resolved: {
                includeDirectories: ['/include'],
                simulatedEfunFile: '/adm/single/simul_efun'
            },
            lastSyncedAt: '2026-03-23T00:00:00.000Z'
        }, null, 2));
        fs.writeFileSync(hellPath, [
            'include directories : /include',
            'simulated efun file : /adm/single/simul_efun'
        ].join('\n'));

        const writeSpy = jest.spyOn(service, 'writeConfigFile');

        const result = await service.loadForWorkspace(workspaceRoot);

        expect(writeSpy).toHaveBeenCalledTimes(1);
        expect(result?.resolved?.includeDirectories).toEqual(['/include']);
        expect(result?.resolved?.simulatedEfunFile).toBe('/adm/single/simul_efun');
        expect(result?.lastSyncedAt).toBeDefined();

        const written = JSON.parse(fs.readFileSync(configPath, 'utf8'));
        expect(written.resolved).toBeUndefined();
        expect(written.lastSyncedAt).toBeUndefined();
    });

    test('returns undefined when project config file does not exist', async () => {
        const workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lpc-project-config-none-'));
        const service = new LpcProjectConfigService();

        await expect(service.loadForWorkspace(workspaceRoot)).resolves.toBeUndefined();
    });

    test('ensures compile config helpers create defaults without persisting generated resolved data', async () => {
        const workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lpc-project-config-compile-defaults-'));
        const configPath = path.join(workspaceRoot, 'lpc-support.json');
        const service = new LpcProjectConfigService();

        fs.writeFileSync(configPath, JSON.stringify({
            version: 1,
            configHellPath: 'config.hell',
            resolved: {
                includeDirectories: ['/include']
            }
        }, null, 2));

        const compileConfig = await service.getCompileConfigForWorkspace(workspaceRoot);
        const written = JSON.parse(fs.readFileSync(configPath, 'utf8'));

        expect(compileConfig?.remote?.servers).toEqual([]);
        expect(written.resolved).toBeUndefined();
        expect(written.compile.remote.servers).toEqual([]);
    });

    test('resolves workspace-relative compile paths', () => {
        const workspaceRoot = path.join('D:', 'code', 'lpc-support');
        const service = new LpcProjectConfigService();

        expect(service.resolveWorkspacePath(workspaceRoot, 'tools/lpccp.exe'))
            .toBe(path.resolve(workspaceRoot, 'tools/lpccp.exe'));
        expect(service.toWorkspaceRelativePath(workspaceRoot, path.resolve(workspaceRoot, 'etc', 'config.test')))
            .toBe(path.join('etc', 'config.test'));
    });

    test('rejects direct resolved-field updates because config.hell is the project fact source', async () => {
        const workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lpc-project-config-resolved-update-'));
        const configPath = path.join(workspaceRoot, 'lpc-support.json');
        const service = new LpcProjectConfigService();

        fs.writeFileSync(configPath, JSON.stringify({
            version: 1,
            configHellPath: 'config.hell',
            compile: {
                mode: 'remote',
                remote: {
                    activeServer: 'Alpha',
                    servers: [{ name: 'Alpha', url: 'http://127.0.0.1:8080' }]
                }
            }
        }, null, 2));

        await expect(service.updateResolvedConfigForWorkspace(workspaceRoot, (resolved) => ({
            ...resolved,
            includeDirectories: ['/include'],
            simulatedEfunFile: '/adm/single/simul_efun.c'
        }))).rejects.toThrow('config.hell');

        const written = JSON.parse(fs.readFileSync(configPath, 'utf8'));
        expect(written.compile.remote.activeServer).toBe('Alpha');
        expect(written.resolved).toBeUndefined();
    });
});
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, jest, test } from '@jest/globals';
