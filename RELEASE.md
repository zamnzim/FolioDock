FolioDock 0.3.1 fixes Solana collectibles appearing in Tokens.

- Solana NFT discovery now checks mint metadata in addition to Helius and Magic Eden. It recognizes standalone NFTs, Metaplex editions and Token-2022 soulbound badges, including badges issued to multiple owners.
- A recognized collectible appears once under **Assets → NFTs**. Missing collection IDs no longer block discovery. Soulbound badges have no market price.
- Refresh your Solana wallet after upgrading. Set **Settings → Minimum asset value (USD)** to `0` to see unpriced items. No new API key is required.

### Upgrade

Keep the original data volume and password. For an existing Compose install using `latest`, run `docker compose pull` and `docker compose up -d --wait` in the same directory. If your image is pinned, update the tag to `0.3.1`.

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
