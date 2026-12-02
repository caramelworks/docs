# Facades and Service Accessors

## What Are Facades?

In Laravel, a *facade* is a class that provides a static-style interface to a
service registered in the application's container. Under the hood, every static
call is forwarded to the live instance resolved from the container at call time
via PHP's `__callStatic` magic method.

Caramel takes a different approach that fits C++ idioms: instead of magic
static dispatch, it exposes **typed static accessor helpers** — thin wrappers
that hold a reference to the container (or the application) and resolve the
service on demand. The result is the same ergonomic shorthand without any
runtime magic or hidden global state that the compiler cannot see.

---

## Why C++ Cannot Use PHP-Style Facades

PHP facades rely on two runtime features that C++ does not have:

1. **`__callStatic`** — a magic method invoked for any undefined static method
   call on a class. C++ has no equivalent; every method must be declared at
   compile time.
2. **Dynamic method dispatch by name string** — PHP can call a method by string
   name at runtime. C++ member function pointers require the method to be known
   at compile time.

A direct port of `Cache::get("key")` as a static member call in C++ would
require a global singleton pointer and hand-written forwarding for every method.
Caramel avoids that pattern because it hides dependencies, makes testing harder,
and breaks thread safety guarantees.

> **C++ Note:** Caramel's service accessor pattern makes all dependencies
> explicit. There are no hidden global variables and no compiler-invisible call
> chains. This aligns with C++ best practices and makes it straightforward to
> substitute mocks in tests.

---

## Caramel's Static Accessor Pattern

A Caramel accessor is a lightweight class that holds a reference to the
container and exposes the service's interface directly. You write one per
service you want convenient access to, and you inject the container (or the
accessor itself) wherever you need it.

### Minimal accessor example

```cpp
// include/app/facades/cache.hpp
#pragma once
#include <caramel/container.hpp>
#include <caramel/contracts/contracts.hpp>
#include <chrono>
#include <optional>
#include <string>

namespace app::facades {

class Cache {
public:
    // Construct from the container — resolved on each call site.
    explicit Cache(caramel::Container &container)
        : store_(container.make<caramel::contracts::CacheStore>()) {}

    // --- Forwarding methods ------------------------------------------------

    std::optional<std::string> get(const std::string &key) const {
        return store_->get(key);
    }

    bool put(const std::string &key,
             const std::string &value,
             std::chrono::seconds ttl) {
        return store_->put(key, value, ttl);
    }

    bool forget(const std::string &key) {
        return store_->forget(key);
    }

    bool flush() {
        return store_->flush();
    }

private:
    std::shared_ptr<caramel::contracts::CacheStore> store_;
};

} // namespace app::facades
```

### Using the accessor in a route handler

```cpp
#include <caramel/http.hpp>
#include "facades/cache.hpp"

app.get("/user/:id", [](const caramel::Request &req, caramel::Container &sc) {
    // Construct the accessor from the per-request scoped container.
    app::facades::Cache cache(sc);

    auto id  = req.param("id");
    auto key = "user:" + id;

    if (auto cached = cache.get(key)) {
        return caramel::Response::json(*cached);
    }

    // Cache miss — load from database.
    auto db   = sc.make<DatabaseConnection>();
    auto user = db->find("users", id);
    cache.put(key, user.to_json(), std::chrono::minutes(10));

    return caramel::Response::json(user.to_json());
});
```

---

## Container Resolution vs Static Accessor: Side-by-Side

The table below compares three styles for the same operation: resolving the
logger service, logging a message.

| Style | Code | Trade-offs |
|-------|------|-----------|
| Direct resolution | `auto log = sc.make<caramel::contracts::Logger>(); log->info("…");` | Fully explicit; verbose for one-liners |
| Accessor wrapper | `app::facades::Log(sc).info("…");` | Ergonomic; dependency still visible |
| Stored accessor | `Log log(sc); log.info("a"); log.info("b");` | Efficient for multiple calls; store in struct |

```cpp
// --- Style 1: direct container resolution -----------------------------------
app.post("/orders", [](const caramel::Request &req, caramel::Container &sc) {
    auto logger = sc.make<caramel::contracts::Logger>();
    logger->info("Processing order");

    auto db = sc.make<DatabaseConnection>();
    // ...
    return caramel::Response::json("{\"ok\":true}", 201);
});

// --- Style 2: accessor wrapper (single use) ----------------------------------
app.post("/orders", [](const caramel::Request &req, caramel::Container &sc) {
    app::facades::Log(sc).info("Processing order");

    auto db = sc.make<DatabaseConnection>();
    // ...
    return caramel::Response::json("{\"ok\":true}", 201);
});

// --- Style 3: accessor stored in a struct (multiple uses) -------------------
struct OrderHandler {
    void handle(const caramel::Request &req, caramel::Container &sc) {
        app::facades::Log  log(sc);
        app::facades::Cache cache(sc);

        log.info("Processing order " + req.param("id"));

        auto key = "order:" + req.param("id");
        if (auto hit = cache.get(key)) {
            log.debug("Cache hit");
            // ...
        }
    }
};
```

---

## Writing Your Own Accessor

Follow this template for any service you want a convenient handle for:

```cpp
// include/app/facades/mail.hpp
#pragma once
#include <caramel/container.hpp>
#include <caramel/contracts/contracts.hpp>
#include <string>

namespace app::facades {

class Mail {
public:
    explicit Mail(caramel::Container &container)
        : mailer_(container.make<caramel::contracts::Mailer>()) {}

    void to(const std::string &address,
            const std::string &subject,
            const std::string &body) {
        mailer_->send_raw(subject, body, address);
    }

private:
    std::shared_ptr<caramel::contracts::Mailer> mailer_;
};

} // namespace app::facades
```

Usage:

```cpp
app.post("/contact", [](const caramel::Request &req, caramel::Container &sc) {
    app::facades::Mail(sc).to(
        "support@example.com",
        "Contact form submission",
        req.input("message")
    );
    return caramel::Response::json("{\"sent\":true}");
});
```

---

## Global Application Accessors

For services that are always available (registered as singletons at boot time),
you can expose a module-level function that holds a pointer to the booted
application. This is the closest Caramel analog to Laravel's global `app()`
helper.

```cpp
// include/app/app.hpp
#pragma once
#include <caramel/http.hpp>
#include <memory>

namespace app {

// Set once during bootstrap. Never changed after boot.
inline caramel::Application *g_app = nullptr;

inline caramel::Application &application() {
    return *g_app;
}

inline caramel::Container &container() {
    return g_app->services();
}

// Typed shorthand — resolves from the global container.
template <typename T>
inline std::shared_ptr<T> resolve() {
    return container().make<T>();
}

} // namespace app
```

Bootstrap:

```cpp
// main.cpp
#include <caramel/http.hpp>
#include "app/app.hpp"
#include "bootstrap/providers.hpp"

int main() {
    caramel::Application app;
    app::g_app = &app;

    register_providers(app);
    app.boot();

    // Now app::resolve<T>() works anywhere that includes app/app.hpp.
    app.run(8080);
}
```

Usage anywhere in the application:

```cpp
#include "app/app.hpp"
#include <caramel/contracts/contracts.hpp>

void some_utility_function() {
    auto logger = app::resolve<caramel::contracts::Logger>();
    logger->info("Called from utility function.");
}
```

> **C++ Note:** Unlike Laravel's `app()` helper (which always reads from the
> IoC container at call time), `app::resolve<T>()` reads a global pointer
> (`g_app`). The pointer is `inline` and set exactly once during `main()`. It
> must never be reset, reassigned, or used before `boot()` completes. For
> anything touched in tests, prefer passing `caramel::Container &` explicitly
> rather than using the global accessor — it makes substitution straightforward.

---

## Testability: Swapping Implementations

Because Caramel accessors resolve from the container, swapping an
implementation in tests is simply a matter of rebinding the abstract in a fresh
`caramel::Container`:

```cpp
// In a test, build a container with a fake implementation.
caramel::Container test_container;

auto fake_cache = std::make_shared<FakeCache>();
test_container.instance<caramel::contracts::CacheStore>(fake_cache);

// Construct the accessor with the test container.
app::facades::Cache cache(test_container);

cache.put("user:1", "{\"name\":\"Alice\"}", std::chrono::minutes(5));
auto result = cache.get("user:1");

assert(result.has_value());
assert(*result == "{\"name\":\"Alice\"}");
```

The `FakeCache` can record calls, return canned values, and throw on demand —
all without touching any global state.

---

## Comparison with Laravel Facades

| Aspect | Laravel Facade | Caramel Accessor |
|--------|---------------|-----------------|
| Dispatch mechanism | `__callStatic` magic | Explicit method forwarding |
| Dependency visibility | Hidden (static call looks standalone) | Explicit (`Container &` parameter) |
| Testing | Requires `Facade::swap()` or `fake()` | Inject a test container directly |
| IDE support | Requires plugin (ide-helper) | Full compile-time type safety |
| Thread safety | IoC resolves per-request behind the scenes | Accessor holds a `shared_ptr`; thread-safe as long as the container is |
| Zero-boilerplate override | `Facade::shouldReceive()` mock API | Rebind in test container |

> **C++ Note:** The absence of `__callStatic` is not a limitation — it is a
> deliberate design decision. All calls to a Caramel accessor are type-checked
> by the compiler, documented in headers, and navigable by any C++ IDE or
> language server. The accessor pattern is a first-class C++ idiom rather than
> a workaround.

---

## Contracts as the Facade Root

Accessors should resolve **contracts** (abstract base classes from
`<caramel/contracts/contracts.hpp>`), not concrete types. This decouples the
accessor from the implementation and makes it possible to swap the underlying
service without changing any call site.

```cpp
// Good: resolve the abstract contract.
explicit CacheAccessor(caramel::Container &c)
    : store_(c.make<caramel::contracts::CacheStore>()) {}

// Avoid: resolving a concrete type couples the accessor to the implementation.
explicit CacheAccessor(caramel::Container &c)
    : store_(c.make<RedisCacheDriver>()) {}
```

By always programming to the contract, every accessor becomes automatically
portable across all concrete implementations that the container provides.
