# Host Botolo yourself

Run Botolo on a Debian machine that has only a shell, and use it from a web page on your own domain. Bots there can run commands, work with files and use a browser.

> **New, with little testing so far.** Confirmed on one real Debian server (amd64): the installer with the ready-made package, a real domain with HTTPS behind Nginx Proxy Manager, pairing a phone with the official AppuBot app, and the Linux desktop app. Not confirmed yet: HTTPS through Caddy, arm64, and the desktop app on a real Windows PC.

## What you need

- Debian 12 or 13, amd64 or arm64, with systemd and a user who can use `sudo` (or root).
- 2 GB of memory for a few bots; more helps, as each bot's browser takes its own. Building from source needs about 4 GB, memory and swap together.
- 10 GB of free disk is comfortable.
- A domain or subdomain that points to the machine, with ports **80 and 443** reachable from the internet. No domain? See [Without a public address](#without-a-public-address).
- An authenticator app on your phone (Aegis, 2FAS, Google Authenticator, 1Password or another).
- Nothing else to start: OpenCode's free models need no account. For other AI agents you need an account with them.

Debian's own Node is too old (Botolo needs 22.12 or later). The installer gets a suitable one from nodejs.org, checks it and keeps it in `/opt/botolo`, apart from the system's. To provide Node yourself, use `--no-node-download`.

## Install

Download `botolo-server-…-linux-amd64.tar.gz` and its `.sha256` from the [releases](https://github.com/YuriDrak/botolo/releases), and unpack it where only root can change it. Root installs from there, so your bots must not be able to edit it.

```bash
sha256sum -c botolo-server-*.tar.gz.sha256
sudo mkdir -p /usr/local/src
sudo tar -xzf botolo-server-*.tar.gz -C /usr/local/src
cd /usr/local/src/botolo-server-2026.12.31-linux-amd64/
./deploy/selfhost/install.sh --dry-run --domain bot.your-domain.com   # only shows what it would do
./deploy/selfhost/install.sh --domain bot.your-domain.com
```

On arm64, or to build it yourself, clone this repository to `/usr/local/src/botolo` with `sudo git clone` and run the same script there.

It shows its plan and asks once before it uses `sudo`. You can run it again at any time. `--help` lists the options.

| Where | What |
| --- | --- |
| `/opt/botolo` | The program. Root's; bots can read it, not change it |
| `/var/lib/botolo` | Your bots, chats, files and sign-ins |
| `/etc/botolo/botolo.env` | Settings. Lines you add are kept |
| `/etc/botolo/private` | The key that seals saved secrets, and the web login. The service's user only |
| `/var/backups/botolo` | Backups |

Botolo runs as a new user, `botolo`, without a password or `sudo`. `--user NAME` uses an existing user instead: bots can then do everything that user can, so avoid a user with `sudo` or your own SSH keys.

### Your own web server instead of Caddy

Install with `--no-caddy` and forward the domain to `127.0.0.1:7891`. For nginx (an example, not verified), with your own certificate:

```nginx
server {
    listen 443 ssl;
    server_name bot.your-domain.com;
    ssl_certificate     /etc/letsencrypt/live/bot.your-domain.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/bot.your-domain.com/privkey.pem;

    client_max_body_size 520m;      # Botolo takes files up to 512 MB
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

#### Nginx Proxy Manager, or another proxy in Docker

Botolo answers on `127.0.0.1` only, and inside a container that is the container itself. So tell Botolo two things: an address the container can reach, and who may connect there. Everyone else is cut off.

Find both, with your container's name:

```bash
sudo docker inspect YOUR-NPM-CONTAINER -f '{{range $n, $v := .NetworkSettings.Networks}}{{$n}}: listen {{$v.Gateway}}, trust {{$v.IPAddress}}/{{$v.IPPrefixLen}}{{println}}{{end}}'
```

It prints something like `npm_default: listen 172.18.0.1, trust 172.18.0.3/16`. Install with those (or run the installer again, if Botolo is there already):

```bash
/usr/local/src/botolo-server-2026.12.31-linux-amd64/deploy/selfhost/install.sh --domain bot.your-domain.com --no-caddy --listen 172.18.0.1 --trust-proxy 172.18.0.3/16
```

The range covers that whole Docker network, because a container's address can change when it starts again. In Nginx Proxy Manager, add a proxy host:

- **Domain:** the one you gave the installer. **Forward to:** `http`, `172.18.0.1`, port `7891`.
- **Websockets Support** on; **Cache Assets** and **Block Common Exploits** off.
- **SSL:** request a certificate, and turn on **Force SSL**.
- **Advanced:** `client_max_body_size 520m; proxy_request_buffering off; proxy_read_timeout 1h;`

A firewall on this machine can block containers too. With `ufw`:

```bash
sudo ufw allow from 172.18.0.0/16 to 172.18.0.1 port 7891 proto tcp
```

If it still gives a 502, `sudo botolo logs` names any address that was cut off.

**A proxy on another machine** works the same way: `--listen` takes this machine's address on your network, `--trust-proxy` the proxy's. The connection between the two is plain HTTP, so your password crosses that network unencrypted. Use Tailscale or WireGuard addresses for it.

To go back: `--listen 127.0.0.1`. The settings are `APPUBOT_DOOR_HOST` and `APPUBOT_DOOR_PROXIES` in `/etc/botolo/botolo.env`. The public address must be on the normal HTTPS port, 443.

Never forward to port 7890. That is Botolo's inner server, which trusts everything on this machine.

## First setup

1. The installer ends with a one-time link. It works for 30 minutes; for a new one, run `sudo botolo setup`. Keep it to yourself: whoever opens it first chooses the login.
2. Open the link in your browser.
3. Scan the code with your authenticator app, choose a password of at least 12 characters, and type the code the app shows.

From then on you sign in with the password and a code. Keep a backup of the authenticator, or see [Lost authenticator](#lost-password-or-authenticator).

**Sign in to an AI agent.** Pick your agent on the web page. It gives you a link to open and, for most agents, a code to paste back. This happens in your own browser; the server needs no screen.

## Your computer

**In the browser:** open your domain and sign in.

**In the Botolo desktop app**, from the [releases](https://github.com/YuriDrak/botolo/releases): a window and tray icon of its own, with notifications. The bots work on your server, not on the computer in front of you.

- **Debian, Ubuntu:** `sudo apt install ./botolo_amd64.deb`
- **Other Linux:** no ready-made package yet. [Building from source](../README.md#build-from-source) also makes an AppImage.
- **Windows:** run `Botolo-Setup-x64.exe`. It isn't signed, so Windows says the publisher is unknown: choose *More info*, then *Run anyway*, if you got it from the releases page.

In the setup choose **My own server** and type the address you open in the browser. It must be HTTPS with a valid certificate. To change it later, or to have bots work on that computer instead, use the tray icon.

- It doesn't update itself: install the newer version over it.
- For notifications the server needs version 2026.12.30 or later. They come while the app is open or in the tray.
- Signing in to an app a bot uses (Gmail and others) ends in your normal browser, which must be signed in to your server too.
- It can be installed beside AppuBot's own app. They share nothing.

## Your phone

**In the phone's browser:** open your domain and sign in. No AppuBot account needed.

**In the Botolo app for Android:** install `botolo.apk` from the [releases](https://github.com/YuriDrak/botolo/releases) and give it your server's address. It shows the same page in an app of its own; it doesn't send notifications while closed.

**In the official AppuBot app** (confirmed with the Android app from the Play Store): it reaches your server through AppuBot Connect, end-to-end encrypted, and needs a free AppuBot account.

1. On the web page, sign in to your AppuBot account. The sign-in ends on a link that starts with `appubot://`, which a server can't open: copy it and paste it into the box on the web page.
2. Go to Settings › Devices and scan the QR code with the app.

This depends on appu.bot showing a link you can copy. If it doesn't, use the phone's browser.

## Without a public address

Install with `--no-domain`. Nothing is public, and you reach Botolo through SSH. On your own computer:

```bash
ssh -N -L 7891:127.0.0.1:7891 you@your-server
```

Leave it running and open `http://localhost:7891`. Use the same port number on both sides, or Botolo refuses the visit. Some browsers (Safari) may refuse the sign-in over `http://localhost`; Chrome and Firefox are the safer choice.

**Is your connection behind CGNAT?** Many home and mobile providers share one public address between customers, and then nobody can reach your ports 80 and 443. Compare the address your router shows as its internet address with the one a "what is my IP" site shows. If they differ, ask your provider for a public address or use the SSH tunnel over a network that reaches the machine.

## Looking after it

```text
sudo botolo status              is it running, and how is it set up
sudo botolo logs -f             follow the log
sudo botolo restart             also: start, stop
sudo botolo shell               a shell as the service's user
```

### Update

```bash
sudo botolo update
```

Installed from a release's package: download the newer one, unpack it in `/usr/local/src` beside the old one, and run the `install.sh` in the new folder. It keeps your earlier answers, and the steps below are the same.

Installed from source, this gets the newest with `git pull`, builds it next to the version in use, stops Botolo, makes a backup and switches over. If the new version doesn't answer within 90 seconds, the old one comes back. There are no automatic updates. Debian's own updates keep Chromium current, so install those too.

### Back up

```bash
sudo botolo backup              # or --to /mnt/other-disk
```

Botolo stops for a moment and you get two files: `botolo-data-…` and `botolo-config-…`. The config file holds the key that opens the secrets in the data file. **Keep them in different places.** You need both to restore, and whoever has both has your sign-ins: files that agents keep in their home are in the data file, not sealed by that key.

Copy them to another machine: a backup on the same disk doesn't survive that disk. Updates also make a backup and keep the newest three. With `--user`, that user's home is not in the backup.

### Restore

On a new machine, install first, with the same `--user` if you used one. Then:

```bash
sudo botolo stop
sudo mv /var/lib/botolo /var/lib/botolo.old
sudo mv /etc/botolo /etc/botolo.old
sudo tar -xzpf botolo-data-….tar.gz -C /
sudo tar -xzpf botolo-config-….tar.gz -C /
sudo botolo start
```

When everything is there, delete the two `.old` folders. If the domain is different now, run the installer again with `--domain`.

### Lost password or authenticator

```bash
sudo botolo reset-login
```

It removes the old login, signs out every browser and prints a new setup link. Bots and chats stay. There is no other way in, so keep your SSH access to the machine.

### Uninstall

```bash
sudo botolo uninstall                  # keeps your data, settings and backups
sudo botolo uninstall --delete-data    # deletes data and settings too; it asks first
```

## Security

- **This login guards a machine where bots run commands.** Whoever gets in controls the service's user. Use a long password that you use nowhere else.
- **Use a machine or virtual machine with nothing else important on it.** Bots can reach whatever its network can reach, such as your router or a NAS.
- **Bots run as the same user as Botolo**, so a bot could read Botolo's files, the key included. Sealing the secrets protects a copied data backup; it doesn't protect against a bot.
- Bots can't become root: `sudo` doesn't work inside the service, and the program and system folders are read-only to it. A flaw in Linux itself could still break that.
- Only ports 80 and 443 should be open to the internet (and SSH, if you need it). Never open 7890 or 7891 to it.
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
| The page doesn't open | `sudo botolo status`. If the web page answers on this machine, check DNS, the firewall and `journalctl -u caddy` |
| No certificate | DNS must point here and port 80 must be reachable. Then `sudo systemctl restart caddy` |
| "Unknown host" | You opened another address than the one you installed with. Run the installer again with the right `--domain` |
| The build stops with "heap out of memory" or "Killed" | Not enough memory. Add swap, then run the installer again |
| "port 7890 is in use" | Put `APPUBOT_PORT=` and `APPUBOT_DOOR_PORT=` with free ports in `/etc/botolo/botolo.env`, then run the installer again |
| 502 from your own proxy | It can't reach Botolo: see [Nginx Proxy Manager](#nginx-proxy-manager-or-another-proxy-in-docker) |
| The setup link doesn't work | It lasts 30 minutes and works once: `sudo botolo setup` |
