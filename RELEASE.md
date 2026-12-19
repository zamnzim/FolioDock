FolioDock 0.3.0 adds asset categories, portfolio filters and provider status.

### Portfolio updates

- Open **Assets** for separate Tokens, Stocks and NFTs tabs. Wallet and exchange pages use the same categories.
- In **Settings**, set **Minimum asset value (USD)** to `0.10` to hide smaller holdings and unpriced assets from totals, Assets and Biggest movers. Exactly $0.10 stays visible. The filter combines matching holdings across accounts. Debts, staking and DeFi remain visible.
- Enable **Include NFT values in portfolio totals** to count available floor estimates and manual NFT prices. The default is off.
- See pool and validator names on **Staking**, including Solana names from Stakewiz and Marinade. Add optional Ethereum validator indices to check withdrawal ownership.
- Review errors in **API keys → API status** or choose **Test saved keys**. Added Blockscout, CryptoCompare, Beaconcha.in, OpenSea, Monerium and DefiLlama Pro. Free DefiLlama pricing remains automatic. When an alternative is available, failed lookups retry with another source.

A positive minimum hides portfolio history that predates per-asset snapshots. Set it back to `0` to see those points again. Refresh your wallets after upgrading and check for overlap with manual entries. NFT coverage depends on provider and network.

### Upgrade

Keep the original data volume and password. For an existing Compose install using `latest`, run `docker compose pull` and `docker compose up -d --wait` in the same directory. If your image is pinned, update the tag to `0.3.0`.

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
