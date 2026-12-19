FolioDock is a self-hosted, read-only portfolio for wallets, exchanges and DeFi.

### Wallet and explorer updates

- Track Injective delegations, unbonding and pending rewards alongside liquid funds. The same lookup covers 16 other Cosmos networks.
- Add Cardano stake addresses and key hashes, or NEAR named accounts, implicit addresses and ed25519 public keys.
- Import Bitcoin account xpubs, ypubs and zpubs. Choose the matching address type for an xpub. Your server derives receiving and change addresses locally. Explorers can link those addresses.
- Load distinct network logos and over 2,000 token icons locally. Base, Arbitrum and Optimism now show their own network logos.
- Use 97 public RPC routes across 52 EVM networks, with Blockscout token checks on 12 single-chain wallets. Public endpoints can rate-limit requests. Open an account to see sync warnings.

### Upgrade

Keep the original data volume and password. For an existing Compose install using `latest`, run `docker compose pull` and `docker compose up -d --wait` in the same directory. If your image is pinned, update the tag to `0.1.1`. Refresh existing wallets after upgrading. Check for overlap with any staking or balances you previously entered manually.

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
