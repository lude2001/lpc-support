import test from 'node:test';
import assert from 'node:assert/strict';
import { expectedFiles, verifySource } from '../check-release.mjs';

test('release requires six distinct platform packages for exactly one version', () => {
    const files = ['win32','linux','darwin'].flatMap(os => ['x64','arm64'].map(arch =>
        'lpc-support-'+os+'-'+arch+'-0.64.0.vsix'));
    assert.equal(expectedFiles(files, '0.64.0').length, 6);
    assert.equal(expectedFiles([files[0]], '0.64.0', 'win32-x64')[0].platform, 'win32-x64');
    for (const bad of [files.slice(1), [...files,files[0]], [...files.slice(1),'lpc-support-win32-x64-0.60.0.vsix']]) {
        assert.throws(()=>expectedFiles(bad,'0.64.0'));
    }
    assert.throws(()=>expectedFiles([files[0]],'0.64.0','linux-x64'));
});

test('package identity, both lock versions and most recent changelog must agree', () => {
    const pkg = {name:'lpc-support',publisher:'ludexiang',version:'0.64.0'};
    const lock = {version:pkg.version,packages:{'':{version:pkg.version}}};
    const changes = '## [Unreleased]\n\n## [0.64.0]\n## [0.60.0]';
    verifySource(pkg,lock,changes);
    assert.throws(()=>verifySource({...pkg,publisher:'other'},lock,changes));
    assert.throws(()=>verifySource(pkg,{...lock,version:'0.60.0'},changes));
    assert.throws(()=>verifySource(pkg,{...lock,packages:{'':{version:'0.60.0'}}},changes));
    assert.throws(()=>verifySource(pkg,lock,'## [0.60.0]'));
});
