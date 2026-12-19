FolioDock 0.1.0 is a self-hosted, read-only portfolio for wallets, exchanges and DeFi.

- Explore the demo, then unlock your own workspace.
- Add public addresses and read-only Coinbase and Kraken connections.
- Configure provider keys, inspect holdings, and track price movers, estimated 24-hour P&L and balance history.
- Run the Linux container on x86-64 or ARM64. Portfolio data stays in a Docker volume.

### Install on a server

Download `compose.yaml` and the archive for your CPU below. Choose `amd64` for x86-64 or `arm64` for ARM64. On the server, in the same folder, run the following commands with the matching archive name.

```sh
docker load -i foliodock-0.1.0-linux-amd64.tar.gz
docker compose up -d --pull never
docker compose exec foliodock cat /data/access-code
```

Alternatively, sign in to GHCR with package read access and use `docker compose up -d` without an archive. The image is `ghcr.io/zamnzim/foliodock:0.1.0`.

Open http://127.0.0.1:3000 on the host or through an SSH tunnel. Select **Demo portfolio → My portfolio** and enter the generated password. Keep the password and volume private.

See the [installation and coverage guide](https://github.com/zamnzim/FolioDock/blob/v0.1.0/README.md) for remote access, API permissions, supported providers, and backup instructions. Network and protocol coverage depends on your providers. Unsupported positions can be recorded manually.
