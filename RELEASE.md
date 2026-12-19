FolioDock 0.6.0 brings network filters, combined holdings and clearer 24-hour price changes.

- Tokens and stocks show **24h %** in the table and asset details. The dollar columns show current prices and values. Portfolio-wide dollar P&L is still available on Overview.
- Saved prices and public history fill missing daily token changes. A dash means there is no reliable comparison.
- Click a combined holding to see the balances behind its network and exchange badges. Filter Overview, Assets or Wallets to one network. History by chain for All EVM wallets starts with new snapshots.
- Expanse and Ether1 (Etho Protocol) bring public native balance coverage to 50 of 69 EVM networks. **API keys** now supports a RouteMesh RPC key and a thirdweb Client ID. Eleven additional networks have optional lookups that remain unverified with credentials. Eight require manual tracking. See the [network list and setup instructions](https://github.com/zamnzim/FolioDock/blob/v0.6.0/README.md#additional-evm-networks).
- Select **Refresh balances** after upgrading. Set **Minimum asset value (USD)** to `0` if you want to see unpriced balances such as ETHO. Token, NFT and DeFi coverage varies by network.

### Upgrade

Back up your volume before starting the new version. Upgrades from versions before 0.5.0 move existing data into **My portfolio**. Restore that backup if you need to return to an earlier version.

Keep the original data volume and password. For an existing Compose install using `latest`, run `docker compose pull` and `docker compose up -d --wait` in the same directory. If your image is pinned, update the tag to `0.6.0`.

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
