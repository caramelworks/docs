# Directory Structure

- [Introduction](#introduction)
- [Root Directory](#root-directory)
  - [The `app/` Directory](#the-app-directory)
  - [The `bootstrap/` Directory](#the-bootstrap-directory)
  - [The `config/` Directory](#the-config-directory)
  - [The `database/` Directory](#the-database-directory)
  - [The `public/` Directory](#the-public-directory)
  - [The `resources/` Directory](#the-resources-directory)
  - [The `routes/` Directory](#the-routes-directory)
  - [The `storage/` Directory](#the-storage-directory)
  - [The `tests/` Directory](#the-tests-directory)
- [The `app/` Directory In Depth](#the-app-directory-in-depth)
  - [The `Http/Controllers/` Directory](#the-httpcontrollers-directory)
  - [The `Http/Middleware/` Directory](#the-httpmiddleware-directory)
  - [The `Console/Commands/` Directory](#the-consolecommands-directory)
  - [The `Providers/` Directory](#the-providers-directory)
  - [The `Jobs/` Directory](#the-jobs-directory)
  - [The `Policies/` Directory](#the-policies-directory)
  - [Models in `app/`](#models-in-app)
- [Key Files](#key-files)
  - [`CMakeLists.txt`](#cmakeliststxt)
  - [`caramel.json`](#carameljson)
  - [`.env` and `.env.example`](#env-and-envexample)
  - [`.gitignore`](#gitignore)
  - [`bootstrap/app.cpp`](#bootstrapappcpp)
  - [`bootstrap/providers.cpp`](#bootstrapproviderscpp)
  - [`bootstrap/console.cpp`](#bootstrapconsolecpp)
  - [`routes/web.cpp`](#routeswebcpp)
- [Config Files in `config/`](#config-files-in-config)
- [Database Migrations in `database/migrations/`](#database-migrations-in-databasemigrations)
- [Views and Templates in `resources/views/`](#views-and-templates-in-resourcesviews)
- [Customising the Structure](#customising-the-structure)

---

## Introduction

Caramel imposes a conventional directory layout so that every project feels immediately familiar once you have worked on one. This page walks through that layout in detail — what each directory holds, why it exists, and how the files within it relate to one another.

After running `caramel new my-app`, your project looks like this:

```
my-app/
├── app/
│   ├── Console/
│   │   └── Commands/        # Custom CLI commands
│   ├── Http/
│   │   ├── Controllers/     # HTTP controllers
│   │   └── Middleware/      # Request/response middleware
│   ├── Jobs/                # Queued job classes (created on demand)
│   ├── Policies/            # Authorisation policy classes (created on demand)
│   └── Providers/
│       └── AppServiceProvider.hpp
├── bootstrap/
│   ├── app.cpp              # main() — application entry point
│   ├── providers.cpp        # Service provider registration
│   ├── console.cpp          # Console command registration
│   └── cache/               # Generated config cache (created at runtime)
├── config/                  # JSON configuration files
├── database/
│   ├── migrations/          # Schema migration headers
│   └── seeders/             # Database seeder classes (created on demand)
├── public/                  # Publicly served static assets
├── resources/
│   └── views/               # Blade-style templates (.blade.html)
├── routes/
│   └── web.cpp              # Web route definitions
├── storage/
│   ├── framework/           # Internal framework runtime files
│   └── logs/                # Application log output
├── tests/                   # Application test files
├── CMakeLists.txt           # CMake build file
├── caramel.json             # Project manifest
├── .env                     # Local environment overrides (not committed)
├── .env.example             # Env template committed to source control
└── .gitignore
```

---

## Root Directory

### The `app/` Directory

The `app/` directory contains the core application code. Almost everything you write lives here: controllers, middleware, models, service providers, console commands, queued jobs, and authorisation policies. The subdirectory layout mirrors the same conventions as a Laravel project, translated into C++ header files.

> **C++ Note:** Because Caramel uses header-only class definitions for controllers, middleware, models, and providers, most files in `app/` are `.hpp` headers rather than `.cpp` translation units. Only files that contribute to compilation (i.e., that contain a `main()` or non-inline function definitions) are `.cpp` files. The CMakeLists.txt globs `app/*.cpp` and `bootstrap/*.cpp` automatically; if you add a `.cpp` file to `app/`, it will be compiled without any manual change to the build file.

### The `bootstrap/` Directory

The `bootstrap/` directory ties the whole application together. It contains the three `.cpp` files that form the application's entry point and two registration tables: one for service providers and one for console commands.

You will also see a `bootstrap/cache/` subdirectory at runtime — this is created automatically by `caramel config:cache` (or `caramel optimize`) and holds the merged, pre-serialised configuration. It is excluded from source control.

### The `config/` Directory

The `config/` directory holds one JSON file per configuration namespace. Each file is loaded during bootstrap and its keys are accessed via `caramel::Config` using dot notation, with the filename stem as the prefix. For example, `config/app.json` contributes keys under the `app.*` prefix.

See [Config Files in `config/`](#config-files-in-config) below for details on each file.

> **C++ Note:** In Laravel, config files are PHP files that return arrays. In Caramel, config files are plain JSON. There is no PHP syntax, no executable code, and no autoloading. This makes config files trivial to parse, cache, and diff in source control.

### The `database/` Directory

The `database/` directory holds schema migrations and optional database seeders.

- `database/migrations/` — Each migration is a timestamped `.hpp` file that defines a subclass of `caramel::db::Migration`. Migrations are run with `caramel migrate` and rolled back with `caramel migrate:rollback`.
- `database/seeders/` — Seeder classes populate the database with sample or default data. Run them with `caramel db:seed`. This directory is created on demand when you run `caramel make:seeder`.

### The `public/` Directory

The `public/` directory is the web root — files placed here are served directly by the HTTP server without passing through any routing or middleware. Put compiled CSS, JavaScript bundles, fonts, images, and other static assets here.

The entry point for the application binary is **not** in `public/`; the application binary itself handles routing. `public/` is purely for static file serving.

> **C++ Note:** Unlike PHP frameworks, there is no `public/index.php`. The application binary is the HTTP server. When deployed behind a reverse proxy such as nginx or Caddy, configure the proxy to pass dynamic requests to the Caramel process and serve `public/` directly for static files. See [Deployment](../getting-started/deployment.md).

### The `resources/` Directory

The `resources/` directory contains your Blade-style view templates.

- `resources/views/` — Template files with the `.blade.html` extension. The view engine resolves view names by converting dots to path separators, so `view("users.profile")` resolves to `resources/views/users/profile.blade.html`.

> **C++ Note:** Caramel does not ship with a frontend build pipeline. If you need to process CSS or JavaScript, use whatever external toolchain you prefer (Vite, esbuild, etc.) and output the results to `public/`. Caramel has no opinion about this.

### The `routes/` Directory

All HTTP route definitions live in `routes/`. A fresh project contains a single file:

- `routes/web.cpp` — Defines the `web_routes(caramel::Application &)` function. This is where you register `GET`, `POST`, `PUT`, `PATCH`, `DELETE` routes, route groups, named routes, and resource controllers.

As your application grows you can add additional route files (`routes/api.cpp`, `routes/admin.cpp`, etc.) and include their forward declarations in `bootstrap/app.cpp` alongside `web_routes`.

### The `storage/` Directory

The `storage/` directory holds runtime data generated by the application.

- `storage/logs/` — Log files written by the Caramel logger. The default log driver writes to `storage/logs/caramel.log`. All log files are excluded from source control via `.gitignore`.
- `storage/framework/` — Internal framework files. For example, `storage/framework/down` is a JSON file created by `caramel down` to put the application into maintenance mode.

> **C++ Note:** Unlike Laravel, there is no `storage/app/` for user-uploaded files or `storage/framework/cache/` for cached views. Caramel compiles templates at build time (or on first render) and stores no runtime view cache on disk by default. File uploads are handled through the Filesystem component, which you configure to point wherever you like.

### The `tests/` Directory

The `tests/` directory holds your application's test files. Each `.cpp` file is compiled into a separate test executable and registered with CTest. The `CMakeLists.txt` globs `tests/*.cpp` automatically.

The skeleton includes a `tests/ExampleTest.cpp` with two basic HTTP tests using `caramel::testing::TestRouter`. Generate additional test stubs with:

```bash
caramel make:test FeatureNameTest
```

Run all tests with:

```bash
caramel test
```

---

## The `app/` Directory In Depth

### The `Http/Controllers/` Directory

Controllers organise request handling into classes, grouping related actions together. Each controller is a plain C++ class (no base class required) with methods that accept a `const caramel::Request &` and return a `caramel::Response`.

A typical controller generated by `caramel make:controller PostController`:

```cpp
// app/Http/Controllers/PostController.hpp
#pragma once
#include <caramel/http.hpp>

class PostController {
  public:
    caramel::Response index(const caramel::Request &request) {
        (void)request;
        return caramel::Response::text("PostController@index");
    }

    caramel::Response show(const caramel::Request &request) {
        auto id = request.params.at("id");
        return caramel::Response::json({{"id", id}});
    }

    caramel::Response store(const caramel::Request &request) {
        auto data = request.validate({
            {"title",   {"required", "string", "max:255"}},
            {"content", {"required", "string"}},
        });
        // persist data, then:
        return caramel::Response::created();
    }
};
```

Wire the controller to routes in `routes/web.cpp`:

```cpp
#include "app/Http/Controllers/PostController.hpp"
#include <caramel/http.hpp>

void web_routes(caramel::Application &app) {
    app.resource<PostController>("/posts");

    // Or individually:
    app.get("/posts",      &PostController::index);
    app.get("/posts/:id",  &PostController::show);
    app.post("/posts",     &PostController::store);
}
```

> **C++ Note:** In Laravel, controllers extend `App\Http\Controllers\Controller`. In Caramel, controllers are plain structs or classes with no mandatory base class. `caramel::Application::resource<C>()` registers all seven conventional resource routes (`index`, `create`, `store`, `show`, `edit`, `update`, `destroy`) against the methods of your class using member-function pointers.

### The `Http/Middleware/` Directory

Middleware intercepts HTTP requests before they reach a route handler (or responses before they are sent to the client). Each middleware is a struct with a static `handle` method that accepts the request and a `next` callable.

A middleware generated by `caramel make:middleware AuthenticateMiddleware`:

```cpp
// app/Http/Middleware/AuthenticateMiddleware.hpp
#pragma once
#include <caramel/http.hpp>

struct AuthenticateMiddleware {
    static caramel::Response handle(
        const caramel::Request &request,
        const caramel::Application::Next &next)
    {
        if (!request.has_header("Authorization")) {
            return caramel::Response::json(
                {{"error", "Unauthenticated"}}).status(401);
        }
        return next();
    }
};
```

Register middleware globally in `bootstrap/app.cpp`:

```cpp
app.use(AuthenticateMiddleware::handle);
```

Or scope it to a route group in `routes/web.cpp`:

```cpp
app.group([](auto &g) {
    g.middleware(AuthenticateMiddleware::handle);
    g.get("/dashboard", DashboardController::index);
});
```

> **C++ Note:** The `Next` type is `std::function<caramel::Response()>`. Middleware is composable in a classic pipeline: each handler calls `next()` to invoke the remaining chain, or short-circuits by returning a `Response` without calling `next()`. Global middleware is captured dynamically at dispatch time, not at registration time.

### The `Console/Commands/` Directory

Custom CLI commands live in `app/Console/Commands/`. Each command is a header-only class that extends `caramel::console::Command`.

A command generated by `caramel make:command SendDigestCommand`:

```cpp
// app/Console/Commands/SendDigestCommand.hpp
#pragma once
#include <caramel/console/command.hpp>
#include <string>

class SendDigestCommand : public caramel::console::Command {
  public:
    std::string name() const override { return "send-digest"; }
    std::string description() const override { return "Send the daily email digest."; }

    void setup(caramel::console::CommandDef &def) override {
        def.add_option("--queue,-q", queue_, "Queue name to dispatch on", "default");
    }

    int handle() override {
        line(std::format("Dispatching digest to queue: {}", queue_));
        // dispatch logic here
        return 0;
    }

  private:
    std::string queue_;
};
```

Register the command in `bootstrap/console.cpp` and it will be available as `caramel send-digest` (or invokable from your running application via the `Artisan`-style command bus):

```cpp
#include "app/Console/Commands/SendDigestCommand.hpp"
#include <caramel/http.hpp>

void register_commands(caramel::Application &app) {
    app.command<SendDigestCommand>();
}
```

### The `Providers/` Directory

Service providers are the central place to bind dependencies into the service container and perform any bootstrap work. Every new project ships with `AppServiceProvider.hpp`.

```cpp
// app/Providers/AppServiceProvider.hpp
#pragma once
#include <caramel/container.hpp>
#include <caramel/http.hpp>

class AppServiceProvider : public caramel::ServiceProvider {
  public:
    void register_services(caramel::Container &services) override {
        // Bind interfaces to concrete implementations.
        // services.bind<MailerInterface, SmtpMailer>();
    }

    void boot(caramel::Application &app) override {
        // Runs after all providers have registered.
        // Safe to resolve bindings here.
        (void)app;
    }
};
```

Generate additional providers with:

```bash
caramel make:provider PaymentServiceProvider
```

Then register them in `bootstrap/providers.cpp`:

```cpp
#include "app/Providers/AppServiceProvider.hpp"
#include "app/Providers/PaymentServiceProvider.hpp"
#include <caramel/http.hpp>

void register_providers(caramel::Application &app) {
    app.provider<AppServiceProvider>();
    app.provider<PaymentServiceProvider>();
}
```

> **C++ Note:** In Laravel, providers are listed in `config/app.php`. In Caramel, providers are registered programmatically in `bootstrap/providers.cpp` as typed template calls — `app.provider<T>()`. This gives the compiler full visibility into the provider type and eliminates the possibility of a typo in a string key causing a runtime failure.

### The `Jobs/` Directory

Queued job classes live in `app/Jobs/`. This directory is created on first use when you run `caramel make:job`. Each job class is a plain struct with a `handle()` method:

```cpp
// app/Jobs/ProcessUploadJob.hpp
#pragma once
#include <caramel/queue/queue.hpp>
#include <string>

class ProcessUploadJob {
  public:
    explicit ProcessUploadJob(std::string path) : path_(std::move(path)) {}

    void handle() {
        // Process the uploaded file at path_
    }

  private:
    std::string path_;
};
```

Dispatch a job from anywhere you have access to the queue:

```cpp
auto queue = app.make<caramel::Queue>();
queue.push(ProcessUploadJob{"/storage/uploads/image.jpg"});
```

### The `Policies/` Directory

Authorisation policy classes live in `app/Policies/`. Policies group authorisation logic for a particular model. Generate one with `caramel make:policy PostPolicy`:

```cpp
// app/Policies/PostPolicy.hpp
#pragma once
#include <caramel/auth/guard.hpp>

class PostPolicy {
  public:
    bool view_any(const caramel::auth::Authenticatable &user) {
        (void)user;
        return true;
    }
    bool update(const caramel::auth::Authenticatable &user) {
        // only allow admins
        return user.get("role") == "admin";
    }
    bool destroy(const caramel::auth::Authenticatable &user) {
        (void)user;
        return false;
    }
};
```

### Models in `app/`

ORM models are placed directly in `app/` (not in a subdirectory), following the convention that a `Post` model lives at `app/Post.hpp`. Generate one with:

```bash
caramel make:model Post
# Also generate a matching migration:
caramel make:model Post -m
```

The generated model extends `caramel::db::Model<T>` using CRTP:

```cpp
// app/Post.hpp
#pragma once
#include <caramel/database/model.hpp>
#include <string>

class Post : public caramel::db::Model<Post> {
  public:
    static constexpr const char *table_name = "posts";

    std::string title() const { return get<std::string>("title"); }
    void set_title(std::string v) { set("title", std::move(v)); }

    std::string body() const { return get<std::string>("body"); }
    void set_body(std::string v) { set("body", std::move(v)); }
};
```

> **C++ Note:** In Laravel, the Eloquent base class uses PHP's magic `__get`/`__set` to proxy attribute access through a string map. In Caramel, attributes are always accessed through typed accessor methods you define explicitly (`get<T>("key")` / `set("key", v)`). This eliminates an entire class of runtime type errors at the cost of a few extra method definitions per model. The `table_name` constexpr replaces Eloquent's `$table` property.

---

## Key Files

### `CMakeLists.txt`

The `CMakeLists.txt` at the project root is the build file for your application. It is pre-wired by `caramel new` to find the installed Caramel library and compile your application sources.

```cmake
cmake_minimum_required(VERSION 3.24)
project(caramel_app LANGUAGES CXX)

find_package(Caramel 0.1 CONFIG REQUIRED PATHS "/path/to/caramel/cmake")

# Glob all .cpp files from app/, bootstrap/, and routes/
file(GLOB_RECURSE APP_SOURCES CONFIGURE_DEPENDS app/*.cpp bootstrap/*.cpp routes/*.cpp)
add_executable(caramel-app ${APP_SOURCES})
target_link_libraries(caramel-app PRIVATE Caramel::caramel)
target_include_directories(caramel-app PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}")

# Tests — each .cpp in tests/ becomes its own executable
include(CTest)
if(BUILD_TESTING)
  file(GLOB TEST_SOURCES CONFIGURE_DEPENDS tests/*.cpp)
  foreach(TEST_SRC ${TEST_SOURCES})
    get_filename_component(TEST_NAME ${TEST_SRC} NAME_WE)
    add_executable(${TEST_NAME} ${TEST_SRC})
    target_link_libraries(${TEST_NAME} PRIVATE Caramel::caramel)
    target_include_directories(${TEST_NAME} PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}")
    add_test(NAME ${TEST_NAME} COMMAND ${TEST_NAME})
  endforeach()
endif()
```

You rarely need to edit this file by hand. The `CONFIGURE_DEPENDS` flag on `GLOB_RECURSE` tells CMake to re-glob whenever a file is added or removed, so adding a new source file triggers an automatic reconfiguration on the next build.

> **C++ Note:** Unlike a Laravel project where `composer.json` lists both metadata and dependencies, Caramel separates those concerns: `CMakeLists.txt` manages the build graph and compilation, while `caramel.json` (described below) manages project metadata and package dependencies. The two files are intentionally distinct.

### `caramel.json`

`caramel.json` is the project manifest. It records project metadata and the list of installed Caramel packages. The `caramel install` command reads and writes this file.

```json
{
    "name": "my-app",
    "description": "A Caramel web application",
    "version": "0.1.0",
    "require": {
        "caramelworks/sanctum": "^1.0"
    }
}
```

| Field | Purpose |
|---|---|
| `name` | Project identifier used by the package registry |
| `description` | Human-readable project description |
| `version` | Current version of your application |
| `require` | Map of package name to version constraint — populated by `caramel install` |

> **C++ Note:** `caramel install` appends a `FetchContent_Declare` block to your `CMakeLists.txt` for each installed package and re-runs CMake. The package source is downloaded into the CMake build cache (`build/_deps/`) and is never checked into source control. This is analogous to Composer's `vendor/` directory, but it lives entirely inside the build tree.

### `.env` and `.env.example`

`.env` holds environment-specific configuration overrides for your local machine. It is loaded by `app.config().load_env(".env")` in `bootstrap/app.cpp` before the JSON config files are read.

```ini
APP_NAME="My Application"
APP_ENV=local
APP_DEBUG=true
APP_PORT=8080

DB_CONNECTION=sqlite
DB_DATABASE=storage/database.sqlite

APP_KEY=base64:your-32-byte-secret-here
```

**Never commit `.env` to source control.** It is excluded by `.gitignore` by default. Instead, maintain a `.env.example` with placeholder values and commit that file so other developers know which variables the application expects.

### `.gitignore`

The skeleton `.gitignore` excludes the following from source control by default:

```gitignore
/build/
/.caramel/
/storage/logs/*
!.gitkeep
.env
```

- `/build/` — the CMake build directory. This can grow very large and is fully reproducible from source.
- `/.caramel/` — internal CLI workspace directory.
- `/storage/logs/*` with `!.gitkeep` — log files are excluded, but the directory itself is kept via a `.gitkeep` placeholder.
- `.env` — local environment overrides must never be committed.

### `bootstrap/app.cpp`

`bootstrap/app.cpp` contains the application's `main()` function. This is the entry point for the compiled binary. Its job is to construct the `caramel::Application`, load configuration, call the three registration functions, and hand control to `app.run()`.

```cpp
// bootstrap/app.cpp
#include <caramel/http.hpp>
#include <exception>
#include <iostream>

void register_providers(caramel::Application &app);
void register_commands(caramel::Application &app);
void web_routes(caramel::Application &app);

int main(int argc, char **argv) {
    try {
        caramel::Application app;

        // Load environment overrides first, then JSON config files.
        app.config().load_env(".env");
        app.config().load_file("config/app.json");
        app.config().load_file("config/database.json");
        app.config().load_file("config/session.json");
        app.config().load_file("config/cache.json");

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

The three forward-declared functions are defined in their own translation units (`bootstrap/providers.cpp`, `bootstrap/console.cpp`, and `routes/web.cpp`) to keep compilation fast: changing a route file only recompiles `routes/web.cpp`, not the entire application.

> **C++ Note:** This three-function design replaces the implicit Laravel bootstrap that happens through `public/index.php` → `bootstrap/app.php` → `Kernel`. In Caramel, every step is an explicit C++ function call. There is no magic autoloading or implicit registration; if something is not wired up in `main()`, it does not exist.

### `bootstrap/providers.cpp`

`bootstrap/providers.cpp` defines `register_providers()`. This is where you include every service provider header and register each provider with the application:

```cpp
// bootstrap/providers.cpp
#include "app/Providers/AppServiceProvider.hpp"
#include "app/Providers/PaymentServiceProvider.hpp"
#include <caramel/http.hpp>

void register_providers(caramel::Application &app) {
    app.provider<AppServiceProvider>();
    app.provider<PaymentServiceProvider>();
}
```

Providers are booted in registration order. The `register_services()` method on each provider is called first (in order), then `boot()` is called on each provider (also in order), so every provider's bindings are available when any provider's `boot()` runs.

### `bootstrap/console.cpp`

`bootstrap/console.cpp` defines `register_commands()`. This is where you register custom CLI commands so they appear in the application's command list:

```cpp
// bootstrap/console.cpp
#include "app/Console/Commands/SendDigestCommand.hpp"
#include "app/Console/Commands/ImportCsvCommand.hpp"
#include <caramel/http.hpp>

void register_commands(caramel::Application &app) {
    app.command<SendDigestCommand>();
    app.command<ImportCsvCommand>();
}
```

Registered commands are available when you run the application binary directly (e.g., `./caramel-app send-digest`) and also appear in `caramel route:list`-style output.

### `routes/web.cpp`

`routes/web.cpp` defines `web_routes()`, the function called from `main()` to register all HTTP routes. A minimal example:

```cpp
// routes/web.cpp
#include "app/Http/Controllers/PostController.hpp"
#include "app/Http/Middleware/AuthenticateMiddleware.hpp"
#include <caramel/http.hpp>

void web_routes(caramel::Application &app) {
    // Simple closure route
    app.get("/", [](const caramel::Request &) {
        return caramel::Response{"Welcome to Caramel"};
    });

    // JSON API endpoint
    app.get("/api/status", [](const caramel::Request &) {
        return caramel::Response::json({{"status", "ok"}, {"version", "0.1.0"}});
    });

    // Named route
    app.route_name("posts.index", "GET", "/posts", &PostController::index);

    // Resource controller (registers index/create/store/show/edit/update/destroy)
    app.resource<PostController>("/posts");

    // Route group with middleware
    app.group([](auto &group) {
        group.middleware(AuthenticateMiddleware::handle);
        group.get("/dashboard", [](const caramel::Request &) {
            return caramel::Response::text("Dashboard");
        });
    });
}
```

---

## Config Files in `config/`

Each JSON file in `config/` becomes a named config namespace. The file stem is the prefix for all keys within it. Files are loaded explicitly in `bootstrap/app.cpp` via `app.config().load_file(...)`.

A typical project has the following config files:

### `config/app.json`

Application-level settings: name, environment, debug flag, port, encryption key, and timezone.

```json
{
    "name": "My Application",
    "env": "local",
    "debug": true,
    "port": 8000,
    "key": "",
    "timezone": "UTC",
    "locale": "en"
}
```

Access values in C++:

```cpp
std::string name  = app.config().string("app.name", "Caramel");
bool debug        = app.config().boolean("app.debug", false);
int64_t port      = app.config().integer("app.port", 8000);
```

### `config/database.json`

Database connection details. The `default` key names the active connection; additional named connections can be defined and switched at runtime.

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

### `config/session.json`

Session driver and lifetime settings.

```json
{
    "driver": "file",
    "lifetime": 120,
    "expire_on_close": false,
    "cookie": "caramel_session",
    "path": "/",
    "domain": null,
    "secure": false,
    "http_only": true,
    "same_site": "lax"
}
```

### `config/cache.json`

Cache driver and TTL defaults.

```json
{
    "default": "array",
    "stores": {
        "array": {
            "driver": "array"
        },
        "file": {
            "driver": "file",
            "path": "storage/framework/cache"
        }
    },
    "prefix": "caramel_"
}
```

### `config/queue.json`

Queue driver settings.

```json
{
    "default": "sync",
    "connections": {
        "sync": {
            "driver": "sync"
        },
        "database": {
            "driver": "database",
            "table": "jobs"
        }
    }
}
```

### `config/mail.json`

Mailer settings.

```json
{
    "default": "smtp",
    "mailers": {
        "smtp": {
            "transport": "smtp",
            "host": "127.0.0.1",
            "port": 1025,
            "username": null,
            "password": null
        },
        "log": {
            "transport": "log"
        }
    },
    "from": {
        "address": "hello@example.com",
        "name": "Caramel"
    }
}
```

> **C++ Note:** You are free to add your own JSON files to `config/`. Load them in `bootstrap/app.cpp` with an arbitrary prefix: `app.config().load_file("config/payments.json")` contributes keys under `payments.*`. There is no manifest of registered config files; the application loads precisely what you tell it to load.

---

## Database Migrations in `database/migrations/`

Migrations describe database schema changes in a reproducible, version-controlled way. Each migration is a `.hpp` file prefixed with a UTC timestamp so they run in creation order.

Generate a migration:

```bash
caramel make:migration create_posts_table
```

This creates a file like `database/migrations/20261201120000_create_posts_table.hpp`:

```cpp
// database/migrations/20261201120000_create_posts_table.hpp
#pragma once
#include <caramel/database/migration.hpp>

class CreatePostsTable : public caramel::db::Migration {
  public:
    void up(caramel::db::Connection &conn) override {
        caramel::db::Schema::create(conn, "posts", [](auto &t) {
            t.id();
            t.string("title");
            t.text("body");
            t.boolean("published").default_value(false);
            t.timestamps();
        });
    }

    void down(caramel::db::Connection &conn) override {
        caramel::db::Schema::drop_if_exists(conn, "posts");
    }
};
```

The `up()` method applies the change; `down()` reverses it.

Available schema blueprint methods include:

| Method | Column type |
|---|---|
| `t.id()` | Auto-incrementing integer primary key |
| `t.string("col")` | Variable-length text |
| `t.text("col")` | Long text (CLOB / TEXT) |
| `t.integer("col")` | 64-bit integer |
| `t.boolean("col")` | Boolean (stored as integer 0/1) |
| `t.real("col")` | Floating-point number |
| `t.timestamps()` | Adds `created_at` and `updated_at` columns |
| `t.soft_deletes()` | Adds `deleted_at` for soft deletion |
| `.nullable()` | Makes the column nullable |
| `.default_value(v)` | Sets a default value |

Run all pending migrations:

```bash
caramel migrate
```

Roll back the last batch:

```bash
caramel migrate:rollback
```

> **C++ Note:** In Laravel, migrations are PHP classes discovered by filename. In Caramel, migrations are C++ header classes compiled directly into the application binary. The migration runner iterates over registered migration objects in timestamp order. Migrations must be included in a registration header (or directly in a seeder bootstrap) to be discovered — they are not auto-discovered from the filesystem at runtime.

---

## Views and Templates in `resources/views/`

Caramel ships a Blade-inspired template engine. Templates use the `.blade.html` extension and support a subset of Blade directives adapted for C++.

### Template File Layout

Dots in view names map to directory separators:

```
resources/views/
├── layouts/
│   └── app.blade.html         # view("layouts.app")
├── users/
│   ├── index.blade.html       # view("users.index")
│   └── profile.blade.html     # view("users.profile")
└── welcome.blade.html         # view("welcome")
```

### Rendering a View

Render a view from a route handler:

```cpp
#include <caramel/view.hpp>

app.get("/welcome", [](const caramel::Request &) {
    caramel::view::Engine engine;
    engine.set_views_path("resources/views");

    caramel::view::TemplateData data;
    data["name"] = std::string{"World"};

    std::string html = engine.render("welcome", data);
    return caramel::Response::html(html);
});
```

### Supported Directives

```html
{{-- resources/views/users/index.blade.html --}}

@extends("layouts.app")
@section("content")

<h1>Users</h1>

@if($users.empty())
    <p>No users found.</p>
@else
    <ul>
    @foreach($users as $user)
        <li>{{ $user.name }} — {{ $loop.iteration }} of {{ $loop.count }}</li>
    @endforeach
    </ul>
@endif

@forelse($featured as $item)
    <div class="card">{{ $item.title }}</div>
@empty
    <p>Nothing featured right now.</p>
@endforelse

@unless($user.is_admin)
    <p>You do not have admin access.</p>
@endunless

@switch($user.role)
    @case("admin")  <span>Admin</span>  @break
    @case("editor") <span>Editor</span> @break
    @default        <span>Viewer</span>
@endswitch

@component("partials.alert", ["type" => "info"])
    @slot("message") Your session will expire soon. @endslot
@endcomponent

@endsection
```

> **C++ Note:** Blade templates in Laravel are compiled to PHP and cached as PHP files. Caramel's template engine interprets `.blade.html` files directly at render time (or pre-compiles them on first access). Template data is passed as `caramel::view::TemplateData`, a type-erased map that holds `nullptr`, `bool`, `int64_t`, `double`, `std::string`, arrays, and nested maps. There is no Blade `@php` directive; all logic must be prepared in C++ before the template is rendered.

---

## Customising the Structure

The directory layout is a convention, not a hard constraint. Caramel discovers sources via the glob patterns in `CMakeLists.txt`, so you can reorganise freely as long as you update those patterns.

### Adding a New Source Directory

Suppose you want to split controllers into `app/Http/Controllers/Api/` and `app/Http/Controllers/Web/`. No CMake change is needed: the existing glob `app/*.cpp` is recursive (`GLOB_RECURSE`), so any `.cpp` file anywhere under `app/` is automatically included.

Headers (`.hpp`) are never compiled directly by CMake — they are included by `.cpp` files — so you can add as many header subdirectories as you like without touching `CMakeLists.txt`.

### Adding Additional Route Files

```cpp
// routes/api.cpp
#include <caramel/http.hpp>

void api_routes(caramel::Application &app);

void api_routes(caramel::Application &app) {
    app.group([](auto &g) {
        g.prefix("/api/v1");
        g.get("/health", [](const caramel::Request &) {
            return caramel::Response::json({{"status", "ok"}});
        });
    });
}
```

Declare and call it from `bootstrap/app.cpp`:

```cpp
void web_routes(caramel::Application &app);
void api_routes(caramel::Application &app);  // <-- add this

int main(int argc, char **argv) {
    // ...
    web_routes(app);
    api_routes(app);   // <-- and call it
    return app.run(argc, argv);
}
```

### Moving Config Files

Config files are loaded by explicit path; you can place them wherever you like. If you prefer a `settings/` directory:

```cpp
app.config().load_file("settings/app.json");
app.config().load_file("settings/database.json");
```

The keys are still accessed as `app.*` and `database.*` because the prefix is derived from the file stem, not its parent directory.

### Flattening Small Projects

For small utilities or microservices you do not need the full scaffolded layout. You can put everything in `bootstrap/app.cpp`:

```cpp
#include <caramel/http.hpp>
#include <iostream>

int main(int argc, char **argv) {
    caramel::Application app;

    app.get("/", [](const caramel::Request &) {
        return caramel::Response::json({{"hello", "world"}});
    });

    return app.run(argc, argv);
}
```

The CMake build will compile this single file without issue. Grow into the full structure incrementally as the project warrants it.

> **C++ Note:** Unlike Laravel, there is no service container singleton, no facades, and no global helper functions that require the full application structure to be in place. `caramel::Application` is a plain object; you can construct it anywhere, register routes on it, and call `run()`. The conventional layout exists to impose order on larger projects, not to make small projects possible.
