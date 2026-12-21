FolioDock 0.13.0 brings staking rewards and vault earnings to **Overview**, **Staking** and **DeFi positions**.

- Find xORCA, JupSOL and JUP locked in Jupiter Vote under **Staking**. Spendable JUP appears under **DeFi positions**, along with JUICED and other Jupiter Lend vault receipts.
- Review the value-weighted average APY and estimated yearly income in USD. The yearly estimate includes published APRs at the midpoint of any range. Positions without a usable value or rate are excluded.
- See earned tokens beside their current dollar value. Open a vault for its name, reported or tracked earnings and rate source. Separate vault totals appear when you also hold other DeFi positions.
- The expanded liquid staking list recognizes 258 Solana mints and 183 EVM contracts. Kamino and other major providers have local logos.

After upgrading, sign in and select **Refresh balances**. Check for any manual entries that now overlap with automatic positions. No new keys or Docker settings are required.

Where a protocol supplies no personal earnings history, FolioDock can track changes in redemption value for supported vaults, xORCA and 241 Solana stake pools from the first successful observation. Transfers between refreshes can affect estimates. A dash means the data is unavailable. Earnings are already reflected in the balance and are never added twice.

### Upgrade

Back up the entire data volume, keep the same mount and use your existing Compose directory. For Compose using `latest`, run the following commands.

```sh
docker compose pull
docker compose up -d --wait
```

Existing accounts skip setup. Sign in with your current credentials. FolioDock no longer reads `FOLIODOCK_PASSWORD`. Remove the old variable once you have saved your password securely. Keep the `.env` file for Compose.

Upgrades from 0.11.x and 0.12.x keep your registration policy and active invites. Earlier versions default to open registration. Review **Server Settings** before exposing the server. If you unexpectedly see setup, check your data volume before continuing.

### New installation

Save `compose.yaml` and `example.env` beside one another. Compose publishes port 3000 on all interfaces. Use `127.0.0.1:3000:3000` for localhost or SSH-only access. Sign in to GHCR if needed.

```sh
test -f .env || (umask 077 && cp example.env .env)
docker compose up -d --wait
docker compose exec foliodock cat /data/setup-code
```

Open http://localhost:3000 on the Docker host or use an SSH tunnel. Enter the one-time code, choose the administrator username and password, and configure registration and demo visibility. Keep the password safe. It cannot be reset.

For an offline install, download the archive for your architecture and load it with `docker load -i <archive>`. Replace `latest` in `compose.yaml` with `0.13.0` and use `docker compose up -d --pull never --wait`.

See the [deployment guide](https://github.com/zamnzim/FolioDock/blob/v0.13.0/README.md) for Docker run, proxy permissions, backups and screenshots.
