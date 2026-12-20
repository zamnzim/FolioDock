FolioDock 0.11.0 adds **registration controls, single-use invitations, browser setup, an optional public demo and per-user proxy settings**.

- Administrators can open **Server Settings** to choose **Open**, **Invite only** or **Closed** registration. Invitations expire after seven days and can be revoked.
- **Display demo portfolio** is off by default. When enabled, visitors see a sample portfolio with sign-in and registration options that reflect your policy.
- Everyone can configure their own HTTP or HTTPS proxy in **Proxy Settings**. Credentials are encrypted with the account. Portfolio requests stop if the proxy is unavailable.

The sidebar and sign-in screen also link to [GitHub](https://github.com/zamnzim/FolioDock) and [Report an issue](https://github.com/zamnzim/FolioDock/issues).

See [registration and invitations](https://github.com/zamnzim/FolioDock/blob/v0.11.0/README.md#registration-and-demo) and [outbound proxy setup](https://github.com/zamnzim/FolioDock/blob/v0.11.0/README.md#outbound-proxy).

### Upgrade

Back up the entire data volume, keep the same mount and use your existing Compose directory. For Compose using `latest`, run the following commands.

```sh
docker compose pull
docker compose up -d --wait
```

Existing accounts skip setup. Sign in with your current credentials. FolioDock no longer reads `FOLIODOCK_PASSWORD`. Remove the old variable once you have saved your password securely. Keep the `.env` file for Compose.

**Registration remains open on upgrade.** Restrict server access until you select your preferred policy in **Server Settings**. If you unexpectedly see setup on an existing installation, check your data volume before continuing.

### New installation

Save `compose.yaml` and `example.env` beside one another. Compose publishes port 3000 on all interfaces. Use `127.0.0.1:3000:3000` for localhost or SSH-only access. Sign in to GHCR if needed.

```sh
test -f .env || (umask 077 && cp example.env .env)
docker compose up -d --wait
docker compose exec foliodock cat /data/setup-code
```

Open http://localhost:3000 on the Docker host or use an SSH tunnel. Enter the one-time code, choose the administrator username and password, and configure registration and demo visibility. Keep the password safe. It cannot be reset.

For an offline install, download the archive for your architecture and load it with `docker load -i <archive>`. Replace `latest` in `compose.yaml` with `0.11.0` and use `docker compose up -d --pull never --wait`.

See the [deployment guide](https://github.com/zamnzim/FolioDock/blob/v0.11.0/README.md) for Docker run, proxy permissions, backups and screenshots.
