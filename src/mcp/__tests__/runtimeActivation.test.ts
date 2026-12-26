import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, test } from '@jest/globals';
import {
    activateLocalRuntimeTools,
    disableLocalRuntimeTools,
    getRuntimeActivationPath
} from '../runtimeActivation';

describe('local runtime activation', () => {
    let root: string;
    let storage: string;
    let sourcePolicy: string;

    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'lpc-runtime-root-'));
        storage = fs.mkdtempSync(path.join(os.tmpdir(), 'lpc-runtime-storage-'));
        sourcePolicy = path.join(storage, 'legacy-policy.json');
        fs.writeFileSync(sourcePolicy, JSON.stringify({
            instances: {
                dev: {
                    project: root,
                    lpccp: 'C:/tools/lpccp.exe',
                    config: path.join(root, 'config.hell'),
                    driver: 'C:/tools/driver.exe',
                    pid: 42,
                    started: '100',
                    directories: ['checks'],
                    allow: ['compile', 'test', 'reload'],
                    debug: { port: 4711 }
                },
                other: {
                    project: path.join(root, 'other'),
                    allow: ['compile', 'test']
                }
            }
        }));
    });

    afterEach(() => {
        fs.rmSync(root, { recursive: true, force: true });
        fs.rmSync(storage, { recursive: true, force: true });
    });

    test('activates compile and test while excluding reload and debug', async () => {
        const result = await activateLocalRuntimeTools(storage, root, sourcePolicy, {
            useSystemCommand: true
        });
        const policy = JSON.parse(fs.readFileSync(result.policyPath, 'utf8'));

        expect(result.instanceNames).toEqual(['dev']);
        expect(result.actions).toEqual(['compile', 'test']);
        expect(result.commandMode).toBe('system');
        expect(policy.version).toBeUndefined();
        expect(policy.instances.dev.allow).toEqual(['compile', 'test']);
        expect(policy.instances.dev.debug).toBeUndefined();
    });

    test('disable removes the user-local activation policy', async () => {
        await activateLocalRuntimeTools(storage, root, sourcePolicy, {
            useSystemCommand: true
        });
        const target = getRuntimeActivationPath(storage, root);

        await disableLocalRuntimeTools(storage, root);

        expect(fs.existsSync(target)).toBe(false);
    });

    test('explicit lpccp mode must match the project configuration', async () => {
        const result = await activateLocalRuntimeTools(storage, root, sourcePolicy, {
            useSystemCommand: false,
            configuredLpccpPath: 'C:/tools/lpccp.exe'
        });
        expect(result.commandMode).toBe('explicit');

        await expect(activateLocalRuntimeTools(storage, root, sourcePolicy, {
            useSystemCommand: false,
            configuredLpccpPath: 'C:/other/lpccp.exe'
        })).rejects.toThrow('no compile/test grant');
    });

    test('rejects a policy without compile or test for the current project', async () => {
        fs.writeFileSync(sourcePolicy, JSON.stringify({
            instances: { dev: { project: root, allow: ['reload'] } }
        }));

        await expect(activateLocalRuntimeTools(storage, root, sourcePolicy, {
            useSystemCommand: true
        }))
            .rejects.toThrow('no compile/test grant');
    });
});
