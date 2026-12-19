FolioDock 0.7.0 adds **average entry and trade P&L** for Kraken and Coinbase and recovers missing **Robinhood Chain NFT artwork**.

- Under **Assets**, choose **Price**, **P&L** or **From entry** and a time range from five minutes to one year. The table keeps percentage changes. Click an asset and expand **Trade breakdown** for average cost by exchange, remaining cost, unrealized gains and realized gains.
- Select **Trade P&L** on Overview or an exchange page to see how matched positions performed, including buys, sales and reported fees. The balance chart remains available.
- For Kraken, use **Query Funds**, **Query closed orders & trades** and **Query ledger entries**. For Coinbase, use **View**. Leave trading and withdrawals disabled. Select **Refresh balances** after upgrading.
- Returns use a moving average on matched spot trades. Missing prices, transfers, rewards and incomplete imports can leave some holdings uncovered. USDC and USDT quotes use an estimated $1 conversion. Review [setup, examples and limitations](https://github.com/zamnzim/FolioDock/blob/v0.7.0/README.md#average-entry-and-trade-pl).
- Enable **Settings → Show NFT artwork** and open **Assets → NFTs**. If the explorer returns a missing or broken image, FolioDock can read ERC-721 and ERC-1155 metadata on supported EVM networks and retry multiple public IPFS gateways. Artwork stays off by default.

### Upgrade

Back up your volume before starting the new version. Upgrades from versions before 0.5.0 move existing data into **My portfolio**. Restore that backup if you need to return to an earlier version.

Keep the original data volume and password. For an existing Compose install using `latest`, run `docker compose pull` and `docker compose up -d --wait` in the same directory. If your image is pinned, update the tag to `0.7.0`.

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
