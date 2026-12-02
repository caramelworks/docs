# Testing

## Overview and Philosophy

Caramel's testing layer is designed around one principle: tests should be fast, isolated, and use the same APIs as production code. There is no magic reflection, no global state smuggled between test cases, and no external process requirements. Everything runs in-process.

The testing helpers live in `caramel/testing/` and are header-only — include them directly in your test translation unit. Each test file compiles to a standalone executable that is registered with ctest. Assertions throw `std::logic_error` on failure, which ctest detects as a non-zero exit code.

**Core tenets:**

- Tests are plain C++ structs or free functions — no test framework macros required
- In-process routers and command runners eliminate network and process overhead
- SQLite `:memory:` databases provide instant, isolated database state
- Fake/stub implementations are provided for every I/O service (mail, queue, events, HTTP client, storage)
- Each test owns its objects — there is no global application singleton leaking between tests

---

## Test Structure

A Caramel test file is a regular C++ source file compiled as an executable target. The file contains a `main()` function that calls individual test functions and exits with `0` on success or `1` on failure.

```cpp
// tests/my_feature.cpp
#include <caramel/testing/http.hpp>
#include <iostream>

using namespace caramel::testing;

static int passed = 0, failed = 0;

static void require(bool cond, const char *msg) {
    if (cond) { ++passed; std::cout << "  PASS: " << msg << "\n"; }
    else       { ++failed; std::cerr << "  FAIL: " << msg << "\n"; }
}

static void test_something() {
    // ... test logic ...
    require(1 + 1 == 2, "arithmetic works");
}

int main() {
    test_something();
    std::cout << "\nResult: " << passed << " passed, " << failed << " failed\n";
    return failed == 0 ? 0 : 1;
}
```

Add the target to `CMakeLists.txt`:

```cmake
add_executable(test_my_feature tests/my_feature.cpp)
target_link_libraries(test_my_feature PRIVATE caramel_core)
add_test(NAME unit_my_feature COMMAND test_my_feature)
```

> **C++ Note:** Unlike PHP's PHPUnit which uses reflection to discover test methods at runtime, Caramel tests are discovered at link time — each test function is simply called from `main()`. This means zero overhead from test discovery and full compile-time type checking of every assertion.

---

## The TestCase Pattern

For tests that share setup, use a struct with a `setUp()` helper called at the start of each test function:

```cpp
#include <caramel/database/connection.hpp>
#include <caramel/database/schema.hpp>
#include <caramel/database/factory.hpp>

using namespace caramel::db;

struct UserFactory : Factory<User> {
    Attrs definition() override {
        return {
            {"name",  Value{faker.name()}},
            {"email", Value{faker.email()}},
        };
    }
};

// Shared fixture — recreated for each test
static Connection make_test_db() {
    Connection conn(":memory:");
    Schema::create(conn, "users", [](Blueprint &t) {
        t.id();
        t.string("name");
        t.string("email");
        t.timestamps();
    });
    return conn;
}

static void test_user_creation() {
    Connection conn = make_test_db();   // fresh DB every test
    UserFactory{}.create(conn);
    auto cnt = table(conn, "users").count();
    require(cnt == 1, "one user was created");
}
```

Because `Connection(":memory:")` creates a private SQLite database per connection, there is no teardown step — the database is destroyed when the `Connection` goes out of scope.

> **C++ Note:** RAII (Resource Acquisition Is Initialization) replaces `tearDown()`. Every resource — database connections, temporary files, fake state guards — is scoped to the test function and cleaned up automatically.

---

## Application in Tests

For integration-level tests that need a running router and service container, build an `Application` directly:

```cpp
#include <caramel/application.hpp>
#include <caramel/testing/http.hpp>

static void test_with_full_app() {
    // Build a minimal application inline
    caramel::Application app;
    app.get("/ping", [](const caramel::Request &) {
        return caramel::Response::json(R"({"status":"ok"})");
    });

    // TestRouter mirrors the same routing API
    caramel::testing::TestRouter router;
    router.get("/ping", [](const caramel::Request &) {
        return caramel::Response::json(R"({"status":"ok"})");
    });

    auto resp = router.get("/ping");
    resp.assert_ok().assert_json_contains("status");
}
```

For tests that require service provider bindings (database, cache, etc.), use the `Connection` and service classes directly — they do not require a full application bootstrap:

```cpp
#include <caramel/cache/cache.hpp>

static void test_cache_isolated() {
    // ArrayStore is a pure in-memory cache — no config file needed
    caramel::ArrayStore store;
    store.put("key", "value", 60);
    require(store.has("key"), "key exists");
    require(store.get("key") == "value", "value matches");
}
```

---

## Artisan Test Commands

Artisan (CLI) commands are tested using `CommandTester` from `caramel/testing/console.hpp`. The tester captures stdout and stderr into strings and returns a `CommandResult` with assertion helpers.

```cpp
#include <caramel/testing/console.hpp>

struct MigrateCommand : caramel::console::Command {
    std::string name()        const override { return "migrate"; }
    std::string description() const override { return "Run migrations"; }
    int handle() override {
        line("Running migrations...");
        line("Done.");
        return 0;
    }
};

static void test_artisan_command() {
    caramel::testing::CommandTester tester;
    auto result = tester.run<MigrateCommand>();
    result.assert_ok();
    result.assert_output_contains("Done.");
}
```

---

## Running Tests with ctest

All Caramel tests are registered with ctest. Build and run from the `framework/` directory:

```bash
# Build all test targets
~/.local/bin/cmake --build . --target all -j4

# Run all unit and example tests
ctest --test-dir . --output-on-failure -R "unit|example"

# Run a specific test by name
ctest --test-dir . --output-on-failure -R unit_http_testing

# Run with verbose output
ctest --test-dir . -V -R unit_factory

# Run all tests
ctest --test-dir . --output-on-failure
```

Test names follow the convention `unit_<feature>` or `example_<feature>`.

---

## Test Isolation

Each test function should be fully self-contained. The key patterns:

**Database isolation** — use `:memory:` for a fresh database per test:

```cpp
static Connection make_conn() {
    Connection conn(":memory:");
    Schema::create(conn, "orders", [](Blueprint &t) {
        t.id();
        t.string("status");
    });
    return conn;
}
```

**Fake service isolation** — use RAII guards to reset fake state:

```cpp
// RAII guard resets Http::fake() after the test
struct FakeGuard {
    ~FakeGuard() { caramel::Http::reset_fake(); }
};

static void test_outgoing_request() {
    FakeGuard _;    // reset guaranteed even if test throws
    caramel::Http::fake();
    auto r = caramel::Http::get("https://api.example.com/data");
    caramel::Http::assert_request_count(1);
}
```

**Router isolation** — `TestRouter` instances are stack-allocated and destroyed with the test function:

```cpp
static void test_route_a() {
    caramel::testing::TestRouter router;   // fresh router
    router.get("/a", [](const auto &) { return caramel::Response::text("A"); });
    router.get("/a").assert_ok().assert_exact("A");
}   // router destroyed here — no interference with other tests
```

> **C++ Note:** Because `TestRouter` is a value type (not a singleton), you instantiate one per test. This is fundamentally different from Laravel's `$this->app` which is a shared application instance reset between tests via `setUp`.

---

## Faking Services

Caramel provides fake implementations for every I/O-bound service. Fakes record interactions for later assertion instead of performing real I/O.

| Service        | Fake API                        | Namespace             |
|----------------|---------------------------------|-----------------------|
| HTTP client    | `Http::fake()`                  | `caramel`             |
| Mail           | `FakeMail` / `LogTransport`     | `caramel`             |
| Queue          | `Queue::sync()` / `Queue::array()` | `caramel`          |
| Events         | `Dispatcher` (in-memory)        | `caramel`             |
| Notifications  | `FakeNotifier`                  | `caramel`             |
| Storage        | `MemoryDisk`                    | `caramel`             |

Detailed examples for each service appear in the subsequent documentation sections (`http-tests.md`, `mocking.md`).

---

## Quick Reference

```cpp
// HTTP tests
#include <caramel/testing/http.hpp>
caramel::testing::TestRouter router;
caramel::testing::TestResponse resp = router.get("/path");
resp.assert_ok();
resp.assert_status(201);
resp.assert_see("needle");
resp.assert_json_contains("\"key\"");
resp.assert_redirect("/home");

// Console tests
#include <caramel/testing/console.hpp>
caramel::testing::CommandTester tester;
auto result = tester.run<MyCommand>();
result.assert_ok();
result.assert_exit_code(0);
result.assert_output_contains("text");

// Database (in-memory SQLite)
#include <caramel/database/connection.hpp>
caramel::db::Connection conn(":memory:");

// Factories
#include <caramel/database/factory.hpp>
UserFactory{}.create(conn);
UserFactory{}.count(5).create_many(conn);
```
