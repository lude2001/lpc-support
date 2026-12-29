import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, test } from '@jest/globals';
import { getStableMcpRuntimeCommand, syncStableMcpRuntime } from '../stableMcpRuntime';

describe('stable MCP runtime', () => {
    let root: string;

    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'lpc-stable-mcp-'));
    });

    afterEach(() => {
        fs.rmSync(root, { recursive: true, force: true });
    });

    test('uses a host-independent user data location', () => {
        expect(getStableMcpRuntimeCommand({
            platform: 'win32',
            env: { LOCALAPPDATA: 'C:/Users/test/AppData/Local' },
            homeDir: 'C:/Users/test'
        })).toBe(path.join('C:/Users/test/AppData/Local', 'LpcSupport', 'mcp-runtime', 'lpc-language-server.exe'));
        expect(getStableMcpRuntimeCommand({
            platform: 'linux',
            env: { XDG_DATA_HOME: '/home/test/.local/share' },
            homeDir: '/home/test'
        })).toBe(path.join('/home/test/.local/share', 'lpc-support', 'mcp-runtime', 'lpc-language-server'));
    });

    test('refreshes the stable sidecar atomically while keeping the stable path', async () => {
        const source = path.join(root, 'installed', 'lpc-language-server.exe');
        fs.mkdirSync(path.dirname(source), { recursive: true });
        fs.writeFileSync(source, 'version-0.64.4');

        const stable = await syncStableMcpRuntime(source, {
            platform: 'win32',
            dataRoot: path.join(root, 'stable')
        });

        expect(stable).toBe(path.join(root, 'stable', 'lpc-language-server.exe'));
        expect(fs.readFileSync(stable, 'utf8')).toBe('version-0.64.4');

        fs.writeFileSync(source, 'version-next');
        await syncStableMcpRuntime(source, { platform: 'win32', dataRoot: path.join(root, 'stable') });
        expect(fs.readFileSync(stable, 'utf8')).toBe('version-next');

        // Re-syncing identical contents is a no-op and preserves the file.
        const mtimeBefore = fs.statSync(stable).mtimeMs;
        await syncStableMcpRuntime(source, { platform: 'win32', dataRoot: path.join(root, 'stable') });
        expect(fs.statSync(stable).mtimeMs).toBe(mtimeBefore);
    });
});
