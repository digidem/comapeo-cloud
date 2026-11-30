# @comapeo/cloud

A self-hosted cloud server for CoMapeo.

## Deploying CoMapeo Cloud

CoMapeo Cloud can be deployed using Docker. The official image is `ghcr.io/digidem/comapeo-cloud`, for `linux/amd64` and `linux/arm64`. Tags follow the release version: `0.4.1`, `0.4`, `0` and `latest`, with prereleases under `next`.

> [!NOTE]
> Images up to 0.4.0 were published on Docker Hub as `communityfirst/comapeo-cloud`. Newer releases are only published to GitHub's container registry. To move, replace `communityfirst/comapeo-cloud` with `ghcr.io/digidem/comapeo-cloud` wherever you pull the image; the data directory is unchanged.

### Using Docker

Pull and run the latest version:

```sh
docker run -d \
  -p 8080:8080 \
  -e SERVER_BEARER_TOKEN=<your-secret-token> \
  -v /path/to/data:/usr/src/app/data \
  ghcr.io/digidem/comapeo-cloud:latest
```

To check that an image was built and published by this repository's release workflow, run:

```sh
gh attestation verify oci://ghcr.io/digidem/comapeo-cloud:latest \
  --repo digidem/comapeo-cloud \
  --signer-workflow digidem/comapeo-cloud/.github/workflows/release.yml
```

Or use the [`Dockerfile`](./Dockerfile) to build a Docker image.

Server configuration is done using environment variables. The following environment variables are available:

| Environment Variable         | Required | Description                                                          | Default Value    |
| ---------------------------- | -------- | -------------------------------------------------------------------- | ---------------- |
| `SERVER_BEARER_TOKEN`        | Yes      | Token for authenticating API requests. Should be large random string |                  |
| `PORT`                       | No       | Port on which the server runs                                        | `8080`           |
| `SERVER_NAME`                | No       | Friendly server name, seen by users when adding server               | `CoMapeo Server` |
| `ALLOWED_PROJECTS`           | No       | Number of projects allowed to register with the server               | `1`              |
| `STORAGE_DIR`                | No       | Path for storing app & project data                                  | `$CWD/data`      |
| `SYNC_INACTIVITY_TIMEOUT_MS` | No       | Close a sync websocket that has received nothing for this long (ms)  | `30000`          |

If you are using Nginx to act as a reverse proxy for your CoMapeo Cloud server, ensure your proxy headers are configured to support WebSockets.

### Deploying with fly.io

CoMapeo Cloud can be deployed on [fly.io](https://fly.io) using the following steps:

1. Install the flyctl CLI tool by following the instructions [here](https://fly.io/docs/getting-started/installing-flyctl/).
2. Create a new app on fly.io by running `flyctl apps create`, take a note of the app name.
3. Set the SERVER_BEARER_TOKEN secret via:
   ```sh
   flyctl secrets set SERVER_BEARER_TOKEN=<your-secret> --app <your-app-name>
   ```
4. Deploy the app by running (optionally setting the `ALLOWED_PROJECTS` environment variable):
   ```sh
   flyctl deploy --app <your-app-name> -e ALLOWED_PROJECTS=10
   ```
5. The app should now be running on fly.io. You can access it at `https://<your-app-name>.fly.dev`.

To destroy the app (delete all data and project invites), run:

> [!WARNING]
> This action is irreversible and will permanently delete all data associated with the app, and projects that have already added the server will no longer be able to sync with it.

```sh
flyctl destroy --app <your-app-name>
```
