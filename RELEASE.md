FolioDock 0.9.0 adds **manual average entry**, a **primary price source** per portfolio, market pricing for xStocks and liquid staking detection.

- In **Assets**, select a token or stock, choose **Add average entry** or **Override average entry**, enter the USD price per unit and save. Open **From entry** for unrealized P&L. The entry covers all matching units in this portfolio until you select **Edit manual entry → Use automatic**. Recorded sales stay unchanged.
- In **Settings**, select **Primary price source**. Auto favors exchanges. If your preferred source has no usable quote, other feeds can provide the price.
- Verified xStocks now use market prices, including live Kraken pairs and Jupiter token quotes. Underlying references are a labeled fallback. Market prices can differ from stock prices.
- **Staking** recognizes 244 Solana mints, 130 EVM deployments and two NEAR staking tokens, including JitoSOL, mSOL, stETH and cbETH. These positions count once at the token’s market value. APY and earnings depend on provider coverage.

Select **Refresh balances** after upgrading. See the [guide and screenshots](https://github.com/zamnzim/FolioDock/blob/v0.9.0/README.md#average-entry-and-trade-pl).

### Upgrade

Back up your volume before starting the new version. Upgrades from versions before 0.5.0 move existing data into **My portfolio**. Restore that backup if you need to return to an earlier version.

Keep the original data volume and password. For an existing Compose install using `latest`, run `docker compose pull` and `docker compose up -d --wait` in the same directory. If your image is pinned, update the tag to `0.9.0`.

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
