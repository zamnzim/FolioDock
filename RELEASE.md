FolioDock 0.10.0 introduces **separate encrypted user accounts**. Each user has their own portfolios, API keys, history and settings. Provider requests and automatic refresh stop after that user's last session ends.

- Sign in as **admin** with the original `FOLIODOCK_PASSWORD` or the generated password. Other users choose **Create account** on the sign-in page.
- Open your avatar in the header to change your username, choose an emoji or synced NFT, change your password, and manage passkeys and authenticator apps. Passkeys require an HTTPS hostname or localhost. Save single-use recovery codes offline.
- Passwords are required for decryption and cannot be reset. Only the original administrator sees **Users**, with usernames and a delete action. Renaming the administrator keeps this permission.

See the [account guide and screenshots](https://github.com/zamnzim/FolioDock/blob/v0.10.0/README.md#accounts-and-security).

### Upgrade

**Back up the entire data volume** and keep your original `.env` and volume mount. Restrict access to trusted users before starting. Anyone who can reach the login screen can register.

For Compose using `latest`, run `docker compose pull` and `docker compose up -d --wait` in the same directory. Existing portfolios migrate to **admin** automatically. Sign in to resume refreshes. Keep the full volume for future backups, including the user directory. Restore your pre-upgrade backup if you need to roll back.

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

Open http://127.0.0.1:3000 on the host or use an SSH tunnel. On a new installation, sign in as **admin** with the generated password. If you set `FOLIODOCK_PASSWORD`, skip the access-code command and use your configured password instead.

See the [installation and coverage guide](https://github.com/zamnzim/FolioDock#readme) for remote access, API permissions, supported providers, and backup instructions. Network and protocol coverage depends on your providers. Unsupported positions can be recorded manually.
