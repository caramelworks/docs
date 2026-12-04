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
#include <caramel/view.hpp>

void web_routes(caramel::Application &app) {
    app.get("/", [](const caramel::Request &) {
        caramel::view::Engine engine("resources/views");
        auto html = engine.render("welcome", {
            {"title", std::string("Caramel")},
            {"version", std::string("0.1.0")},
        });
        return caramel::Response{html, 200, "text/html; charset=utf-8", {}};
    });

    app.get("/hello/{name}", [](const caramel::Request &req) {
        auto name = req.param("name");
        return caramel::Response::json(
            R"({"message":"Hello, )" + name + R"(!"})", 200);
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

| Section | Description |
|---------|-------------|
| **[Getting Started](getting-started/installation.md)** | Install and create your first app |
| **[Core Concepts](core/routing.md)** | Routing, middleware, controllers |
| **[Database](database/eloquent.md)** | Eloquent ORM and Query Builder |
| **[Features](features/authentication.md)** | Auth, cache, queues, and more |
| **[Testing](testing/testing.md)** | Write and run tests |
| **[Packages](packages/packages.md)** | First-party packages |

## Requirements

- C++23 compiler (GCC 13+, Clang 17+)
- CMake 3.24+
- SQLite3, OpenSSL
