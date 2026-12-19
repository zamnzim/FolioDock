FolioDock 0.4.0 adds live prices, optional NFT artwork and more reliable EVM balance checks.

- Keep **Minimum asset value (USD)** at `0.10` or any other cutoff. **Assets → NFTs** shows all discovered collectibles, including unpriced badges. A separate setting controls whether NFT values count toward totals.
- Turn on **Settings → Show NFT artwork** and refresh your wallet once. The server fetches supported images through a restricted HTTPS proxy. Artwork hosts can see your server’s IP and the requested file. Artwork is off by default.
- Turn on **Live prices** in the header to recalculate your portfolio every 15 seconds while the tab is visible. Coinbase and Kraken quotes are batched. Other price providers fill gaps at a slower cadence. Use a balance refresh for transactions and new positions.
- Ethereum uses a second Blockscout endpoint for token and NFT data. Base and Polygon use public RPCs for common tokens and previously detected holdings. New NFT discovery there requires OpenSea, Zerion or Blockscout PRO.
- If the Blockscout gateway returns HTTP 402, check the PRO key and credits under **API keys**, then select **Test saved keys**. Automatic requests to that gateway pause for 15 minutes.

### Upgrade

Keep the original data volume and password. For an existing Compose install using `latest`, run `docker compose pull` and `docker compose up -d --wait` in the same directory. If your image is pinned, update the tag to `0.4.0`.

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
