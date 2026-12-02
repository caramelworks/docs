# Caramel Framework

A Laravel-like C++ web framework for building modern web applications.

Caramel brings the elegance and developer experience of Laravel to C++23 — with a service container, Eloquent-style ORM, Blade templating, routing, middleware, and 20+ first-party packages.

## Quick Start

```bash
# Install Caramel
caramel new my-app
cd my-app

# Start the development server
caramel serve
```

```cpp
// routes/web.cpp
#include <caramel/http.hpp>

void register_routes(caramel::Router& router) {
    router.get("/", [](Request& req, Response& res) {
        return res.view("welcome");
    });

    router.get("/hello/{name}", [](Request& req, Response& res) {
        auto name = req.param("name");
        return res.json({{"message", "Hello, " + name + "!"}});
    });
}
```

## Features

| Category | What's Included |
|----------|----------------|
| **Core** | Service Container, Routing, Middleware, Controllers, Blade Views |
| **Database** | Query Builder, Eloquent ORM, Migrations, Relationships, Factories |
| **Auth** | Guards, Session Auth, API Tokens (Sanctum), OAuth2 (Passport) |
| **Services** | Cache, Queue, Events, Mail, Notifications, Broadcasting |
| **Testing** | HTTP Tests, Console Tests, Database Testing, Mocking |
| **CLI** | 28+ Artisan-equivalent commands |

## Documentation

<div class="grid cards" markdown>

- :material-rocket-launch: **[Getting Started](getting-started/installation.md)** — Install and create your first app
- :material-routes: **[Core Concepts](core/routing.md)** — Routing, middleware, controllers
- :material-database: **[Database](database/eloquent.md)** — Eloquent ORM and Query Builder
- :material-shield-lock: **[Features](features/authentication.md)** — Auth, cache, queues, and more
- :material-test-tube: **[Testing](testing/testing.md)** — Write and run tests
- :material-package-variant: **[Packages](packages/packages.md)** — First-party packages

</div>

## Requirements

- C++23 compiler (GCC 13+, Clang 16+)
- CMake 3.24+
- SQLite3, OpenSSL
