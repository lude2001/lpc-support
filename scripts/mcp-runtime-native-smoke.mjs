import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createConnection } from 'node:net';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

const root = path.resolve(import.meta.dirname, '..');
const driver = requiredPath('LPC_DRIVER_PATH');
const lpccp = requiredPath('LPC_LPCCP_PATH');
const sidecar = requiredPath('LPC_SIDECAR_PATH');
const fluffosRoot = requiredPath('LPC_FLUFFOS_ROOT');
const temp = mkdtempSync(path.join(tmpdir(), 'lpc-runtime-native-'));
const project = path.join(temp, 'project');
const runtimeRoot = process.platform === 'win32' ? tmpdir() : '/tmp';
const runtimeDirectory = mkdtempSync(path.join(runtimeRoot, 'lpc6-'));
const config = path.join(project, 'etc', 'config.test');
const policy = path.join(temp, 'runtime-policy.json');
const target = 'single/tests/mcp_runtime_stage6.c';
const driverLog = path.join(temp, 'driver.log');
let driverProcess;
let sidecarProcess;
const driverOutput = [];

function requiredPath(name) {
    const value = process.env[name];
    assert.ok(value, `${name} is required`);
    assert.ok(existsSync(value), `${name} does not exist: ${value}`);
    return path.resolve(value);
}

function serviceId(value) {
    const normalized = value.replaceAll('\\', '/');
    const servicePath = process.platform === 'win32' ? normalized.toLowerCase() : normalized;
    let hash = 14695981039346656037n;
    for (const byte of Buffer.from(servicePath, 'utf8')) {
        hash = ((hash ^ BigInt(byte)) * 1099511628211n) & 0xffffffffffffffffn;
    }
    return hash.toString(16).padStart(16, '0');
}

function endpoint(id) {
    return path.join(runtimeDirectory, `fluffos-lpccp-${process.getuid?.() ?? 0}`, `${id}.sock`);
}

function writeFixture() {
    cpSync(path.join(fluffosRoot, 'testsuite'), project, { recursive: true });
    const source = readFileSync(config, 'utf8')
        .replace(/^mudlib directory\s*:.*$/m, `mudlib directory : ${project}`)
        .replace(/^port number\s*:.*$/m, 'port number : 0')
        .replace(/^external_port_\d+.*\r?\n?/gm, '');
    writeFileSync(config, source, 'utf8');
    writeFileSync(path.join(project, target), `string dev_test() {\n    return "{\\\"ok\\\":1,\\\"sentinel\\\":6}";\n}\n`, 'utf8');
    mkdirSync(runtimeDirectory, { recursive: true, mode: 0o700 });
    // FluffOS canonicalizes the config path before hashing it. This matters on
    // macOS where /var is commonly a symlink to /private/var.
    const id = serviceId(realpathSync.native(config));
    writeFileSync(policy, JSON.stringify({
        instances: {
            macos: {
                project,
                lpccp,
                config,
                driver,
                pid: 0,
                started: '0',
                directories: ['single'],
                allow: ['compile', 'test', 'reload'],
                timeoutMs: 30000,
            },
        },
    }), 'utf8');
    assert.ok(endpoint(id).length < 104, `compile service socket path is too long: ${endpoint(id)}`);
    return { socket: endpoint(id) };
}

async function waitForSocket(socketPath) {
    const deadline = Date.now() + 180000;
    while (Date.now() < deadline) {
        if (driverProcess.exitCode !== null) {
            throw new Error(`driver exited before compile service became ready: ${driverProcess.exitCode}`);
        }
        if (existsSync(socketPath)) {
            try {
                await new Promise((resolve, reject) => {
                    const socket = createConnection(socketPath);
                    socket.once('connect', () => { socket.destroy(); resolve(); });
                    socket.once('error', reject);
                });
                const mode = statSync(socketPath).mode & 0o777;
                assert.equal(mode & 0o077, 0, `compile service socket is not private: ${mode.toString(8)}`);
                return;
            } catch {
                // The driver may have created the socket before its service loop accepts clients.
            }
        }
        await new Promise(resolve => setTimeout(resolve, 250));
    }
    const tail = driverOutput.join('').slice(-4000).trim();
    throw new Error(`compile service socket did not become ready: ${socketPath}${tail ? `\ndriver output:\n${tail}` : ''}`);
}

function spawnDriver() {
    driverProcess = spawn(driver, [config], {
        cwd: project,
        env: { ...process.env, XDG_RUNTIME_DIR: runtimeDirectory },
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    driverProcess.stdout.on('data', chunk => driverOutput.push(String(chunk)));
    driverProcess.stderr.on('data', chunk => driverOutput.push(String(chunk)));
    driverProcess.on('close', code => {
        if (code !== 0 && !process.exitCode) {
            writeFileSync(driverLog, driverOutput.join(''), 'utf8');
        }
    });
}

function send(processHandle, message) {
    processHandle.stdin.write(`${JSON.stringify(message)}\n`);
}

async function runMcp(socketPath) {
    const environment = {
        ...process.env,
        XDG_RUNTIME_DIR: runtimeDirectory,
        LPC_MCP_AUTH_FILE: policy,
        LPC_MCP_CACHE_ROOT: path.join(temp, 'mcp-cache'),
        LPC_INDEX_CACHE_ROOT: path.join(temp, 'index-cache'),
    };
    sidecarProcess = spawn(sidecar, ['--mcp', '--project', project], {
        cwd: root,
        env: environment,
        stdio: ['pipe', 'pipe', 'pipe'],
    });
    const reader = createInterface({ input: sidecarProcess.stdout });
    const messages = [];
    const waiters = [];
    reader.on('line', line => {
        try {
            const message = JSON.parse(line);
            const waiter = waiters.shift();
            if (waiter) waiter(message);
            else messages.push(message);
        } catch (error) {
            sidecarProcess.kill('SIGTERM');
            throw error;
        }
    });
    const nextMessage = () => {
        if (messages.length > 0) return Promise.resolve(messages.shift());
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                const index = waiters.indexOf(resolveMessage);
                if (index >= 0) waiters.splice(index, 1);
                reject(new Error('timed out waiting for sidecar output'));
            }, 90000);
            function resolveMessage(message) {
                clearTimeout(timer);
                resolve(message);
            }
            waiters.push(resolveMessage);
        });
    };
    let id = 0;
    const request = async (method, params) => {
        const requestId = ++id;
        send(sidecarProcess, { jsonrpc: '2.0', method, params, id: requestId });
        while (true) {
            const message = await nextMessage();
            if (message.method === 'notifications/progress') continue;
            if (message.id === requestId) return message;
        }
    };

    const initialized = await request('initialize', {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 'macos-runtime-ci', version: '1' },
    });
    assert.equal(initialized.result?.capabilities?.tools ? 'tools' : '', 'tools');
    send(sidecarProcess, { jsonrpc: '2.0', method: 'notifications/initialized', params: {} });

    const listed = await request('tools/list', {});
    const names = listed.result?.tools?.map(tool => tool.name) ?? [];
    for (const name of ['lpc_compile', 'lpc_test', 'lpc_reload']) assert.ok(names.includes(name), name);

    const call = async name => {
        const response = await request('tools/call', {
            name,
            arguments: { instance: 'macos', file: target },
        });
        const result = response.result?.structuredContent;
        assert.ok(result, `${name} did not return structured content`);
        assert.equal(result.instance_verified, true, `${name} did not verify driver identity`);
        assert.equal(result.status, 'ok', `${name} failed: ${result.reason}`);
        return result;
    };
    const compile = await call('lpc_compile');
    const test = await call('lpc_test');
    const reload = await call('lpc_reload');
    assert.equal(compile.compile_status, 'ok');
    assert.equal(test.test_status, 'passed');
    assert.equal(reload.compile_status, 'ok');
    console.log(`macOS runtime MCP passed: tools=${names.length}, target=${target}, socket=${path.basename(socketPath)}`);
}

async function stop(processHandle) {
    if (!processHandle || processHandle.exitCode !== null) return;
    processHandle.kill('SIGTERM');
    await new Promise(resolve => {
        const timer = setTimeout(() => {
            if (processHandle.exitCode === null) processHandle.kill('SIGKILL');
            resolve();
        }, 5000);
        processHandle.once('close', () => { clearTimeout(timer); resolve(); });
    });
}

try {
    const { socket } = writeFixture();
    spawnDriver();
    await waitForSocket(socket);
    const policyDocument = JSON.parse(readFileSync(policy, 'utf8'));
    policyDocument.instances.macos.pid = driverProcess.pid;
    policyDocument.instances.macos.started = String(Math.floor(Date.now() / 1000));
    writeFileSync(policy, JSON.stringify(policyDocument), 'utf8');
    await runMcp(socket);
} finally {
    await stop(sidecarProcess);
    await stop(driverProcess);
    rmSync(runtimeDirectory, { recursive: true, force: true });
    rmSync(temp, { recursive: true, force: true });
}
