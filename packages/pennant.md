# Pennant

- [Introduction](#introduction)
- [Installation](#installation)
- [Configuration](#configuration)
- [Defining Features](#defining-features)
  - [Boolean Features](#boolean-features)
  - [Rich-Value Features](#rich-value-features)
  - [Class-Based Feature Definitions](#class-based-feature-definitions)
- [Checking Features](#checking-features)
  - [Checking a Single Feature](#checking-a-single-feature)
  - [Checking Multiple Features](#checking-multiple-features)
  - [Retrieving a Feature Value](#retrieving-a-feature-value)
- [Scoping](#scoping)
  - [The FeatureScope Type](#the-featurescope-type)
  - [Per-User Scopes](#per-user-scopes)
  - [Team Scopes and Custom Scopes](#team-scopes-and-custom-scopes)
  - [Global (Everyone) Scope](#global-everyone-scope)
- [Activation and Deactivation](#activation-and-deactivation)
  - [Explicit Activation](#explicit-activation)
  - [Explicit Deactivation](#explicit-deactivation)
  - [Global Activation and Deactivation](#global-activation-and-deactivation)
  - [Rich Value Assignment](#rich-value-assignment)
- [Drivers](#drivers)
  - [Array Driver](#array-driver)
  - [Database Driver](#database-driver)
  - [Custom Drivers](#custom-drivers)
- [Middleware](#middleware)
  - [EnsureFeaturesAreActive](#ensurefeaturesareactive)
  - [FeatureInactiveException](#featureinactiveexception)
- [Maintenance](#maintenance)
  - [Forgetting a Stored Value](#forgetting-a-stored-value)
  - [Purging a Feature](#purging-a-feature)
  - [Flushing All Values](#flushing-all-values)
- [Eager Loading and Caching](#eager-loading-and-caching)
- [Testing](#testing)

---

## Introduction

Caramel Pennant is a feature flag package for Caramel applications. It is a C++23 adaptation of [Laravel Pennant](https://laravel.com/docs/pennant) and provides the same developer experience: define feature flags with resolver callbacks, resolve them per-scope (user, team, or any custom entity), and persist override values through a swappable storage driver.

Pennant is useful for:

- Gradual rollouts — enable a feature for a percentage of users before full release.
- Beta opt-in — give specific users early access to new UI or functionality.
- A/B testing — resolve different values per scope and measure outcomes.
- Maintenance gates — globally disable a route until a background task completes.

---

## Installation

Install Pennant via the Caramel CLI:

```bash
caramel install pennant
```

The installer:

1. Copies the Pennant headers into your project's vendor directory.
2. Publishes a default configuration file to `config/pennant.hpp`.
3. Registers `caramel::pennant::PennantServiceProvider` in `config/app.hpp`.
4. If using the database driver, creates a `create_features_table` migration.

> **C++ Note:** Unlike Laravel Pennant, there is no Composer package to pull from Packagist. The `caramel install` command fetches pre-built header files from the Caramel package registry and wires up the CMake target automatically. No `php artisan vendor:publish` step is needed — the publish step happens during installation.

After installation, include the main header wherever you need feature flags:

```cpp
#include <caramel/pennant/pennant.hpp>

using namespace caramel::pennant;
```

---

## Configuration

The installer publishes a configuration file to `config/pennant.hpp`. It exposes a `PennantConfig` struct:

```cpp
#include <caramel/pennant/config.hpp>

namespace caramel::pennant {

struct PennantConfig {
    // Default storage driver: "array" (in-memory) or "database".
    std::string default_driver = "array";

    // Table name used by the database driver.
    std::string table = "features";

    // Cache resolved values in the driver within the current process/request.
    // Set to false to call the resolver on every access (useful for debugging).
    bool cache_resolved = true;
};

} // namespace caramel::pennant
```

Edit the published copy at `config/pennant.hpp` to change the defaults. For example, to switch to the database driver:

```cpp
// config/pennant.hpp
#pragma once
#include <caramel/pennant/config.hpp>

inline caramel::pennant::PennantConfig pennant_config() {
    return {
        .default_driver = "database",
        .table          = "features",
        .cache_resolved = true,
    };
}
```

Then supply this config when constructing the `FeatureManager` (or let `PennantServiceProvider` pick it up from the container).

> **C++ Note:** In Laravel Pennant, configuration lives in `config/pennant.php` and is loaded at runtime by the framework. In Caramel, `PennantConfig` is a plain C++ struct populated at startup — there is no runtime PHP array parsing. The values are compiled in unless you load them from JSON using `caramel::Config`.

---

## Defining Features

Feature definitions belong in a boot method — typically your `AppServiceProvider::boot()` or a dedicated `FeatureServiceProvider`. Definitions are registered on the global `Feature` facade (backed by a process-global `FeatureManager`).

### Boolean Features

The simplest feature is a boolean flag resolved by a callback:

```cpp
#include <caramel/pennant/pennant.hpp>

using caramel::pennant::Feature;
using caramel::pennant::FeatureScope;
using caramel::pennant::FeatureValue;

// In AppServiceProvider::boot():
Feature::define("new-dashboard", [](const FeatureScope& scope) -> FeatureValue {
    // Active only for user ID "42"
    return scope.id == "42";
});
```

A resolver receives a `FeatureScope` and returns a `FeatureValue`. Returning `true` means the feature is active; returning `false` means it is inactive.

You can also define a feature with a compile-time constant — no resolver needed:

```cpp
// Always active
Feature::define("dark-mode", true);

// Always inactive (useful as a placeholder during development)
Feature::define("experimental-editor", false);
```

### Rich-Value Features

Features do not have to be simple booleans. A feature can resolve to a `std::string`, `int`, or `double` to represent tiers, variants, or any other data you need to branch on:

```cpp
using namespace caramel::pennant;

Feature::define("purchase-button", [](const FeatureScope& scope) -> FeatureValue {
    if (scope.id == "1" || scope.id == "2") {
        return std::string("blue");    // variant A
    }
    return std::string("green");       // variant B
});

Feature::define("api-rate-limit", [](const FeatureScope& scope) -> FeatureValue {
    if (scope.type == "team" && scope.id == "enterprise") {
        return 10000;   // 10 000 requests / hour
    }
    return 1000;        // default: 1 000 requests / hour
});
```

`FeatureValue` is a `std::variant<std::monostate, bool, std::string, int, double>`. `std::monostate` represents a null/undefined value and is treated as inactive.

> **C++ Note:** In Laravel Pennant, rich values are plain PHP values (strings, integers, arrays). In Caramel, `FeatureValue` is a typed variant. You must return the correct alternative and use `std::get<T>()` or `std::get_if<T>()` to extract values at the call site. The helper `feature_value_to_string()` converts any `FeatureValue` to a human-readable string.

### Class-Based Feature Definitions

For complex resolution logic, encapsulate the resolver in a struct and pass a callable:

```cpp
struct NewDashboardFeature {
    std::vector<std::string> beta_user_ids;

    FeatureValue operator()(const FeatureScope& scope) const {
        for (const auto& id : beta_user_ids) {
            if (scope.id == id) return true;
        }
        return false;
    }
};

// In boot():
NewDashboardFeature resolver{{"1", "7", "42", "99"}};
Feature::define("new-dashboard", resolver);
```

---

## Checking Features

### Checking a Single Feature

Use `Feature::active()` to check whether a feature is active for a given scope:

```cpp
#include <caramel/pennant/pennant.hpp>

using namespace caramel::pennant;

FeatureScope user_scope{"user", user_id};

if (Feature::active("new-dashboard", user_scope)) {
    // Render new dashboard
} else {
    // Render classic dashboard
}
```

`Feature::active()` returns `true` when the resolved `FeatureValue` is:
- `bool` — and its value is `true`.
- `std::string` — and it is non-empty.
- `int` — and it is non-zero.
- `double` — and it is non-zero.
- `std::monostate` — always `false` (feature not defined or null).

### Checking Multiple Features

`Feature::all_active()` returns `true` only when **every** listed feature is active for the scope:

```cpp
using namespace caramel::pennant;

FeatureScope scope{"user", user_id};

if (Feature::all_active({"new-dashboard", "dark-mode"}, scope)) {
    // Both features are active for this user
}
```

`Feature::any_active()` returns `true` when **at least one** listed feature is active:

```cpp
if (Feature::any_active({"beta-editor", "markdown-preview"}, scope)) {
    // Show the editor toolbar
}
```

### Retrieving a Feature Value

Use `Feature::value()` to retrieve the full `FeatureValue` for branching on rich feature values:

```cpp
using namespace caramel::pennant;

FeatureScope scope{"user", user_id};

FeatureValue plan = Feature::value("purchase-button", scope);

if (auto* color = std::get_if<std::string>(&plan)) {
    render_button(*color);
}
```

For integer or floating-point variants:

```cpp
FeatureValue limit = Feature::value("api-rate-limit", scope);

int rate = std::holds_alternative<int>(limit)
         ? std::get<int>(limit)
         : 1000;
```

> **C++ Note:** Laravel Pennant provides `Feature::value()` returning a PHP mixed value that you can compare freely. In Caramel you must use `std::get<T>()` or `std::get_if<T>()` to extract typed values from the variant. This is intentional — it makes the branch exhaustive and prevents silent type mismatches.

---

## Scoping

### The FeatureScope Type

Every Pennant check is relative to a `FeatureScope`. The scope identifies **who** (or what) you are checking the feature for:

```cpp
#include <caramel/pennant/feature.hpp>

using namespace caramel::pennant;

struct FeatureScope {
    std::string type = "user";   // "user", "team", "device", etc.
    std::string id   = "*";      // The entity's identifier

    std::string key() const;     // Returns "type:id"

    static FeatureScope everyone(); // Global scope — {"everyone", "*"}
    static FeatureScope none();     // Null scope  — {"none",     "*"}
};
```

Construct a scope inline:

```cpp
FeatureScope user_scope{"user", "42"};
FeatureScope team_scope{"team", "enterprise"};
```

### Per-User Scopes

The most common scope is the authenticated user. Retrieve the user ID from the session or authentication guard and construct a scope:

```cpp
using namespace caramel::pennant;

// Suppose auth_guard.user_id() returns a std::string
std::string uid = auth_guard.user_id();
FeatureScope scope{"user", uid};

if (Feature::active("new-onboarding", scope)) {
    return redirect_to("/onboarding/v2");
}
```

### Team Scopes and Custom Scopes

Pennant supports arbitrary scope types. Use any string for `type` and any string for `id`:

```cpp
// Team-scoped feature
FeatureScope team{"team", team_id};
Feature::activate("advanced-reporting", team);

// Device-scoped feature
FeatureScope device{"device", device_fingerprint};
if (Feature::active("push-notifications", device)) { ... }
```

Resolvers receive the full scope and can branch on `scope.type` as well as `scope.id`:

```cpp
Feature::define("analytics-v2", [](const FeatureScope& scope) -> FeatureValue {
    if (scope.type == "team") {
        return scope.id == "enterprise_team_7";
    }
    // Per-user: active for the beta cohort
    return scope.id >= "1000" && scope.id <= "2000";
});
```

> **C++ Note:** In Laravel Pennant, scopes are model instances implementing `HasFeatures`. In Caramel there is no ORM-level integration on `FeatureScope` itself — you construct the scope manually from whatever identifier is meaningful in your domain. This is simpler and avoids pulling the ORM into the feature-flag layer.

### Global (Everyone) Scope

`FeatureScope::everyone()` activates or checks a feature globally, regardless of the scope being checked. Any scope that does not have a specific stored value falls back to the "everyone" scope:

```cpp
using namespace caramel::pennant;

// Active for all users
Feature::activate_for_everyone("maintenance-banner");

// Now true for any scope
FeatureScope alice{"user", "alice"};
FeatureScope bob{"user", "bob"};
assert(Feature::active("maintenance-banner", alice));
assert(Feature::active("maintenance-banner", bob));
```

---

## Activation and Deactivation

Explicit activation and deactivation **override** the resolver. The override is stored in the driver and wins on subsequent checks.

### Explicit Activation

```cpp
#include <caramel/pennant/pennant.hpp>

using namespace caramel::pennant;

FeatureScope scope{"user", "42"};

// Activate for a specific scope
Feature::activate("dark-mode", scope);

// Now active regardless of the resolver
assert(Feature::active("dark-mode", scope));
```

### Explicit Deactivation

```cpp
using namespace caramel::pennant;

FeatureScope scope{"user", "42"};

Feature::deactivate("dark-mode", scope);

// Now inactive regardless of the resolver
assert(!Feature::active("dark-mode", scope));
```

### Global Activation and Deactivation

```cpp
using namespace caramel::pennant;

// Enable for everyone
Feature::activate_for_everyone("new-header");

// Disable for everyone
Feature::deactivate_for_everyone("new-header");
```

### Rich Value Assignment

Use `Feature::set_value()` to store an arbitrary `FeatureValue` for a scope, overriding any resolver:

```cpp
using namespace caramel::pennant;

FeatureScope scope{"user", "7"};

// Assign a plan tier
Feature::set_value("plan", scope, std::string("enterprise"));

// Assign a numeric limit
Feature::set_value("api-rate-limit", scope, 50000);

// Later...
FeatureValue plan = Feature::value("plan", scope);
// std::get<std::string>(plan) == "enterprise"
```

---

## Drivers

Pennant's storage layer is defined by the `DriverInterface` abstract class. Swapping drivers changes where feature override values are persisted, without affecting the resolver logic.

### Array Driver

The default driver. Stores all values in a `std::map` in process memory. Values are lost when the process exits. Use this driver in development, in tests, or when your features are entirely resolver-driven and do not need persistence.

```cpp
#include <caramel/pennant/drivers/array.hpp>

using namespace caramel::pennant;
using namespace caramel::pennant::drivers;

auto driver = std::make_shared<ArrayDriver>();
FeatureManager mgr(driver);

mgr.define("beta", true);
mgr.activate("dark-mode", FeatureScope{"user", "1"});

// Inspect raw storage during tests
auto& raw = driver->raw();   // std::map<std::string, FeatureValue>
std::size_t n = driver->size();
```

The `ArrayDriver` also exposes `raw()` and `size()` as testing aids so you can assert on the internal state.

> **C++ Note:** Because Caramel runs as a compiled native binary (not a PHP process that starts fresh on every request), the array driver persists for the entire lifetime of the process. If you need true per-request isolation in a long-running server, call `Feature::flush()` at the start of each request or use a request-scoped `FeatureManager` instance rather than the global facade.

### Database Driver

The database driver persists feature values in a `features` table. It is injected with five callbacks that implement the actual database queries, keeping the driver decoupled from the ORM:

```cpp
#include <caramel/pennant/drivers/database.hpp>

using namespace caramel::pennant;
using namespace caramel::pennant::drivers;

// Wire up callbacks using the Caramel QueryBuilder:
FindFn find = [&db](const std::string& name,
                    const std::string& scope_type,
                    const std::string& scope_id) -> std::optional<FeatureRow>
{
    auto rows = db.table("features")
                  .where("name",       name)
                  .where("scope_type", scope_type)
                  .where("scope_id",   scope_id)
                  .get();
    if (rows.empty()) return std::nullopt;
    return FeatureRow{
        rows[0]["name"],
        rows[0]["scope_type"],
        rows[0]["scope_id"],
        rows[0]["value"],
    };
};

UpsertFn upsert = [&db](const FeatureRow& r) {
    db.table("features")
      .upsert({{"name", r.name}, {"scope_type", r.scope_type},
               {"scope_id", r.scope_id}, {"value", r.value}},
              {"name", "scope_type", "scope_id"});
};

DeleteFn del = [&db](const std::string& name,
                     const std::string& scope_type,
                     const std::string& scope_id) {
    db.table("features")
      .where("name",       name)
      .where("scope_type", scope_type)
      .where("scope_id",   scope_id)
      .delete_records();
};

PurgeFn purge = [&db](const std::string& name) {
    db.table("features").where("name", name).delete_records();
};

FlushFn flush = [&db]() {
    db.table("features").delete_records();
};

auto driver = std::make_shared<DatabaseDriver>(find, upsert, del, purge, flush);
FeatureManager mgr(driver);
```

#### Creating the Migration

Run the published migration to create the `features` table:

```bash
caramel migrate
```

The migration creates:

```sql
CREATE TABLE features (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT    NOT NULL,
    scope_type TEXT    NOT NULL,
    scope_id   TEXT    NOT NULL,
    value      TEXT    NOT NULL,
    created_at TEXT,
    UNIQUE (name, scope_type, scope_id)
);
```

The `value` column stores a compact serialization of `FeatureValue`:

| C++ type          | Stored as          |
|-------------------|--------------------|
| `bool` true       | `"true"`           |
| `bool` false      | `"false"`          |
| `int` 42          | `"42"`             |
| `double` 3.14     | `"3.140000"`       |
| `std::string` "x" | `"\"x\""`          |
| `std::monostate`  | `"null"`           |

The helpers `serialize_value()` and `deserialize_value()` in `drivers/database.hpp` handle this encoding and are available for use in custom drivers.

> **C++ Note:** Laravel Pennant stores feature values in a `features` table using Eloquent. Caramel's `DatabaseDriver` takes explicit callback functions so it integrates with any QueryBuilder instance you provide — it does not assume a global DB connection. This makes it straightforward to inject a test database or a connection obtained from a DI container.

### Custom Drivers

Implement the `DriverInterface` to create a custom driver (Redis, memcached, an external feature-flag service, etc.):

```cpp
#include <caramel/pennant/feature.hpp>

using namespace caramel::pennant;

class RedisDriver : public DriverInterface {
public:
    std::optional<FeatureValue> get(
        const std::string& feature, const FeatureScope& scope) override
    {
        auto raw = redis_.get(feature + "|" + scope.key());
        if (!raw) return std::nullopt;
        return deserialize(*raw);
    }

    void set(const std::string& feature, const FeatureScope& scope,
             const FeatureValue& value) override
    {
        redis_.set(feature + "|" + scope.key(), serialize(value));
    }

    void remove(const std::string& feature,
                const FeatureScope& scope) override
    {
        redis_.del(feature + "|" + scope.key());
    }

    void purge(const std::string& feature) override {
        // Delete all keys matching the feature prefix
        for (auto& key : redis_.keys(feature + "|*")) {
            redis_.del(key);
        }
    }

    void flush() override {
        redis_.flushdb();
    }

private:
    RedisConnection& redis_;
    // ... serialize/deserialize helpers
};

// Use it:
auto driver = std::make_shared<RedisDriver>(redis_connection);
Feature::manager().set_driver(std::move(driver));
```

---

## Middleware

Pennant ships `EnsureFeaturesAreActive`, a middleware that rejects requests when one or more required feature flags are inactive for the resolved scope.

### EnsureFeaturesAreActive

```cpp
#include <caramel/pennant/middleware.hpp>

using namespace caramel::pennant;

// In your route handler or middleware stack:
FeatureScope scope{"user", current_user_id};

EnsureFeaturesAreActive middleware(
    {"new-dashboard", "dark-mode"},          // required features
    [&scope]{ return scope; }                // scope resolver
);

// Plug into the Caramel middleware pipeline:
auto response = middleware.handle(request, next);
```

The constructor signature:

```cpp
EnsureFeaturesAreActive(
    std::vector<std::string> features,       // features that must be active
    ScopeResolver            scope_resolver, // callable -> FeatureScope
    FeatureManager*          mgr = nullptr   // nullptr = use Feature::manager()
);
```

When all listed features are active the middleware calls `next(request)` and returns the response. When any feature is inactive it throws `FeatureInactiveException` before calling `next`.

#### Using a Custom Manager

Pass a pointer to a non-global `FeatureManager` to avoid touching the global facade — useful in tests or in multi-tenant applications with per-tenant managers:

```cpp
FeatureManager tenant_mgr;
tenant_mgr.define("custom-branding", true);

FeatureScope scope{"tenant", tenant_id};

EnsureFeaturesAreActive mw(
    {"custom-branding"},
    [&scope]{ return scope; },
    &tenant_mgr                // explicit manager
);
```

### FeatureInactiveException

`FeatureInactiveException` extends `caramel::HttpException` and carries HTTP status 400:

```cpp
#include <caramel/pennant/middleware.hpp>

using namespace caramel::pennant;

try {
    auto response = middleware.handle(request, next);
} catch (const FeatureInactiveException& e) {
    std::cerr << "Feature [" << e.feature() << "] is inactive\n";
    // e.status() == 400
    // e.what()   == "Feature [new-dashboard] is not active for this scope."
    return Response::json({{"error", e.what()}}).status(e.status());
}
```

The exception is handled automatically by Caramel's global error handler, which renders a 400 response. Override `Handler::render()` in `app/Exceptions/Handler.hpp` to customize the error response.

> **C++ Note:** In Laravel Pennant the middleware is registered via a middleware alias (`"feature"`) in `app/Http/Kernel.php`. In Caramel you instantiate `EnsureFeaturesAreActive` directly and plug it into the middleware pipeline. The `PennantServiceProvider::boot()` registers a `"feature"` middleware alias in the router when the package is installed, allowing the shorthand form `router.middleware("feature:new-dashboard")` in route definitions.

---

## Maintenance

### Forgetting a Stored Value

`Feature::forget()` removes the driver-stored override for a specific scope. On the next check, the resolver will run again (and cache the result if `cache_resolved` is `true`):

```cpp
using namespace caramel::pennant;

FeatureScope scope{"user", "42"};

Feature::forget("dark-mode", scope);
```

Use `forget` when a user explicitly opts out of a feature and you want to fall back to the resolver-computed default.

### Purging a Feature

`Feature::purge()` removes all stored values for a feature across every scope. After a purge, all subsequent checks will re-invoke the resolver:

```cpp
using namespace caramel::pennant;

// Remove all override values for "dark-mode"
Feature::purge("dark-mode");
```

This is useful when you remove a feature entirely or when you want to roll back all manual overrides after a deployment.

### Flushing All Values

`Feature::flush()` wipes every stored value across all features and scopes:

```cpp
using namespace caramel::pennant;

Feature::flush();
```

> **C++ Note:** Unlike Laravel Pennant, Caramel does not provide an Artisan command for `pennant:purge` or `pennant:flush` out of the box. You can call these methods from a custom CLI command registered in `app/Console/Commands/` using the Caramel artisan command infrastructure.

---

## Eager Loading and Caching

By default, `FeatureManager` caches the result of each resolver call in the driver for the lifetime of the manager instance. When `cache_resolved = true` (the default), calling `Feature::active("dark-mode", scope)` twice with the same scope invokes the resolver only once; subsequent calls read from the driver store.

```cpp
// First call: runs the resolver, stores result in driver
bool first  = Feature::active("new-dashboard", scope);  // resolver called

// Second call: returns cached value from driver — resolver not called again
bool second = Feature::active("new-dashboard", scope);  // cache hit
```

#### Disabling the Cache

Set `cache_resolved = false` in `PennantConfig` to force the resolver to run on every access. This is useful during development or when the resolver has side effects you want to observe on each call.

#### Per-Request Isolation in Long-Running Servers

When running a persistent HTTP server (not a fork-per-request model), the global `FeatureManager` accumulates cached values across requests. To get per-request isolation, create a scoped manager at the start of each request and discard it when the response is sent:

```cpp
// In a request handler or middleware:
auto request_mgr = std::make_shared<FeatureManager>();

// Register the same feature definitions
request_mgr->define("new-dashboard", resolver);

// Use request_mgr directly instead of the global Feature facade
if (request_mgr->active("new-dashboard", user_scope)) { ... }
```

Alternatively, call `Feature::flush()` at the beginning of each request to reset the global manager's cache.

> **C++ Note:** Laravel Pennant automatically scopes feature resolution to the current HTTP request, flushing the in-memory cache between requests because PHP processes are short-lived. In Caramel, the global `Feature::manager()` is a process-global singleton backed by a `static` local variable. You must manage cache invalidation explicitly in long-running server scenarios.

---

## Testing

Pennant is straightforward to test. Use a local `FeatureManager` instance instead of the global `Feature` facade to avoid cross-test pollution:

```cpp
#include <caramel/pennant/pennant.hpp>
#include <cassert>

using namespace caramel::pennant;

void test_new_dashboard_active_for_beta_users() {
    FeatureManager mgr;

    mgr.define("new-dashboard", [](const FeatureScope& scope) -> FeatureValue {
        return scope.id == "1" || scope.id == "2";
    });

    assert( mgr.active("new-dashboard", FeatureScope{"user", "1"}));
    assert( mgr.active("new-dashboard", FeatureScope{"user", "2"}));
    assert(!mgr.active("new-dashboard", FeatureScope{"user", "99"}));
}

void test_explicit_activation_overrides_resolver() {
    FeatureManager mgr;
    mgr.define("dark-mode", false);     // resolver says inactive

    FeatureScope scope{"user", "7"};
    mgr.activate("dark-mode", scope);   // explicit override

    assert(mgr.active("dark-mode", scope));  // override wins

    mgr.deactivate("dark-mode", scope);
    assert(!mgr.active("dark-mode", scope));
}

void test_rich_value_resolution() {
    FeatureManager mgr;

    mgr.define("plan", [](const FeatureScope& scope) -> FeatureValue {
        if (scope.id == "1") return std::string("pro");
        return std::string("free");
    });

    auto v1 = mgr.value("plan", FeatureScope{"user", "1"});
    auto v2 = mgr.value("plan", FeatureScope{"user", "2"});

    assert(std::get<std::string>(v1) == "pro");
    assert(std::get<std::string>(v2) == "free");
}

void test_all_active_and_any_active() {
    FeatureManager mgr;
    FeatureScope u{"user", "1"};

    mgr.define("a", true);
    mgr.define("b", true);
    mgr.define("c", false);

    assert( mgr.all_active({"a", "b"}, u));
    assert(!mgr.all_active({"a", "b", "c"}, u));

    assert( mgr.any_active({"a", "c"}, u));
    assert(!mgr.any_active({"c"}, u));
}
```

#### Testing the Middleware

Instantiate `EnsureFeaturesAreActive` with an explicit `FeatureManager*` pointer to avoid touching the global state:

```cpp
#include <caramel/pennant/middleware.hpp>
#include <caramel/http.hpp>

using namespace caramel::pennant;

void test_middleware_blocks_inactive_feature() {
    FeatureManager mgr;
    mgr.define("new-ui", false);   // inactive

    FeatureScope scope{"user", "5"};

    EnsureFeaturesAreActive mw(
        {"new-ui"},
        [&scope]{ return scope; },
        &mgr
    );

    caramel::Request req;
    std::function<caramel::Response(const caramel::Request&)> next =
        [](const caramel::Request&) {
            return caramel::Response::ok("ok");
        };

    bool caught = false;
    try {
        mw.handle(req, next);
    } catch (const FeatureInactiveException& e) {
        caught = true;
        assert(e.status()  == 400);
        assert(e.feature() == "new-ui");
    }
    assert(caught);
}
```

#### Resetting the Global Facade

If you use the `Feature` static facade in tests, call `Feature::flush()` in test teardown to remove cached values, or call `Feature::reset()` to restore the global manager to a fresh state:

```cpp
// Setup
Feature::define("beta", true);

// ... run test ...

// Teardown
Feature::flush();   // clear cached values only
// or
Feature::reset();   // replace global manager with a fresh instance
```

> **C++ Note:** Laravel Pennant provides `Feature::fake()` for test isolation. Caramel does not have a fake helper — use a scoped `FeatureManager` instance directly (shown above) for the same effect. This approach is more explicit and avoids the global state problem entirely.
