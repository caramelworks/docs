# Caramel Sail

Caramel Sail provides a Docker-based local development environment for Caramel applications. It is a C++ port of Laravel Sail, generating `docker-compose.yml` files tailored to your project's needs and providing CLI commands to manage the environment.

> **Status — Implemented.** `SailConfig`, `ServiceDefinition`, service factory functions (`make_mysql`, `make_pgsql`, `make_redis`, `make_meilisearch`, `make_mailpit`, `make_selenium`), `DockerComposeGenerator`, `SailInstallCommand`, `SailUpCommand`, `SailDownCommand`, `SailPublishCommand`, and `SailServiceProvider` are all fully implemented.

---

## Installation

```bash
caramel install sail
```

The installer:
1. Publishes `config/sail.hpp` with service selection and version settings.
2. Registers `caramel::sail::SailServiceProvider` in `bootstrap/providers.cpp`.
3. Adds Sail CLI commands (`sail:install`, `sail:up`, `sail:down`) to the Artisan dispatcher.

After installation, generate your `docker-compose.yml`:

```bash
caramel sail:install mysql redis
```

Then start the environment:

```bash
docker compose up -d
```

---

## Available Services

Sail can configure the following Docker services:

| Service | Constant | Default Port | Image |
|---------|----------|-------------|-------|
| MySQL | `SERVICE_MYSQL` | 3306 | `mysql/8.0` |
| PostgreSQL | `SERVICE_PGSQL` | 5432 | `postgres:15` |
| Redis | `SERVICE_REDIS` | 6379 | `redis:alpine` |
| Meilisearch | `SERVICE_MEILISEARCH` | 7700 | `getmeili/meilisearch:latest` |
| Mailpit | `SERVICE_MAILPIT` | 1025 (SMTP), 8025 (UI) | `axllent/mailpit:latest` |
| Selenium | `SERVICE_SELENIUM` | 4444 | `selenium/standalone-chrome` |

The default configuration includes MySQL and Redis.

---

## Configuration

After installation, `config/sail.hpp` is published and customizable:

```cpp
#include <caramel/sail/config.hpp>
using namespace caramel::sail;

// In config/sail.hpp
inline SailConfig sail_config() {
    SailConfig cfg;

    // Choose which services to include
    cfg.services = {SERVICE_MYSQL, SERVICE_REDIS, SERVICE_MAILPIT};

    // MySQL settings
    cfg.mysql_database      = "my_app";
    cfg.mysql_user          = "sail";
    cfg.mysql_password      = "password";
    cfg.mysql_root_password = "password";
    cfg.mysql_version       = "8.0";

    // PostgreSQL settings (if using pgsql instead)
    cfg.pgsql_database = "my_app";
    cfg.pgsql_user     = "sail";
    cfg.pgsql_password = "password";
    cfg.pgsql_version  = "15";

    // Redis version
    cfg.redis_version = "alpine";

    // Meilisearch (if using scout)
    cfg.meilisearch_version = "latest";
    cfg.meilisearch_key     = "";  // Set for production

    // Application ports
    cfg.app_port     = 80;
    cfg.app_ssl_port = 443;

    // Docker network name
    cfg.network = "sail";

    return cfg;
}
```

### Custom Port Mappings

Override the default host ports to avoid conflicts:

```cpp
SailConfig cfg;
cfg.ports[SERVICE_MYSQL] = PortMapping{33060, 3306};  // host:33060 → container:3306
cfg.ports[SERVICE_REDIS] = PortMapping{63790, 6379};
```

---

## Generating docker-compose.yml

### Via CLI Commands

```bash
# Generate with specific services
caramel sail:install mysql redis mailpit

# Generate with all services
caramel sail:install mysql pgsql redis meilisearch mailpit selenium
```

### Programmatically

```cpp
#include <caramel/sail/sail.hpp>
using namespace caramel::sail;

SailConfig cfg;
cfg.services = {SERVICE_MYSQL, SERVICE_REDIS, SERVICE_MAILPIT};
cfg.mysql_database = "my_app";

SailInstallCommand cmd;
auto result = cmd.run(cfg, "docker-compose.yml");

if (result.success) {
    std::cout << result.message << "\n"; // "docker-compose.yml written to docker-compose.yml"
} else {
    std::cerr << "Error: " << result.message << "\n";
}
```

### From Service Name List

```cpp
using namespace caramel::sail;

SailInstallCommand cmd;
auto result = cmd.run_with_services(
    {"mysql", "redis"},
    "docker-compose.yml"
);
```

---

## Generated docker-compose.yml

A `SailConfig` with `services = {SERVICE_MYSQL, SERVICE_REDIS}` produces:

```yaml
version: '3'
services:
    caramel.test:
        build:
            context: ./vendor/caramel/sail/runtimes/8.3
            dockerfile: Dockerfile
        image: sail-8.3/app
        extra_hosts:
            - 'host.docker.internal:host-gateway'
        ports:
            - '${APP_PORT:-80}:80'
            - '${VITE_PORT:-5173}:${VITE_PORT:-5173}'
        environment:
            WWWUSER: '${WWWUSER}'
            CARAMEL_SAIL: 1
            XDEBUG_MODE: '${SAIL_XDEBUG_MODE:-off}'
            XDEBUG_CONFIG: '${SAIL_XDEBUG_CONFIG:-client_host=host.docker.internal}'
            IGNITION_LOCAL_SITES_PATH: '${PWD}'
        volumes:
            - '.:/var/www/html'
        networks:
            - sail
        depends_on:
            mysql:
                condition: service_healthy
            redis:
                condition: service_healthy
    mysql:
        image: 'mysql/8.0'
        restart: unless-stopped
        ports:
            - '3306:3306'
        environment:
            MYSQL_ROOT_PASSWORD: 'password'
            MYSQL_DATABASE: 'caramel'
            MYSQL_USER: 'sail'
            MYSQL_PASSWORD: 'password'
            MYSQL_ALLOW_EMPTY_PASSWORD: 'yes'
        volumes:
            - 'sail-mysql:/var/lib/mysql'
            - './vendor/caramel/sail/database/mysql/create-testing-database.sh:/docker-entrypoint-initdb.d/10-create-testing-database.sh'
        healthcheck:
            test: ["CMD", "sh", "-c", "mysqladmin ping -p$MYSQL_PASSWORD"]
            retries: 3
            timeout: 5s
        networks:
            - sail
    redis:
        image: 'redis:alpine'
        restart: unless-stopped
        ports:
            - '6379:6379'
        volumes:
            - 'sail-redis:/data'
        healthcheck:
            test: ["CMD", "sh", "-c", "redis-cli ping"]
            retries: 3
            timeout: 5s
        networks:
            - sail
volumes:
    sail-mysql:
        driver: local
    sail-redis:
        driver: local
networks:
    sail:
        driver: bridge
```

---

## Service Definitions

Each service is represented by a `ServiceDefinition` struct:

```cpp
struct ServiceDefinition {
    std::string name;
    std::string image;
    std::map<std::string, std::string> environment;
    std::vector<std::string> ports;
    std::vector<std::string> volumes;
    std::vector<std::string> depends_on;
    std::string networks_entry;
    std::optional<std::string> healthcheck;
    std::string restart = "unless-stopped";
    std::vector<std::string> extra_lines;
};
```

You can construct a service definition manually and pass it to a custom generator:

```cpp
using namespace caramel::sail;

// Create a custom service (e.g., RabbitMQ)
ServiceDefinition rabbitmq{
    .name  = "rabbitmq",
    .image = "rabbitmq:3-management",
    .environment = {
        {"RABBITMQ_DEFAULT_USER", "sail"},
        {"RABBITMQ_DEFAULT_PASS", "password"},
    },
    .ports   = {"5672:5672", "15672:15672"},
    .volumes = {"sail-rabbitmq:/var/lib/rabbitmq"},
    .networks_entry = "sail",
};
```

---

## Docker Compose Generator

`DockerComposeGenerator` turns a `SailConfig` into a YAML string:

```cpp
#include <caramel/sail/docker_compose.hpp>
using namespace caramel::sail;

SailConfig cfg;
cfg.services = {SERVICE_MYSQL, SERVICE_REDIS};

DockerComposeGenerator gen;
std::string yaml = gen.generate(cfg);

// Write to custom path
std::ofstream f("infra/docker-compose.dev.yml");
f << yaml;
```

> **C++ Note:** Unlike Laravel Sail which ships a pre-written `docker-compose.yml` stub and patches it, Caramel Sail generates the file programmatically from a typed `SailConfig`. This means changes to configuration are immediately reflected on next generation without manual YAML editing — but it also means your `docker-compose.yml` is fully regenerated each time you run `sail:install`.

---

## CLI Commands

Sail registers three Artisan-equivalent commands:

### `sail:install`

Generates `docker-compose.yml` for the given services:

```bash
caramel sail:install mysql redis mailpit
```

Equivalent to calling `SailInstallCommand::run()` with the listed services added to the default config.

### `sail:up`

Starts all containers in detached mode:

```bash
caramel sail:up
```

Internally runs: `docker compose up -d`

### `sail:down`

Stops and removes containers:

```bash
# Stop containers (keep volumes)
caramel sail:down

# Stop containers and remove volumes
caramel sail:down --volumes
```

Internally runs: `docker compose down` or `docker compose down -v`.

---

## Programmatic Commands

All command classes are usable directly in application code, not just via CLI:

```cpp
#include <caramel/sail/commands.hpp>
using namespace caramel::sail;

// Generate and write docker-compose.yml
SailInstallCommand install;
auto r1 = install.run(sail_config());
// r1.success, r1.message, r1.exit_code

// Start containers
SailUpCommand up;
auto r2 = up.run(/*detached=*/true);

// Stop containers
SailDownCommand down;
auto r3 = down.run(/*remove_volumes=*/false);

// Query publishable assets
auto assets = SailPublishCommand::publishable_assets();
// {"runtimes/8.3/Dockerfile", "runtimes/8.2/Dockerfile", ...}
```

### CommandResult

All commands return:

```cpp
struct CommandResult {
    bool        success   = true;
    std::string message;
    int         exit_code = 0;
};
```

---

## Service Provider

`SailServiceProvider` binds the config and commands into the application container at boot:

```cpp
#include <caramel/sail/service_provider.hpp>

// Auto-registered by caramel install sail — do not add manually
// Binds:
//   "sail.config"            → SailConfig (singleton)
//   "sail.compose_generator" → DockerComposeGenerator (singleton)
// Registers CLI commands:
//   "sail:install", "sail:up", "sail:down"
```

---

## Health Checks

Services with health checks (`mysql`, `pgsql`, `redis`, `meilisearch`) are listed under `depends_on` with `condition: service_healthy` for the application container. This ensures the app only starts after its dependencies are ready.

Services without health checks (`mailpit`, `selenium`) are listed as simple dependencies without conditions.

---

## Volumes and Networking

Persistent volumes are created for stateful services:

| Service | Volume |
|---------|--------|
| MySQL | `sail-mysql` |
| PostgreSQL | `sail-pgsql` |
| Redis | `sail-redis` |
| Meilisearch | `sail-meilisearch` |

All containers join the `sail` bridge network by default. The network name is configurable via `SailConfig::network`.

---

## Customizing the Application Container

The application container (`caramel.test`) is built from `vendor/caramel/sail/runtimes/8.3/Dockerfile`. To customize it:

1. Publish the runtime stubs:

```bash
caramel vendor:publish --provider=caramel::sail::SailServiceProvider
```

This copies the Dockerfile stubs to your project. After publishing, the `SailInstallCommand` will note the publishable files:

```cpp
auto assets = SailPublishCommand::publishable_assets();
// Returns:
// "runtimes/8.3/Dockerfile"
// "runtimes/8.2/Dockerfile"
// "database/mysql/create-testing-database.sh"
// "database/pgsql/create-testing-database.sql"
```

2. Edit the published Dockerfile.
3. Rebuild: `docker compose build caramel.test`.

---

## Environment Variables

The generated application container passes through these environment variables from your host shell or `.env`:

| Variable | Purpose |
|----------|---------|
| `APP_PORT` | Host port for the app (default: 80) |
| `VITE_PORT` | Vite development server port (default: 5173) |
| `WWWUSER` | Host user ID passed into the container |
| `CARAMEL_SAIL` | Set to `1` inside the container |
| `SAIL_XDEBUG_MODE` | Xdebug mode (default: `off`) |
| `SAIL_XDEBUG_CONFIG` | Xdebug config string |

---

## Usage with Dusk

To run browser tests with Caramel Dusk, include Selenium in your Sail services:

```cpp
SailConfig cfg;
cfg.services = {SERVICE_MYSQL, SERVICE_REDIS, SERVICE_SELENIUM};
```

The Selenium container (`selenium/standalone-chrome`) exposes ChromeDriver on port 4444. Configure Dusk to connect to it:

```cpp
// config/dusk.hpp
cfg.webdriver_host = "selenium";   // Docker service name
cfg.webdriver_port = 4444;
cfg.base_url       = "http://caramel.test";  // App container name
```

The Selenium container mounts `/dev/shm:/dev/shm` for shared memory access, required by Chrome in Docker.
