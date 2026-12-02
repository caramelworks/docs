# Configuration

- [Introduction](#introduction)
- [Environment Configuration](#environment-configuration)
  - [Env File Format](#env-file-format)
  - [Loading Environment Variables](#loading-environment-variables)
  - [Determining the Current Environment](#determining-the-current-environment)
- [Accessing Configuration Values](#accessing-configuration-values)
  - [Typed Getters](#typed-getters)
  - [Checking for Existence](#checking-for-existence)
  - [Setting Values at Runtime](#setting-values-at-runtime)
  - [Loading JSON Config Files](#loading-json-config-files)
- [Configuration Caching](#configuration-caching)
- [Debug Mode](#debug-mode)
- [Maintenance Mode](#maintenance-mode)
  - [Enabling Maintenance Mode](#enabling-maintenance-mode)
  - [Maintenance Mode Middleware](#maintenance-mode-middleware)
  - [Disabling Maintenance Mode](#disabling-maintenance-mode)

---

## Introduction

Caramel configuration is written in C++, not in PHP arrays or INI files. Each logical config section is a C++ header under `config/` in your project. At runtime, all configuration data lives in a single `caramel::Config` instance that is registered in the service container during application bootstrap.

```cpp
#include <caramel/config.hpp>

// Obtain the config instance from the container.
auto cfg = app->make<caramel::Config>();

// Read a string value with dot-notation.
std::string name = cfg->string("app.name", "Caramel");
```

> **C++ Note:** In Laravel, configuration files are PHP files that return arrays. In Caramel, configuration is registered programmatically in C++ and stored internally as a `caramel::Config::Map` — a `std::map<std::string, Value>` keyed by dot-separated paths. There are no PHP-style `config()` global helper functions; instead you use the typed methods on `caramel::Config` directly or through the `Config` facade.

The `caramel::Config` class is defined in `include/caramel/config.hpp`. Its `Value` type is a `std::variant` that can hold `nullptr`, `bool`, `int64_t`, `double`, `std::string`, `Array` (`std::vector<Value>`), or `Map` (`std::map<std::string, Value>`).

---

## Environment Configuration

It is common to run an application with different settings depending on the environment (local, staging, production). Caramel supports `.env` files for environment-specific overrides using the same `KEY=VALUE` format popularised by the DotEnv convention.

### Env File Format

A `.env` file contains one assignment per line. Comments (lines starting with `#`) and blank lines are skipped. Values may be enclosed in double or single quotes; the quotes are stripped during loading.

```ini
APP_NAME="My Caramel App"
APP_ENV=production
APP_DEBUG=false
DB_HOST=localhost
DB_PORT=5432
# This line is ignored
SECRET_KEY='s3cr3t'
```

> **Security note:** Never commit `.env` files to source control. Each developer and each deployment server should maintain its own `.env`. Add `.env` to your `.gitignore` and document the required variables in a checked-in `.env.example`.

### Loading Environment Variables

Call `load_env` on your `Config` instance, passing the path to the file. Keys are stored exactly as written (upper-case by convention); values are always loaded as strings and are coerced to the requested type at access time.

```cpp
#include <caramel/config.hpp>
#include <filesystem>

caramel::Config cfg;
cfg.load_env(std::filesystem::path{".env"});

// Values arrive as strings — use typed accessors for coercion.
std::string host = cfg.string("DB_HOST", "127.0.0.1");
int64_t     port = cfg.integer("DB_PORT", 5432);
bool        debug = cfg.boolean("APP_DEBUG", false);
```

> **C++ Note:** Laravel's `env()` helper reads PHP's `$_ENV` super-global which is populated by the DotEnv library transparently. In Caramel, `load_env` is an explicit method call you make during bootstrap — typically inside your `AppServiceProvider` or `bootstrap/app.cpp`. Env values are stored in the same `Config` object as all other settings, addressable by their upper-case key names.

You may call `load_env` multiple times. Later values overwrite earlier ones, which makes it straightforward to layer a `.env.local` override on top of a base `.env`:

```cpp
cfg.load_env(".env");
if (std::filesystem::exists(".env.local")) {
    cfg.load_env(".env.local");
}
```

### Determining the Current Environment

Caramel does not impose a specific key name for the current environment, but the idiomatic convention is `APP_ENV`. Read it after loading the env file:

```cpp
cfg.load_env(".env");
std::string env = cfg.string("APP_ENV", "production");

if (env == "local") {
    // Enable additional debug tooling.
}
```

---

## Accessing Configuration Values

All config values are accessible through the `caramel::Config` instance using dot-notation keys. Dot segments traverse nested maps:

```cpp
auto cfg = app->make<caramel::Config>();

// Generic polymorphic get — returns a Config::Value.
caramel::Config::Value val = cfg->get("database.connections.sqlite.database");

// Typed helpers return a concrete C++ type directly.
std::string driver = cfg->string("database.connections.sqlite.driver", "sqlite");
int64_t timeout    = cfg->integer("database.connections.sqlite.timeout", 30);
bool enabled       = cfg->boolean("features.rate_limiting", true);
double threshold   = cfg->number("queue.retry_delay", 1.5);
```

The generic `get` method accepts an optional default `Value`:

```cpp
// Returns the stored value, or a Value holding nullptr if the key is absent.
auto v = cfg->get("app.name");

// Returns the provided default when the key is absent.
auto v2 = cfg->get("app.missing_key", caramel::Config::Value{"fallback"});
```

### Typed Getters

| Method | Return type | Coercion behaviour |
|---|---|---|
| `string(key, default)` | `std::string` | Converts `bool`/`int64_t`/`double` to string; returns default if absent |
| `integer(key, default)` | `int64_t` | Parses string integers; converts `bool`/`double`; returns default if absent |
| `boolean(key, default)` | `bool` | Accepts `"true"`/`"false"`, numeric zero/non-zero, and native `bool` |
| `number(key, default)` | `double` | Parses string floats; converts `int64_t`/`bool` |
| `get(key, default)` | `Config::Value` | No coercion — returns the stored variant as-is |

You can inspect a `Value`'s active type with the `is_*` predicates before calling an `as_*` accessor:

```cpp
auto v = cfg->get("app.tags");
if (v.is_array()) {
    const auto& tags = v.as_array();
    for (const auto& tag : tags) {
        std::cout << tag.as_string() << '\n';
    }
}
```

> **C++ Note:** Laravel's `Config::string()`, `Config::integer()`, etc. throw a typed exception when the stored value cannot be cast. Caramel performs best-effort coercion and returns the default when coercion is not possible — matching the more permissive behaviour of Laravel's `config()` global function.

### Checking for Existence

```cpp
if (cfg->has("mail.smtp.host")) {
    // Key exists (the value itself may still be null).
}
```

### Setting Values at Runtime

Values can be set programmatically at any point. Intermediate map nodes are created on demand:

```cpp
cfg->set("app.name", "Caramel");
cfg->set("app.debug", false);
cfg->set("app.port", int64_t(8080));
cfg->set("database.connections.sqlite.database", ":memory:");
```

Calling `set` on a key that already exists overwrites the previous value.

### Loading JSON Config Files

In addition to `.env` loading, `Config` can ingest a JSON object and merge its keys under an optional prefix. This is the idiomatic way to supply structured configuration sections:

```cpp
// Load from a JSON string, merging under the "app" prefix.
cfg->load_json(R"({
    "name": "Caramel",
    "version": 1,
    "debug": false,
    "allowed_hosts": ["localhost", "127.0.0.1"]
})", "app");

// Equivalent to:
//   cfg->set("app.name",    "Caramel");
//   cfg->set("app.version", int64_t(1));
//   ...

// Load a JSON file; the file stem is used as the prefix by default.
// e.g. "config/database.json" is loaded under the "database" key.
cfg->load_file(std::filesystem::path{"config/database.json"});

std::string driver = cfg->string("database.default", "sqlite");
```

---

## Configuration Caching

For production deployments, you can serialize the entire in-memory config to a single JSON cache file. The cache is loaded with a single filesystem read at startup instead of parsing multiple `.env` files and JSON config files.

**Cache via the Caramel CLI:**

```shell
./caramel config:cache
```

This writes the cache file to `bootstrap/cache/config.json` by default.

**Clear the cache:**

```shell
./caramel config:clear
```

**Programmatic API** (for advanced bootstrap scenarios):

```cpp
#include <caramel/config.hpp>

caramel::Config cfg;

// Build configuration the normal way.
cfg.load_env(".env");
cfg.load_file("config/app.json");
cfg.load_file("config/database.json");

// Persist the merged result.
cfg.save_cache("bootstrap/cache/config.json");

// --- Later, at application startup ---
caramel::Config cached;
cached.load_cache("bootstrap/cache/config.json");
// All keys are now available without re-parsing source files.
```

`save_cache` serialises the entire config to compact JSON and creates any missing parent directories automatically. `load_cache` merges the JSON back at the root level, identical to calling `load_json(contents, "")`. Attempting to load a non-existent cache file throws `caramel::ConfigError`.

> **C++ Note:** Laravel's `php artisan config:cache` works the same way conceptually. One important difference: once a Caramel application is bootstrapped from a cache, calls to `load_env` are unnecessary because all env-derived values were already baked into the cache file at cache-creation time. During local development it is recommended to work without a cache so that config changes take effect immediately.

> **Deployment tip:** Run `./caramel config:cache` as part of your CI/CD pipeline after all env variables have been finalised, and before starting the application server. See [deployment.md](../deployment.md) for a complete deployment checklist.

---

## Debug Mode

Caramel's debug flag controls the verbosity of error responses and diagnostic output. By convention it lives at the `app.debug` key:

```cpp
cfg->set("app.debug", cfg->boolean("APP_DEBUG", false));
```

Or, when loading from a JSON config file (`config/app.json`):

```json
{
    "debug": false,
    "name": "My App",
    "env": "production"
}
```

```cpp
cfg->load_file("config/app.json");  // Loaded under "app.*"
bool debug = cfg->boolean("app.debug", false);
```

> **Warning:** Always set `APP_DEBUG=false` (or `app.debug = false`) in production. When debug mode is enabled, detailed stack traces and configuration values may be returned in HTTP error responses, potentially exposing sensitive information to end users.

Access the debug flag anywhere you have the `Config` instance:

```cpp
auto cfg = app->make<caramel::Config>();
if (cfg->boolean("app.debug")) {
    // Log verbose diagnostics.
}
```

---

## Maintenance Mode

Caramel provides built-in maintenance mode support via `caramel::foundation::MaintenanceModeMiddleware`. When active, all HTTP requests receive a `503 Service Unavailable` JSON response while the rest of the application stack is bypassed.

The maintenance state is stored in a plain JSON file on disk (by default `storage/framework/down`). This file-based approach means maintenance mode is consistent across the same filesystem but requires running the down command on each server in a multi-server deployment.

### Enabling Maintenance Mode

**Via the CLI:**

```shell
# Put the application into maintenance mode.
./caramel down

# Custom message.
./caramel down --message="Upgrading database schema, back in 5 minutes."

# Instruct browsers to retry after 60 seconds (sets Retry-After header).
./caramel down --retry=60

# Instruct browsers to auto-refresh after 15 seconds (sets Refresh header).
./caramel down --refresh=15
```

**Programmatically:**

```cpp
#include <caramel/foundation/maintenance.hpp>

caramel::foundation::MaintenanceData data;
data.message = "Scheduled maintenance. Back in 10 minutes.";
data.retry   = 60;   // Retry-After: 60
data.refresh = 30;   // Refresh: 30

caramel::foundation::create_maintenance_file("storage/framework/down", data);
```

The JSON file written to disk has the following structure:

```json
{
    "message": "Scheduled maintenance. Back in 10 minutes.",
    "retry": 60,
    "refresh": 30,
    "time": 1735776000
}
```

### Maintenance Mode Middleware

Register `MaintenanceModeMiddleware` in your application's global middleware stack so that it intercepts every request:

```cpp
#include <caramel/foundation/maintenance.hpp>

// In your application bootstrap (e.g. bootstrap/app.cpp):
app.use(caramel::foundation::MaintenanceModeMiddleware{
    "storage/framework/down"
});
```

When the down file is present, the middleware returns a JSON `503` response immediately:

```json
{
    "message": "Be right back."
}
```

If `retry` was specified, a `Retry-After` header is included. If `refresh` was specified, a `Refresh` header is included.

> **C++ Note:** Laravel's maintenance middleware checks for a `down` file at `storage/framework/maintenance.php`. Caramel uses `storage/framework/down` (a JSON file, not PHP) and relies on the `caramel::foundation::MaintenanceModeMiddleware` class rather than a framework-managed middleware pipeline entry. You control where the middleware is registered and which path it watches.

You can also query the maintenance state directly without going through HTTP:

```cpp
#include <caramel/foundation/maintenance.hpp>

namespace maint = caramel::foundation;

if (maint::is_down_for_maintenance("storage/framework/down")) {
    auto data = maint::get_maintenance_data("storage/framework/down");
    std::cout << data->message << '\n';
}
```

### Disabling Maintenance Mode

**Via the CLI:**

```shell
./caramel up
```

**Programmatically:**

```cpp
#include <caramel/foundation/maintenance.hpp>

caramel::foundation::remove_maintenance_file("storage/framework/down");
```

Removing the down file immediately restores normal request handling. No application restart is required.

> **Tip:** Because maintenance mode is file-based, you can verify the current state by checking whether the file exists: `ls storage/framework/down`. This makes it straightforward to integrate with deployment scripts, health checks, and monitoring systems.

---

**Related pages:**
- [Installation](installation.md) — setting up a new Caramel project
- [Deployment](../deployment.md) — production checklist including config caching and maintenance mode
