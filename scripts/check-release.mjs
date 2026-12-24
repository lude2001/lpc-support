// Read-only preflight. No upload, installation or execution of downloaded code.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkVsixLocalization } from './localization/check-vsix-localization.mjs';

const root = path.resolve(import.meta.dirname, '..');
const platforms = ['win32-x64','win32-arm64','linux-x64','linux-arm64','darwin-x64','darwin-arm64'];
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const json = async file => JSON.parse(await readFile(path.join(root, file), 'utf8'));

export function verifySource(pkg, lock, changes) {
    assert.equal(pkg.name, 'lpc-support');
    assert.equal(pkg.publisher, 'ludexiang');
    assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
    assert.equal(lock.version, pkg.version);
    assert.equal(lock.packages[''].version, pkg.version);
    const latest = /^## \[(\d+\.\d+\.\d+)\]/m.exec(changes);
    assert.equal(latest?.[1], pkg.version, 'Missing or stale changelog');
}

export function expectedFiles(files, version, target) {
    if (target) assert.ok(platforms.includes(target), 'Unsupported target');
    const selected = target ? [target] : platforms;
    const packages = selected.map(platform => ({
        platform, filename:'lpc-support-'+platform+'-'+version+'.vsix'
    }));
    const actual = files.filter(file => file.toLowerCase().endsWith('.vsix')).sort();
    assert.deepEqual(actual, packages.map(p => p.filename).sort(), 'Missing or unexpected VSIX files');
    return packages;
}

export async function verify(directory, target) {
    const pkg = await json('package.json');
    verifySource(pkg, await json('package-lock.json'), await readFile(path.join(root,'CHANGELOG.md'),'utf8'));
    const results = [];
    for (const {platform,filename} of expectedFiles(await readdir(directory), pkg.version, target)) {
        const archive = path.join(directory,filename);
        const info = await checkVsixLocalization(archive,{target:platform});
        for (const key of ['name','publisher','version']) assert.equal(info[key],pkg[key],key);
        // CI runs smoke tests against dist. Require byte identity with this archive first.
        if (target) {
            assert.equal(hash(await readFile(path.join(root,'dist','bin',info.native.executable))),
                info.native.sha256, 'Smoke binary differs from packaged sidecar');
        }
        results.push({filename,sha256:hash(await readFile(archive)),sidecar:info.native.sha256});
    }
    return { version:pkg.version, packages:results };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const args = process.argv.slice(2);
    if (args.length === 2 && args[0] === '--target') console.log(JSON.stringify(await verify(root,args[1])));
    else if (args.length === 1 && !args[0].startsWith('-')) console.log(JSON.stringify(await verify(args[0])));
    else throw Error('Specify a flat six-package directory or --target <platform> for a CI build');
}
