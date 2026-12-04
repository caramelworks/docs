# Installation

- [Meet Caramel](#meet-caramel)
  - [Why Caramel?](#why-caramel)
- [Requirements](#requirements)
- [Installing the Caramel CLI](#installing-the-caramel-cli)
  - [Building from Source](#building-from-source)
  - [Adding the CLI to Your PATH](#adding-the-cli-to-your-path)
- [Creating a Project](#creating-a-project)
- [Directory Structure](#directory-structure)
- [Configuration](#configuration)
  - [Environment-Based Configuration](#environment-based-configuration)
  - [Database Configuration](#database-configuration)
- [Development Server](#development-server)
- [Next Steps](#next-steps)

---

## Meet Caramel

Caramel is a web application framework for C++23 that brings the developer experience of [Laravel](https://laravel.com) to native C++. It provides an expressive routing layer, a first-class ORM, a service container, Blade-style templating, queues, schedulers, and much more — all building on the performance and type safety of modern C++.

Caramel is built for developers who want the productivity of a convention-driven framework without leaving the C++ ecosystem.

### Why Caramel?

**Zero-overhead architecture.** Caramel compiles to a single native binary. There is no runtime interpreter, no garbage collector, and no JIT warmup. The same framework conventions that make Laravel productive at the application layer translate directly to statically typed, RAII-managed C++ objects.

**Familiar conventions.** If you know Laravel, you know the shape of a Caramel application: service providers, middleware, an Eloquent-style ORM, Artisan-equivalent CLI commands, and a `config/` directory full of JSON files. The mental model maps.

**Modern C++23.** Caramel requires C++23 and takes advantage of `std::expected`, ranges, `std::format`, concepts, and deducing `this` where they eliminate boilerplate. You write idiomatic modern C++, not wrapper-heavy code trying to look like another language.

---

## Requirements

Before creating a Caramel application, verify the following tools are installed on your machine:

| Requirement | Minimum version | Notes |
|---|---|---|
| C++ compiler | GCC 13+ or Clang 17+ | Full C++23 support required |
| CMake | 3.28+ | Used for building the framework and applications |
| OpenSSL | 3.x | Required for encryption, hashing, and TLS |
| SQLite3 | 3.x | Default embedded database driver |
| libpng | any | Optional — enables `Image::encode_png` / `decode_png` |

> **C++ Note:** Unlike Laravel, Caramel has no package manager prerequisites like Composer or npm. All third-party C++ dependencies (cpp-httplib, CLI11, libuv) are fetched automatically by CMake's `FetchContent` during the first build. An internet connection is required the first time you build.

Verify your compiler and CMake versions:

```bash
g++ --version        # expect 13.x or later
clang++ --version    # alternatively, Clang 17+
cmake --version      # expect 3.28 or later
```

---

## Installing the Caramel CLI

The `caramel` CLI is the primary tool for creating projects, running migrations, generating boilerplate, and starting the development server. It is distributed as a compiled binary built from the framework source.

### Building from Source

Clone the framework repository and build the `caramel_cli` target:

```bash
git clone https://github.com/caramelworks/framework.git caramel-framework
cd caramel-framework

# Configure (downloads FetchContent dependencies on first run)
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release

# Build only the CLI binary
cmake --build build --target caramel -j$(nproc)
```

The compiled binary is placed at `build/caramel`.

> **C++ Note:** The CMake target is named `caramel_cli`; the output binary is renamed to `caramel` via `set_target_properties`. When building, refer to the target as `caramel_cli` or simply build all targets. The resulting executable is always called `caramel`.

### Adding the CLI to Your PATH

Install the binary to a directory already on your `PATH`, or add the build output directory:

```bash
# Option 1: install to /usr/local/bin (system-wide)
sudo cmake --install build --component Runtime

# Option 2: install to a user-local prefix
cmake --install build --prefix ~/.local

# Option 3: add the build directory directly (useful during development)
export PATH="$HOME/caramel-framework/build:$PATH"
```

Confirm the installation:

```bash
caramel --version
# Caramel 0.1.0
```

---

## Creating a Project

With the CLI on your `PATH`, create a new application:

```bash
caramel new my-app
cd my-app
```

The `caramel new` command scaffolds a fully-working project skeleton, writes a `CMakeLists.txt` pre-wired to find the Caramel library, and runs an initial CMake configuration so your first build is as fast as possible.

Build and run the application in one step:

```bash
caramel serve
```

Your application is now accessible at [http://localhost:8000](http://localhost:8000). The landing route returns `"Welcome to Caramel"` by default.

> **C++ Note:** Unlike `composer run dev`, there is no frontend asset pipeline. `caramel serve` builds the application binary with CMake and spawns it under libuv's event loop. It monitors source files for changes and rebuilds automatically (hot reload). See [Development Server](#development-server) for details.

### Installing Packages

Caramel packages are added via CMake's `FetchContent`. Add the package to your `CMakeLists.txt`:

```cmake
include(FetchContent)
FetchContent_Declare(sanctum
    GIT_REPOSITORY https://github.com/caramelworks/sanctum.git
    GIT_TAG main
)
FetchContent_MakeAvailable(sanctum)
target_link_libraries(${PROJECT_NAME} PRIVATE sanctum)
```

Then re-run CMake to fetch and build the package:

---

## Directory Structure

A freshly scaffolded Caramel project looks like this:

```
my-app/
├── app/
│   ├── Console/
│   │   └── Commands/        # Custom Artisan-style commands
│   ├── Http/
│   │   ├── Controllers/     # HTTP controllers
│   │   └── Middleware/      # Request middleware
│   └── Providers/
│       └── AppServiceProvider.hpp
├── bootstrap/
│   ├── app.cpp              # Application entry point (main())
│   ├── providers.cpp        # Service provider registration
│   └── console.cpp          # Console command registration
├── config/                  # JSON configuration files
├── database/
│   └── migrations/          # Schema migration files
├── public/                  # Publicly served static assets
├── resources/
│   └── views/               # Blade templates (.blade.html)
├── routes/
│   └── web.cpp              # Web route definitions
├── storage/
│   └── logs/                # Application log files
├── tests/                   # Application test files
├── CMakeLists.txt           # Project build file
└── .env                     # Environment variables
```

For a detailed explanation of each directory and the conventions that govern it, see [Directory Structure](../getting-started/structure.md).

> **C++ Note:** There are no `vendor/` or `node_modules/` directories. External C++ dependencies live in CMake's build cache (`_deps/` inside the build directory) and are never checked into source control.

---

## Configuration

All configuration for a Caramel application is stored as JSON files under the `config/` directory. Each file corresponds to a top-level config namespace. For example, `config/database.json` holds database connection details accessible as `config.string("database.default")`.

```cpp
#include <caramel/config.hpp>

caramel::Config config;
config.load_file("config/app.json");          // prefix: "app"
config.load_file("config/database.json");     // prefix: "database"

std::string name = config.string("app.name", "Caramel");
bool debug       = config.boolean("app.debug", false);
int64_t port     = config.integer("app.port", 8000);
```

The `Config::get()` method returns a `Config::Value` variant that holds `nullptr`, `bool`, `int64_t`, `double`, `std::string`, arrays, or nested maps. Typed helpers (`string()`, `integer()`, `boolean()`, `number()`) retrieve values with a default fallback.

Configuration is intentionally simple: load files, set overrides, read values. There are no magic singletons; you pass the `Config` object through your service providers.

For the complete configuration reference, see [Configuration](../getting-started/configuration.md).

### Environment-Based Configuration

Caramel supports `.env` files for environment-specific overrides. The file format is one `KEY=VALUE` pair per line; comments begin with `#`.

```bash
# .env
APP_NAME=My Application
APP_DEBUG=true
APP_PORT=8080

DB_CONNECTION=sqlite
DB_DATABASE=storage/database.sqlite

APP_KEY=base64:your-32-byte-secret-here
```

Load the `.env` file before reading config values, typically inside `bootstrap/app.cpp`:

```cpp
#include <caramel/config.hpp>
#include <caramel/http.hpp>

void register_providers(caramel::Application &app);
void register_commands(caramel::Application &app);
void web_routes(caramel::Application &app);

int main(int argc, char **argv) {
    try {
        caramel::Application app;

        // Load environment overrides first
        app.config().load_env(".env");

        // Then load JSON config files
        app.config().load_file("config/app.json");
        app.config().load_file("config/database.json");

        register_providers(app);
        register_commands(app);
        web_routes(app);
        return app.run(argc, argv);
    } catch (const std::exception &error) {
        std::cerr << "Application error: " << error.what() << '\n';
        return 1;
    }
}
```

> **C++ Note:** Unlike Laravel, there is no global `env()` helper function resolved at runtime. Environment values loaded via `load_env()` are merged into the `Config` object at bootstrap time. All config access goes through the typed `Config` API. This keeps configuration explicit and dependency-injection-friendly.

Do not commit your `.env` file to source control. The skeleton `.gitignore` excludes it by default. Provide a `.env.example` with placeholder values for other developers.

### Database Configuration

By default, new projects use SQLite. The relevant config values in `config/database.json` look like:

```json
{
  "default": "sqlite",
  "connections": {
    "sqlite": {
      "driver": "sqlite",
      "database": "storage/database.sqlite"
    },
    "mysql": {
      "driver": "mysql",
      "host": "127.0.0.1",
      "port": 3306,
      "database": "caramel",
      "username": "root",
      "password": ""
    },
    "pgsql": {
      "driver": "pgsql",
      "host": "127.0.0.1",
      "port": 5432,
      "database": "caramel",
      "username": "postgres",
      "password": ""
    }
  }
}
```

After setting your connection details, run the initial migrations:

```bash
caramel migrate
```

Caramel ships wire-protocol drivers for SQLite, MySQL, and PostgreSQL. No additional shared libraries are required for SQLite (it is statically linked). MySQL and PostgreSQL drivers use the native wire protocol over TCP and do not require client libraries.

---

## Development Server

The `caramel serve` command starts the built-in development server:

```bash
caramel serve
# Caramel development server started: http://localhost:8000
# Watching: app/ bootstrap/ routes/ config/
# Press Ctrl+C to stop.
```

The server watches your source tree for changes, rebuilds the application binary with CMake, and hot-reloads without requiring a manual restart. The underlying HTTP server is [cpp-httplib](https://github.com/yhirose/cpp-httplib) with a libuv event loop.

You can override the bind address and port:

```bash
caramel serve --host 0.0.0.0 --port 9000
```

> **C++ Note:** The development server performs a full CMake incremental build on each detected change. Build times after the first compilation are fast (seconds for most changes) because only modified translation units are recompiled. For significantly faster iteration, ensure you are using a build cache tool such as `ccache` and compile with `-O0 -g` (the default for the debug configuration).

> **Note:** The development server is intended for local development only. For production deployments, build a release binary with `cmake --build build --config Release` and run it directly behind a reverse proxy. See [Deployment](../getting-started/deployment.md) for guidance.

---

## Next Steps

Now that your Caramel application is running, here are the recommended next steps:

**Understand the fundamentals:**

- [Request Lifecycle](../core/lifecycle.md) — how a request moves from the socket to your route handler
- [Configuration](../getting-started/configuration.md) — the full Config API and JSON file conventions
- [Directory Structure](../getting-started/structure.md) — where everything lives and why
- [Service Container](../core/container.md) — dependency injection, bindings, and resolution
- [Service Providers](../core/providers.md) — how Caramel bootstraps your application

**Start building:**

- [Routing](../core/routing.md) — define routes, groups, middleware, named routes, and resource controllers
- [Controllers](../core/controllers.md) — organize handlers into typed controller classes
- [Database & ORM](../database/eloquent.md) — the Eloquent-style model layer with relationships and scopes
- [Blade Templates](../core/blade.md) — `@if`, `@foreach`, `@component`, and the full directive reference
- [Validation](../core/validation.md) — 26 built-in rules, form request classes, and custom rule types

**Caramel as an API backend:**

If you plan to use Caramel purely as an API, focus on [Routing](../core/routing.md), [Requests](../core/requests.md), [Responses](../core/responses.md), and [Authentication](../features/authentication.md). The framework returns JSON from any route handler that returns a `caramel::Response::json(...)` and handles content negotiation automatically.

```cpp
#include <caramel/http.hpp>

void web_routes(caramel::Application &app) {
    app.get("/api/status", [](const caramel::Request &) {
        return caramel::Response::json({{"status", "ok"}, {"version", "0.1.0"}});
    });
}
```
