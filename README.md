# FolioDock

FolioDock is a self-hosted, read-only crypto and DeFi dashboard. Track public wallets and Coinbase and Kraken balances in one private workspace. Inspect an asset to see where you hold it, compare daily movers, or open an account to explore its balances, history and DeFi positions.

[Latest release](https://github.com/zamnzim/FolioDock/releases/latest) · [Container package](https://github.com/zamnzim/FolioDock/pkgs/container/foliodock) · [Data coverage](#data-coverage)

![The FolioDock overview showing an illustrative demo portfolio](docs/overview.png)

## Install with Docker Compose

Use a Linux x86-64 or ARM64 host with Docker Engine and Compose v2, or Docker Desktop. Start in a dedicated folder. Choose one installation method.

### From a release archive

Download [the release assets](https://github.com/zamnzim/FolioDock/releases/latest) using a GitHub account with repository access. Transfer `compose.yaml`, `SHA256SUMS` and the archive for the server to the same folder on the server. Pick `amd64` for x86-64 or `arm64` for ARM64. For example, on an Intel or AMD Linux server run

```sh
sha256sum --ignore-missing --check SHA256SUMS
docker load -i foliodock-0.1.0-linux-amd64.tar.gz
docker compose up -d --pull never
```

This path works without giving the server registry credentials. The server still needs outbound HTTPS to sync balances and prices.

### From GitHub Container Registry

Download [compose.yaml](https://github.com/zamnzim/FolioDock/releases/download/v0.1.0/compose.yaml). For private packages, sign in with a GitHub username and a classic personal access token with `read:packages` and access to the package. Enter the token at Docker's password prompt. See [GitHub's registry guide](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry).

```sh
docker login ghcr.io -u YOUR_GITHUB_USERNAME
docker compose pull
docker compose up -d
```

The Compose file pins `ghcr.io/zamnzim/foliodock:0.1.0`. The registry also has a moving `latest` tag.

### Build from the source checkout

```sh
git clone https://github.com/zamnzim/FolioDock.git
cd FolioDock
docker compose -f compose.yaml -f compose.build.yaml up -d --build
```

## Open your portfolio

1. Get the generated password on the Docker host. Keep this output private.

   ```sh
   docker compose exec foliodock cat /data/access-code
   ```

2. Open [FolioDock on localhost](http://127.0.0.1:3000). For a remote server, run the following command on your computer and keep the tunnel open while using the app. Replace `user@server` with your SSH destination.

   ```sh
   ssh -N -L 3000:127.0.0.1:3000 user@server
   ```

3. Choose **Demo portfolio → My portfolio**, or **Unlock portfolio** on mobile. Enter the server password. The public demo uses fictional balances and generated history. Nothing from the demo is copied into your private portfolio.
4. Choose **Wallets → Add wallet**. Pick a network and enter a public receiving address. For EVM, use **All EVM networks** to aggregate one address. For UTXO networks, add each receiving and change address you want to follow. There is no Ledger device pairing or extended-key discovery.
5. Open **API keys** to add an indexer or exchange credential. Then choose **Exchanges → Connect exchange**. Saving a key stores the credential. The first sync checks it with the provider. Open the account to see sync errors.
6. Use **Settings** to change the automatic refresh interval. The default is 30 minutes. A manual refresh also records a snapshot. Charts need at least two time buckets. Press **⌘K** or **Ctrl+K** to search.

**Never enter a wallet recovery phrase or wallet private key.** Use dedicated read-only API credentials. FolioDock does not need transfer, withdrawal or trading rights.

## Data coverage

The network picker includes 167 entries derived from Ledger's currency catalog and an **Other network** option. Catalog entries are address-book choices. Automatic sync depends on the chain, address format, provider plan and protocol. FolioDock does not provide universal Ledger or DeFi coverage. Some networks, especially privacy chains, cannot expose balances from a public address alone.

| Source | What FolioDock reads |
| --- | --- |
| All EVM networks | [DeBank Cloud Pro](https://docs.cloud.debank.com/en/readme/api-pro-reference/user) for core wallet tokens and net protocol positions when configured. Otherwise [Zerion](https://developers.zerion.io/supported-blockchains) for indexed wallet tokens and protocol positions. Without either indexer, native balances on Ethereum, Base, Arbitrum, Optimism, Polygon, BNB Chain and Avalanche C-Chain. |
| Single EVM chain | [Zerion positions](https://developers.zerion.io/api-reference/wallets/get-wallet-fungible-positions) on indexed chains when configured. Otherwise [Etherscan V2](https://docs.etherscan.io/) native balances where allowed by your plan, with public RPC fallback on selected networks. DeBank is used for the aggregate EVM option only. |
| Solana | Public RPC for SOL and SPL Token / Token-2022 accounts, or [Helius](https://www.helius.dev/solana-token-apis) for enriched token metadata and available prices. Without Helius, unknown mints may appear by address. |
| Solana DeFi | Native stake accounts and [Kamino portfolio](https://api.kamino.finance/documentation/) including lending, liquidity, and vaults by default. Configuring [Vybe Portfolio](https://docs.vybenetwork.com/docs/solana-defi-positions-api) replaces that DeFi scan with broader indexed coverage. Vybe requires a separate paid entitlement. |
| Bitcoin and other networks | Confirmed BTC at one address via Blockstream. Native balances through chain-specific APIs for XRP, TRON, Cardano, Stellar, Algorand, Sui, Aptos, Tezos, NEAR, TON, Kaspa and VeChain. Selected Cosmos chains via Cosmos Directory and UTXO chains via Blockchair. See [network configuration](shared/model.ts). |
| Coinbase | One [Advanced Trade account connection](https://docs.cdp.coinbase.com/api-reference/advanced-trade-api/rest-api/accounts/list-accounts). Use a Coinbase App ECDSA / ES256 key name and matching API private key in PEM format with View permission only. Includes available and held amounts. |
| Kraken | One [Kraken Spot API connection](https://docs.kraken.com/exchange/guides/rest/authentication) with Query Funds permission only. Includes Earn balances returned by the Balance endpoint. |
| Prices | Provider-supplied prices, CoinGecko's USD quotes for mapped assets, and Coinbase exchange rates where available. CoinGecko accepts a Demo key. Unknown prices are excluded from totals and flagged. |

For unsupported assets use **Manual tracking only**, or open an account and select **+ Position**. Enter a quantity and unit price in USD. Use a negative quantity for a liability. For a net USD position, use quantity 1 and the current net value as the unit price, or quantity −1 for net debt. Manual values stay fixed until edited. Check for overlap with receipt tokens or new provider coverage.

### Reading the numbers

- **Total balance** adds priced coins and net DeFi positions. Allocation shows positive gross values. Debts reduce the balance and are omitted from the ring.
- **24h P&L** estimates market movement on current quantities using available 24-hour price changes or comparable local price snapshots. Hover the info icon for coverage. This excludes transaction history, realized gains, fees and actual cost basis. It is unsuitable for tax reporting.
- **Balance history** includes deposits, withdrawals and changes in coverage. Snapshots use five-minute buckets for two days, hourly buckets for the next 30 days, and daily buckets up to two years. Removing an account also removes its values from history.
- **Biggest movers** ranks coins by absolute daily percentage change. Live sparklines build from local snapshots. An unavailable price or APY is shown as a dash. Verify balances directly with your providers before acting on them.

## Privacy and operations

- Compose listens on `127.0.0.1:3000`. Use an SSH tunnel or an HTTPS reverse proxy for remote access. Keep the backend port private. With HTTPS set `SECURE_COOKIE=true`. See [.env.example](.env.example) for optional port and password settings.
- This is a single-user application. Browser sessions expire after 12 hours or a server restart. The server uses an HTTP-only SameSite cookie and requires authenticated API access to read the private portfolio. The **Lock portfolio** action ends the current browser session. The eye icon only masks amounts on screen.
- The server stores accounts, keys and history in an AES-256-GCM encrypted file under `/data`. The key is derived using scrypt. The default generated access code lives **in the same volume**. Anyone with that volume can read both. For separate password storage, set a strong `FOLIODOCK_PASSWORD` of 12–512 characters **before first startup** and protect your environment file. Keep the original password for the lifetime of the volume. Changing it will prevent decryption.
- Protect Docker host access and backups. Run a single container per data volume. To back up, stop the service, copy the data, and restart it from the same Compose project directory.

  ```sh
  docker compose stop
  docker compose cp foliodock:/data ./foliodock-backup
  docker compose start
  ```

  Store backups outside the checkout, encrypt them separately, and keep any external password safe. To restore, stop the service, restore the original files to `/data` with ownership UID 1000, and restart with the original password settings. Avoid `docker compose down -v` on a real installation. It deletes the volume.
- Address sync sends your public address to the selected indexers and public explorers or RPCs, including fallbacks. Market providers receive asset identifiers. Exchanges receive authenticated balance requests. Manual-only wallets skip network lookups. No API credentials are returned by the dashboard API.
- Check `docker compose ps`, `docker compose logs foliodock`, and `GET /api/health` for startup problems. For updates, back up the volume, download the new Compose file into the same project directory and pull or load the new image before running `docker compose up -d`.

## Development

Use Node.js 24.14 or later and npm. The server and client share TypeScript models.

```sh
npm ci
npm run build
npm test
npx playwright install --only-shell chromium
npm run test:ui
npm start
```

For hot reload, run `npm run dev` and `npm run ui` in separate terminals. The Vite server proxies API requests to the loopback server on port 3000. The local generated password is in `data/access-code`. Use disposable development data.

The [release workflow](.github/workflows/release.yml) tests a version tag, builds Linux amd64 and arm64 images, publishes them to GHCR and attaches Compose, compressed Docker archives and checksums to the GitHub release.

## Credits

FolioDock is distributed under the [GNU GPL v3](LICENSE). The network catalog was adapted from `@ledgerhq/cryptoassets` 13.56.0 with non-mainnet entries filtered and explorer templates adjusted. Icons use [Web3Icons](https://github.com/0xa3k5/web3icons) and Lucide. See [third-party notices](notices). Product names and logos belong to their respective owners.
