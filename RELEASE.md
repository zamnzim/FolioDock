FolioDock 0.15.0 adds **Light**, **Dark** and **Auto** under **Settings → Theme**.

- Dark remains the default. Auto follows your device, including changes while FolioDock is open.
- The logo, charts, tables, menus and account screens follow the active theme.
- Changes apply immediately in every open tab. Each browser remembers its own choice across portfolios, sign-ins and the public demo.

Preview the [light dashboard](https://github.com/zamnzim/FolioDock/blob/v0.15.0/docs/screenshots/dashboard-light.png) or [dark dashboard](https://github.com/zamnzim/FolioDock/blob/v0.15.0/docs/screenshots/dashboard.png). You can keep your existing Compose file and data volume.

### Upgrade

Back up the entire data volume, keep the same mount and use your existing Compose directory. For Compose using `latest`, run the following commands.

```sh
docker compose pull
docker compose up -d --wait
```

Existing accounts skip setup. Sign in with your current credentials. FolioDock no longer reads `FOLIODOCK_PASSWORD`. Remove the old variable once you have saved your password securely. Keep the `.env` file for Compose.

Upgrades from 0.11.0 or later keep your registration policy and active invites. Earlier versions default to open registration. Review **Server Settings** before exposing the server. If you unexpectedly see setup, check your data volume before continuing.

### New installation

Save `compose.yaml` and `example.env` beside one another. Compose publishes port 3000 on all interfaces. Use `127.0.0.1:3000:3000` for localhost or SSH-only access. Sign in to GHCR if needed.

```sh
test -f .env || (umask 077 && cp example.env .env)
docker compose up -d --wait
docker compose exec foliodock cat /data/setup-code
```

Open http://localhost:3000 on the Docker host or use an SSH tunnel. Enter the one-time code, choose the administrator username and password, and configure registration and demo visibility. Keep the password safe. It cannot be reset.

For an offline install, download the archive for your architecture and load it with `docker load -i <archive>`. Replace `latest` in `compose.yaml` with `0.15.0` and use `docker compose up -d --pull never --wait`.

See the [deployment guide](https://github.com/zamnzim/FolioDock/blob/v0.15.0/README.md) for Docker run, proxy permissions, backups and screenshots.
