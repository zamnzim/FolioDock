FolioDock 0.14.0 moves spendable JUP to **Assets → Tokens** and looks back to the first verifiable deposit for supported staking and vault earnings.

- Your locked JUP remains under **Staking**. JUICED and other Jupiter Lend receipts stay under **DeFi positions**. Existing portfolios update automatically when you sign in.
- **Overview** and **DeFi positions** show a single **Net value** that includes vaults. Average APY, estimated yearly income and individual vault earnings remain visible.
- Select **Refresh balances**, then open a stake or vault. **History** shows earnings from wallet transactions and the **Since** date. Deposits and withdrawals are accounted for separately. Earnings appear in tokens and at their current USD value.
- Supported history includes native SOL, direct xORCA and supported stake pool activity, Jupiter Lend, Jupiter Vote ASR credits, Kamino Earn, supported Cosmos delegations, stETH and selected Ethereum and Avalanche staking tokens.

History depends on provider coverage, transaction volume and the ability to value transfers. When verification is incomplete, check the position for provider figures, partial tracking, estimates or a dash. No new API keys or Docker settings are required.

### Upgrade

Back up the entire data volume, keep the same mount and use your existing Compose directory. For Compose using `latest`, run the following commands.

```sh
docker compose pull
docker compose up -d --wait
```

Existing accounts skip setup. Sign in with your current credentials. FolioDock no longer reads `FOLIODOCK_PASSWORD`. Remove the old variable once you have saved your password securely. Keep the `.env` file for Compose.

Upgrades from 0.11.x, 0.12.x and 0.13.x keep your registration policy and active invites. Earlier versions default to open registration. Review **Server Settings** before exposing the server. If you unexpectedly see setup, check your data volume before continuing.

### New installation

Save `compose.yaml` and `example.env` beside one another. Compose publishes port 3000 on all interfaces. Use `127.0.0.1:3000:3000` for localhost or SSH-only access. Sign in to GHCR if needed.

```sh
test -f .env || (umask 077 && cp example.env .env)
docker compose up -d --wait
docker compose exec foliodock cat /data/setup-code
```

Open http://localhost:3000 on the Docker host or use an SSH tunnel. Enter the one-time code, choose the administrator username and password, and configure registration and demo visibility. Keep the password safe. It cannot be reset.

For an offline install, download the archive for your architecture and load it with `docker load -i <archive>`. Replace `latest` in `compose.yaml` with `0.14.0` and use `docker compose up -d --pull never --wait`.

See the [deployment guide](https://github.com/zamnzim/FolioDock/blob/v0.14.0/README.md) for Docker run, proxy permissions, backups and screenshots.
