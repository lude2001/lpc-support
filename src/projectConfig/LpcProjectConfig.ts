export interface LpcResolvedConfig {
    name?: string;
    mudlibDirectory?: string;
    binaryDirectory?: string;
    includeDirectories?: string[];
    simulatedEfunFile?: string;
    masterFile?: string;
    globalIncludeFile?: string;
}

export type InstanceResolutionFunctionMap = Record<string, string[]>;
export type PreprocessorDefineList = string[];

export interface LpcCompileLocalConfig {
    useSystemCommand?: boolean;
    lpccpPath?: string;
    driverConfigPath?: string;
    compileMode?: 'reload-loaded' | 'compile-only' | 'fresh-required';
}

export interface LpcCompileRemoteServer {
    name: string;
    url: string;
    description?: string;
}

export interface LpcCompileRemoteConfig {
    activeServer?: string;
    servers?: LpcCompileRemoteServer[];
}

export interface LpcCompileConfig {
    mode?: 'local' | 'remote';
    local?: LpcCompileLocalConfig;
    remote?: LpcCompileRemoteConfig;
}

export interface LpcMcpRuntimeConfig {
    compile?: 'opt-in';
    test?: 'opt-in';
    reload?: 'explicit';
    debug?: 'explicit';
}

export interface LpcMcpDebugConfig {
    heartbeat: string;
    port?: number;
    pauseSeconds?: number;
}

export interface LpcMcpProjectConfig {
    server: 'lpc';
    transport: 'stdio';
    static?: boolean;
    runtime?: LpcMcpRuntimeConfig;
    debug?: LpcMcpDebugConfig;
}

export function createDefaultLpcMcpProjectConfig(): LpcMcpProjectConfig {
    return {
        server: 'lpc',
        transport: 'stdio',
        static: true,
        runtime: {
            compile: 'opt-in',
            test: 'opt-in',
            reload: 'explicit',
            debug: 'explicit'
        }
    };
}

export function normalizeLpcMcpProjectConfig(value: unknown): LpcMcpProjectConfig | undefined {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return undefined;
    }

    const source = value as Record<string, unknown>;
    if (source.server !== 'lpc' || source.transport !== 'stdio') {
        return undefined;
    }

    const mcp: LpcMcpProjectConfig = {
        server: 'lpc',
        transport: 'stdio'
    };
    if (typeof source.static === 'boolean') {
        mcp.static = source.static;
    }

    if (source.runtime && typeof source.runtime === 'object' && !Array.isArray(source.runtime)) {
        const sourceRuntime = source.runtime as Record<string, unknown>;
        const runtime: LpcMcpRuntimeConfig = {};
        if (sourceRuntime.compile === 'opt-in') {
            runtime.compile = 'opt-in';
        }
        if (sourceRuntime.test === 'opt-in') {
            runtime.test = 'opt-in';
        }
        if (sourceRuntime.reload === 'explicit') {
            runtime.reload = 'explicit';
        }
        if (sourceRuntime.debug === 'explicit') {
            runtime.debug = 'explicit';
        }
        if (Object.keys(runtime).length > 0) {
            mcp.runtime = runtime;
        }
    }

    if (source.debug && typeof source.debug === 'object' && !Array.isArray(source.debug)) {
        const sourceDebug = source.debug as Record<string, unknown>;
        if (typeof sourceDebug.heartbeat === 'string' && sourceDebug.heartbeat.trim()) {
            const debug: LpcMcpDebugConfig = { heartbeat: sourceDebug.heartbeat };
            if (typeof sourceDebug.port === 'number' && Number.isInteger(sourceDebug.port)) {
                debug.port = sourceDebug.port;
            }
            if (typeof sourceDebug.pauseSeconds === 'number' && Number.isInteger(sourceDebug.pauseSeconds)) {
                debug.pauseSeconds = sourceDebug.pauseSeconds;
            }
            mcp.debug = debug;
        }
    }

    return mcp;
}

export interface LpcProjectConfig {
    version: 1;
    configHellPath: string;
    preprocessorDefines?: PreprocessorDefineList;
    instanceResolutionFunctions?: InstanceResolutionFunctionMap;
    compile?: LpcCompileConfig;
    mcp?: LpcMcpProjectConfig;
    resolved?: LpcResolvedConfig;
    lastSyncedAt?: string;
}

export interface LanguageWorkspaceProjectConfig {
    projectConfigPath: string;
    configHellPath?: string;
    preprocessorDefines?: PreprocessorDefineList;
    instanceResolutionFunctions?: InstanceResolutionFunctionMap;
    mcp?: LpcMcpProjectConfig;
    resolvedConfig?: LpcResolvedConfig;
    lastSyncedAt?: string;
    searchEfunDefinitionInInheritanceChain?: boolean;
}
