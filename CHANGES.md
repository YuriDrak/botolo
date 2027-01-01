# What Botolo changes

Botolo is built from AppuBot's source code (https://github.com/sarthakguptadev/AppuBot), as it was on 1 January 2027 (commits up to #891 and the OpenCode limit fix from #892, skipping AppuBot's logo/icons, macOS notch, cloud-only and marketplace changes; newer than its release 2026.1220.1), under the Apache License 2.0. Files changed or added since the first commit, "Baseline" (AppuBot's commit 7ed107c0), are Botolo's, apart from AppuBot's own later commits (each names its original); `git diff` against that commit lists every one.

- A server without a screen (`apps/desktop/src/server`), with its own login page: password and authenticator code.
- The app as that server's web page (`apps/desktop/vite.selfhost.config.ts`), without plans, cloud computers or support chat.
- An installer and service for Debian (`deploy/selfhost`).
- A desktop app for Linux and Windows that opens the person's own server, or runs the bots on that computer as AppuBot's does (`apps/desktop/src/main/electron/serverMode.ts`, `electron.vite.botolo.config.ts`).
- An Android app that opens the server's page (`apps/android`).
- Its own name, icon and bot face (`brand`, `apps/desktop/scripts/brand.mjs`), put in as it is built.
