FolioDock 0.4.2 restores xStock 24-hour P&L and streams live prices to the dashboard.

- Turn on **Live prices** to follow public Coinbase and Kraken USD trades. The portfolio total, asset prices, movers and P&L update with the market. The **Live** chart shows up to five minutes of activity in the current tab.
- The server shares feeds across tabs, retries interruptions and keeps checking exchange and Jupiter quotes about every 15 seconds. Assets outside the streams update as quotes become available. Manual prices stay fixed.
- Select **Refresh balances** once after upgrading. Open **Assets → Stocks** to see estimated 24-hour gains or losses in dollars and percent. Select a stock to see the comparison price, time and source.
- Jupiter’s underlying reference still sets each recognized xStock’s value. If comparable local history is missing, FolioDock checks public Yahoo Finance history for the underlying stock or ETF. If neither source has a usable comparison, the estimate stays blank. No new keys or settings are required.

### Upgrade

Keep the original data volume and password. For an existing Compose install using `latest`, run `docker compose pull` and `docker compose up -d --wait` in the same directory. If your image is pinned, update the tag to `0.4.2`.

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
