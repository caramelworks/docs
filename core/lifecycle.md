# Application Lifecycle

This document describes the full lifecycle of a Caramel application: how the
container is initialised, how service providers are loaded, and how an incoming
HTTP request travels from the entry-point to the final response.

---

## Overview

A Caramel application passes through three distinct phases before it can serve
requests:

1. **Construction** — the `caramel::Application` object is created and an
   empty `Container` is prepared.
2. **Provider registration** — each `ServiceProvider::register_services()` is
   called in the order the providers were added, populating the container with
   factory bindings.
3. **Boot** — `Application::boot()` is called once. It fires `booting` hooks,
   calls every provider's `boot()` method (then deferred providers), fires
   `booted` hooks, and freezes the container so no further bindings can be
   added at runtime.

After boot the application is ready to dispatch HTTP requests.

---

## 1. Construction

```cpp
#include <caramel/http.hpp>

int main() {
    caramel::Application app;
    // The container is empty; no bindings exist yet.
}
```

`caramel::Application` owns a `caramel::Container` internally. You access it
at any time via `app.services()`. Before `boot()` is called the container is
mutable and all registrations are accepted.

```cpp
// Register a singleton directly on the container before boot.
app.services().singleton<MyConfig>(
    [](caramel::Container &) {
        return std::make_shared<MyConfig>("config.json");
    }
);
```

---

## 2. Registering Service Providers

The recommended way to populate the container is through service providers
rather than writing directly to `app.services()`. Use
`Application::provider<T>(args...)` to attach a provider before boot:

```cpp
#include <caramel/http.hpp>
#include <caramel/service_provider.hpp>

app.provider<DatabaseServiceProvider>();
app.provider<CacheServiceProvider>("redis://localhost");
app.provider<AuthServiceProvider>();
```

Provider registration is a **two-step** process:

| Step | Method | When called |
|------|--------|-------------|
| Register | `register_services(Container &)` | At `provider<T>()` call time (eager) or end of `boot()` (deferred) |
| Boot | `boot(Application &)` | Inside `Application::boot()`, after all registrations |

> **C++ Note:** In Laravel, providers are listed in a configuration file and
> instantiated by the framework. In Caramel, you instantiate them in C++ code,
> passing constructor arguments directly — no config file needed for provider
> wiring.

### Registration order guarantees

Eager providers have their `register_services()` called immediately when
`provider<T>()` is invoked. This means services registered by an earlier
provider are **available** to the factory of a later provider:

```cpp
// Producer registers Value(42) during register_services()
app.provider<Producer>();

// Consumer can rely on Value being bound when its boot() runs
app.provider<Consumer>();

app.boot();
// Order of events:
//  1. register_services(Producer) — registers Value
//  2. register_services(Consumer)
//  3. booting hooks
//  4. boot(Consumer) — can safely resolve Value via app.services()
//  5. boot(Producer)
//  6. booted hooks
```

---

## 3. Boot Sequence

Calling `app.boot()` triggers the following sequence, **exactly once** (a
second call is a no-op):

```
booting callbacks
  └─ for each eager provider (in registration order):
        ServiceProvider::boot(Application &)
  └─ for each deferred provider (in registration order):
        ServiceProvider::register_services(Container &)
        ServiceProvider::boot(Application &)
booted callbacks
container frozen
```

### booting / booted hooks

You can register callbacks that run before or after all provider `boot()`
methods:

```cpp
app.booting([](caramel::Application &app) {
    // Runs before any provider's boot() — useful for pre-boot configuration.
    app.services().instance(std::make_shared<AppConfig>());
});

app.booted([](caramel::Application &app) {
    // Runs after all providers have booted — safe to resolve any service.
    auto logger = app.services().make<caramel::contracts::Logger>();
    logger->info("Application booted.");
});

app.boot();
```

A `booted` callback registered **after** `boot()` has completed is executed
immediately.

### Container freeze

When `boot()` finishes, the container is **frozen**: any attempt to add a new
binding (via `bind()`, `singleton()`, or `instance()`) throws
`caramel::ContainerError`. This prevents accidental mutation of service
definitions at request time, which would be unsafe in a concurrent environment.

```cpp
app.boot();

// The following throws caramel::ContainerError:
app.services().singleton<MyService>();
```

---

## 4. Request Lifecycle

Once the application is booted it can process HTTP requests. The dispatch
pipeline is:

```
Incoming request
  └─ Global middleware stack (in registration order)
        └─ Router matches method + path → route handler
              └─ Group middleware (if route is in a group)
                    └─ Route handler / controller action
                          └─ caramel::Response
  └─ Response passed back through middleware chain
Outgoing response
```

### Registering middleware

```cpp
#include <caramel/http.hpp>
#include <caramel/foundation/maintenance.hpp>

// Global middleware — applied to every request.
app.use(caramel::foundation::MaintenanceModeMiddleware{"storage/framework/down"});

// A custom middleware lambda.
app.use([](const caramel::Request &req, caramel::Application::Next next) -> caramel::Response {
    if (req.header("x-secret") != "my-token") {
        caramel::Response r;
        r.status = 401;
        r.body = "Unauthorized";
        return r;
    }
    return next();  // continue to the next middleware or handler
});
```

### Route registration

```cpp
app.get("/", [](const caramel::Request &) {
    return caramel::Response::text("Hello, world!");
});

app.post("/users", [](const caramel::Request &req) {
    // Parse request body, create user...
    return caramel::Response::json("{\"id\":1}", 201);
});

// Parameterised route
app.get("/users/:id", [](const caramel::Request &req) {
    auto id = req.param("id");
    return caramel::Response::json("{\"id\":" + id + "}");
});
```

Routes may also receive the **per-request scoped container** as a second
argument. This is the idiomatic way to inject scoped or request-bound services:

```cpp
app.get("/profile", [](const caramel::Request &req, caramel::Container &sc) {
    auto session = sc.make<caramel::contracts::SessionStore>();
    auto user_id = session->get("user_id");
    return caramel::Response::json("{\"user\":\"" + user_id + "\"}");
});
```

---

## 5. HTTP Worker

Caramel's HTTP layer includes a worker abstraction in
`<caramel/http/worker.hpp>` that manages per-request scoped containers,
concurrency limits, and request lifecycle tracking.

Key types:

| Type | Purpose |
|------|---------|
| `caramel::http::RequestScope` | Per-request key/value store for request-lifetime data |
| `caramel::http::ConcurrencyLimiter` | Semaphore-based concurrency gate with optional timeout |

```cpp
#include <caramel/http/worker.hpp>

caramel::http::ConcurrencyLimiter limiter(/*max_concurrent=*/32);

// In a worker thread, before processing:
if (!limiter.try_acquire(std::chrono::milliseconds(500))) {
    // Server is at capacity — return 503 immediately.
}

caramel::http::RequestScope scope("req-" + generate_id());
scope.set("authenticated_user", user_id);

// ... dispatch request ...

limiter.release(); // always release after the request completes
```

---

## 6. Environment Detection

`caramel::Application` reads the `APP_ENV` environment variable at runtime:

```cpp
// APP_ENV=production (the default when unset)
app.environment();       // "production"
app.is_production();     // true
app.is_local();          // false
app.is_testing();        // false

// APP_ENV=local
app.is_local();          // true
app.is_environment("local"); // true
app.is_environment("staging"); // false
```

---

## 7. Maintenance Mode

Caramel supports maintenance mode via a file-based flag. The
`MaintenanceModeMiddleware` checks for a sentinel file on every request and
returns a `503` response while the site is down:

```cpp
#include <caramel/foundation/maintenance.hpp>

// Put the site in maintenance mode (creates the flag file).
caramel::foundation::MaintenanceData data;
data.message = "Upgrading database, back in 5 minutes.";
data.retry   = 300; // Retry-After seconds
caramel::foundation::create_maintenance_file("storage/framework/down", data);

// Bring it back up (removes the flag file).
caramel::foundation::remove_maintenance_file("storage/framework/down");

// Register the middleware so every request is checked.
app.use(caramel::foundation::MaintenanceModeMiddleware{"storage/framework/down"});
```

Equivalent Artisan commands (`down` / `up`) wrap these functions.

---

## Complete Bootstrap Example

```cpp
#include <caramel/http.hpp>
#include <caramel/service_provider.hpp>
#include <caramel/foundation/maintenance.hpp>

// --- Providers ---------------------------------------------------------------

struct LogProvider : caramel::ServiceProvider {
    void register_services(caramel::Container &c) override {
        c.singleton<caramel::contracts::Logger>(
            [](caramel::Container &) {
                return std::make_shared<MyFileLogger>("storage/logs/app.log");
            }
        );
    }
};

struct RouteProvider : caramel::ServiceProvider {
    void boot(caramel::Application &app) override {
        app.get("/", [](const caramel::Request &) {
            return caramel::Response::text("Welcome to Caramel!");
        });
        app.get("/health", [](const caramel::Request &) {
            return caramel::Response::json("{\"status\":\"ok\"}");
        });
    }
};

// --- Entry point -------------------------------------------------------------

int main() {
    caramel::Application app;

    // 1. Attach providers (register_services runs immediately for eager providers).
    app.provider<LogProvider>();
    app.provider<RouteProvider>();

    // 2. Register global middleware.
    app.use(caramel::foundation::MaintenanceModeMiddleware{"storage/framework/down"});

    // 3. Boot: runs all boot() methods and freezes the container.
    app.boot();

    // 4. Serve requests (framework handles accept loop).
    app.run(8080);
}
```
