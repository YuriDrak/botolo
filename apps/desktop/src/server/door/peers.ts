/**
 * Who may connect to the web door. This computer always may. A reverse proxy elsewhere (in a container, on another
 * machine) needs the door on a second address, and then only the addresses named here get an answer on it: the door
 * speaks plain HTTP and believes what a proxy says about its visitors, so nobody else may play the proxy.
 */
import { BlockList, isIP } from 'node:net';
import { isLoopbackAddress, plainIp } from '@appubot/protocol';

export interface Peers {
  /** the second address to listen on; absent: this computer alone */
  host?: string;
  /** a proxy this server is told to believe, this computer included */
  known(ip: string): boolean;
}

/** An address that covers all of this computer's, loopback too. */
export const isWildcard = (host: string): boolean => host === '0.0.0.0' || host === '::';

/** `host`: an address of this computer. `proxies`: addresses and ranges (`172.18.0.0/16`), with commas or spaces between. */
export function doorPeers(host = '', proxies = ''): Peers {
  const at = plainIp(host);
  if (at && !isIP(at)) throw new Error(`APPUBOT_DOOR_HOST must be an IP address of this machine, not "${host}"`);
  const list = new BlockList();
  let some = false;
  for (const part of proxies.split(/[\s,]+/).filter(Boolean)) {
    const [, raw = '', bits] = /^([^/]+)(?:\/(\d{1,3}))?$/.exec(part) ?? [];
    const ip = plainIp(raw);
    const v = isIP(ip);
    const max = v === 4 ? 32 : 128;
    const n = bits === undefined ? max : Number(bits);
    // a range this wide is a slip or "anyone", and anyone could then claim to be any visitor
    if (!v || n > max || n < (v === 4 ? 8 : 16)) throw new Error(`APPUBOT_DOOR_PROXIES must hold IP addresses or ranges like 172.18.0.0/16, not "${part}"`);
    list.addSubnet(ip, n, v === 4 ? 'ipv4' : 'ipv6');
    some = true;
  }
  const own = !at || isLoopbackAddress(at);
  if (!own && !some) throw new Error('APPUBOT_DOOR_HOST needs APPUBOT_DOOR_PROXIES too: the address of your reverse proxy');
  return {
    ...(own ? {} : { host: at }),
    known: (raw) => {
      const ip = plainIp(raw);
      const v = isIP(ip);
      return isLoopbackAddress(ip) || (v !== 0 && list.check(ip, v === 4 ? 'ipv4' : 'ipv6'));
    },
  };
}
