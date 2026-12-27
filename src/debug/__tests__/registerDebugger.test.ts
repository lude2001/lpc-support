import { expect, jest, test } from '@jest/globals';
import * as vscode from 'vscode';
import { launchArguments, ObjectBrowser } from '../registerDebugger';

jest.mock('vscode', () => ({
    env: { language: 'zh-cn' },
    debug: {},
    l10n: { t: (s: string) => s },
    window: { showInputBox: jest.fn(async () => '/checks') },
    EventEmitter: class { fire() {} dispose() {} }
}));

const folder = { uri: { scheme: 'file', fsPath: 'D:\\测试 project' } } as vscode.WorkspaceFolder;
const attach = { type: 'lpc', name: 'fixture', request: 'attach', instance: 'project' };

test('binds to the chosen workspace without forwarding launch credentials', () => {
    expect(launchArguments(folder, attach)).toEqual(['--dap',folder.uri.fsPath,'project','zh-cn']);
    expect(() => launchArguments(undefined, attach)).toThrow();
    for (const change of [{request:'launch'},{instance:'../dev'},{port:123},{debugServer:123},{token:'secret'}]) {
        expect(() => launchArguments(folder, {...attach,...change})).toThrow();
    }
});

test('filter resets paging and a stale response cannot populate another session', async () => {
    const browser = new ObjectBrowser();
    const result = { objects: [{name:'first'}], total: 52 };
    const customRequest = jest.fn(async () => result);
    Object.assign(vscode.debug, {activeDebugSession:{type:'lpc',customRequest}});
    await browser.getChildren();
    browser.page(1);
    await browser.getChildren();
    expect(customRequest).toHaveBeenLastCalledWith('lpc/objects',{filter:'',start:50,count:50});
    await browser.search();
    const stale = browser.getChildren();
    Object.assign(vscode.debug, {activeDebugSession:undefined});
    expect(await stale).toEqual([]);
    expect(customRequest).toHaveBeenLastCalledWith('lpc/objects',{filter:'checks',start:0,count:50});
    browser.dispose();
});
