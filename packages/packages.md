# Package Development

Packages are the primary way you add functionality to Caramel. A package might be anything from a
great way to work with dates to an entire API authentication system. This guide covers creating your
own Caramel packages.

> **C++ Note:** Laravel packages are PHP classes discovered via Composer's autoloader and registered
> through `config/app.php`. Caramel packages are C++ header libraries (or static/shared libraries)
> distributed as Git repositories and integrated via CMake's `FetchContent`. The developer
> experience is intentionally similar to `composer require` — a single `caramel install` command
> handles everything — but the underlying mechanism is entirely C++.

---

## What is a Caramel Package?

A Caramel package is a self-contained C++ library that:

1. Exports a **CMake target** (`Caramel::<name>`) the host application links against.
2. Provides a **service provider** that registers bindings, middleware, and routes automatically.
3. Ships a **default config header** that gets published to the user's `config/` directory.
4. Optionally ships **migration stubs** that get published to `database/migrations/`.
5. Declares all of this in a **`caramel-package.json`** manifest the CLI reads.

The result is that installing your package is a single command:

```bash
caramel install my-vendor/my-package
```

---

## Creating a Package

### Directory Structure

Every Caramel package repository follows this layout:

```
my-package/
├── CMakeLists.txt                        # Build definition and CMake export
├── caramel-package.json                  # Package manifest (name, deps, providers)
├── include/
│   └── caramel/
│       └── my-package/
│           ├── my_package.hpp            # Umbrella include (include this one header)
│           ├── service_provider.hpp      # Auto-registered service provider
│           ├── config.hpp                # Default configuration struct
│           └── ...                       # Other public headers
├── src/                                  # Only if NOT header-only
│   └── ...
├── stubs/                                # Files published on install
│   ├── create_my_table.cpp               # Migration stubs
│   └── config.hpp                        # Config stub (user-editable copy)
├── tests/
│   └── my_package.cpp                    # Unit tests
├── README.md
└── SPEC.md
```

The `include/caramel/my-package/` nesting is mandatory. It ensures `#include
<caramel/my-package/my_package.hpp>` works identically whether the package is installed via
`FetchContent` or system-installed, and prevents header name collisions between packages.

---

## Package Manifest: `caramel-package.json`

The manifest tells `caramel install` everything it needs to wire the package into a project.

### Minimal manifest

```json
{
  "name": "caramel/my-package",
  "version": "0.1.0",
  "description": "A short description of what this package does.",
  "require": {},
  "providers": ["caramel::my_package::MyPackageServiceProvider"],
  "config": "config.hpp",
  "migrations": []
}
```

### Full manifest with dependencies and migrations

```json
{
  "name": "caramel/jetstream",
  "version": "0.1.0",
  "description": "Beautifully designed application scaffolding for Caramel.",
  "require": {
    "caramel/sanctum": "^0.1",
    "caramel/fortify": "^0.1"
  },
  "providers": ["caramel::jetstream::JetstreamServiceProvider"],
  "config": "config.hpp",
  "migrations": ["create_teams_table", "create_team_user_table"]
}
```

| Field | Required | Description |
|-------|----------|-------------|
| `name` | Yes | Vendor-scoped package name, e.g. `caramel/sanctum` |
| `version` | Yes | Semantic version string |
| `description` | No | Human-readable summary |
| `require` | Yes | Map of package dependencies and their version constraints |
| `providers` | Yes | Fully qualified service provider class names to auto-register |
| `config` | No | Config header filename inside `stubs/`; published to `config/<name>.hpp` |
| `migrations` | No | List of migration stub names inside `stubs/`; published to `database/migrations/` |

### Real example: Sanctum's manifest

```json
{
  "name": "caramel/sanctum",
  "version": "0.1.0",
  "description": "Lightweight API token authentication and SPA cookie auth for Caramel",
  "require": {},
  "providers": ["caramel::sanctum::SanctumServiceProvider"],
  "config": "config.hpp",
  "migrations": ["create_personal_access_tokens_table"]
}
```

---

## CMakeLists.txt

The CMake build file must export a target named `Caramel::<name>` that the host application can
link against. For header-only packages (the most common case), use `INTERFACE` libraries.

### Header-only package

```cmake
cmake_minimum_required(VERSION 3.24)
project(caramel_my_package VERSION 0.1.0 LANGUAGES CXX)
set(CMAKE_CXX_STANDARD 23)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

# Find the core Caramel framework (required at build time).
find_package(Caramel CONFIG REQUIRED)

# Header-only library — no compiled sources.
add_library(caramel_my_package INTERFACE)
target_include_directories(caramel_my_package INTERFACE
    $<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>
    $<INSTALL_INTERFACE:include>
)
target_link_libraries(caramel_my_package INTERFACE
    Caramel::caramel
)
add_library(Caramel::my_package ALIAS caramel_my_package)

# Tests
include(CTest)
if(BUILD_TESTING)
    add_executable(my_package_unit tests/my_package.cpp)
    target_link_libraries(my_package_unit PRIVATE caramel_my_package)
    target_compile_options(my_package_unit PRIVATE -Wall -Wextra -Wpedantic)
    add_test(NAME my_package_unit COMMAND my_package_unit)
endif()

# Install and export the target so downstream CMake projects can find_package() it.
install(TARGETS caramel_my_package EXPORT CaramelMyPackageTargets)
install(DIRECTORY include/ DESTINATION include)
install(EXPORT CaramelMyPackageTargets
    NAMESPACE Caramel::
    DESTINATION lib/cmake/CaramelMyPackage
)
```

### Package with compiled sources

If your package has C++ source files (e.g. for a non-trivial implementation that would slow
compilation if inlined into every translation unit):

```cmake
cmake_minimum_required(VERSION 3.24)
project(caramel_my_package VERSION 0.1.0 LANGUAGES CXX)
set(CMAKE_CXX_STANDARD 23)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

find_package(Caramel CONFIG REQUIRED)

add_library(caramel_my_package STATIC
    src/my_service.cpp
    src/my_guard.cpp
)
target_include_directories(caramel_my_package
    PUBLIC
        $<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>
        $<INSTALL_INTERFACE:include>
    PRIVATE
        src/
)
target_link_libraries(caramel_my_package PUBLIC Caramel::caramel)
add_library(Caramel::my_package ALIAS caramel_my_package)

# ... (tests and install sections same as above)
```

### Real example: Sanctum's CMakeLists.txt

```cmake
cmake_minimum_required(VERSION 3.24)
project(caramel_sanctum VERSION 0.1.0 LANGUAGES CXX)
set(CMAKE_CXX_STANDARD 23)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

find_package(Caramel CONFIG REQUIRED)
find_package(OpenSSL REQUIRED)       # Sanctum needs SHA-256 from OpenSSL

add_library(caramel_sanctum INTERFACE)
target_include_directories(caramel_sanctum INTERFACE
    $<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>
    $<INSTALL_INTERFACE:include>
)
target_link_libraries(caramel_sanctum INTERFACE
    Caramel::caramel
    OpenSSL::Crypto
)
add_library(Caramel::sanctum ALIAS caramel_sanctum)

include(CTest)
if(BUILD_TESTING)
    add_executable(sanctum_unit tests/sanctum.cpp)
    target_link_libraries(sanctum_unit PRIVATE caramel_sanctum)
    target_compile_options(sanctum_unit PRIVATE -Wall -Wextra -Wpedantic)
    add_test(NAME sanctum_unit COMMAND sanctum_unit)
endif()

install(TARGETS caramel_sanctum EXPORT CaramelSanctumTargets)
install(DIRECTORY include/ DESTINATION include)
install(EXPORT CaramelSanctumTargets
    NAMESPACE Caramel::
    DESTINATION lib/cmake/CaramelSanctum
)
```

---

## Writing a Service Provider

The service provider is the entry point to your package. It is automatically registered in the
host application's `bootstrap/providers.cpp` by `caramel install`. It must inherit from
`caramel::ServiceProvider` and live at `include/caramel/<name>/service_provider.hpp`.

```cpp
// include/caramel/my-package/service_provider.hpp
#pragma once
#include "config.hpp"

#include <caramel/service_provider.hpp>
#include <caramel/container.hpp>

#include <string>
#include <vector>

namespace caramel::my_package {

class MyPackageServiceProvider : public caramel::ServiceProvider {
public:
    // Phase 1: Register bindings into the container.
    // Do NOT resolve services here — other providers may not be ready yet.
    void register_services(caramel::Container &container) override {
        container.singleton<MyPackageConfig>([](caramel::Container &) {
            return std::make_shared<MyPackageConfig>(default_config());
        });

        container.singleton<MyService>([](caramel::Container &c) {
            auto cfg = c.make<MyPackageConfig>();
            return std::make_shared<MyService>(*cfg);
        });
    }

    // Phase 2: Called after all providers have been registered.
    // Safe to resolve services, register routes, attach middleware, etc.
    void boot(caramel::Application &app) override {
        // Register package routes.
        app.post("/my-package/action", [](const caramel::Request &req,
                                          caramel::Container &sc) {
            auto svc = sc.make<MyService>();
            return caramel::Response::json(svc->handle(req.input("data")));
        });
    }

    // Mark as deferred so it does not slow down the main boot sequence.
    bool is_deferred() const override { return true; }

    // Declare what abstract names this provider registers.
    std::vector<std::string> provides() const override {
        return {"caramel.my_package.config", "caramel.my_package.service"};
    }
};

} // namespace caramel::my_package
```

### Deferred vs. eager providers

Packages should almost always declare `is_deferred() { return true; }`. This pushes
`register_services()` to the end of the boot sequence, after all eager application providers have
finished. Use an eager provider (the default `is_deferred() { return false; }`) only if another
provider registered before boot needs your bindings at registration time.

```
Eager app providers:         register_services → boot (all services available here)
Deferred package providers:  (delayed)         → register_services → boot
```

### Real example: Sanctum's service provider

```cpp
// include/caramel/sanctum/service_provider.hpp
#pragma once
#include "config.hpp"

#include <caramel/service_provider.hpp>
#include <caramel/container.hpp>

#include <string>
#include <vector>

namespace caramel::sanctum {

class SanctumServiceProvider : public caramel::ServiceProvider {
public:
    void register_services(caramel::Container &container) override {
        // Bind default Sanctum config (users can override via published config).
        container.singleton<SanctumConfig>([](caramel::Container &) {
            return std::make_shared<SanctumConfig>(default_config());
        });
    }

    void boot(caramel::Application & /*app*/) override {
        // In a full integration: register "auth:sanctum" guard, middleware aliases, etc.
        // For the initial release, guard registration is done directly by the user
        // via SanctumGuard<User> in their route files.
    }

    bool is_deferred() const override { return true; }

    std::vector<std::string> provides() const override {
        return {"caramel.sanctum.config"};
    }
};

} // namespace caramel::sanctum
```

---

## Configuration

### Default config header

Every package that is configurable ships a default config struct in
`include/caramel/<name>/config.hpp`. This header defines both the struct and a
`default_config()` factory function used by the service provider before any user customisation
is loaded.

```cpp
// include/caramel/my-package/config.hpp
#pragma once
#include <chrono>
#include <optional>
#include <string>
#include <vector>

namespace caramel::my_package {

struct MyPackageConfig {
    // Token lifetime. nullopt = never expire.
    std::optional<std::chrono::minutes> expiration = std::nullopt;

    // Prefix prepended to all generated keys.
    std::string key_prefix = "";

    // Guard names for session fallback.
    std::vector<std::string> guard = {"web"};
};

inline MyPackageConfig default_config() {
    return MyPackageConfig{};
}

} // namespace caramel::my_package
```

### Published config stub

`caramel install` copies a user-editable version to the application's `config/my-package.hpp`.
This stub lives in your package at `stubs/config.hpp`:

```cpp
// stubs/config.hpp (published to config/my-package.hpp in the user's project)
// Customize this file — it is not overwritten on upgrade.
#pragma once
#include <caramel/my-package/config.hpp>

inline void configure_my_package(caramel::my_package::MyPackageConfig &cfg) {
    // Tokens expire after 24 hours.
    cfg.expiration = std::chrono::hours(24);

    // Prefix all generated keys with the app name.
    cfg.key_prefix = "myapp_";
}
```

The application's bootstrap calls `configure_my_package` and passes the result back to the
container, overriding the defaults registered by the service provider.

> **C++ Note:** Laravel publishes config as PHP arrays in `config/<name>.php`, which the framework
> merges at runtime. Caramel publishes config as a C++ function that mutates a typed struct.
> This gives you compile-time type checking on every config value — no string key typos, no
> missing null checks.

### Real example: Sanctum's config

```cpp
// include/caramel/sanctum/config.hpp
#pragma once
#include <optional>
#include <string>
#include <vector>

namespace caramel::sanctum {

struct SanctumConfig {
    // Token expiration in minutes. nullopt = tokens never expire.
    std::optional<int> expiration = std::nullopt;

    // Optional prefix prepended to plain-text tokens (e.g. "myapp_").
    std::string token_prefix = "";

    // Guard names used for SPA stateful authentication fallback.
    std::vector<std::string> guard = {"web"};

    // Middleware applied to stateful SPA requests.
    struct Middleware {
        bool encrypt_cookies    = true;
        bool add_queued_cookies = true;
        bool start_session      = true;
        bool verify_csrf_token  = true;
    } middleware;
};

inline SanctumConfig default_config() {
    return SanctumConfig{};
}

} // namespace caramel::sanctum
```

---

## Publishing Migrations

If your package needs database tables, ship migration stubs in `stubs/`. On `caramel install`,
each stub is copied to the user's `database/migrations/` directory where they can inspect and
customise it before running `caramel migrate`.

### Writing a migration stub

```cpp
// stubs/create_my_records_table.cpp
// Published to database/migrations/ by `caramel install my-vendor/my-package`.
// Run with: caramel migrate

#include <caramel/database/migration.hpp>

using namespace caramel::db;

struct CreateMyRecordsTable : Migration {
    void up(Schema &schema) override {
        schema.create("my_records", [](Blueprint &t) {
            t.big_increments("id");
            t.string("owner_type");           // polymorphic owner class name
            t.big_integer("owner_id");        // polymorphic owner primary key
            t.string("name");
            t.string("token_hash", 64).unique();
            t.text("abilities").nullable();
            t.timestamp("last_used_at").nullable();
            t.timestamp("expires_at").nullable();
            t.timestamps();
        });

        // Index on the polymorphic relationship columns for fast lookup.
        schema.index("my_records", {"owner_type", "owner_id"});
    }

    void down(Schema &schema) override {
        schema.drop_if_exists("my_records");
    }
};
```

### Naming convention

Stub filenames must match the entries in `caramel-package.json`'s `"migrations"` array. The file
is published with a timestamp prefix added automatically by the CLI:

```json
"migrations": ["create_my_records_table"]
```

Published as: `database/migrations/2026_01_01_000001_create_my_records_table.cpp`

### Real example: Sanctum's migration stub

```cpp
// stubs/create_personal_access_tokens_table.cpp
#include <caramel/database/migration.hpp>

using namespace caramel::db;

struct CreatePersonalAccessTokensTable : Migration {
    void up(Schema &schema) override {
        schema.create("personal_access_tokens", [](Blueprint &t) {
            t.big_increments("id");
            t.string("tokenable_type");
            t.big_integer("tokenable_id");
            t.string("name");
            t.string("token", 64).unique();
            t.text("abilities").nullable();
            t.timestamp("last_used_at").nullable();
            t.timestamp("expires_at").nullable();
            t.timestamps();
        });
        schema.index("personal_access_tokens", {"tokenable_type", "tokenable_id"});
    }

    void down(Schema &schema) override {
        schema.drop_if_exists("personal_access_tokens");
    }
};
```

---

## Umbrella Include

Provide a single header that users can include to get the entire package:

```cpp
// include/caramel/my-package/my_package.hpp
#pragma once
// Include this one header to get all my-package functionality:
//   #include <caramel/my-package/my_package.hpp>

#include "config.hpp"
#include "my_model.hpp"
#include "my_guard.hpp"
#include "middleware.hpp"
#include "service_provider.hpp"
```

This mirrors Sanctum's `sanctum.hpp`:

```cpp
// include/caramel/sanctum/sanctum.hpp
#pragma once
#include "config.hpp"
#include "personal_access_token.hpp"
#include "new_access_token.hpp"
#include "has_api_tokens.hpp"
#include "guard.hpp"
#include "middleware.hpp"
#include "service_provider.hpp"
```

---

## Declaring Package Dependencies

If your package depends on another Caramel package, declare it in `caramel-package.json`. The
`caramel install` CLI reads the dependency graph and installs transitive dependencies automatically.

```json
{
  "name": "acme/my-auth-package",
  "version": "0.2.0",
  "require": {
    "caramel/sanctum": "^0.1",
    "caramel/fortify": "^0.1"
  },
  "providers": ["acme::MyAuthServiceProvider"]
}
```

Installing `acme/my-auth-package` automatically installs Sanctum and Fortify first:

```
Installing acme/my-auth-package...
  → Requires caramel/sanctum — installing...
  → Requires caramel/fortify — installing...
  → Done. 3 packages installed.
```

### Version constraints

| Constraint | Meaning |
|------------|---------|
| `"^0.1"` | Compatible with 0.1.x (minor and patch updates allowed) |
| `"^1.0"` | Compatible with 1.x.y (patch and minor updates allowed) |
| `"~0.1.2"` | Approximately 0.1.x (patch updates only) |
| `"0.1.0"` | Exact version |
| `">=0.1.0"` | At least this version |

### CMake dependency wiring

For each dependency in `"require"`, also add a `find_package` or `FetchContent_Declare` in your
`CMakeLists.txt` and link against its target:

```cmake
find_package(CaramelSanctum CONFIG REQUIRED)
find_package(CaramelFortify  CONFIG REQUIRED)

target_link_libraries(caramel_my_auth_package INTERFACE
    Caramel::caramel
    Caramel::sanctum
    Caramel::fortify
)
```

---

## Installing Locally During Development

You do not need to publish your package to test it in a real project. Point `caramel.json` at the
local path:

```json
{
  "name": "my-app",
  "require": {
    "acme/my-package": "^0.1"
  },
  "repositories": {
    "acme/my-package": { "path": "../my-package" }
  }
}
```

Then run:

```bash
caramel install acme/my-package
```

The CLI uses `FetchContent_Declare(... SOURCE_DIR ...)` instead of a `GIT_REPOSITORY`, so CMake
reads directly from your local source tree. Any changes to headers are picked up on the next build
without reinstalling.

### What happens under the hood

`caramel install` modifies two files in the host application and then re-runs CMake:

**1. Adds the package to `caramel.json`:**

```json
{
  "require": {
    "acme/my-package": "^0.1"
  }
}
```

**2. Appends to the host's `CMakeLists.txt` between the managed markers:**

```cmake
# <<caramel-packages>>
include(FetchContent)
FetchContent_Declare(my_package SOURCE_DIR "/home/dev/my-package")
FetchContent_MakeAvailable(my_package)
target_link_libraries(caramel-app PRIVATE Caramel::my_package)
# <</caramel-packages>>
```

**3. Appends the service provider to `bootstrap/providers.cpp`:**

```cpp
#include <caramel/my-package/service_provider.hpp>

// In register_providers():
app.provider<caramel::my_package::MyPackageServiceProvider>();
```

**4. Copies stubs:**

- `stubs/config.hpp` → `config/my-package.hpp`
- `stubs/create_*.cpp` → `database/migrations/TIMESTAMP_*.cpp`

### Removing a package

```bash
caramel remove acme/my-package
```

This removes the package from `caramel.json`, the CMake markers, and the provider registration.
Published config and migration files are left in place (they are your application's code now).

---

## Writing Package Tests

Package tests live in `tests/` and are built by the package's own `CMakeLists.txt` (not the host
application). Tests run against the package in isolation — no Caramel application instance needed.

### Test structure

```cpp
// tests/my_package.cpp
#include <caramel/my-package/my_package.hpp>

#include <cassert>
#include <iostream>
#include <string>

using namespace caramel::my_package;

// ---------------------------------------------------------------------------
// Minimal test harness — no external test framework required.
// ---------------------------------------------------------------------------
static int g_pass = 0;
static int g_fail = 0;

#define CHECK(expr)                                                       \
    do {                                                                  \
        if (!(expr)) {                                                    \
            std::cerr << "FAIL [" << __LINE__ << "]: " #expr "\n";       \
            ++g_fail;                                                     \
        } else {                                                          \
            ++g_pass;                                                     \
        }                                                                 \
    } while (false)

void test_config_defaults() {
    std::cout << "--- config defaults\n";
    auto cfg = default_config();
    CHECK(!cfg.key_prefix.empty() == false);   // empty by default
    CHECK(!cfg.guard.empty());                 // at least one guard
}

void test_my_service() {
    std::cout << "--- my service\n";
    MyPackageConfig cfg = default_config();
    MyService svc(cfg);
    auto result = svc.handle("hello");
    CHECK(!result.empty());
}

int main() {
    std::cout << "=== MyPackage Unit Tests ===\n";
    test_config_defaults();
    test_my_service();
    std::cout << "\nResults: " << g_pass << " passed, " << g_fail << " failed\n";
    return (g_fail == 0) ? 0 : 1;
}
```

### Running tests during development

```bash
# Configure and build the package in its own build directory.
cmake -S . -B build -DBUILD_TESTING=ON -DCaramel_DIR=/path/to/caramel/lib/cmake/Caramel
cmake --build build -j4

# Run the tests.
ctest --test-dir build --output-on-failure
```

### Real example: Sanctum's test file (excerpts)

Sanctum's tests demonstrate the full range of things worth testing in a package — config defaults,
model logic, in-memory repositories, authentication guards, and middleware:

```cpp
// tests/sanctum.cpp
#include <caramel/sanctum/sanctum.hpp>

#include <cassert>
#include <iostream>
#include <optional>
#include <string>
#include <vector>

using namespace caramel::sanctum;

// A minimal User model that satisfies HasApiTokens requirements.
struct TestUser : public HasApiTokens<TestUser> {
    int64_t     id    = 1;
    std::string email = "user@example.com";

    std::string auth_id()      const { return std::to_string(id); }
    std::string auth_password() const { return ""; }
    std::string sanctum_type() const { return "TestUser"; }
};
```

**Testing token creation:**

```cpp
void test_create_token() {
    auto repo = std::make_shared<InMemoryTokenRepository>();

    TestUser user;
    user.with_token_repository(repo);

    // Basic token with default wildcard ability.
    auto t1 = user.create_token("mobile-app");
    CHECK(!t1.plain_text_token.empty());
    CHECK(t1.plain_text_token.find('|') != std::string::npos);  // id|secret format
    CHECK(t1.access_token.name == "mobile-app");
    CHECK(t1.access_token.abilities == std::vector<std::string>{"*"});

    // Token with restricted abilities.
    auto t2 = user.create_token("read-only", {"read"});
    CHECK(t2.access_token.abilities == std::vector<std::string>{"read"});

    // Token with prefix.
    auto t3 = user.create_token("prefixed", {"*"}, "myapp_");
    CHECK(t3.plain_text_token.starts_with("myapp_"));

    // Plain text is never stored — DB always has the hash.
    for (const auto &[id, stored] : repo->all()) {
        CHECK(stored.token.size() == 64);  // SHA-256 hex
    }
}
```

**Testing a guard:**

```cpp
void test_guard_bearer() {
    auto repo = std::make_shared<InMemoryTokenRepository>();

    // Pre-load a known token into the repository.
    std::string secret = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"; // 40 chars
    PersonalAccessToken tok;
    tok.id             = 1;
    tok.name           = "guard-test";
    tok.tokenable_id   = "42";
    tok.tokenable_type = "TestUser";
    tok.token          = PersonalAccessToken::hash_token(secret);
    tok.abilities      = {"read"};
    repo->save(tok);

    // Build a fake request with the Bearer token.
    caramel::Request req;
    req.headers["authorization"] = "Bearer 1|" + secret;

    SanctumGuard<TestUser> guard(req, repo);
    guard.set_user_loader([](const PersonalAccessToken &t) -> std::optional<TestUser> {
        TestUser u;
        u.id = std::stoll(t.tokenable_id);
        return u;
    });

    auto user_opt = guard.user();
    CHECK(user_opt.has_value());
    CHECK(user_opt->id == 42);
    CHECK(guard.check());
    CHECK(!guard.guest());
}
```

**Testing middleware:**

```cpp
void test_check_abilities() {
    PersonalAccessToken tok;
    tok.abilities = {"read", "write"};
    TokenResolver resolver = [&]() -> std::optional<PersonalAccessToken> { return tok; };

    caramel::Request  req;
    caramel::Response ok_response;
    ok_response.status = 200;

    // All required abilities present — passes through.
    CheckAbilities mw_ok({"read", "write"}, resolver);
    bool next_called = false;
    auto result = mw_ok.handle(req, [&](const caramel::Request &) {
        next_called = true;
        return ok_response;
    });
    CHECK(next_called);
    CHECK(result.status == 200);

    // Missing ability — throws HTTP 403.
    CheckAbilities mw_fail({"read", "delete"}, resolver);
    bool threw = false;
    try {
        mw_fail.handle(req, [&](const caramel::Request &) { return ok_response; });
    } catch (const AbilityException &e) {
        threw = true;
        CHECK(e.status() == 403);
    }
    CHECK(threw);
}
```

### What to test

A well-tested package covers:

| Area | What to verify |
|------|---------------|
| Config defaults | `default_config()` returns sensible values |
| Core model logic | Business rules (ability checks, expiration, etc.) |
| In-memory repository | CRUD operations without a real database |
| Guard / authentication | Bearer token resolution, session fallback, expired tokens |
| Middleware | Allowed requests pass through; blocked requests throw the right exception |
| Token / key format | Parse, hash, generate round-trips |
| Edge cases | Empty inputs, malformed tokens, missing headers |

---

## Providing Public API in Headers

Design your public headers around the user's perspective. Everything in `include/caramel/<name>/`
is part of your public API. Use CRTP mixins for opt-in behaviour on user models:

```cpp
// include/caramel/my-package/has_tokens.hpp
#pragma once
#include "token.hpp"
#include <memory>
#include <optional>
#include <string>
#include <vector>

namespace caramel::my_package {

// CRTP mixin — users inherit from this to get token management on their User model.
//
// class User : public HasTokens<User> {
// public:
//     std::string auth_id() const { return std::to_string(id); }
// };
template<typename Derived>
class HasTokens {
public:
    NewToken create_token(const std::string &name,
                          const std::vector<std::string> &abilities = {"*"}) {
        const Derived &self = static_cast<const Derived &>(*this);
        // ... generate and persist token via repo_
    }

    std::optional<Token> current_token() const { return current_token_; }
    void with_token(const Token &tok) { current_token_ = tok; }
    bool token_can(std::string_view ability) const {
        return current_token_ && current_token_->can(ability);
    }

protected:
    std::shared_ptr<TokenRepository> repo_;
    std::optional<Token> current_token_;
};

} // namespace caramel::my_package
```

---

## A Complete Worked Example: Sanctum

Sanctum is Caramel's reference package for API token authentication. Walk through its full
structure to see how all the pieces fit together.

### 1. What Sanctum provides

- `PersonalAccessToken` — model (hash-based bearer tokens with abilities)
- `HasApiTokens<Derived>` — CRTP mixin added to the user's model
- `NewAccessToken` — wraps the newly-issued token and its one-time plain-text value
- `SanctumGuard<User>` — authentication guard (bearer token + SPA session fallback)
- `CheckAbilities` / `CheckForAnyAbility` — route middleware
- `EnsureFrontendRequestsAreStateful` — SPA middleware
- `SanctumServiceProvider` — registers config binding; auto-registered on install

### 2. User model integration

After `caramel install sanctum`, users add the `HasApiTokens` mixin to their User model:

```cpp
#include <caramel/sanctum/sanctum.hpp>
#include <caramel/database/model.hpp>

class User : public caramel::db::Model<User>,
             public caramel::sanctum::HasApiTokens<User> {
public:
    int64_t     id;
    std::string name;
    std::string email;
    std::string password;

    // Required by HasApiTokens: returns the user's primary key as a string.
    std::string auth_id() const { return std::to_string(id); }

    // Required by HasApiTokens: identifies the owner type in the token table.
    std::string sanctum_type() const { return "App\\Models\\User"; }
};
```

### 3. Issuing tokens (in a controller)

```cpp
#include <caramel/sanctum/sanctum.hpp>
#include <caramel/http.hpp>

// POST /api/tokens
caramel::Response issue_token(const caramel::Request &req, caramel::Container &sc) {
    // Authenticate the user via password (using basic auth or a login endpoint).
    auto user = authenticate_user(req.input("email"), req.input("password"));
    if (!user) {
        return caramel::Response::json(R"({"error":"Invalid credentials"})", 401);
    }

    // Attach the token repository (backed by the database connection).
    auto repo = sc.make<caramel::sanctum::TokenRepository>();
    user->with_token_repository(repo);

    // Issue a new token with specific abilities.
    auto token = user->create_token("mobile-app", {"server:read", "server:write"});

    // The plain_text_token is returned ONCE. Store it safely — it cannot be recovered.
    return caramel::Response::json(
        R"({"token":")" + token.plain_text_token + R"("})",
        201
    );
}
```

### 4. Protecting routes with the guard

```cpp
#include <caramel/sanctum/sanctum.hpp>
#include <caramel/http.hpp>

// GET /api/user
caramel::Response get_current_user(const caramel::Request &req, caramel::Container &sc) {
    auto repo = sc.make<caramel::sanctum::InMemoryTokenRepository>(); // or DB-backed

    caramel::sanctum::SanctumGuard<User> guard(req, repo);
    guard.set_user_loader([&](const caramel::sanctum::PersonalAccessToken &tok)
                          -> std::optional<User> {
        return User::find(sc.make<caramel::db::Connection>(), std::stoll(tok.tokenable_id));
    });

    if (guard.guest()) {
        return caramel::Response::json(R"({"error":"Unauthenticated"})", 401);
    }

    auto user = *guard.user();
    return caramel::Response::json(user.to_json());
}
```

### 5. Ability-checking middleware on a route group

```cpp
#include <caramel/sanctum/sanctum.hpp>
#include <caramel/http.hpp>

void register_api_routes(caramel::Application &app) {
    // All routes in this group require a valid token with "server:write".
    app.group([](auto &route) {
        route.post("/api/posts", [](const caramel::Request &req, caramel::Container &sc) {
            // The CheckAbilities middleware already ran and verified the ability.
            return create_post_handler(req, sc);
        });
    }, [](caramel::Request &req, auto next) {
        // Middleware: require ALL of these abilities.
        caramel::sanctum::CheckAbilities mw(
            {"server:write"},
            [&req, &sc = /* inject sc */ *static_cast<caramel::Container *>(nullptr)]()
                -> std::optional<caramel::sanctum::PersonalAccessToken> {
                // Resolve token from request context.
                return resolve_token_from_request(req, sc);
            }
        );
        return mw.handle(req, next);
    });
}
```

### 6. SPA cookie authentication

For first-party SPAs, Sanctum falls back to session-based authentication. The
`EnsureFrontendRequestsAreStateful` middleware validates the request origin:

```cpp
#include <caramel/sanctum/sanctum.hpp>
#include <caramel/http.hpp>

// Apply to routes that the SPA accesses (before the sanctum guard).
caramel::sanctum::EnsureFrontendRequestsAreStateful spa_guard({"app.example.com"});

caramel::Response handle(const caramel::Request &req, auto next) {
    return spa_guard.handle(req, next);
}
```

---

## Publishing Your Package

When your package is ready to share:

### 1. Initialise a Git repository

```bash
cd my-package
git init
git add CMakeLists.txt caramel-package.json include/ stubs/ tests/ README.md SPEC.md
git commit -m "Initial package release"
git tag v0.1.0
```

### 2. Push to a Git host

```bash
git remote add origin https://github.com/my-vendor/my-package.git
git push origin main --tags
```

### 3. Users install via URL

```bash
caramel install https://github.com/my-vendor/my-package.git
```

Or by vendor-scoped name if the package is listed in Caramel's registry:

```bash
caramel install my-vendor/my-package
```

### 4. Version tags

The CLI maps version constraints in `caramel-package.json` to Git tags. Follow semantic versioning:

- `v0.1.0` — initial release, API may change
- `v1.0.0` — stable API, breaking changes only on major bumps
- `v1.1.0` — backwards-compatible new features
- `v1.1.1` — bug fixes

### 5. Upgrading

Users upgrade a package with:

```bash
caramel install my-vendor/my-package:^1.1
```

The CLI updates `caramel.json`, re-fetches via `FetchContent`, and re-runs CMake. Published stubs
(config, migrations) are never overwritten on upgrade — they belong to the user's project.

---

## Package Checklist

Before publishing, verify:

- [ ] `CMakeLists.txt` exports `Caramel::<name>` with correct `INTERFACE` include paths
- [ ] `caramel-package.json` lists the correct `providers`, `config`, and `migrations`
- [ ] `include/caramel/<name>/` contains all public headers under the right namespace
- [ ] `include/caramel/<name>/service_provider.hpp` inherits `caramel::ServiceProvider`
- [ ] `include/caramel/<name>/config.hpp` defines the config struct and `default_config()`
- [ ] `stubs/config.hpp` exists and is user-editable (if the package is configurable)
- [ ] `stubs/*.cpp` exists for each migration in `caramel-package.json`
- [ ] `tests/` covers config defaults, core logic, in-memory data, and edge cases
- [ ] All code compiles as C++23 without warnings under `-Wall -Wextra -Wpedantic`
- [ ] `ctest` passes in the package's own build directory
- [ ] `README.md` shows a minimal installation and usage example

---

## Reference: Required Files Summary

| File | Purpose | Required? |
|------|---------|-----------|
| `CMakeLists.txt` | Build + export `Caramel::<name>` target | Yes |
| `caramel-package.json` | Metadata, dependencies, providers, publishables | Yes |
| `include/caramel/<name>/` | All public headers | Yes |
| `include/caramel/<name>/service_provider.hpp` | Auto-registered on install | Yes |
| `include/caramel/<name>/config.hpp` | Default config struct + `default_config()` | If configurable |
| `include/caramel/<name>/<name>.hpp` | Umbrella include | Strongly recommended |
| `stubs/config.hpp` | User-editable config published to `config/` | If configurable |
| `stubs/<migration>.cpp` | Migration stubs published to `database/migrations/` | If DB tables needed |
| `tests/` | Package unit tests | Yes |
| `README.md` | Installation and usage documentation | Yes |
| `SPEC.md` | Implementation specification | Recommended |
