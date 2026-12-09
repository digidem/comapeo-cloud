# Telemetry

From 1.0.0, a CoMapeo Cloud server sends Awana Digital a short report once a day. It tells us how many servers are running, which versions of the server and of the apps they see, and roughly how much they are used. We use it to decide which versions need support and fixes, and to show the people who fund CoMapeo that the server is used.

To turn it off, set the environment variable `TELEMETRY=false` and restart the server. It accepts `true` or `false`; anything else stops the server from starting. When it is off, nothing is sent and no telemetry files are created.

## What is sent

One report per calendar month (UTC), sent again each day while the month lasts, so the last one received for a month is its total. Each report has:

| Field                                      | What it is                                                                                                                                                                                                                                                                                       |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| identifier                                 | A random identifier for this server (see [below](#the-identifier))                                                                                                                                                                                                                               |
| `app_version`                              | The version of CoMapeo Cloud                                                                                                                                                                                                                                                                     |
| `report_month`                             | The month the report covers, such as `2026-12`                                                                                                                                                                                                                                                   |
| `core_version`                             | The version of `@comapeo/core` the server uses                                                                                                                                                                                                                                                   |
| `node_version`                             | The version of Node.js, such as `24.22.3`                                                                                                                                                                                                                                                        |
| `arch`                                     | The processor type: `x64`, `arm64` or `other`                                                                                                                                                                                                                                                    |
| `os`                                       | The operating system: for Linux, the distribution if it is one of `almalinux`, `alpine`, `amzn`, `arch`, `centos`, `debian`, `fedora`, `opensuse`, `rhel`, `rocky` or `ubuntu`, otherwise `linux`; or `macos`, `windows` or `other`                                                              |
| `os_version`                               | The version of that Linux distribution, such as `13`. In the Docker image this is the image's own Debian release, not the host's.                                                                                                                                                                |
| `libc`                                     | On Linux, the C library: `glibc` with its version, such as `glibc 2.41`, or `musl`                                                                                                                                                                                                               |
| `distribution`                             | Whether the server runs from the Docker image (`docker`), from the npm package (`npm`) or from a copy of the source code (`source`)                                                                                                                                                              |
| `host`                                     | The hosting service, if the server can tell: `aws`, `aws_ecs`, `azure`, `azure_app_service`, `cloud_run`, `digitalocean`, `fly`, `gcp`, `heroku`, `hetzner`, `linode`, `oracle`, `railway`, `raspberry_pi`, `render` or `scaleway`, otherwise `unknown`                                          |
| `kubernetes`                               | Whether the server runs in Kubernetes                                                                                                                                                                                                                                                            |
| `project_count`                            | How many projects the server holds                                                                                                                                                                                                                                                               |
| `projects_synced_bucket`                   | How many projects synced with the server this month, as a range: `0`, `1`, `2to5`, `6to20` or `21plus`                                                                                                                                                                                           |
| `clients`                                  | The versions of the apps that synced this month. For each: the version of `@comapeo/core` in the app, the app's name, version and platform if the app sends them, and how many projects synced with it as a range (`1`, `2to5` or `6plus`). At most 20 are listed and the rest grouped together. |
| `allowed_projects_set`, `sync_timeout_set` | Whether `ALLOWED_PROJECTS` and `SYNC_INACTIVITY_TIMEOUT_MS` are set. Their values are not sent.                                                                                                                                                                                                  |
| `server_errors_bucket`                     | How many requests failed with a server error this month, as a range: `0`, `1to10`, `11to100` or `101plus`                                                                                                                                                                                        |

The server works out `os`, `libc` and `host` once when it starts, from files on the machine and environment variables. For `host` it checks the variables that hosting services set, such as `FLY_APP_NAME` on Fly.io or `DYNO` on Heroku, then the hardware vendor fields that cloud virtual machines report, then whether the machine is a Raspberry Pi. It makes no network request to find out, and it sends only the names in the table, never the values it read.

App names other than CoMapeo Mobile and CoMapeo Desktop are sent as `other`, without a version. Apps built on a version of `@comapeo/core` that does not yet identify itself to the server are listed with the core version `unknown`.

The first report is sent an hour after the server first starts with telemetry on, then one a day. The server checks whether a report is due every hour and whenever an app syncs, against the clock rather than its uptime, so a server that was asleep or stopped sends when it next wakes. A report that fails to send is tried again a day later. When a month ends, its final report is kept and sent with the next one until it is received, for up to three months.

## What is never sent

The server's name, its address or hostname, its device ID, the names or IDs of projects, anything about the people or devices that sync with it, their IP addresses, and any project data. Nothing about where the server or its users are, including the region a hosting service runs it in.

To count projects that synced, the server keeps their IDs in `telemetry-state.json` in its data directory. Only the count leaves the server.

## The identifier

The identifier is a random number, created the first time the server starts with telemetry on, and kept in the file `telemetry-id` in the data directory. It lets us tell servers apart and see how long they run. It is not derived from anything else about the server.

It stays the same until you delete that file; the server then creates a new one. We considered changing it every month, but with only a few dozen servers each one is close to unique from its other fields anyway, so a changing identifier would only look like protection.

## Where it goes

Reports are sent to `metrics.comapeo.app` and stored in a database run by Awana Digital, which does not store the sender's IP address.

## Seeing what is sent

The report is printed in the server log each time it is sent, so you can see exactly what leaves the server. This is what one looks like:

```json
{
  "event_id": "c0c50f04-197f-85d2-9eaa-554a6f87bdce",
  "stream": "server",
  "event_name": "server_report",
  "subject_id": "6f1c4b0e-8d2a-4c3e-9b7f-1a2b3c4d5e6f",
  "subject_period": null,
  "session_id": null,
  "timestamp": 1795003200000,
  "schema_version": 2,
  "context": {
    "app_id": "comapeo-cloud",
    "app_name": "comapeo-cloud",
    "app_version": "1.0.0",
    "build_version": null,
    "platform": "server",
    "environment": "production",
    "os": "debian",
    "os_version": "12",
    "app_locale": null,
    "device_locales": null,
    "country": null
  },
  "properties": {
    "report_month": "2026-11",
    "core_version": "8.1.0",
    "node_version": "24.22.3",
    "arch": "x64",
    "libc": "glibc 2.36",
    "distribution": "docker",
    "host": "fly",
    "kubernetes": false,
    "project_count": 2,
    "projects_synced_bucket": "2to5",
    "clients": [
      {
        "core_version": "8.1.0",
        "app_name": "CoMapeo-Mobile",
        "app_version": "15.0.0",
        "platform": "android",
        "projects_bucket": "2to5"
      },
      {
        "core_version": "7.4.0",
        "app_name": null,
        "app_version": null,
        "platform": null,
        "projects_bucket": "1"
      }
    ],
    "allowed_projects_set": true,
    "sync_timeout_set": false,
    "server_errors_bucket": "1to10"
  }
}
```

The fields can change in a minor release; this page will list them. `TELEMETRY=false` will keep turning the report off.

## The npm package

Only the server started by the Docker image or the `comapeo-cloud` command sends reports. A program that uses the package's `createServer()` or its Fastify plugin sends nothing.
