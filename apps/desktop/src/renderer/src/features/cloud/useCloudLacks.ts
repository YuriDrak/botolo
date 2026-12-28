import { IS_SELFHOST } from '../../lib/platform';
import { useStore } from '../../lib/store';
import { cloudLacks, serverLacks, type CloudLacks, type ServerLacks } from './cloudView';
import { useCloudLink } from './cloudClient';
import { useCloud } from './cloudAccount';
import { brainComputerView, useBrainComputer, useSandbox } from '../brain/brainSandbox';

/**
 * What the computer on screen can't do because it is an AppuBot Cloud computer (its `SystemInfo.cloud`): voice, power
 * and lid, the system's permissions, teach recording, the agent cursor, Vault payment cards. Nothing, on this Mac.
 */
export function useCloudLacks(): CloudLacks {
  const cloud = cloudLacks(useStore((s) => s.system));
  const hears = useStore((s) => !!s.voice?.supported);
  const lacks = IS_SELFHOST ? selfhostLacks(hears) : cloud;
  // teach mode records on a screen
  return useNoSandbox() ? { ...lacks, teach: true } : lacks;
}

/** What the person's own server can't do on its own page: it has no screen, no lid and nobody at it. Its Vault is whole. */
export const selfhostLacks = (hears: boolean): CloudLacks => ({ voice: !hears, power: true, permissions: true, teach: true, agentCursor: true, vaultCards: false, background: true });

/** On a cloud that is its account's brain with no computer on demand to open: its status is read only where there is one. */
export function noSandbox(): boolean {
  const l = useCloudLink.getState();
  return l.computer === 'cloud' && brainComputerView(useCloud.getState().view, l.team) && !useSandbox.getState().status;
}
export function useNoSandbox(): boolean {
  const onCloud = useCloudLink((s) => s.computer === 'cloud');
  const brain = useBrainComputer(useCloudLink((s) => s.team));
  return useSandbox((s) => !s.status) && onCloud && brain;
}

/** What the computer on screen can't do because it is one of the person's own servers (`serverLacks`). Nothing elsewhere. */
export function useServerLacks(): ServerLacks {
  const cloud = useStore((s) => s.system?.cloud);
  const team = useCloudLink((s) => (s.computer === 'cloud' ? s.team : undefined));
  return serverLacks({ system: { cloud }, team });
}
