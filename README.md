<p align="center"><img src="brand/icon.svg" width="112" alt="Botolo: a small dog"></p>
<h1 align="center">Botolo</h1>
<p align="center">A team of AI bots on your own Debian server. Use them from the web, your computer or your phone.</p>

Botolo runs on a machine that has only a shell. You open it at your own domain, behind a password and an authenticator code, and give bots jobs in plain words. They run commands, work with files and use a browser of their own, which you can watch live. A *botolo* is a small, scrappy guard dog.

It is based on [AppuBot](https://github.com/sarthakguptadev/AppuBot)'s code and is an independent project: not made, sponsored or approved by AppuBot's authors.

> **New, with little testing so far.** The ready-made package runs on one real Debian server, on its own domain with HTTPS behind Nginx Proxy Manager, and is used there from a phone and from the Linux desktop app. The Windows app hasn't been opened on a real Windows PC yet. Use a machine with nothing else important on it.

## Get it

From the [releases](https://github.com/YuriDrak/botolo/releases):

| | |
| --- | --- |
| **Server**, Debian 12 or 13, amd64 | `botolo-server-…-linux-amd64.tar.gz`, ready to run |
| **Linux desktop**, amd64 | `botolo_amd64.deb`, for Debian and Ubuntu ([how](docs/self-hosting.md#your-computer)) |
| **Windows desktop**, 64-bit | `Botolo-Setup-x64.exe`, unsigned: Windows warns about it |
| **Android**, 8.0 or later | `botolo.apk`, or the official AppuBot app from the Play Store, which needs a free AppuBot account ([compare](docs/self-hosting.md#your-phone)) |

Install the server:

```bash
sudo mkdir -p /usr/local/src
sudo tar -xzf botolo-server-*.tar.gz -C /usr/local/src
/usr/local/src/botolo-server-2027.01.01-linux-amd64/deploy/selfhost/install.sh --domain bot.your-domain.com
```

Already running Nginx Proxy Manager or another web server? See [the guide](docs/self-hosting.md#your-own-web-server-instead-of-caddy) first.

The installer shows what it will do and asks first. It ends with a one-time link where you choose the password. Then open the app on your computer or phone and type the same address (in the desktop app, choose **My own server** first).

[The guide](docs/self-hosting.md) has what you need, use without a domain, backups, updates and the risks.

## Your own AI plan

Each bot runs on an AI agent you sign in to from the web page: Claude Code, Codex, Copilot, OpenCode and others. OpenCode has free models that need no account.

## Build from source

Needs Node 22.12 or later. `pnpm` is run through `npx`.

```bash
npx pnpm@11.25.0 install
cd apps/desktop
npx pnpm@11.25.0 run build:server
npx pnpm@11.25.0 run build:selfhost
cd ../..
node scripts/release-server.mjs release     # the server's package
apps/android/build.sh release/botolo.apk    # needs the Android SDK and a signing key
```

The desktop app, from `apps/desktop` (into `release-botolo`; for Linux an AppImage too, for other systems than Debian's):

```bash
npx pnpm@11.25.0 run dist:botolo:linux
node scripts/botolo-win-modules.mjs          # once, for Windows on Linux; needs wine
npx pnpm@11.25.0 run dist:botolo:win
```

The code keeps AppuBot's names inside, so their changes can still be merged. Botolo's name, icon and face go in as it is built (`apps/desktop/scripts/brand.mjs`). `CONTRIBUTING.md`, `CLA.md`, `SECURITY.md` and `CODE_OF_CONDUCT.md` are AppuBot's: don't report Botolo's problems to them.

## Licence

[Apache License 2.0](LICENSE), with the exceptions in [NOTICE](NOTICE). [CHANGES.md](CHANGES.md) says what differs from AppuBot. The AppuBot name, logo and robot face belong to its author and aren't covered: see [TRADEMARKS.md](TRADEMARKS.md).
