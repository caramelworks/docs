# Breeze

## Introduction

Caramel Breeze provides minimal authentication scaffolding — a C++ port of [Laravel Breeze](https://laravel.com/docs/starter-kits#laravel-breeze). It publishes routes, controllers, and Blade views for login, registration, password reset, and email verification.

## Installation

```bash
caramel install breeze
```

Then run the install command to scaffold auth files into your application:

```bash
caramel breeze:install
```

This creates:

- `routes/auth.cpp` — login, register, logout, password reset routes
- `app/Http/Controllers/Auth/LoginController.hpp`
- `app/Http/Controllers/Auth/RegisterController.hpp`
- `resources/views/auth/login.blade.html`
- `resources/views/auth/register.blade.html`

## Stacks

Breeze supports two stacks:

| Stack | Description |
|-------|-------------|
| `blade` | Server-rendered Blade templates (default) |
| `api` | Stateless JSON API — no views, token-based auth via Sanctum |

Specify the stack during install:

```cpp
caramel::breeze::BreezeConfig config;
config.stack = "api";  // or "blade" (default)
```

## Programmatic Use

```cpp
#include <caramel/breeze/breeze.hpp>

caramel::breeze::BreezeConfig config;
config.stack = "blade";
config.with_email_verify = true;

caramel::breeze::BreezeInstallCommand cmd(config);
auto result = cmd.install("/path/to/my-app");

for (const auto& file : result.created_files)
    std::cout << "Created: " << file << "\n";
```

## Accessing Stubs

Access the raw templates for custom scaffolding:

```cpp
#include <caramel/breeze/stubs.hpp>

std::string routes_template = std::string(caramel::breeze::stubs::auth_routes);
```

## Dependencies

- `caramel/sanctum` — API token and SPA authentication (auto-installed)
