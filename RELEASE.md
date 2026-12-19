FolioDock 0.5.0 adds multiple portfolios and expands All EVM networks to 48 verified public mainnets, including Robinhood Chain.

- Click the portfolio name to switch portfolios or create one. Wallets, exchange connections, API keys, settings, live prices and histories stay separate under one server password. Use the pencil beside the active portfolio to rename or delete it.
- The demo disappears after the first successful unlock. Existing data opens in **My portfolio**.
- All EVM networks checks for missing chains even after a successful indexer response. Robinhood Chain stock discovery also works with zero ETH. Stock values use the issuer's reference quotes and share multiplier.
- Select **Refresh balances** after upgrading. Check the [coverage list](https://github.com/zamnzim/FolioDock/blob/v0.5.0/README.md#all-evm-networks) for the 21 catalog entries without verified public balance routes. Token, NFT and DeFi coverage depends on the chain and provider.
- The [README](https://github.com/zamnzim/FolioDock/blob/v0.5.0/README.md) includes updated desktop and mobile screenshots, the portfolio switcher and the new lock screen.

### Upgrade

Back up your volume before starting the new version. The encrypted file upgrades automatically. Restore that backup if you need to return to an earlier version.

Keep the original data volume and password. For an existing Compose install using `latest`, run `docker compose pull` and `docker compose up -d --wait` in the same directory. If your image is pinned, update the tag to `0.5.0`.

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

Open http://127.0.0.1:3000 on the host or use an SSH tunnel. On a new installation, select **Demo portfolio → My portfolio** and enter the generated password. If you set `FOLIODOCK_PASSWORD`, skip the access-code command and use your configured password instead.

See the [installation and coverage guide](https://github.com/zamnzim/FolioDock#readme) for remote access, API permissions, supported providers, and backup instructions. Network and protocol coverage depends on your providers. Unsupported positions can be recorded manually.
