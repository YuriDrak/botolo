// The start of the page of the person's own server (vite.selfhost.config.ts): its stand-in for the preload bridge goes in
// before anything reads it, then the same window as the desktop app's.
import './idle';
import { createSelfhostNative } from './selfhostNative';
import { registerSelfhostSw } from './selfhostPush';

window.appubot = createSelfhostNative(import.meta.env.VITE_APPUBOT_VERSION ?? '0.0.0');
void registerSelfhostSw();
void import('../main');
