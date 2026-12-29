import type { Plugin } from 'vite';

export declare const APP_ID: string;
export declare const ISSUES: string;
export declare function desktopBrand(target: 'main' | 'preload' | 'renderer'): Plugin[];
export declare function brandedBridge(outDir: string): Plugin;
export declare function brandedStart(): Plugin;
export declare function brandedNotices(outDir: string): Plugin;
