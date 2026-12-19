FolioDock 0.2.0 separates staking from DeFi and expands public price coverage.

### Portfolio updates

- Open **Staking** to see balances, total earned and APY by position where available. NEAR pool balances, unbonding and withdrawals now appear alongside other stakes. Delegated ADA appears here once. Tracked rewards can miss claims or epochs between syncs. Estimated values are labeled.
- Expand a Uniswap pool in **DeFi positions** to see deposits and rewards. Zerion or DeBank supplies the underlying pool data.
- Follow Solana VVV and xStocks by mint and Kraken Midnight as NIGHT. Public pricing fallbacks work without new keys. Optional Jupiter, NearBlocks and CoinGecko keys are available in **API keys**.
- Combined portfolio history is preserved. Separate staking and DeFi charts start with new snapshots.

### Upgrade

Keep the original data volume and password. For an existing Compose install using `latest`, run `docker compose pull` and `docker compose up -d --wait` in the same directory. If your image is pinned, update the tag to `0.2.0`. Refresh existing wallets after upgrading. Check for overlap with any staking or balances you previously entered manually.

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
