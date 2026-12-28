/**
 * The web page's login from the server's own shell (`appubot-server`, deploy/selfhost), run as the service's user with
 * its environment: `setup-token` (a one-time token for the first setup), `reset-login`, `status` (JSON). Works whether
 * the server runs or not.
 */
import { createSetupToken, isSetUp, resetLogin } from './door/loginStore';
import { serverConfig } from './paths';

function main(command: string | undefined): void {
  const { configDir, publicUrl } = serverConfig(process.env, __dirname);
  const say = ({ token, expiresAt }: { token: string; expiresAt: number }) => {
    console.log(`Open this link in your browser to choose a password:\n\n  ${publicUrl}/setup#${token}\n\nIt works once, for ${Math.round((expiresAt - Date.now()) / 60_000)} minutes.`);
  };
  switch (command) {
    case 'setup-token': say(createSetupToken(configDir)); return;
    case 'reset-login':
      say(resetLogin(configDir));
      console.log('The old password and authenticator no longer work, and every browser is signed out.');
      return;
    case 'status': console.log(JSON.stringify({ setUp: isSetUp(configDir), publicUrl })); return;
    default: throw new Error('Usage: admin.js setup-token | reset-login | status');
  }
}

try {
  process.umask(0o077);
  main(process.argv[2]);
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
}
