FolioDock 0.14.1 introduces the new FD monogram and FolioDock wordmark.

- The sidebar, mobile menu, first-time setup and sign-in screens now use the new logo.
- Cobalt blue and turquoise accents carry through the charts, navigation and controls.
- Browser tabs and home screen shortcuts use the FD symbol. The deployment guide includes updated screenshots and a logo for each GitHub theme.

This visual update keeps your portfolios, balances, API keys and server settings intact. You can use your existing Compose file and data volume.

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

For an offline install, download the archive for your architecture and load it with `docker load -i <archive>`. Replace `latest` in `compose.yaml` with `0.14.1` and use `docker compose up -d --pull never --wait`.

See the [deployment guide](https://github.com/zamnzim/FolioDock/blob/v0.14.1/README.md) for Docker run, proxy permissions, backups and screenshots.
