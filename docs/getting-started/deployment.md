# Deployment

- [Introduction](#introduction)
- [Server Requirements](#server-requirements)
- [Server Configuration](#server-configuration)
  - [Nginx](#nginx)
  - [Apache](#apache)
- [Optimization](#optimization)
  - [Caching Configuration](#caching-configuration)
  - [Caching Routes](#caching-routes)
  - [Running All Optimizations](#running-all-optimizations)
- [Debug Mode](#debug-mode)
- [Maintenance Mode](#maintenance-mode)
- [Deployment Process](#deployment-process)
- [Supervisor for Process Management](#supervisor-for-process-management)

---

## Introduction

When you are ready to deploy your Caramel application to production, there are several steps you can take to ensure your application runs as efficiently as possible. This document covers building a release binary, configuring a reverse proxy, pre-warming caches, and keeping the server process alive under a process supervisor.

> **C++ Note:** Unlike PHP frameworks, Caramel compiles your application to a native binary. There is no interpreter overhead at runtime. The compiled executable contains your routes, middleware, controllers, and business logic, and it starts in milliseconds. The deployment model is therefore closer to a Go or Rust service than to a traditional PHP application.

---

## Server Requirements

Caramel requires the following on your build machine and production server:

| Requirement | Minimum version |
|---|---|
| C++ compiler (GCC or Clang) | GCC 13 / Clang 17 (C++23 support required) |
| CMake | 3.28 or higher |
| OpenSSL | 3.0 or higher |
| SQLite | 3.35 or higher (bundled if not found) |
| MySQL client libs | 8.0+ (optional, for MySQL driver) |
| libpq (PostgreSQL) | 15+ (optional, for PostgreSQL driver) |

On Ubuntu 24.04 or Debian 13 you can satisfy all requirements with:

```bash
sudo apt update
sudo apt install -y \
    build-essential cmake ninja-build \
    libssl-dev libsqlite3-dev \
    libmysqlclient-dev libpq-dev
```

> **C++ Note:** The production server only needs to run the compiled binary and its shared-library dependencies (OpenSSL, libsqlite3, optionally libmysqlclient/libpq). CMake and a C++ compiler are only required on the build machine — not on the server itself if you ship a pre-built binary.

---

## Server Configuration

Caramel's built-in HTTP server listens directly on a TCP port. In production you should place a battle-tested reverse proxy (nginx or Apache) in front of it. The proxy handles TLS termination, static asset serving, and connection queuing while forwarding dynamic requests to the Caramel process.

### Nginx

The following configuration proxies all requests to a Caramel process listening on port 8080. Static files inside the `public/` directory are served directly by nginx without hitting the application binary.

```nginx
server {
    listen 80;
    listen [::]:80;
    server_name example.com;

    # Serve static assets directly — no interpreter overhead for these.
    root /srv/example.com/public;

    add_header X-Frame-Options "SAMEORIGIN" always;
    add_header X-Content-Type-Options "nosniff" always;

    # Static files: try the filesystem first, then proxy to Caramel.
    location / {
        try_files $uri $uri/ @caramel;
    }

    location = /favicon.ico { access_log off; log_not_found off; }
    location = /robots.txt  { access_log off; log_not_found off; }

    # Forward everything else to the Caramel binary.
    location @caramel {
        proxy_pass         http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header   Host              $host;
        proxy_set_header   X-Real-IP         $remote_addr;
        proxy_set_header   X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header   X-Forwarded-Proto $scheme;
        proxy_read_timeout 60s;
    }

    location ~ /\.(?!well-known).* {
        deny all;
    }
}
```

To enable HTTPS, obtain a certificate with Certbot and add an `ssl` server block or use the `certbot --nginx` auto-configuration.

```bash
sudo certbot --nginx -d example.com
```

### Apache

If you prefer Apache, enable `mod_proxy` and `mod_proxy_http`, then add a virtual host:

```apache
<VirtualHost *:80>
    ServerName example.com
    DocumentRoot /srv/example.com/public

    # Serve static files directly.
    <Directory /srv/example.com/public>
        Options -Indexes +FollowSymLinks
        AllowOverride None
        Require all granted
    </Directory>

    # Forward all other requests to Caramel.
    ProxyPreserveHost On
    ProxyPass        /public/ !
    ProxyPass        / http://127.0.0.1:8080/
    ProxyPassReverse / http://127.0.0.1:8080/

    RequestHeader set X-Forwarded-Proto "http"

    ErrorLog  ${APACHE_LOG_DIR}/example.com-error.log
    CustomLog ${APACHE_LOG_DIR}/example.com-access.log combined
</VirtualHost>
```

Enable the required modules and reload:

```bash
sudo a2enmod proxy proxy_http headers
sudo systemctl reload apache2
```

---

## Optimization

Caramel can pre-serialize several resources at deploy time so the running binary does not need to read or parse them on every request.

### Caching Configuration

The `config:cache` command merges all JSON files from your `config/` directory into a single file at `bootstrap/cache/config.json`. On startup the binary loads this single file instead of scanning the directory.

```bash
caramel config:cache
```

> **C++ Note:** In Caramel, configuration caching is a simple file merge — there is no PHP opcode cache or eval involved. The resulting file is plain JSON consumed by the same `caramel::Config` class used at development time.

You can clear the cache with:

```bash
caramel config:clear
```

Do not run `config:cache` in a development environment where you edit config files frequently. Instead, run it only as part of your deployment pipeline.

### Caching Routes

For applications with many routes, caching the route table avoids repeated string parsing on each process start:

```bash
caramel route:cache
```

Clear with:

```bash
caramel route:clear
```

### Running All Optimizations

The `optimize` command runs all available cache-warming steps in one shot:

```bash
caramel optimize
```

To clear all caches:

```bash
caramel optimize:clear
```

---

## Debug Mode

The `APP_DEBUG` environment variable controls how much error detail is exposed to HTTP clients. In production this must always be `false`.

```bash
# .env — production values
APP_ENV=production
APP_DEBUG=false
APP_KEY=base64:your-32-byte-secret-key-here
```

When `APP_DEBUG=false`, Caramel returns generic error pages or JSON error envelopes without stack traces or internal paths. When it is `true`, full C++ exception messages and backtraces are included in responses, which is useful during development but must never reach end users.

> **C++ Note:** Because Caramel is a compiled binary, it does not expose PHP source files or `.env` contents through interpreter errors. However, debug mode can still leak internal implementation details (exception types, file paths compiled into the binary) so the same rule applies — disable it in production.

---

## Maintenance Mode

You can take your application offline for maintenance without stopping the process. The `down` command writes a sentinel file that the `MaintenanceModeMiddleware` checks on every request:

```bash
# Put the application into maintenance mode.
caramel down --message "We will be right back." --retry 60

# Bring it back online.
caramel up
```

While in maintenance mode all HTTP requests receive a `503 Service Unavailable` JSON response:

```json
{
    "message": "We will be right back."
}
```

The `--retry` value is forwarded to clients as a `Retry-After` header. The `--refresh` value adds a `Refresh` header so browsers auto-reload after the given number of seconds.

To add `MaintenanceModeMiddleware` to your application:

```cpp
#include <caramel/foundation/maintenance.hpp>

// In your Application bootstrap:
app.use(caramel::foundation::MaintenanceModeMiddleware{
    "storage/framework/down"
});
```

---

## Deployment Process

The following is a recommended deployment sequence for a Linux production server. Adapt it to your CI/CD tooling (GitHub Actions, GitLab CI, etc.) as appropriate.

### 1. Build the release binary on the build machine

```bash
# Clone or pull the latest code.
git pull origin main

# Configure for a Release build (optimisations on, assertions off).
cmake -S . -B build \
      -DCMAKE_BUILD_TYPE=Release \
      -GNinja

# Compile using all available CPU cores.
cmake --build build --config Release -j$(nproc)
```

The resulting application binary is located at `build/caramel-app`.

### 2. Run pre-deploy checks

```bash
# Run the test suite against the release build.
caramel test

# Verify the binary starts cleanly.
./build/caramel-app --host 127.0.0.1 --port 9999 &
sleep 1
curl -sf http://127.0.0.1:9999/up && kill %1
```

### 3. Ship the binary to the production server

```bash
# Copy the binary (and any assets) to the server.
rsync -az build/caramel-app public/ .env.production \
      deploy@example.com:/srv/example.com/

# Set the correct environment file.
ssh deploy@example.com "
    cp /srv/example.com/.env.production /srv/example.com/.env
    chmod 600 /srv/example.com/.env
"
```

### 4. Run database migrations

```bash
ssh deploy@example.com "
    cd /srv/example.com
    caramel migrate
"
```

> **C++ Note:** Unlike PHP migrations that run through an interpreter, `caramel migrate` builds and executes a native binary. Keep migration files in `database/migrations/` committed to source control.

### 5. Warm caches

```bash
ssh deploy@example.com "
    cd /srv/example.com
    caramel optimize
"
```

### 6. Reload the application process

If you are using Supervisor (see below), send a restart signal rather than killing the process outright so in-flight requests finish:

```bash
ssh deploy@example.com "
    sudo supervisorctl restart caramel-app
"
```

If you are running the binary directly under systemd:

```bash
ssh deploy@example.com "
    sudo systemctl reload-or-restart caramel-app
"
```

### Full deployment script

```bash
#!/usr/bin/env bash
set -euo pipefail

REMOTE=deploy@example.com
APP_DIR=/srv/example.com

echo "==> Building release binary..."
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release -GNinja
cmake --build build -j$(nproc)

echo "==> Shipping binary and assets..."
rsync -az build/caramel-app public/ "$REMOTE:$APP_DIR/"

echo "==> Running migrations and warming caches..."
ssh "$REMOTE" "
    set -euo pipefail
    cd $APP_DIR
    caramel migrate
    caramel optimize
"

echo "==> Restarting application..."
ssh "$REMOTE" "sudo supervisorctl restart caramel-app"

echo "==> Done."
```

---

## Supervisor for Process Management

Caramel's production binary is a long-running process. You should use a process supervisor such as [Supervisor](http://supervisord.org/) to ensure it starts automatically at boot and is restarted if it crashes.

### Installing Supervisor

```bash
sudo apt install -y supervisor
```

### Creating a Supervisor configuration

Create `/etc/supervisor/conf.d/caramel-app.conf`:

```ini
[program:caramel-app]
command=/srv/example.com/caramel-app --host 127.0.0.1 --port 8080
directory=/srv/example.com
user=www-data
autostart=true
autorestart=true
startretries=5
redirect_stderr=true
stdout_logfile=/var/log/caramel/app.stdout.log
stdout_logfile_maxbytes=10MB
stdout_logfile_backups=5
environment=
    APP_ENV="production",
    APP_DEBUG="false",
    APP_KEY="base64:your-32-byte-secret-key-here",
    DB_DATABASE="/srv/example.com/storage/database.sqlite"
```

> **C++ Note:** Environment variables set in the `[program]` block are the idiomatic way to pass runtime configuration to a Caramel application in production. Caramel reads them through its `Env` helpers, which mirror Laravel's `env()` function. See [configuration.md](configuration.md) for details.

### Starting the process

```bash
# Create the log directory.
sudo mkdir -p /var/log/caramel
sudo chown www-data:www-data /var/log/caramel

# Reload Supervisor and start the application.
sudo supervisorctl reread
sudo supervisorctl update
sudo supervisorctl start caramel-app

# Verify the process is running.
sudo supervisorctl status caramel-app
```

### Supervisor for queue workers

If your application dispatches queued jobs, run a dedicated worker process alongside the HTTP server:

```ini
[program:caramel-queue]
command=/srv/example.com/caramel-app queue:work
directory=/srv/example.com
user=www-data
autostart=true
autorestart=true
startretries=10
redirect_stderr=true
stdout_logfile=/var/log/caramel/queue.stdout.log
stdout_logfile_maxbytes=10MB
stdout_logfile_backups=5
environment=
    APP_ENV="production",
    APP_DEBUG="false",
    APP_KEY="base64:your-32-byte-secret-key-here"
```

### Supervisor for the task scheduler

Caramel's scheduler expects to be called once per minute, matching the cron convention:

```bash
# /etc/cron.d/caramel
* * * * * www-data /srv/example.com/caramel-app schedule:run >> /var/log/caramel/schedule.log 2>&1
```

Alternatively, use a Supervisor `[program]` with a one-minute sleep loop if cron is not available:

```ini
[program:caramel-schedule]
command=/bin/bash -c 'while true; do /srv/example.com/caramel-app schedule:run; sleep 60; done'
directory=/srv/example.com
user=www-data
autostart=true
autorestart=true
redirect_stderr=true
stdout_logfile=/var/log/caramel/schedule.stdout.log
```

---

## Related Documentation

- [configuration.md](configuration.md) — Environment variables, config files, and the `Config` API.
- [structure.md](structure.md) — Project directory layout and what each directory contains.
