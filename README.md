# @comapeo/cloud

A self-hosted server for [CoMapeo](https://comapeo.app). CoMapeo mobile and desktop apps can add the server to a project and sync with it over the internet, so that devices which never meet in person can still exchange data. The server also offers an HTTP API for reading a project's data.

## Deploying CoMapeo Cloud

CoMapeo Cloud is distributed as a Docker image, `ghcr.io/digidem/comapeo-cloud`, for `linux/amd64` and `linux/arm64`. Tags follow the release version, for example `1.2.3`, `1.2`, `1` and `latest`. Prereleases are tagged with their version and `next`. For anything you depend on, use a version tag in place of `latest`, so that upgrades happen when you choose.

> [!NOTE]
> Images up to 0.4.0 were published on Docker Hub as `communityfirst/comapeo-cloud`. Newer releases are only published to GitHub's container registry. To move, replace `communityfirst/comapeo-cloud` with `ghcr.io/digidem/comapeo-cloud` wherever you pull the image; the data directory is unchanged.

### Using Docker

```sh
docker run -d \
  --restart unless-stopped \
  -p 8080:8080 \
  -e SERVER_BEARER_TOKEN=<your-secret-token> \
  -v /path/to/data:/usr/src/app/data \
  ghcr.io/digidem/comapeo-cloud:latest
```

The server listens on port 8080 inside the container and keeps all its data in `/usr/src/app/data`. It runs as the unprivileged `node` user (user ID 1000), so a host directory mounted there must be writable by that user, for example with `chown 1000:1000 /path/to/data`. Releases after 0.4.0 also work with a named Docker volume at that path; in 0.4.0 a named volume fails with a permission error.

You can also build the image yourself from the [`Dockerfile`](./Dockerfile).

### Configuration

The server is configured with environment variables:

| Environment Variable         | Required | Description                                                         | Default Value    |
| ---------------------------- | -------- | ------------------------------------------------------------------- | ---------------- |
| `SERVER_BEARER_TOKEN`        | Yes      | Token for authenticating API requests. Use a long random string     |                  |
| `PORT`                       | No       | Port on which the server listens                                    | `8080`           |
| `SERVER_NAME`                | No       | Friendly server name, seen by users when adding the server          | `CoMapeo Server` |
| `ALLOWED_PROJECTS`           | No       | Number of projects allowed to register with the server              | `1`              |
| `STORAGE_DIR`                | No       | Path for storing app and project data                               | `$CWD/data`      |
| `SYNC_INACTIVITY_TIMEOUT_MS` | No       | Close a sync websocket that has received nothing for this long (ms) | `30000`          |

`SERVER_BEARER_TOKEN` protects the HTTP API that reads and writes project data. It is not needed to add a project to the server: anyone who knows the server's address can add one until `ALLOWED_PROJECTS` is reached. Keep that limit as low as you need, and share the address only with the people who should use it.

### HTTPS and reverse proxies

The server speaks plain HTTP, and CoMapeo apps expect to reach it over HTTPS, so run it behind a reverse proxy or a platform that terminates TLS (Transport Layer Security). The proxy must pass websocket upgrades through, and must forward the original host and scheme (the `Host` and `X-Forwarded-Proto` headers), because the server builds the address it gives to apps from them.

### Health checks

`GET /healthcheck` returns 200 when the server is ready. `GET /info` returns the server's name and device ID. Images after 0.4.0 include a Docker `HEALTHCHECK`, so `docker ps` shows whether the container is healthy.

### Data and backups

Everything the server needs is in the storage directory: its identity key and the data of each project. Back up the whole directory. If it is lost, the server comes back with a new identity, and projects that added the old one will no longer be able to sync with it.

### Upgrading

Pull the new image and recreate the container with the same data directory. The server applies any database changes when it starts.

### Verifying an image

Releases after 0.4.0 are built by this repository's automated build and carry a signed record of that, which you can check with the GitHub command-line tool:

```sh
gh attestation verify oci://ghcr.io/digidem/comapeo-cloud:<version> --repo digidem/comapeo-cloud
```

### Deploying with fly.io

CoMapeo Cloud can be deployed on [fly.io](https://fly.io) using the [`fly.toml`](./fly.toml) in this repository, which stores data on a Fly volume and lets the machine sleep when idle.

1. Install the flyctl CLI tool by following the instructions [here](https://fly.io/docs/getting-started/installing-flyctl/).
2. Clone this repository, or download `fly.toml`, and run the remaining commands from that directory. Change `primary_region` in `fly.toml` if you want a region nearer your users.
3. Create a new app on fly.io by running `flyctl apps create`, and take a note of the app name.
4. Set the `SERVER_BEARER_TOKEN` secret:
   ```sh
   flyctl secrets set SERVER_BEARER_TOKEN=<your-secret> --app <your-app-name>
   ```
5. Deploy the released image, optionally setting other environment variables such as `ALLOWED_PROJECTS`:
   ```sh
   flyctl deploy --app <your-app-name> --image ghcr.io/digidem/comapeo-cloud:latest -e ALLOWED_PROJECTS=10
   ```
   Without `--image`, flyctl builds from the `Dockerfile` in your checkout, which may contain unreleased changes.
6. The app should now be running on fly.io. You can access it at `https://<your-app-name>.fly.dev`.

To destroy the app (delete all data and project invites), run:

> [!WARNING]
> This action is irreversible and will permanently delete all data associated with the app, and projects that have already added the server will no longer be able to sync with it.

```sh
flyctl apps destroy <your-app-name>
```

## Development

See [docs/development.md](./docs/development.md) for working on the code and [docs/releasing.md](./docs/releasing.md) for how releases are made. Notes for coding agents are in [AGENTS.md](./AGENTS.md).
