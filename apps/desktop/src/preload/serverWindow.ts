/**
 * The page of the person's own server (main's electron/serverMode.ts). It is a web page like any other: all it gets of
 * this computer is bringing its own window forward, for a clicked notification. No Node, no other API.
 */
import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('botoloDesktop', { show: (): void => { ipcRenderer.send('appubot:serverWindowShow'); } });
