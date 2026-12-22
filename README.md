<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="public/FolioDock-on-dark.png">
    <img src="public/FolioDock.png" width="360" alt="FolioDock">
  </picture>
</h1>

<p align="center">
  <strong>A self-hosted, read-only dashboard for crypto and DeFi</strong><br>
  Track wallets, Coinbase, Kraken, staking rewards and liquidity pools in one place.
</p>

<p align="center">
  <a href="#docker-compose"><strong>Docker Compose</strong></a> ·
  <a href="#docker-run"><strong>Docker run</strong></a> ·
  <a href="#first-login">First login</a> ·
  <a href="#screenshots">Screenshots</a> ·
  <a href="https://github.com/zamnzim/FolioDock/releases/latest">Latest release</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/dashboard.png">
  <img src="docs/screenshots/dashboard-light.png" alt="FolioDock showing a sample 30-day balance chart, allocation across networks and exchanges, and the day’s biggest movers">
</picture>

<p align="center">
  Full sample portfolio · <a href="docs/screenshots/overview-light.png">Light</a> ·
  <a href="docs/overview.png">Dark</a> · <a href="#mobile">Mobile</a>
</p>

Each user can manage multiple portfolios encrypted with their own password. Explore tokens, tokenized stocks and NFTs, see where you hold each asset, and compare today's prices with your average entry.

<details>
<summary>Browse the guide</summary>

- **Server** · [Configuration](#configuration) · [Backups](#back-up-your-data) · [Updates](#update-foliodock) · [Troubleshooting](#troubleshooting)
- **Accounts** · [Security](#accounts-and-security) · [Invitations and demo](#registration-and-demo) · [Proxies](#outbound-proxy)
- **Dashboard** · [Portfolios](#managing-portfolios) · [Appearance](#appearance) · [Assets and totals](#assets-and-totals) · [Trade P&L](#average-entry-and-trade-pl)
- **Coverage** · [Wallets](#wallet-inputs) · [EVM networks](#all-evm-networks) · [Staking and pools](#staking-and-liquidity-pools) · [API status](#api-status-and-fallbacks)

</details>

## Quick start

1. [Get the image](#get-the-image) on your Docker host.
2. Choose **one** deployment method. [Docker Compose](#docker-compose) keeps server settings in a file. [Docker run](#docker-run) starts the same image with a single command.
3. [Open the dashboard](#first-login) and follow the setup wizard. Existing users go straight to sign-in or the optional demo.

| Requirement | Details |
| --- | --- |
| Host | Docker Engine on Linux or Docker Desktop using Linux containers. Both x86-64 (`amd64`) and ARM64 (`arm64`) are supported. |
| Image | [`ghcr.io/zamnzim/foliodock`](https://github.com/zamnzim/FolioDock/pkgs/container/foliodock) · Compose uses `latest`. The standalone command pins `0.15.0`. |
| Access | Both Docker examples publish `3000:3000`. Open `http://SERVER_IP:3000` using your Docker server’s IP address or hostname. |
| Storage | A named Docker volume mounted at `/data` holds the user directory, server settings and encrypted accounts. |
| Network | Balances and prices use outbound HTTPS. Trade streaming also uses secure WebSockets on port 443. An optional [per-user proxy](#outbound-proxy) can route these requests. The demo uses sample data. |

The commands below use a POSIX shell. For Compose, check that `docker compose version` works. Set up the administrator in your browser. No password environment variable is required.

> [!WARNING]
> Docker [publishes port 3000 on all host interfaces](https://docs.docker.com/engine/network/port-publishing/#setting-the-default-bind-address-for-containers). Limit access to your trusted network. With **Open** registration, anyone who can reach the sign-in page can create an account. Use [HTTPS](#configuration) before allowing access over the internet.

## Get the image

For a private [GitHub package](https://github.com/zamnzim/FolioDock/pkgs/container/foliodock), sign in with a GitHub account that can read it. Replace `YOUR_GITHUB_USERNAME` and enter a [classic personal access token](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry#authenticating-with-a-personal-access-token-classic) with `read:packages` at Docker’s password prompt. Skip this step if Docker is already signed in.

```sh
docker login ghcr.io -u YOUR_GITHUB_USERNAME
```

Continue with [Docker Compose](#docker-compose) or [Docker run](#docker-run). Docker downloads the image for your host’s architecture on first start.

<details>
<summary>Alternative — load a release archive without signing Docker in to GitHub</summary>

1. Open the [v0.15.0 release](https://github.com/zamnzim/FolioDock/releases/tag/v0.15.0) with a GitHub account that has repository access.
2. Download `SHA256SUMS` and the archive for the **server’s** architecture. Choose `foliodock-0.15.0-linux-amd64.tar.gz` for Intel or AMD, or `foliodock-0.15.0-linux-arm64.tar.gz` for ARM64.
3. Transfer both files to the same directory on the Docker host. On Linux, run the following commands there. Check that the archive reports `OK` before loading it.

```sh
sha256sum --check --ignore-missing SHA256SUMS &&
  docker load -i "foliodock-0.15.0-linux-$(docker version --format '{{.Server.Arch}}').tar.gz"
```

The archive contains the versioned image. For Compose, change the image tag in `compose.yaml` from `latest` to `0.15.0` and start with `docker compose up -d --pull never --wait`. The standalone command already uses that tag.

</details>

## Docker Compose

**1. Create a directory for the deployment** after you [get the image](#get-the-image). Run all Compose commands from this directory.

```sh
mkdir -p foliodock
cd foliodock
```

**2. Save [compose.yaml](compose.yaml) and [example.env](example.env)** in that directory. The Compose file should look like this.

```yaml
services:
  foliodock:
    image: ghcr.io/zamnzim/foliodock:latest
    restart: unless-stopped
    ports:
      - 3000:3000
    env_file:
      - .env
    volumes:
      - foliodock-data:/data
    read_only: true
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
volumes:
  foliodock-data:
```

**3. Create the required `.env` file.** This command preserves an existing file. You can keep the defaults or [customize the settings](#configuration) before startup.

```sh
test -f .env || (umask 077 && cp example.env .env)
```

**4. Start FolioDock and check its status.** The service should report `healthy`.

```sh
docker compose up -d --wait
docker compose ps
```

**5. On a new server only**, get the one-time setup code. Keep it private and enter it in the [setup wizard](#first-login). Skip this step on upgrades.

```sh
docker compose exec foliodock cat /data/setup-code
```

Continue to [First login](#first-login).

## Docker run

**1. Start the container** after you [get the image](#get-the-image). Docker creates the `foliodock-data` volume the first time you run this command.

```sh
docker run -d \
  --name foliodock \
  --restart unless-stopped \
  --publish 3000:3000 \
  --volume foliodock-data:/data \
  --read-only \
  --cap-drop ALL \
  --security-opt no-new-privileges:true \
  ghcr.io/zamnzim/foliodock:0.15.0
```

**2. Check the container health.** If it says `starting`, wait a few seconds and check again.

```sh
docker inspect --format '{{.State.Health.Status}}' foliodock
```

**3. On a new server only**, get the one-time setup code once the container reports `healthy`.

```sh
docker exec foliodock cat /data/setup-code
```

## First login

Open **`http://SERVER_IP:3000`** in your browser. Replace `SERVER_IP` with the IP address or hostname of the machine running Docker. For example, if your server is at `192.168.1.50`, open `http://192.168.1.50:3000`.

**New installation** — Enter the setup code from Docker, keep `admin` or choose another username, and set a password of 12–512 characters. Select **Continue**, choose a [registration policy and demo setting](#registration-and-demo), then select **Finish setup**. FolioDock deletes the setup code and signs you in. Save your password in a password manager.

**Upgrading** — Sign in with your current username, password and any second factor. The setup wizard only appears on an empty installation. If you see it unexpectedly, check your volume mount before creating anything. For versions before 0.10.0, sign in as `admin` with the original password. If Docker generated that password, it remains in `/data/access-code` on the old volume.

**Other users** — Choose **Create account** on the sign-in screen or **Sign up free** in the demo. If the server requires an invitation, choose **Use invite** or **Create account** and enter the private code. Registration is unavailable when the administrator has closed it.

| First launch | Existing server |
| --- | --- |
| ![One-time setup with an administrator username and password](docs/screenshots/first-run.png) | ![Sign in or create your own account](docs/screenshots/unlock.png) |

### Set up your portfolio

1. Sign in to your account. To create another portfolio, use the [portfolio switcher](#managing-portfolios).
2. Go to **Wallets → [Add wallet](docs/screenshots/add-wallet.png)**. Choose a network and enter a [public address or account key](#wallet-inputs). Choose **All EVM networks** to follow one address across supported chains.
3. Go to **[API keys](docs/screenshots/api-keys.png)** to save credentials for exchanges or data providers. Then open **Exchanges → [Connect exchange](docs/screenshots/connect-exchange.png)** and choose Coinbase or Kraken. Open the account to review its first sync.
4. Adjust the 30-minute refresh interval in **Settings**. History appears after two snapshots in separate time buckets. Use **⌘K** or **Ctrl+K** to search.

> [!WARNING]
> Never enter a wallet recovery phrase or wallet private key. Use dedicated read-only exchange keys with trading, transfers and withdrawals disabled.

### Managing portfolios

Select the portfolio name in the sidebar or just below the mobile header. Choose a portfolio to open its overview, or select **Create portfolio**, enter a name and save. The new portfolio opens empty. Each browser tab remembers its selection, so you can compare two portfolios side by side.

| Switch portfolios | Start a new portfolio |
| --- | --- |
| ![The switcher with Personal, Trading and Long term portfolios](docs/screenshots/portfolios.png) | ![Creating a Travel fund portfolio](docs/screenshots/create-portfolio.png) |

Each portfolio has its own wallets, exchange connections, API keys, settings, sync status and history. You can switch between your portfolios without signing in again. **Sign out** ends your session in this browser across all portfolios.

Select the pencil beside the active portfolio to rename or delete it. Deleting requires typing the exact name and permanently removes its data. Keep at least one portfolio. [Back up the volume](#back-up-your-data) before deleting data or upgrading.

### Accounts and security

Open your avatar in the top bar.

| Profile Settings | Security Settings |
| --- | --- |
| ![Change username or select an emoji or NFT](docs/screenshots/profile-settings.png) | ![Change password or enroll a passkey or authenticator app](docs/screenshots/security-settings.png) |

- **Profile Settings** lets you rename your account and choose an emoji or an NFT from your portfolios. For **My NFTs**, enable **Settings → Show NFT artwork** in the relevant portfolio and refresh the wallet. Only synced holdings with artwork qualify. Uploads, manual entries and pasted URLs are unavailable.
- **Security Settings → Change password** re-encrypts all your portfolios. Username, password and sign-in method changes require identity verification and sign out other sessions.
- **Add passkey** registers a device or security key. FolioDock requires a hostname for [passkeys](https://developer.mozilla.org/en-US/docs/Web/API/Web_Authentication_API). Use a consistent HTTPS hostname and set [`FOLIODOCK_ORIGIN`](#configuration) behind a reverse proxy. If you access FolioDock by IP address, use an authenticator app for two-step verification.
- **Add authenticator** displays a QR code and a manual setup key. Enter a six-digit code from your app to finish. Each code works once. Wait for a fresh code before verifying another change.
- After enabling either method, sign in with your password and **one** saved method. Choose **Generate recovery codes** and save them offline. Each recovery code works once in place of a second factor. The trash icon removes a method. Removing the last method disables two-step verification and clears recovery codes.
- **Users** appears only for the original administrator, even after a rename. It lists usernames and lets the administrator permanently delete another account after confirmation. Deletion ends that user's sessions and removes their saved portfolios. Administrators cannot open other people's portfolios, see their keys or reset passwords. New users register themselves.

> [!IMPORTANT]
> **Save your password.** There is no password reset. Passkeys and recovery codes still require the password that decrypts your data. If you lose every second factor and all recovery codes, you cannot sign in.

### Registration and demo

Open your avatar → **Server Settings** as the administrator. Choose a mode and select **Save server settings**. Confirm your identity with your password and any enabled second factor.

| Mode | Who can create an account |
| --- | --- |
| **Open** (default) | Anyone who can reach this installation. |
| **Invite only** | Anyone with a valid single-use invitation code. |
| **Closed** | Nobody. Existing users can still sign in. |

In **Invite only** mode, select **Generate invite code** and confirm your identity. Choose **Copy invite link** and send it privately. The recipient opens the **Create account** page with the invitation code filled in. This works with either demo setting. If clipboard access is unavailable, select and copy the displayed link manually. **Copy code** is available for people who prefer to enter it themselves.

| Administrator | Recipient |
| --- | --- |
| ![Generated invitation with link and code copy buttons](docs/screenshots/invite-link.png) | ![Sign-up form with a sample invitation code prefilled](docs/screenshots/invite-signup.png) |

The link and code share one invitation. Opening the link does not redeem it. A successful registration uses it once. Unused invitations expire after seven days. Save the link before choosing **Done** because only a digest is kept. To replace a lost link, revoke its invitation with the trash icon and generate another. Switching away from **Invite only** revokes all unused invitations.

Links use [`FOLIODOCK_ORIGIN`](#configuration) when set, otherwise the address in your browser. Check that the recipient can reach the server at that address and port. The code goes in the [URL fragment](https://developer.mozilla.org/en-US/docs/Web/URI/Reference/Fragment), which browsers omit from the initial HTTP request. FolioDock clears it from the address bar and submits it only when the recipient creates their account. If you reload, reopen the original invitation to fill in the code again.

**Display demo portfolio** is off by default. Enable it to show a clearly labeled sample dashboard to signed-out visitors. The upper-right controls reflect the registration policy. The demo uses sample holdings and prices, with no access to saved portfolios, credentials or provider accounts.

![Public demo with Log in and Sign up free in the upper right](docs/screenshots/public-demo.png)

### Outbound proxy

Open your avatar → **Proxy Settings**. All users, including the administrator, can route their own portfolio requests through an HTTP or HTTPS proxy that supports [HTTP CONNECT](https://github.com/nodejs/undici/blob/main/docs/docs/api/ProxyAgent.md).

1. Enter the proxy origin, for example `https://proxy.example.org:8443`. Enter any username and password in the separate fields. Use a trusted HTTPS proxy when supplying credentials.
2. Choose **Save proxy** and verify your identity. The setting applies to all your portfolios and signs out your other sessions. Credentials are encrypted with your account. Re-enter them when editing the proxy.
3. Select **Test proxy** to request [Kraken's public server time](https://docs.kraken.com/api/docs/rest-api/get-server-time/) without sending an exchange key. If the test fails, check the proxy, its credentials and any provider restrictions. Select **Remove proxy** to return to direct connections.

| Administrator controls | Each user's outbound connection |
| --- | --- |
| ![Registration, demo and invitation options](docs/screenshots/server-settings.png) | ![Proxy settings with optional authentication](docs/screenshots/proxy-settings.png) |

Wallet and exchange syncs, automatic refreshes, price history, live market streams, remote icons and NFT requests use the saved proxy. **If it fails, requests cannot fall back to a direct connection.** Browser traffic to FolioDock and local DNS checks for proxy and artwork addresses stay separate. Artwork hosts must still resolve to public addresses. An outbound proxy can see destination addresses. Use one you trust.

For a private proxy on the same Docker network or LAN, the server operator must explicitly allow its exact origin in [Configuration](#configuration). For example, set `FOLIODOCK_TRUSTED_PROXIES=http://proxy:3128`, recreate the container, then enter the same URL in Proxy Settings. Only allow dedicated proxies that every account on this server may contact.

### Wallet inputs

| Network | What to enter | What to expect |
| --- | --- | --- |
| EVM | A public address starting with `0x` followed by 40 hexadecimal characters | Choose [All EVM networks](#all-evm-networks) for a broad scan or select one network such as Robinhood Chain. |
| Bitcoin | One mainnet address, or an account-level `xpub`, `ypub` or `zpub` | For an xpub, match the address type in your wallet. The default is Native SegWit (`bc1q`). Choose Nested SegWit (`3`), Legacy (`1`) or Taproot (`bc1p`) if applicable. A ypub selects Nested SegWit and a zpub selects Native SegWit. |
| Cardano | A `stake1…` address or 56-character stake key hash for the whole account, or a payment address for one address | A delegated stake account appears in **Staking**. Its total includes associated UTxOs and available rewards once. Adding the payment addresses separately would count overlapping funds twice. |
| Injective | An `inj1…` account or its corresponding `0x…` address | Liquid INJ appears in Assets. Open **Staking** to see delegated INJ, unbonding amounts and pending INJ rewards. |
| NEAR | An account name, a 64-character hexadecimal implicit address, or a public `ed25519:…` key | A public key resolves to its implicit address. For a named account, enter its name to see its delegated, unbonding and withdrawable NEAR in **Staking**. |

Bitcoin discovery runs on your server. The extended public key stays in your encrypted workspace. Explorers receive batches of derived addresses and can link them. Avoid separately tracking addresses covered by the same extended key. Each receiving and change branch stops after 20 consecutive addresses without activity. A safety limit of 500 addresses per branch and a time budget keep very large scans bounded. An incomplete scan leaves the last saved balance in place.

### Appearance

Open [**Settings → Theme**](docs/screenshots/settings.png) and choose [**Light**](docs/screenshots/dashboard-light.png), [**Dark**](docs/screenshots/dashboard.png) (the default) or **Auto**. Auto follows your device, even if it switches themes while FolioDock is open. The FolioDock logo changes with the theme. On a phone, open the [mobile menu](docs/screenshots/mobile-menu.png) to find **Settings**.

Your choice takes effect immediately. This browser remembers it across portfolios, accounts, the demo and the sign-in screen. You can choose a different theme on each device.

### Assets and totals

Choose **All networks** on Overview, Assets or Wallets to focus on one blockchain. Overview and Assets also let you choose an exchange. Use the **×** beside the selection to clear it. [See a wallet filtered to Base](docs/screenshots/filtered-wallet.png). For wallets spanning multiple networks, filtered charts start with the first snapshots saved by this version. Older snapshots still appear in the full portfolio.

Matching holdings share a row. For example, ETH on Ethereum and Base appears with both network badges, plus Coinbase or Kraken badges if you also hold it there. Click the row to see each location, account, quantity and value. A matching ticker alone cannot merge two unrelated contracts.

![ETH details with the balance split across Ethereum, Base, Coinbase and Kraken](docs/screenshots/asset-locations.png)

**24h %** shows the daily price change by default. **Price** is the current unit price and **Value** is what you own at that price. Switch to [P&L or From entry](#average-entry-and-trade-pl) to compare exchange returns. The change column always shows a percentage. A dash means there is no reliable comparison.

Open **Assets** or an individual wallet or exchange to switch between **Tokens**, **Stocks** and **NFTs**. Each tab shows its own subtotal. Stocks include recognized xStocks, Robinhood stock tokens and manual stock entries. To enter a holding yourself, open an account and choose **+ Position**.

| Setting | How it works |
| --- | --- |
| **Minimum asset value (USD)** | Enter `0.10` to hide tokens and stocks worth less than ten cents from Assets, wallet and portfolio totals, allocation, P&L and Biggest movers. A holding worth exactly $0.10 stays visible. FolioDock combines matching balances across accounts before comparing the unrounded value. For example, two $0.06 balances of the same asset count as $0.12. NFTs, staking, DeFi and debts remain visible. |
| **Include NFT values in portfolio totals** | Off by default. Turn it on to include NFT estimates and manually entered prices in portfolio and wallet totals, allocation and history. A collection floor is an estimate. The individual NFT may sell for a different amount. |
| **Show NFT artwork** | Off by default. Turn this on to load artwork through your server. If an image is missing, refresh the wallet and reopen the NFT. Open **Assets → NFTs** and select a card for a larger preview. |

[View Settings with a $0.10 minimum](docs/screenshots/settings.png)

A positive minimum also hides unpriced tokens and stocks. An NFT with no market price still appears under **NFTs**. The filter keeps the underlying balances and applies to each snapshot separately. Older snapshots from before 0.3.0 lack individual values, so the filtered portfolio chart skips them. Set the minimum back to `0` to restore all assets and the full chart. Hidden manual entries remain editable on their account.

### Average entry and trade P&L

**Set an average yourself** by opening **Assets → Tokens** or **Stocks** and selecting a holding. Choose **Add average entry** or **Override average entry**, enter the USD cost per unit and select **Save entry**. The view switches to **From entry**. For example, an entry of $80 and a market price of $100 give a 25% unrealized gain.

[![A custom USD entry for ETH held in two wallets and two exchanges](docs/screenshots/manual-entry.png)](docs/screenshots/manual-entry.png)

The override applies to every matching unit in this portfolio, including new deposits. It survives refreshes, restarts and balance changes until you choose **Edit manual entry → Use automatic**. Prices, portfolio value, imported trades and realized gains stay unchanged. Without matched trades, **P&L** can estimate the period’s return using today's quantity and an opening quote. A manual entry alone cannot establish a purchase date.

**Import entries automatically**

1. In **API keys**, use a [Coinbase View key](https://docs.cdp.coinbase.com/api-reference/advanced-trade-api/rest-api/orders/list-fills) or a Kraken Spot key. On Kraken, keep **Query Funds** for balances and add [**Query closed orders & trades**](https://docs.kraken.com/api-reference/account-data/get-trades-history) and [**Query ledger entries**](https://docs.kraken.com/api-reference/account-data/get-ledgers-info). Keep trading, transfers and withdrawals disabled.
2. Connect the exchange under **Exchanges** if needed, then select **Refresh balances**. FolioDock checks Kraken’s ledger for [instant purchases and sales](https://support.kraken.com/in/articles/how-to-use-our-api-for-taxes). If Coinbase Advanced fills leave a balance unexplained, it also checks [retail transactions](https://docs.cdp.coinbase.com/coinbase-app/track-apis/transactions) for that asset.
3. Add any [receiving wallets](#wallet-transfers-and-receipt-prices) to the same portfolio. In **Assets**, choose **5m**, **1h**, **24h**, **7d**, **30d**, **90d** or **1y**. Select an asset to see its average entry and covered quantity. Expand **Trade breakdown** for remaining cost, unrealized gains and realized gains across imported sales.

| View | What the percentage measures |
| --- | --- |
| **Price** | The change in the asset’s market price over the selected period. This is the default. |
| **P&L** | The gain or loss during the period, including sales and reported fees, divided by opening market value plus purchases and external deposits. Buying more units does not create a gain. |
| **From entry** | The unrealized gain or loss on remaining units divided by their cost. The time range changes the chart. The percentage always uses the current average entry. |

Each exchange has its own moving average. For example, buying two units for $100 each and another for $130 gives an average of $110 before fees. Selling one for $150 realizes $40 and leaves two units at $110 each. Selling the last unit resets the cost for the next purchase. When several exchanges match, the combined average weights each by the quantity still held.

On **Overview** or an account page, select **Trade P&L** above the balance chart. Choose **From entry** for the combined unrealized gain on covered holdings. The period view uses the quantities held at each point for matched trades, including positions sold during the period. The gain equals ending value plus net sale proceeds and external outflows minus opening value, purchase costs and external inflows. **Balance** shows the full portfolio value, including deposits and withdrawals.

| Trade P&L over time | Average entry and sales |
| :---: | :---: |
| [![Trade P&L for matched exchange positions](docs/screenshots/trade-chart.png)](docs/screenshots/trade-chart.png) | [![Asset detail with exchange averages and realized and unrealized gains](docs/screenshots/trade-detail.png)](docs/screenshots/trade-detail.png) |

**Coverage and estimates**

- Exchange purchase prices require spot transactions that reconcile with the balance after withdrawals. USD is the reporting currency. USDC and USDT trades use an estimated $1 conversion. Some Coinbase retail trades use the reported USD equivalent. Crypto swaps without a supported dollar quote and margin positions are outside this calculation.
- An asterisk marks a period estimate or partial coverage, such as a wallet with incomplete records alongside a matched exchange position. Only covered units contribute to the return. A dash can mean missing permissions, transfers, rewards, an incomplete trade record or a missing price. Kraken Earn can share an average with spot balances. Sales on that combined balance count once in the exchange chart.
- Public [Kraken](https://docs.kraken.com/api-reference/market-data/get-ohlc-data) and [Coinbase](https://docs.cdp.coinbase.com/api-reference/exchange-api/rest-api/products/get-product-candles) price history, saved prices and available token or stock references provide comparisons. Market coverage varies by interval. Live quotes update the value of current holdings. Refresh balances to import new trades.
- Imports are bounded per refresh at 24 pages each for Kraken trades and ledger entries, 8 withdrawal status pages, 30 pages for Coinbase fills, and up to 12 pages per retail account for 24 Coinbase assets. The first Kraken import can take several minutes on large accounts. FolioDock [paces history requests](https://docs.kraken.com/exchange/guides/rest/ratelimits) and can reuse older pages in memory for up to six hours if the newest page is unchanged. If an import fails, check **API keys → API status** and the exchange warnings. Balances remain available. Treat returns as portfolio estimates and keep exchange statements for tax reporting.

### Wallet transfers and receipt prices

**After upgrading**, connect the sending exchange and add your receiving wallet to the **same portfolio**. Choose **Refresh balances** for the full portfolio. Go to **Assets → From entry** and click the asset. Expand **Wallet receipts** to see dates, quantities, matched purchases and estimated prices. The app version appears at the bottom of the dashboard.

![A Bitcoin wallet with a matched Kraken transfer and a receipt estimated from a historical Coinbase quote](docs/screenshots/wallet-entry.png)

- **Matched purchase.** FolioDock checks [Kraken withdrawal history](https://docs.kraken.com/api-reference/funding/get-status-of-recent-withdrawals) and [Coinbase sends](https://docs.cdp.coinbase.com/coinbase-app/track-apis/transactions), including relevant Coinbase accounts that now hold zero units. Keep withdrawal permissions disabled. Kraken’s **Query ledger entries** permission covers the withdrawal lookup.
- **Matching rules.** The asset, amount and available transaction identifiers must agree. When transaction IDs are missing, FolioDock can match a unique destination and amount within a day. If an explorer has no records, withdrawals to a unique verified destination can qualify when they explain the whole balance. The detail shows whether the match used the transaction or destination. A matching ticker alone is insufficient.
- **Average entry.** A withdrawal carries the moving average at the time of departure. If you buy two ETH for $2,000 each and move one ETH to a wallet when ETH trades at $3,000, both units retain a $2,000 average entry before fees. The transfer realizes no sale. The wallet’s **From entry** return includes gains since purchase. Its **P&L** measures the period in that wallet. The combined return counts the original investment once when both linked sides are included.
- **Receipt estimate.** If no purchase matches, FolioDock looks up a market price at each confirmed deposit time. It tries a recent saved price, [Coinbase minute candles](https://docs.cdp.coinbase.com/api-reference/exchange-api/rest-api/products/get-product-candles), available [Kraken candles](https://docs.kraken.com/api-reference/market-data/get-ohlc-data) and [DefiLlama](https://api-docs.defillama.com/) historical quotes within an hour. Supported stock tokens use an available underlying reference bar, which may be from the previous trading day. The receipt and quote times appear in local time. An estimate can differ from what you originally paid.
- **Coverage.** Wallet history includes supported EVM native and ERC-20 assets via Etherscan, Blockscout or [Routescan](https://docs.routescan.io/getting-started/migrate-from-etherscan), Solana and SPL assets, Bitcoin addresses and derived extended-key addresses, and supported native balances on XRP Ledger, Cardano, NEAR, Cosmos and Blockbook networks. Availability varies by network, provider, account activity and token. Wallet-held liquid staking tokens and recognized Jupiter tokens keep their entry history. **Manual tracking only**, NFTs, direct validator stakes and other protocol positions skip the purchase-price scan. [Reward history](#how-earnings-are-calculated) uses a separate calculation.
- **Missing entry.** Review the reason in the asset detail and **API keys → API status**. A busy wallet, provider limits, staking rewards, missing prices or a partial history can prevent reconciliation. Automatic scans have a time and page limit. Repeated refreshes can reuse confirmed history for unchanged balances for up to six hours. When a quote is missing, a matched purchase can still show **From entry** even if the period return is unavailable.

### Staking and liquidity pools

On **Overview**, **Staking** and **DeFi positions**, **Avg. APY** weights positions by their current USD value. For example, $1,000 at 4% and $3,000 at 6% give a 5.50% average and an estimated $220 per year. **Est. yearly** also includes simple APRs, using the midpoint of a range. APRs stay out of the APY average. Both figures skip missing rates, missing prices, partial pool values and debts. The info icon shows coverage. Estimates assume unchanged prices and rates.

- **Jupiter** shows spendable JUP from Solana, Coinbase and Kraken under **Assets → Tokens**. JUP locked in [Jupiter Vote](https://vote.jup.ag/) stays under **Staking**. JupSOL is a separate liquid staking token. Governance rewards and APY can be unavailable.
- **Vaults** include [JUICED](https://developers.jup.ag/docs/jupusd/juiced) and [other Jupiter Lend receipts](server/jupiter-lend.json). Select a vault to see available details, including the deposit asset, rate, yearly estimate and earnings source. Both **Overview** and **DeFi positions** include vaults in a single **Net value**. FolioDock matches receipt tokens to their deposits so the same balance counts once. For a missing position, use **+ Position → DeFi position** to enter the vault name, earned tokens and APY.
- **Total earned** can include activity before you added a wallet. Select **Refresh balances**, then open the stake or vault to check [how earnings are calculated](#how-earnings-are-calculated). A **History** label and a **Since** date indicate a calculation from wallet transactions.
- **Rates** come from the position provider, [Kamino vault metrics](https://docs.kamino.com/build/api-reference/earn/vault-data/vault-metrics) or matched staking pools on [DefiLlama](https://defillama.com/yields). For [supported Solana pools](server/solana-pools.json), xORCA and Jupiter Lend shares, FolioDock can annualize the change in redemption rate after at least seven days. Missing data appears as a dash.

- Open **Staking** to see balances, token rewards, their current USD equivalents and available rates. Select a position for its pool, source and yearly estimate. Add missing balances from the account with **+ Position → Staking**.
- **Liquid staking** includes [xORCA](https://www.orca.so/stake), JitoSOL, mSOL, JupSOL, stETH, wstETH, rETH, sAVAX, kHYPE, stNEAR and LiNEAR. Each recognized holding counts once. FolioDock prefers the token’s market price and can fall back to the redemption value for supported Solana tokens. Open a holding to see the pool and average entry.
- NEAR wallets use [read-only token balances](https://docs.near.org/primitives/ft/standard) for [Meta Pool](https://docs.metapool.app/) and [LiNEAR](https://docs.linearprotocol.org/). These are separate from NEAR delegated to a validator.
- The [deployment list](server/liquid-tokens.json) uses mint and pool identifiers from [Sanctum](https://github.com/igneous-labs/sanctum-lst-list), plus token IDs and platform addresses from [CoinGecko](https://docs.coingecko.com/reference/coins-list). Wallet tokens require a matching deployment on the right chain. Unlisted tokens can remain in Assets. Coinbase and Kraken support selected exchange codes.
- Solana stakes use the delegation's vote account to look up the validator through [Stakewiz](https://api.stakewiz.com/validators) and [Marinade](https://validators-api.marinade.finance/validators). If the name is unavailable, FolioDock shows a previously resolved name or the validator ID. Pool names also appear for NEAR, Cardano, Cosmos chains and supported indexed positions when available.
- For Ethereum validators, add the withdrawal address as an **Ethereum** or **All EVM networks** wallet. Enter the comma-separated validator indices when adding or editing the wallet. FolioDock checks withdrawal credentials before counting an indexed balance. Only track a withdrawal address whose stake belongs to you.
- Open **DeFi positions** and select a liquidity pool to see **Deposits** and **Rewards**. FolioDock uses [Zerion position groups](https://developers.zerion.io/api-reference/wallets/get-wallet-fungible-positions) or [DeBank portfolio items](https://docs.cloud.debank.com/en/readme/api-models/portfolioitemobject) to match the tokens. Set up Zerion for an indexed EVM chain or DeBank for **All EVM networks**. The public RPC scan alone cannot identify Uniswap pools.
- After upgrading, refresh your accounts and check for overlap with manual entries. Separate Staking and DeFi charts start with new snapshots. Your overall balance history is preserved.

#### How earnings are calculated

For a supported position, FolioDock checks the wallet’s transactions back to the first identifiable deposit. It subtracts deposits from the current redeemable balance and adds withdrawals. If you deposited 100 USDC, withdrew 25 and have 83 left, the vault earned 8 USDC. The USD equivalent uses current prices. Earnings and yearly estimates never increase your balance a second time.

| Position | History used |
| --- | --- |
| Native SOL | [Stake account transactions](https://solana.com/docs/rpc/http/getsignaturesforaddress), including account funding, rent, top-ups, splits and withdrawals. |
| xORCA, Solana stake pools and Jupiter Lend (including JUICED) | [Orca events](https://github.com/orca-so/xorca/blob/main/solana-program/src/event.rs) and direct deposits or withdrawals matched to the token accounts. [Supported stake pools](server/solana-pools.json) require identifiable SOL transfers. |
| Kamino Earn | [Wallet transactions](https://docs.kamino.com/build/api-reference/earn/user-data/user-transactions) matched to the vault, deposit token and outstanding shares. |
| Jupiter Vote | Confirmed JUP rewards credited by the ASR distributor to this voting escrow. Other airdrops are excluded. |
| Ethereum and Avalanche | Ethereum stETH balance changes after accounting for transfers. For wstETH, rETH, cbETH and weETH on Ethereum and sAVAX on Avalanche, FolioDock compares redemption rates at the transfer blocks with the current rate. |
| Supported Cosmos chains, including Injective | Recorded reward withdrawals for the validator plus the current pending amount. |

**Coverage varies.** An old transaction, a swap, an unpriced transfer, queued withdrawals or a provider limit can prevent verification. Scans are bounded by time and activity, including up to 240 successful Solana transactions per position and 100 matching EVM transfers. For unchanged balances, FolioDock can reuse verified deposits and withdrawals for up to an hour.

- **Reported** uses figures supplied by the provider, including [Jupiter Lend](https://developers.jup.ag/docs/api-reference/lend/earn/earnings), [Kamino](https://docs.kamino.com/build/api-reference/earn/user-data/user-vault-pnl), Cardano and Kraken Earn.
- **Tracked earnings** can cover only part of the position’s history. The details identify observed changes or the last verified figure. Claims or transfers between refreshes can affect these amounts.
- **Estimated** includes NEAR pool balances less indexed net deposits. **Manual** uses an amount you entered. A dash means there is no usable figure.

#### Kraken Earn

If Kraken is already connected, select **Refresh balances** and open **Staking**. To connect for the first time, save a Kraken Spot key with **Query Funds** under **API keys**, then choose **Exchanges → Connect exchange → Kraken**. Leave trading, withdrawals and transfers disabled. FolioDock never moves funds.

- **Kraken Earn** shows active [allocations](https://docs.kraken.com/api-reference/earn/list-earn-allocations) including Auto Earn. Open a row to see the strategy, total rewards in tokens and Kraken’s [estimated APR](https://docs.kraken.com/api-reference/earn/list-earn-strategies) where available. The displayed APR is an annual rate before compounding. A dash means Kraken did not provide that information.
- The remaining spot amount stays in **Assets**. For example, if you have 120 DOT including 100 DOT in Earn, Staking shows 100 DOT and Assets shows 20 DOT. Previously credited rewards do not increase the portfolio total a second time. Review any manual positions for overlap.
- If the Earn API fails, FolioDock still shows [balances marked by Kraken](https://docs.kraken.com/api-reference/account-data/get-account-balance) with `.S`, `.M`, `.B` or `.F` under Staking. If balances and allocations disagree, FolioDock keeps the balance and flags the discrepancy. Check the Kraken account’s sync warnings and **API keys → API status** for details.

[![Sample Kraken Earn details showing a bonded DOT position, rewards and estimated APR](docs/screenshots/kraken-earn.png)](docs/screenshots/kraken-earn.png)

### Free price lookups

Choose **Settings → Primary price source** in each portfolio. Saving a new source checks current quotes. **Auto** tries the exchanges first. You can prefer **Kraken**, **Coinbase**, **Jupiter**, **CoinGecko**, **DefiLlama**, **CryptoCompare** or **DEX Screener**. If a provider lacks a usable price, FolioDock tries other sources for that holding. Open a holding to check which provider supplied its price.

Jupiter covers Solana markets. [CoinGecko](https://docs.coingecko.com/reference/simple-token-price) and [DEX Screener](https://docs.dexscreener.com/api/reference) can look up supported mints and contracts. CryptoCompare needs a key under **API keys**. DefiLlama uses a saved Pro key first when available. Your selection applies to automatic prices and leaves manually priced holdings unchanged.

After signing in, turn on **Live prices** in the header to update quotes and recalculate totals, charts and movers. The switch starts off each time you open or reload the app.

![The Live prices switch in the portfolio header](docs/screenshots/live-prices.png)

- **Live** streams USD trades from [Coinbase](https://docs.cdp.coinbase.com/exchange/websocket-feed/channels) and [Kraken](https://docs.kraken.com/api/docs/websocket-v2/ticker/). Active tabs viewing the same portfolio share a server subscription. Only market symbols go to the exchanges for these subscriptions. No exchange keys are required. FolioDock groups trades into half-second updates and highlights price moves. Quiet markets may stay flat.
- The **Live** chart shows up to five minutes in the current tab. Select another time range to see saved history while prices continue to update. Hidden tabs pause streaming. Turning Live off stops the stream in that tab.
- While visible, the dashboard checks the preferred provider and available exchange, Jupiter and Robinhood quotes about every 15 seconds. This covers xStocks, unmatched Solana tokens and markets without an active stream. Other providers fill gaps up to once every two minutes. The server streams up to 100 pairs per venue and automatically reconnects if disconnected.
- If the switch stays at **Live · 15s** with supported pairs, allow outbound connections to `ws-feed.exchange.coinbase.com` and `ws.kraken.com`. If you use a reverse proxy, enable streaming responses without buffering for `/api/stream`. The browser connects only to your FolioDock server for prices.
- Live mode uses the latest saved quantities and keeps manual prices unchanged. Use **Refresh balances** or **Settings → Automatic refresh** for wallet activity, staking rewards, NFT floors, pool balances and exchange deposits or withdrawals.
- To reduce rate limits, FolioDock batches [Coinbase USD products](https://docs.cdp.coinbase.com/api-reference/advanced-trade-api/rest-api/public/list-public-products) and [Kraken tickers](https://docs.kraken.com/api/docs/rest-api/get-ticker-information/). In Auto, Kraken holdings prefer Kraken and other supported assets prefer Coinbase. On-chain tokens are matched by their mint or network and contract address.
- When a token has a price but no daily change, FolioDock looks for a saved unit price within an hour of the 24-hour mark. It can also use [DefiLlama history](https://api-docs.defillama.com/), [Coinbase’s 24-hour opening price](https://docs.cdp.coinbase.com/api-reference/exchange-api/rest-api/products/get-product-stats) or [Kraken’s five-minute history](https://docs.kraken.com/api/docs/rest-api/get-ohlc-data/). These requests use asset identifiers or market pairs.

No key is required for public prices. Open an asset to check the quote source when available. If you run into rate limits, go to **API keys** and add a [Jupiter key](https://portal.jup.ag/) for Solana tokens or a [CoinGecko Demo key](https://www.coingecko.com/en/developers/dashboard) for broader coverage. [NearBlocks](https://nearblocks.io/apis) is optional for NEAR staking. Exchange balances still require read-only exchange credentials.

Midnight on Kraken appears as **NIGHT**. An unavailable price appears as a dash and the holding is excluded from totals until a quote is available. Previously saved prices are marked as stale in sync details.

### xStock market prices

Select **Refresh balances** after upgrading. Under **Assets → Stocks**, open a position to see the current source and 24-hour change. Verified xStocks follow the same primary source and fallback order as tokens. The price can differ from the underlying stock, particularly in thin markets or outside exchange hours.

- FolioDock matches the [Solana mint](server/xstocks.json), [EVM deployment](server/xstocks-evm.json) or Kraken asset code. It combines the same issue across accounts and applies [share multipliers](https://docs.xstocks.fi/developers/multipliers) to raw Solana quantities once.
- Quotes can come from [Kraken’s tokenized USD pairs](https://api.kraken.com/0/public/Ticker?asset_class=tokenized_asset), [Jupiter’s token price](https://developers.jup.ag/docs/price) and other supported token markets. Live Kraken trades update eligible holdings. A quote with less than $1 of reported Jupiter liquidity is skipped.
- If market feeds have no price, FolioDock can use a labeled **Jupiter stock reference**. Its history stays separate from token prices. Robinhood stock tokens retain their own pricing.

### API status and fallbacks

Open **API keys → API status** after a sync. Errors identify the provider and the last check, including failed requests that succeeded elsewhere. Choose **Test saved keys** to check every configured credential, even for providers that the last refresh skipped. Tests use read-only requests and may consume credits. They leave balances unchanged. Keep credentials in **API keys**. No extra Docker environment variables are needed.

| Connection | Use and fallback |
| --- | --- |
| [DefiLlama](https://api-docs.defillama.com/) and [DefiLlama Pro](https://defillama.com/subscription) | Free USD quotes work automatically. A Pro key enables additional quote requests. If a price is missing or the request fails, FolioDock continues to other providers, including the public endpoint. |
| [CryptoCompare](https://developers.coindesk.com/) | Optional CoinDesk Data key for USD quotes on mapped coins. CoinGecko and public price sources can fill gaps. |
| [RouteMesh](https://routeme.sh/) | Save an RPC key for fallback native balances. Keep the management token private. See [additional EVM networks](#additional-evm-networks). |
| [thirdweb](https://thirdweb.com/create-api-key) | Use the [Client ID](https://portal.thirdweb.com/typescript/v5/client) for fallback native balances. Keep the secret key private. |
| [Blockscout](https://docs.blockscout.com/devs/pro-api-responses-and-routes) | A PRO key enables the gateway. If it returns HTTP 402, check the key and remaining credits, then choose **Test saved keys**. FolioDock pauses automatic gateway requests for 15 minutes and tries other sources. It never authorizes a payment. |
| [OpenSea](https://docs.opensea.io/reference/get_nfts_by_account) | Discover EVM NFTs and estimate prices from [collection floors](https://docs.opensea.io/reference/get_collection_stats). If discovery fails, FolioDock tries [Zerion](https://developers.zerion.io/api-reference/wallets/get-wallet-nft-positions) when configured, then Blockscout where available. Blockscout supplies ownership only. |
| [Beaconcha.in](https://docs.beaconcha.in/api-reference/ethereum/validators/balances) | Enter validator indices for free-tier queries or keyless public Beacon node lookups. Automatic discovery by withdrawal address needs a plan supporting that filter. |
| [Monerium](https://docs.monerium.com/api/) | Enter a client ID and secret, or an access token alone. FolioDock reads e-money balances for tracked EVM addresses and checks known contracts via RPC if necessary. Existing token balances on the same chain and contract count once. |

EVM token and DeFi lookups can fall back from DeBank to Zerion and then to explorer and RPC data. Public endpoints cannot reproduce every indexed position. A failed exchange login has no alternate provider for private balances. Check sync details for retained balances, stale prices and incomplete coverage.

### NFT coverage

- **Solana** uses Helius when configured and [Magic Eden](https://docs.magiceden.io/) for public collection data and [floor prices](https://docs.magiceden.io/reference/get_collections-symbol-stats). FolioDock also checks [mint accounts](https://solana.com/docs/rpc/http/getmultipleaccounts) for single-supply collectibles, [Metaplex editions](https://www.metaplex.com/docs/smart-contracts/token-metadata) and [non-transferable Token-2022](https://solana.com/docs/tokens/extensions/non-transferrable-tokens) badges. An NFT can appear without a collection listing or floor price. Each recognized mint appears once under **NFTs**. Soulbound items remain visible at any minimum and have no market price.
- **All EVM networks** checks Ethereum for NFTs by default. OpenSea, Zerion and Blockscout extend the scan to their supported networks. A Blockscout PRO key can enable Robinhood Chain NFT discovery where the plan allows. Individual chain wallets query that network when supported. On Ethereum the token holdings endpoint supplies NFT identifiers and metadata, with a second route available if it fails.
- **Base and Polygon** use public RPCs for native balances, common ERC-20 contracts and previously discovered holdings. Use OpenSea, Zerion or a working Blockscout PRO key to discover new NFTs on these two networks. If discovery fails, FolioDock can check ownership of up to 50 saved items via [ERC-721](https://eips.ethereum.org/EIPS/eip-721) or [ERC-1155](https://eips.ethereum.org/EIPS/eip-1155) per network.
- Discovery is limited to 1,000 NFTs per provider and network, with floor requests for up to 24 collections per network per refresh. Provider coverage, spam filtering and missing metadata may affect results. Unpriced NFTs show a dash and contribute nothing to totals.
- **Artwork privacy** depends on your setting. When enabled, the artwork host or gateway can see the IP address of the server or proxy and the requested file. FolioDock only fetches links associated with your holdings. The [artwork proxy](server/artwork.ts) checks HTTPS destinations, rejects private addresses and redirects, and serves supported PNG, JPEG, WebP and GIF files up to 24 MiB. If a preview is missing or broken on Robinhood Chain or another supported EVM network, FolioDock can query the contract’s ERC-721 `tokenURI` or ERC-1155 `uri` using the contract and token ID. IPFS requests can try Pinata, ipfs.io and dweb.link. Arweave links use arweave.net. Images that require a signature, a redirect or an unsupported format may show a placeholder.

## Configuration

**Docker Compose** loads application settings from `.env` beside `compose.yaml`. Copy [example.env](example.env) for a new installation. **Docker run** can use the same file by adding `--env-file .env` before the image name.

| Setting in `.env` | Default | Purpose |
| --- | --- | --- |
| `FOLIODOCK_TRUSTED_PROXIES` | Empty | Optional comma-separated list of exact private proxy origins including scheme and port. Public proxy addresses work without this setting. |
| `FOLIODOCK_ORIGIN` | Empty | Public origin for invitation links and passkeys, including any nonstandard port, e.g. `https://folio.example.com`. An HTTPS origin also enables secure cookies. |
| `SECURE_COOKIE` | `false` | Set to `true` for HTTPS-only access. |

Both examples use `3000:3000`. The first number is the server port and the second is the container port. If port 3000 is taken, change only the first number in `compose.yaml` or the `docker run` command and use that port in your browser. Run `docker compose up -d` to apply changes to a Compose deployment.

> [!IMPORTANT]
> FolioDock ignores `FOLIODOCK_PASSWORD`. You can remove it from `.env` after saving your current password securely. Keep the `.env` file itself for Compose. Change passwords in **Security Settings**.

For direct access at `http://SERVER_IP:3000` on a trusted network, leave `FOLIODOCK_ORIGIN` blank and keep `SECURE_COOKIE=false`. For HTTPS, use a reverse proxy, keep the backend port private and set `FOLIODOCK_ORIGIN` to the exact public origin.

## Manage your deployment

| Task | Docker Compose | Docker run |
| --- | --- | --- |
| View logs | `docker compose logs -f --tail 100 foliodock` | `docker logs -f --tail 100 foliodock` |
| Stop | `docker compose stop` | `docker stop foliodock` |
| Start again | `docker compose start` | `docker start foliodock` |
| Restart | `docker compose restart` | `docker restart foliodock` |
| Remove container, keep data | `docker compose down` | `docker stop foliodock` then `docker rm foliodock` |

### Back up your data

Stop the service, copy `/data` into a new private directory outside the repository, then start it again. Use the commands for your installation.

**Docker Compose**

```sh
docker compose stop
docker compose cp foliodock:/data "$HOME/foliodock-backup-$(date +%Y%m%d-%H%M%S)"
docker compose start
```

**Docker run**

```sh
docker stop foliodock
docker cp foliodock:/data "$HOME/foliodock-backup-$(date +%Y%m%d-%H%M%S)"
docker start foliodock
```

Back up the **entire** volume, including `users.json`, `portfolio.enc`, `users/` and any legacy access code. Encrypt backups separately. To restore, stop the service, restore the complete backup at the volume root with ownership UID 1000, then start the service. Each person needs the password and second factor valid at backup time. Restoring an older backup can reinstate deleted accounts, invitations and used recovery codes. Review them after restoring.

### Update FolioDock

Back up first and check the [latest release](https://github.com/zamnzim/FolioDock/releases/latest). Keep your data volume and Compose project directory. Existing administrators, including renamed ones, skip setup. Servers upgrading from 0.10.0 retain open registration and start with the demo off. Older single-user portfolios belong to **admin**. Sign in and review **Server Settings** before opening access to others. To roll back, restore the complete pre-upgrade backup.

- **Docker Compose** — Run `docker compose pull`, then `docker compose up -d --wait` in the same project directory to update `latest`. To stay on a specific release, replace `latest` with its version in `compose.yaml`.
- **Docker run** — Pull the new image first. Run `docker stop foliodock` and `docker rm foliodock`. Repeat the [run command](#docker-run) with the new tag, the same volume and your original options.
- **Archive installs** — Load the new archive with `docker load` in place of the pull step, then use the matching tag.

> [!CAUTION]
> `docker compose down -v` deletes the named volume. Compose normally prefixes the volume name with the project name, while the standalone command uses `foliodock-data`. Keep the same volume when recreating a container. Run only one FolioDock instance per volume.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| `denied` or `unauthorized` on pull | Confirm your GitHub account has package access and sign in again with a classic token that has `read:packages`. You can also [load the archive](#get-the-image). |
| Compose cannot find `.env` | Copy [example.env](example.env) to `.env` beside `compose.yaml`. Preserve your original origin, port and HTTPS settings. |
| Port 3000 is in use | Change the host port in [Configuration](#configuration). Keep the container port at 3000. |
| Browser cannot connect | Replace `SERVER_IP` in `curl -fsS http://SERVER_IP:3000/api/health` with your server’s address. Expect `{"ok":true}`. Check that the container is healthy, Docker publishes `3000:3000` and the server firewall allows port 3000 from your network. |
| `/data/setup-code` is missing | The code exists only before setup. On an existing server, sign in using your current credentials. On a new server, check the container logs and volume permissions. |
| Startup fails after an update | Confirm the original complete volume is mounted at `/data`. Restore missing user directory or administrator files from backup. |
| Dashboard shows sample balances | Use **Log in** in the demo banner. The administrator can turn off **Display demo portfolio** in **Server Settings**. |
| NFT appears without artwork | Enable **Settings → Show NFT artwork**, refresh the wallet and open **Assets → NFTs**. If the [artwork hosts](#nft-coverage) are rate-limited, reopen the page later. |
| Missing a Robinhood Chain holding | Refresh the wallet, confirm the address is on mainnet, set the minimum asset value to zero and check [EVM coverage](#all-evm-networks) and API status. |

### Getting help

Use **[GitHub](https://github.com/zamnzim/FolioDock)** to open the repository or **[Report an issue](https://github.com/zamnzim/FolioDock/issues)** to visit the issue tracker. Both links appear in the sidebar, mobile menu, setup wizard and sign-in screen. Review reports and screenshots for private addresses, balances, codes and credentials before posting.

### Support FolioDock

If you’d like to support development, choose **Support FolioDock** in the sidebar or mobile menu. Select **0.01 SOL**, **0.05 SOL**, **0.1 SOL** or **Custom**. Choose **Open in wallet** on your device or scan the QR code with a [Solana Pay](https://solana.com/developers/docs/tools/solana-pay/quickstart/transfer-requests) wallet. You can also copy the address for a manual SOL transfer.

**Donations use real SOL on Solana mainnet, even in the demo.** Verify the amount and the project’s public address in your wallet before approving.

```text
Zy7QtviHVVa8fetRf8s4QZ5QWEySNkTL9cgyiKhNABg
```

FolioDock creates the link and QR code in your browser. Your wallet handles signing and sending. The request contains only the project address, SOL amount and FolioDock label. No server configuration, API key or connection to a tracked wallet is needed.

[View the donation dialog](docs/screenshots/support.png)

## Screenshots

Select any screenshot to open the full-size image. These images use synthetic holdings and a simulated stream of trades.

| Asset holdings | DeFi positions |
| :---: | :---: |
| [![Coin balances, USD values and 24-hour price charts](docs/screenshots/assets.png)](docs/screenshots/assets.png) | [![Uniswap pool expanded to show ETH and USDC deposits and rewards](docs/screenshots/defi.png)](docs/screenshots/defi.png) |
| **Tokenized stocks** | **NFTs** |
| [![Five xStocks with gains and losses in the Stocks tab](docs/screenshots/stocks.png)](docs/screenshots/stocks.png) | [![NFT collection cards with floor estimates and an unpriced holding](docs/screenshots/nfts.png)](docs/screenshots/nfts.png) |
| **Wallet by network** | **Exchange by asset** |
| [![Seven-day wallet history and balances on Ethereum, Base and Arbitrum](docs/screenshots/wallet.png)](docs/screenshots/wallet.png) | [![Three months of Coinbase balance history and allocation across five assets](docs/screenshots/exchange.png)](docs/screenshots/exchange.png) |

### Staking

[![Staking balances, earnings and rates for Lido, NEAR, Solana and Kraken Earn](docs/screenshots/staking.png)](docs/screenshots/staking.png)

### Mobile

| Light mode | Dark mode | Navigation |
| :---: | :---: | :---: |
| [![Mobile overview with the balance chart in light mode](docs/screenshots/mobile-light.png)](docs/screenshots/mobile-light.png) | [![The same sample portfolio in dark mode](docs/screenshots/mobile.png)](docs/screenshots/mobile.png) | [![FolioDock menu with Settings and the portfolio switcher](docs/screenshots/mobile-menu.png)](docs/screenshots/mobile-menu.png) |

Open the menu to [manage wallets](docs/screenshots/wallets-mobile.png), [add API keys](docs/screenshots/api-keys.png) or [change the theme](#appearance).

## Data coverage

### All EVM networks

Choose **Wallets → Add wallet → All EVM networks** and enter one public `0x` address. Already tracking that address? Select **Refresh balances** once after upgrading. Review the wallet's sync warnings and **API keys → API status** for missing or stale results. A broad scan can take longer than a single-chain refresh and sends the address to multiple public providers.

FolioDock checks **50 mainnets for native balances** without an API key. The [network check](scripts/check-evm.mjs) tests each configured RPC for the expected chain ID, a valid balance response and a block less than 24 hours old. A passing check verifies that route at the time of the test. It cannot guarantee future availability or complete token, NFT or DeFi coverage.

- **Robinhood Chain** uses [mainnet ID 4663](https://robinhood.com/us/en/support/articles/robinhood-chain-mainnet/). FolioDock checks ETH, [wrapped ETH and USDG](https://docs.robinhood.com/chain/contracts/) and looks up listed stock tokens even when the wallet holds no ETH. Under **Assets → Stocks**, recognized contracts use the [Robinhood registry and USD quotes](https://docs.robinhood.com/chain/stock-token-apis/). The estimate uses the bid/ask midpoint times the current shares per token. It can differ from a swap price.
- **Tokens** use supported explorers, saved contracts, built-in contracts and the [CoinGecko token directory](https://docs.coingecko.com/reference/coins-list). On supported networks FolioDock batches balance checks with [Multicall3](https://github.com/mds1/multicall3). Discovery is bounded. Wallets without gas may only get common token checks on large networks. To see unpriced holdings, set **Minimum asset value (USD)** to `0`.
- **Indexed positions** can come from DeBank or Zerion. FolioDock checks for missing networks even when an indexer succeeds. If a network fails, the dashboard flags the failure and can keep previously saved balances. Review any manual entries for overlap after upgrading.
- **Native prices** depend on a current listing. FolioDock can use [CoinPaprika](https://api.coinpaprika.com/v1/tickers/go-gochain) for GoChain and [Data Network](https://api.coinpaprika.com/v1/tickers/ip-story) for the Story network. If a price is unavailable, as with Ubiq during testing, the balance can appear without a dollar value.

<details>
<summary>50 mainnets with verified public balance routes</summary>

0G, Adi, Arbitrum, Arc, Astar, Avalanche C-Chain, BNB Chain, Base, Berachain, BitTorrent Chain, Bitlayer, Boba, Celo, Core, Cronos, Energy Web, Ether1 (Etho Protocol), Ethereum, Ethereum Classic, Etherlink, Expanse, Fantom, Flare, GoChain, HyperEVM, Kaia, Linea, Lukso, Mantle, Metis, Monad, Neon EVM, OP Mainnet, Polygon, Robinhood Chain, Rootstock, SEI Network (EVM), Scroll, Shape, Somnia, Songbird, Sonic, Story, Syscoin, Telos, Ubiq, Unichain, Viction, Wanchain and ZKsync.

</details>

#### Additional EVM networks

Of the 21 networks that lacked a verified public route in v0.5.0, two now pass the public balance check. They are included in the 50 above.

| Balance lookup | Networks | What to do |
| --- | --- | --- |
| Public, verified (2) | [Expanse](https://docs.expanse.tech/developer/accessing-contracts-and-transactions), [Ether1 (Etho Protocol)](https://docs.ethoprotocol.com/information/etho-explorer) | Select **Refresh balances**. ETHO had no recent price during testing. Use a minimum asset value of `0` to see unpriced balances. |
| [RouteMesh](https://api.routeme.sh/chains) or [thirdweb](https://thirdweb.com/learn/guides/what-is-rpc-edge-and-how-do-i-use-it), unverified (3) | Velas EVM, ThunderCore, High Performance Blockchain | Add either provider under **API keys** to try a native balance lookup. |
| thirdweb, unverified (8) | Akroma, Atheios, Ellaism, EtherGem, Ethersocial, MIX Blockchain, Musicoin, Pirl | Add a thirdweb Client ID to try a native balance lookup. |
| Manual (8) | Blast, Callisto, DEXON, Moonbeam, Moonriver, POA, Polygon zkEVM, REOSC | Use **Manual tracking only**. No reliable current route was found for these original networks. Some have migrated or shut down. |

**Keyed lookups are conditional.** The 11 additional networks have not been verified with live credentials. A listed network may have a stale or offline upstream. FolioDock checks the network ID and block time before sending the wallet address to a keyed provider. A failed check does not count as a zero balance.

To try a provider, save its credentials under **API keys**, choose **Test saved keys**, then **Refresh balances**. The key test checks access on Ethereum. Check each wallet’s warnings and **API status** for the actual networks reached. For a previously manual wallet, choose the pencil beside its name and select **Enable automatic sync and keep manual positions** if offered. Check for duplicate manual positions after refreshing.

### Other coverage

<details>
<summary>Supported networks, exchanges and DeFi coverage</summary>

For UTXO networks other than Bitcoin, add each receiving and change address you want to follow. No Ledger device pairing is required. See [Wallet inputs](#wallet-inputs) for Bitcoin account discovery.

The network picker includes 167 entries derived from Ledger's currency catalog and an **Other network** option. Catalog entries are address-book choices. Automatic sync depends on the chain, address format, provider plan and protocol. FolioDock does not provide universal Ledger or DeFi coverage. Some networks, especially privacy chains, cannot expose balances from a public address alone.

| Source | What FolioDock reads |
| --- | --- |
| All EVM networks | [DeBank Cloud Pro](https://docs.cloud.debank.com/en/readme/api-pro-reference/user) for wallet tokens and protocol positions when configured, with [Zerion](https://developers.zerion.io/supported-blockchains) as an alternate indexer. Public RPCs and supported explorers supplement partial results. See [network coverage and limits](#all-evm-networks). |
| Single EVM chain | [Zerion positions](https://developers.zerion.io/api-reference/wallets/get-wallet-fungible-positions) where supported. [Etherscan V2](https://docs.etherscan.io/), [public RPCs and selected Blockscout explorers](shared/evm.ts) provide additional balance routes. Token discovery varies by chain. |
| Solana | Public RPC for SOL and SPL Token / Token-2022 accounts, or [Helius](https://www.helius.dev/solana-token-apis) for enriched token metadata and available prices. Jupiter supplies additional metadata and prices. Unrecognized mints may appear by address. |
| Solana DeFi | Public RPC or Helius for native stake accounts, Jupiter Vote and supported staking pools. [Jupiter Lend](https://developers.jup.ag/docs/lend/earn/api) supplies vault data. [Kamino](https://api.kamino.finance/documentation/) supplies lending, liquidity and vault positions. Optional [Vybe](https://docs.vybenetwork.com/docs/solana-defi-positions-api) adds indexed positions and requires a separate paid entitlement. |
| Bitcoin | Confirmed balances from Blockstream, mempool.space, Trezor Blockbook or BlockCypher. Extended keys also use Blockchain.com for batched transaction history checks. See [discovery logic](server/bitcoin.ts). |
| Cardano and NEAR | [Koios](https://developers.cardano.org/docs/get-started/koios/) for Cardano accounts and payment addresses. NEAR mainnet RPC reads liquid and pool balances. [FastNEAR](https://docs.fastnear.com/api/v1/account-staking), NearBlocks and KitWallet help discover pools and deposits. |
| Cosmos networks | [17 configured networks](shared/model.ts) including Injective. Public REST providers and Cosmos Directory supply native balances, staking delegations, unbonding and pending native rewards where supported. See [endpoints](server/cosmos.ts). |
| Other networks | Blockchair, Blockbook and BlockCypher for supported UTXO chains. Public APIs for XRP, TRON, Stellar, Algorand, Sui, Aptos, Tezos, TON, Kaspa, VeChain, Hedera, MultiversX, Stacks, Waves, Filecoin and Flow. See [explorers and RPCs](server/explorers.ts). |
| Coinbase | One [Advanced Trade account connection](https://docs.cdp.coinbase.com/api-reference/advanced-trade-api/rest-api/accounts/list-accounts) per portfolio. Use a Coinbase App ECDSA / ES256 key name and matching API private key in PEM format with View permission only. Includes available and held amounts and [trade history](#average-entry-and-trade-pl) when available. |
| Kraken | One [Kraken Spot API connection](https://docs.kraken.com/exchange/guides/rest/authentication) per portfolio with Query Funds permission for balances. See [average entry](#average-entry-and-trade-pl) for optional trade and ledger permissions. [Kraken Earn](#kraken-earn) appears under Staking with rewards and estimated APR when available. |
| Prices | Tokens and [xStocks](#xstock-market-prices) follow **Settings → Primary price source**. Auto uses Coinbase and Kraken first, then available provider quotes, [Jupiter](https://developers.jup.ag/docs/portal/setup), optional DefiLlama Pro or CryptoCompare, [CoinGecko](https://docs.coingecko.com/reference/endpoint-overview), [DefiLlama](https://api-docs.defillama.com/) and [DEX Screener](https://docs.dexscreener.com/api/reference). Fallbacks depend on network, token identity and market coverage. See [pricing logic](server/markets.ts). |

Public explorers can rate-limit or block requests. Check the account’s sync warnings for incomplete or stale balances. For unsupported assets use **Manual tracking only**, or open an account and select **+ Position**. Enter a quantity and unit price in USD. Use a negative quantity for a liability. For a net USD position, use quantity 1 and the current net value as the unit price, or quantity −1 for net debt. Manual values stay fixed until edited. Check for overlap with receipt tokens or new provider coverage.

</details>

<details>
<summary>How balances, P&L and history are calculated</summary>

- **Total balance** adds visible priced tokens and stocks, staking, net DeFi positions and optionally NFTs. Each liquidity pool contributes its value once. Allocation shows positive gross values. Debts reduce the balance and are omitted from the ring.
- **Total earned** uses [verified wallet history or available provider figures](#how-earnings-are-calculated). If a complete history is unavailable, **Tracked earnings** may include only [observed Solana epochs](https://solana.com/docs/rpc/http/getinflationreward), changes in redeemable tokens or increases in Cosmos pending rewards. Open a position to check its source.
- **Estimated APY** uses the last NEAR epoch and validator commission, recent Cardano pool returns, the last observed Solana epoch, or Cosmos issuance and fees as available. A dash means the provider lacks sufficient data.
- **24h P&L** estimates market movement on current quantities using available 24-hour price changes or comparable local price snapshots. Hover the info icon for coverage. For trade history, realized gains, fees and remaining cost, open [Trade P&L](#average-entry-and-trade-pl).
- **Balance history** includes deposits, withdrawals and changes in coverage. Snapshots use five-minute buckets for two days, hourly buckets for the next 30 days, and daily buckets up to two years. Removing an account also removes its values from history.
- **Biggest movers** ranks coins by absolute daily percentage change. Live sparklines build from local snapshots. An unavailable price or APY is shown as a dash. Verify balances directly with your providers before acting on them.

</details>

<details>
<summary>Privacy and session details</summary>

Each account has its own AES-256-GCM encrypted file with a separate salt and a key derived from that person's password using scrypt. The original admin file remains at `/data/portfolio.enc`. Other accounts use `/data/users/<id>/portfolio.enc`. The unencrypted `/data/users.json` contains usernames, internal IDs, registration policy, demo visibility and invitation digests and expiry times. Each encrypted file includes its portfolios, API credentials, proxy settings, history, avatar and second-factor data. Trust the host operator with the running server, which processes passwords and decrypted data during use.

FolioDock uses an HTTP-only SameSite session cookie. Sessions expire after 12 hours or a restart. Closing a browser tab leaves the session active. Choose **Sign out** to end it immediately. Provider calls and scheduled refreshes run only for users with an active session. The last sign-out, expiry or deletion stops that user's feeds and pending requests. The eye icon only masks amounts on screen.

Address sync sends public addresses to the selected indexers, explorers and RPCs, including fallback providers. For vault earnings, Jupiter Lend and Kamino receive the public wallet address and relevant vault or receipt identifiers. Market providers receive asset identifiers. NFT lookups send addresses and collection identifiers to the relevant providers. The server can request [token icons](server/tokens.ts) from xStocks, Robinhood, Jupiter and Kraken. Contacting NFT metadata and artwork hosts for previews requires enabling **Show NFT artwork**. The browser loads the resulting images from FolioDock. Exchanges receive authenticated read requests for balances, trade history and transfers. Wallet history providers receive public wallet, stake and token account addresses. Reward scans keep the calculated totals and dates in the encrypted portfolio and discard the raw transaction responses after the refresh. Receipt price lookups send the asset identifier and quote interval. The encrypted portfolio stores calculated costs, receipt dates, quantities, quotes and hashed identifiers for matching transfers. The browser receives the calculations and sources. Bitcoin extended keys stay on the server. Public price requests omit quantities, trade IDs and exchange credentials. Manual-only wallets skip network lookups. The dashboard API never returns saved API credentials.

</details>

## Development

<details>
<summary>Build from source or run the development server</summary>

To build the container from a checkout, run the following commands with Git access to the repository.

```sh
git clone https://github.com/zamnzim/FolioDock.git
cd FolioDock
cp example.env .env
docker compose -f compose.yaml -f compose.build.yaml up -d --build
```

For local development without Docker, use Node.js 24.14 or later and npm. The server and client share TypeScript models.

```sh
npm ci
npm run build
npm test
npx playwright install --only-shell chromium
npm run test:ui
npm start
```

Run `npm run check:evm` to test the configured public mainnets with a fixed public example address. It uses no saved wallets or API keys. Run `npm run screenshots` after building and installing Chromium to regenerate the README images from an isolated installation with synthetic data.

For hot reload, run `npm run dev` and `npm run ui` in separate terminals. Vite forwards API requests to FolioDock on port 3000. For a fresh development installation, read the setup code from `data/setup-code`. Use disposable development data.

The [release workflow](.github/workflows/release.yml) tests a version tag, builds Linux amd64 and arm64 images, publishes them to GHCR and attaches `compose.yaml`, `example.env`, compressed Docker archives and checksums to the GitHub release.

</details>

## Credits

FolioDock is distributed under the [GNU GPL v3](LICENSE). The network catalog was adapted from `@ledgerhq/cryptoassets` 13.56.0 with non-mainnet entries filtered and explorer templates adjusted. FolioDock serves [network and coin icons](notices/Logos.md) locally and uses Lucide for interface controls. See [third-party notices](notices). Product names and logos belong to their respective owners.
