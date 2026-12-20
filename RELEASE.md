FolioDock 0.12.0 adds optional **SOL donations** for the project.

1. Choose **Support FolioDock** in the sidebar or mobile menu.
2. Select **0.01 SOL**, **0.05 SOL**, **0.1 SOL** or enter a custom amount.
3. Choose **Open in wallet**, scan the Solana Pay QR code or copy the address. Review the recipient and amount in your wallet before approving.

**Donations use real SOL on Solana mainnet, even in the demo.** Verify the [project’s public donation address](https://github.com/zamnzim/FolioDock/blob/v0.12.0/README.md#support-foliodock).

The browser generates each link and QR code locally. FolioDock remains read-only. Your wallet handles signing and sending. No new API keys, server settings or Docker configuration are required.

### Upgrade

Back up the entire data volume, keep the same mount and use your existing Compose directory. For Compose using `latest`, run the following commands.

```sh
docker compose pull
docker compose up -d --wait
```

Existing accounts skip setup. Sign in with your current credentials. FolioDock no longer reads `FOLIODOCK_PASSWORD`. Remove the old variable once you have saved your password securely. Keep the `.env` file for Compose.

Upgrades from 0.11.x keep your registration policy and active invites. Earlier versions default to open registration. Review **Server Settings** before exposing the server. If you unexpectedly see setup, check your data volume before continuing.

### New installation

Save `compose.yaml` and `example.env` beside one another. Compose publishes port 3000 on all interfaces. Use `127.0.0.1:3000:3000` for localhost or SSH-only access. Sign in to GHCR if needed.

```sh
test -f .env || (umask 077 && cp example.env .env)
docker compose up -d --wait
docker compose exec foliodock cat /data/setup-code
```

Open http://localhost:3000 on the Docker host or use an SSH tunnel. Enter the one-time code, choose the administrator username and password, and configure registration and demo visibility. Keep the password safe. It cannot be reset.

For an offline install, download the archive for your architecture and load it with `docker load -i <archive>`. Replace `latest` in `compose.yaml` with `0.12.0` and use `docker compose up -d --pull never --wait`.

See the [deployment guide](https://github.com/zamnzim/FolioDock/blob/v0.12.0/README.md) for Docker run, proxy permissions, backups and screenshots.
