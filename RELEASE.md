FolioDock is a self-hosted, read-only portfolio for wallets, exchanges and DeFi.

- Explore the demo, then unlock your own workspace.
- Add public addresses and read-only Coinbase and Kraken connections.
- Configure provider keys, inspect holdings, and track price movers, estimated 24-hour P&L and balance history.
- Run the Linux container on x86-64 or ARM64. Portfolio data stays in a Docker volume.

### Install on a server

Save `compose.yaml` and `example.env` in the same directory on the server. Compose publishes port 3000 on all host interfaces by default. For localhost or SSH-only access, change `3000:3000` to `127.0.0.1:3000:3000` first.

For a new installation, create the required `.env` file. Keep your original file when upgrading.

```sh
test -f .env || (umask 077 && cp example.env .env)
```

The default image is `ghcr.io/zamnzim/foliodock:latest`. Sign in to GHCR if needed, then run the following commands.

```sh
docker compose up -d --wait
docker compose exec foliodock cat /data/access-code
```

For an offline install, download the `amd64` or `arm64` archive and load it with `docker load -i <archive>`. Replace `latest` in `compose.yaml` with the loaded version tag and run `docker compose up -d --pull never --wait`.

Open http://127.0.0.1:3000 on the host or use an SSH tunnel. Select **Demo portfolio → My portfolio** and enter the generated password. If you set `FOLIODOCK_PASSWORD`, skip the access-code command and use your configured password instead.

See the [installation and coverage guide](https://github.com/zamnzim/FolioDock#readme) for remote access, API permissions, supported providers, and backup instructions. Network and protocol coverage depends on your providers. Unsupported positions can be recorded manually.
