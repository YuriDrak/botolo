import type { Plugin } from 'vite';

export declare const NAME: string;
export declare const BOT: string;
export declare function brand(s: string): string;
export declare function brandPage(html: string): string;
export declare function brandPlugin(o?: { page?: boolean }): Plugin;
