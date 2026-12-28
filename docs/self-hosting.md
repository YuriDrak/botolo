# Host AppuBot yourself

Run AppuBot on a Debian machine that has only a shell, and use it from a web page on your own domain. Bots there can run commands, work with files and use a browser.

> **New, and not fully tested yet.** Not verified so far: the installer on a clean Debian 12 or 13 machine, Caddy with a real domain, arm64, and signing in to an AppuBot account for the phone app. Those parts say "not verified" below.

## What you need

- Debian 12 or 13, amd64 or arm64, with systemd and a user who can use `sudo` (or root).
- About 4 GB of memory, or memory and swap together: building the web page took 3 GB in our test. Running needs less.
- 10 GB of free disk is comfortable. One built version takes over 1 GB, and two are kept.
- A domain or subdomain that points to the machine, with ports **80 and 443** reachable from the internet. No domain? See [Without a public address](#without-a-public-address).
- An authenticator app on your phone (Aegis, 2FAS, Google Authenticator, 1Password or another).
- An account with an AI agent AppuBot supports.

Debian's own Node is too old (AppuBot needs 22.12 or later). The installer gets a suitable one from nodejs.org, checks it and keeps it in `/opt/appubot`, apart from the system's. To provide Node yourself, use `--no-node-download`.

## Install

Put the source where only root can change it. Root installs from there, so your bots must not be able to edit it.

```bash
sudo apt install git
sudo git clone <address of this repository> /usr/local/src/appubot
cd /usr/local/src/appubot
./deploy/selfhost/install.sh --dry-run --domain bot.your-domain.com   # only shows what it would do
./deploy/selfhost/install.sh --domain bot.your-domain.com
```

It shows its plan and asks once before it uses `sudo`. You can run it again at any time. `--help` lists the options.

| Where | What |
| --- | --- |
| `/opt/appubot` | The program. Root's; bots can read it, not change it |
| `/var/lib/appubot` | Your bots, chats, files and sign-ins |
| `/etc/appubot/appubot.env` | Settings. Lines you add are kept |
| `/etc/appubot/private` | The key that seals saved secrets, and the web login. The service's user only |
| `/var/backups/appubot` | Backups |

AppuBot runs as a new user, `appubot`, without a password or `sudo`. `--user NAME` uses an existing user instead: bots can then do everything that user can, so avoid a user with `sudo` or your own SSH keys.

### Your own web server instead of Caddy

Install with `--no-caddy` and forward the domain to `127.0.0.1:7891`. For nginx (an example, not verified), with your own certificate:

```nginx
server {
    listen 443 ssl;
    server_name bot.your-domain.com;
    ssl_certificate     /etc/letsencrypt/live/bot.your-domain.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/bot.your-domain.com/privkey.pem;

    client_max_body_size 520m;      # AppuBot takes files up to 512 MB
    proxy_request_buffering off;

    location / {
        proxy_pass http://127.0.0.1:7891;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header X-Forwarded-For $remote_addr;   # not $proxy_add_x_forwarded_for
        proxy_read_timeout 1h;
    }
}
```

Never forward to port 7890. That is AppuBot's inner server, which trusts everything on this machine.

## First setup

1. The installer ends with a one-time link. It works for 30 minutes; for a new one, run `sudo appubot-server setup`. Keep it to yourself: whoever opens it first chooses the login.
2. Open the link in your browser.
3. Scan the code with your authenticator app, choose a password of at least 12 characters, and type the code the app shows.

From then on you sign in with the password and a code. Keep a backup of the authenticator, or see [Lost authenticator](#lost-password-or-authenticator).

**Sign in to an AI agent.** Pick your agent on the web page. It gives you a link to open and, for most agents, a code to paste back. This happens in your own browser; the server needs no screen.

## Your phone

**In the phone's browser:** open your domain and sign in. No AppuBot account needed.

**In the official app** (not verified): it reaches your server through AppuBot Connect, end-to-end encrypted, and needs a free AppuBot account.

1. On the web page, sign in to your AppuBot account. The sign-in ends on a link that starts with `appubot://`, which a server can't open: copy it and paste it into the box on the web page.
2. Go to Settings › Devices and scan the QR code with the app.

This depends on appu.bot showing a link you can copy. If it doesn't, use the phone's browser.

## Without a public address

Install with `--no-domain`. Nothing is public, and you reach AppuBot through SSH. On your own computer:

```bash
ssh -N -L 7891:127.0.0.1:7891 you@your-server
```

Leave it running and open `http://localhost:7891`. Use the same port number on both sides, or AppuBot refuses the visit. Some browsers (Safari) may refuse the sign-in over `http://localhost`; Chrome and Firefox are the safer choice.

**Is your connection behind CGNAT?** Many home and mobile providers share one public address between customers, and then nobody can reach your ports 80 and 443. Compare the address your router shows as its internet address with the one a "what is my IP" site shows. If they differ, ask your provider for a public address or use the SSH tunnel over a network that reaches the machine.

## Looking after it

```text
sudo appubot-server status              is it running, and how is it set up
sudo appubot-server logs -f             follow the log
sudo appubot-server restart             also: start, stop
sudo appubot-server shell               a shell as the service's user
```

### Update

```bash
sudo appubot-server update
```

This gets the newest source with `git pull`, builds it next to the version in use, stops AppuBot, makes a backup and switches over. If the new version doesn't answer within 90 seconds, the old one comes back. There are no automatic updates. Debian's own updates keep Chromium current, so install those too.

### Back up

```bash
sudo appubot-server backup              # or --to /mnt/other-disk
```

AppuBot stops for a moment and you get two files: `appubot-data-…` and `appubot-config-…`. The config file holds the key that opens the secrets in the data file. **Keep them in different places.** You need both to restore, and whoever has both has your sign-ins: files that agents keep in their home are in the data file, not sealed by that key.

Copy them to another machine: a backup on the same disk doesn't survive that disk. Updates also make a backup and keep the newest three. With `--user`, that user's home is not in the backup.

### Restore

On a new machine, install first, with the same `--user` if you used one. Then:

```bash
sudo appubot-server stop
sudo mv /var/lib/appubot /var/lib/appubot.old
sudo mv /etc/appubot /etc/appubot.old
sudo tar -xzpf appubot-data-….tar.gz -C /
sudo tar -xzpf appubot-config-….tar.gz -C /
sudo appubot-server start
```

When everything is there, delete the two `.old` folders. If the domain is different now, run the installer again with `--domain`.

### Lost password or authenticator

```bash
sudo appubot-server reset-login
```

It removes the old login, signs out every browser and prints a new setup link. Bots and chats stay. There is no other way in, so keep your SSH access to the machine.

### Uninstall

```bash
sudo appubot-server uninstall                  # keeps your data, settings and backups
sudo appubot-server uninstall --delete-data    # deletes data and settings too; it asks first
```

## Security

- **This login guards a machine where bots run commands.** Whoever gets in controls the service's user. Use a long password that you use nowhere else.
- **Use a machine or virtual machine with nothing else important on it.** Bots can reach whatever its network can reach, such as your router or a NAS.
- **Bots run as the same user as AppuBot**, so a bot could read AppuBot's files, the key included. Sealing the secrets protects a copied data backup; it doesn't protect against a bot.
- Bots can't become root: `sudo` doesn't work inside the service, and the program and system folders are read-only to it. A flaw in Linux itself could still break that.
- Only ports 80 and 443 should be open to the internet (and SSH, if you need it). Never open 7890 or 7891.
- Keep Debian up to date, and use SSH keys instead of passwords.

## Not supported

- A virtual desktop, clicking through graphical apps, and teach mode.
- Voice on the server.
- Docker, other distributions, and machines without systemd.
- Several people with logins of their own: there is one login.
- Automatic updates.

## Sharing your build

The code is under the Apache License 2.0, but the AppuBot name, logo and robot face are not. Running it for yourself is what this guide is for. To give a build to others or offer it as a service, use your own name, icon and app ID: see [TRADEMARKS.md](../TRADEMARKS.md).

## When something is wrong

| What you see | What to try |
| --- | --- |
| The page doesn't open | `sudo appubot-server status`. If the web page answers on this machine, check DNS, the firewall and `journalctl -u caddy` |
| No certificate | DNS must point here and port 80 must be reachable. Then `sudo systemctl restart caddy` |
| "Unknown host" | You opened another address than the one you installed with. Run the installer again with the right `--domain` |
| The build stops with "heap out of memory" or "Killed" | Not enough memory. Add swap, then run the installer again |
| "port 7890 is in use" | Put `APPUBOT_PORT=` and `APPUBOT_DOOR_PORT=` with free ports in `/etc/appubot/appubot.env`, then run the installer again |
| The setup link doesn't work | It lasts 30 minutes and works once: `sudo appubot-server setup` |
