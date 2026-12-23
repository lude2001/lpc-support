import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, jest, test } from '@jest/globals';
import * as fs from 'fs';
import * as path from 'path';

const packageJsonPath = path.resolve(__dirname, '../../../package.json');
const readmePath = path.resolve(__dirname, '../../../README.md');
const languageModulePath = path.resolve(__dirname, '../../modules/languageModule.ts');

describe('single-path LSP cutover', () => {
    test('classic host language module is no longer kept as an empty cutover shell', () => {
        expect(fs.existsSync(languageModulePath)).toBe(false);
    });

    test('package.json does not expose public lspMode configuration', () => {
        const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
        const properties = packageJson.contributes?.configuration?.properties ?? {};
        const commands = packageJson.contributes?.commands ?? [];

        expect(Object.prototype.hasOwnProperty.call(properties, 'lpc.experimental.lspMode')).toBe(false);
        expect(Object.prototype.hasOwnProperty.call(properties, 'lpc.includePath')).toBe(false);
        expect(Object.prototype.hasOwnProperty.call(properties, 'lpc.simulatedEfunsPath')).toBe(false);
        expect(commands.some((command: { command: string }) => command.command === 'lpc.migrateProjectConfig')).toBe(false);
    });

    test.each([
        ['README.md', 'package.nls.json'],
        ['README.zh-CN.md', 'package.nls.zh-cn.json']
    ])('%s uses the VS Code display name', (file, locale) => {
        const root = path.dirname(readmePath);
        const name = JSON.parse(fs.readFileSync(path.join(root, locale), 'utf8'))['extension.displayName'];
        const readme = fs.readFileSync(path.join(root, file), 'utf8');
        expect(readme).toContain(`<h1 align="center">${name}</h1>`);
    });

    test('the default README is English and links to the packaged Chinese translation', () => {
        const readme = fs.readFileSync(readmePath, 'utf8');
        expect(readme).toContain('LPC[FluffOS] is a VS Code extension');
        expect(readme).toContain('## Language Feature Boundaries');
        expect(readme).toContain('/main/README.zh-CN.md">简体中文</a>');
        expect(readme).not.toContain('lpc.experimental.lspMode');
        expect(readme).not.toContain('Experimental LSP Runtime');
        expect(JSON.parse(fs.readFileSync(packageJsonPath, 'utf8')).files)
            .toEqual(expect.arrayContaining(['README.md', 'README.zh-CN.md']));
    });

    test('Chinese README links back to English and keeps runtime mode details out of public release documentation', () => {
        const readme = fs.readFileSync(path.join(path.dirname(readmePath), 'README.zh-CN.md'), 'utf8');
        expect(readme).toContain('/main/README.md">English</a>');

        expect(readme).toContain('LPC[FluffOS] 是面向 VS Code 的 LPC / FluffOS 语言扩展');
        expect(readme).toContain('## 语言能力边界');
        expect(readme).toContain('补全与跳转的数据来源');
        expect(readme).toContain('函数文档面板');
        expect(readme).not.toContain('单一路径 LSP');
        expect(readme).not.toContain('主语言能力链、诊断与格式化都通过这条路径提供');
        expect(readme).not.toContain('少量宿主侧 affordances 保留在 VS Code 扩展宿主中');
        expect(readme).not.toContain('语言能力、诊断与格式化都通过这条路径提供');
        expect(readme).not.toContain('lpc.experimental.lspMode');
        expect(readme).not.toContain('Experimental LSP Runtime');
    });
});
