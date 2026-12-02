# HTTP Tests

## Overview

Caramel's HTTP testing layer provides an in-process router and response wrapper that lets you test your route handlers without binding a port or starting a server. The `TestRouter` accepts handlers using the same `Application::Handler` signature as the real router, dispatches requests in-process, and returns a `TestResponse` loaded with assertion helpers.

Include the header:

```cpp
#include <caramel/testing/http.hpp>

using namespace caramel;
using namespace caramel::testing;
```

---

## Making HTTP Requests

### Setting Up a TestRouter

```cpp
TestRouter router;

// Register handlers using the same lambda API as the real Application
router.get("/users", [](const Request &req) {
    return Response::json(R"([{"id":1,"name":"Alice"}])");
});

router.post("/users", [](const Request &req) {
    // req.body contains the raw request body
    return Response::json(R"({"id":2})", 201);
});

router.put("/users/:id", [](const Request &req) {
    return Response::json(R"({"updated":true})");
});

router.delete_("/users/:id", [](const Request &req) {
    return Response{"", 204, "text/plain", {}};
});
```

> **C++ Note:** `delete_` uses a trailing underscore because `delete` is a reserved keyword in C++. This is the only method with that distinction.

### GET Requests

```cpp
// Simple GET
auto resp = router.get("/users");

// GET with query string (parsed automatically from the path)
auto resp2 = router.get("/users?page=2&per_page=10");
// Inside the handler: req.query_param("page") == "2"

// GET with explicit headers
auto resp3 = router.get("/users", {
    {"Accept", "application/json"},
    {"Authorization", "Bearer token123"}
});
```

### POST Requests

```cpp
// POST with raw body
auto resp = router.post("/users", R"({"name":"Bob","email":"bob@example.com"})");

// POST with custom headers
auto resp2 = router.post("/users",
    R"({"name":"Charlie"})",
    {{"Content-Type", "application/json"}}
);
```

### PUT and DELETE

```cpp
auto put_resp = router.put("/users/42", R"({"name":"Updated"})");
auto del_resp = router.delete_("/users/42");
```

### Generic call()

The `call()` method accepts any HTTP verb and is the foundation for the convenience methods:

```cpp
auto resp = router.call("PATCH", "/users/1",
    R"({"email":"new@example.com"})",
    {{"Content-Type", "application/json"}}
);
```

---

## Route Parameters

Named parameters in the path pattern (`:param`) are extracted and made available via `req.param()`:

```cpp
TestRouter router;
router.get("/users/:id/posts/:post_id", [](const Request &req) {
    std::string uid  = req.param("id");
    std::string pid  = req.param("post_id");
    return Response::json(
        R"({"user_id":")" + uid + R"(","post_id":")" + pid + R"("})"
    );
});

auto resp = router.get("/users/5/posts/99");
resp.assert_ok()
    .assert_json_contains("\"user_id\":\"5\"")
    .assert_json_contains("\"post_id\":\"99\"");
```

---

## Asserting Responses

### Status Code Assertions

```cpp
resp.assert_ok();             // 200
resp.assert_created();        // 201
resp.assert_no_content();     // 204
resp.assert_not_found();      // 404
resp.assert_forbidden();      // 403
resp.assert_unauthorized();   // 401

resp.assert_status(422);      // any explicit status code

resp.assert_successful();     // any 2xx
resp.assert_failed();         // any non-2xx
```

All assertion methods return `TestResponse &` so they chain:

```cpp
router.get("/profile")
    .assert_ok()
    .assert_json()
    .assert_see("Alice");
```

### assertSee() and assertDontSee()

`assert_see()` performs a substring search on the response body. It is content-type agnostic — it works for HTML, JSON, plain text, and any other format:

```cpp
TestRouter router;
router.get("/hello", [](const Request &) {
    return Response::text("Hello, World!");
});

router.get("/hello")
    .assert_ok()
    .assert_see("Hello")
    .assert_see("World")
    .assert_dont_see("Error")
    .assert_dont_see("Exception");
```

For exact body matching:

```cpp
router.get("/ping")
    .assert_exact("pong");   // body must be exactly "pong"
```

For an empty body:

```cpp
router.delete_("/items/1")
    .assert_no_content()
    .assert_empty();
```

### JSON Assertions

`assert_json()` verifies the `Content-Type` header contains `application/json`:

```cpp
router.get("/data")
    .assert_ok()
    .assert_json();
```

`assert_json_contains()` combines a JSON content-type check with a substring search on the body. This is the primary tool for inspecting JSON responses:

```cpp
TestRouter router;
router.get("/user/1", [](const Request &) {
    return Response::json(R"({"id":1,"name":"Alice","role":"admin"})");
});

router.get("/user/1")
    .assert_ok()
    .assert_json()
    .assert_json_contains("\"name\":\"Alice\"")
    .assert_json_contains("\"role\":\"admin\"")
    .assert_dont_see("\"role\":\"user\"");
```

**Asserting JSON arrays:**

```cpp
TestRouter router;
router.get("/tags", [](const Request &) {
    return Response::json(R"(["c++","systems","web"])");
});

router.get("/tags")
    .assert_ok()
    .assert_json_contains("c++")
    .assert_json_contains("systems");
```

> **C++ Note:** Caramel does not ship a JSON path library (like `jmespath`). Assertions operate on the raw body string. For structural checks, use `assert_json_contains()` with a string fragment that uniquely identifies the value. For deeply nested validation, parse the body with your JSON library of choice and assert on the resulting object.

---

## Redirect Assertions

```cpp
TestRouter router;
router.get("/old-path", [](const Request &) {
    return Response::redirect("/new-path");
});

// Assert any redirect (3xx status)
router.get("/old-path").assert_redirect();

// Assert redirect to a specific location
router.get("/old-path").assert_redirect("/new-path");
```

Asserting the wrong location throws a `std::logic_error`:

```cpp
// This will throw — the redirect goes to "/new-path", not "/other"
router.get("/old-path").assert_redirect("/other");
```

---

## Header Assertions

```cpp
TestRouter router;
router.get("/download", [](const Request &) {
    Response r = Response::text("file contents");
    r.headers["Content-Disposition"] = "attachment; filename=data.txt";
    r.headers["X-Frame-Options"] = "DENY";
    return r;
});

auto resp = router.get("/download");
resp.assert_header("Content-Disposition");                              // header exists
resp.assert_header("X-Frame-Options", "DENY");                         // header has value
resp.assert_content_type("text/plain");                                 // content-type fragment
resp.assert_header("content-type", "text/plain");                      // case-insensitive alias
```

---

## Middleware Testing

Middleware registered with `use()` runs in registration order for all routes on that router:

```cpp
TestRouter router;

// Log middleware
std::vector<std::string> log;
router.use([&log](const Request &req, Application::Next next) -> Response {
    log.push_back("before:" + req.path);
    auto resp = next();
    log.push_back("after:" + req.path);
    return resp;
});

// Auth middleware
bool auth_checked = false;
router.use([&auth_checked](const Request &req, Application::Next next) -> Response {
    auth_checked = true;
    if (req.headers.count("Authorization") == 0) {
        return Response{R"({"message":"Unauthenticated"})", 401,
                        "application/json", {}};
    }
    return next();
});

router.get("/protected", [](const Request &) {
    return Response::json(R"({"data":"secret"})");
});

// Without auth header → 401
router.get("/protected").assert_unauthorized();
require(auth_checked, "auth middleware ran");

// With auth header → 200
router.get("/protected", {{"Authorization", "Bearer tok"}}).assert_ok();

// Middleware ran in order
require(log[0] == "before:/protected", "log middleware first");
```

---

## Session Assertions

Sessions are carried via request headers in Caramel's HTTP testing model. For session-based features, the handler reads from and writes to the session through the `Request` object:

```cpp
TestRouter router;
router.post("/login", [](const Request &req) {
    // Parse body, set session, etc.
    Response resp = Response::redirect("/dashboard");
    resp.headers["Set-Cookie"] = "session_id=abc123; HttpOnly";
    return resp;
});

auto resp = router.post("/login", R"({"email":"a@b.com","password":"secret"})");
resp.assert_redirect("/dashboard");

// Check the Set-Cookie header
resp.assert_header("Set-Cookie");
```

---

## actingAs() — Authentication in Tests

For route handlers that check authentication, inject the authorization header directly:

```cpp
TestRouter router;
router.get("/account", [](const Request &req) {
    auto auth = req.headers.find("Authorization");
    if (auth == req.headers.end())
        return Response{R"({"error":"unauthenticated"})", 401, "application/json", {}};
    return Response::json(R"({"user":"authenticated"})");
});

// Unauthenticated
router.get("/account").assert_unauthorized();

// Acting as authenticated user (bearer token)
router.get("/account", {{"Authorization", "Bearer user-token-123"}})
    .assert_ok()
    .assert_json_contains("authenticated");
```

For tests covering authorization guards with database-backed users:

```cpp
#include <caramel/database/connection.hpp>
#include <caramel/database/factory.hpp>
#include <caramel/auth/session_guard.hpp>

static void test_protected_route() {
    caramel::db::Connection conn(":memory:");
    // ... set up schema and create user ...
    auto user = UserFactory{}.create(conn);

    TestRouter router;
    router.get("/dashboard", [&conn](const Request &req) -> Response {
        // Real auth guard usage would go here
        return Response::json(R"({"page":"dashboard"})");
    });

    router.get("/dashboard",
        {{"Authorization", "Bearer " + std::to_string(user.id())}})
        .assert_ok();
}
```

---

## Cookie Assertions

Cookies are set via the `Set-Cookie` response header. Assert them through `assert_header()`:

```cpp
TestRouter router;
router.get("/set-cookie", [](const Request &) {
    Response resp = Response::text("ok");
    resp.headers["Set-Cookie"] = "theme=dark; Path=/; HttpOnly";
    return resp;
});

auto resp = router.get("/set-cookie");
resp.assert_ok();
resp.assert_header("Set-Cookie");
resp.assert_see("ok");   // body is still "ok"

// Cookie value is part of the header value
auto cookie_header = resp.header("Set-Cookie");
require(cookie_header.has_value(), "Set-Cookie present");
require(cookie_header->find("theme=dark") != std::string::npos, "theme cookie set");
```

---

## Full Example: CRUD API Test

```cpp
#include <caramel/testing/http.hpp>
#include <caramel/database/connection.hpp>
#include <caramel/database/schema.hpp>
#include <caramel/database/factory.hpp>
#include <iostream>

using namespace caramel;
using namespace caramel::testing;
using namespace caramel::db;

static int passed = 0, failed = 0;
static void require(bool cond, const char *msg) {
    if (cond) { ++passed; std::cout << "  PASS: " << msg << "\n"; }
    else       { ++failed; std::cerr << "  FAIL: " << msg << "\n"; }
}

static Connection make_db() {
    Connection conn(":memory:");
    Schema::create(conn, "products", [](Blueprint &t) {
        t.id();
        t.string("name");
        t.real("price");
    });
    return conn;
}

static void test_product_api() {
    Connection conn = make_db();

    TestRouter router;

    // List
    router.get("/products", [&conn](const Request &) {
        auto rows = table(conn, "products").get();
        std::string json = "[";
        for (std::size_t i = 0; i < rows.size(); ++i) {
            if (i) json += ",";
            json += R"({"id":)" + std::to_string(rows[i].integer("id")) +
                    R"(,"name":")" + rows[i].text("name") + R"("})";
        }
        json += "]";
        return Response::json(json);
    });

    // Create
    router.post("/products", [&conn](const Request &req) {
        conn.execute("INSERT INTO products (name, price) VALUES (?,?)",
                     {std::string("Widget"), 9.99});
        return Response::json(R"({"id":1,"name":"Widget"})", 201);
    });

    // Show
    router.get("/products/:id", [&conn](const Request &req) {
        auto row = conn.select_one("SELECT * FROM products WHERE id = ?",
                                   {std::stoll(req.param("id"))});
        if (!row) return Response{R"({"message":"Not Found"})", 404, "application/json", {}};
        return Response::json(R"({"id":1,"name":"Widget"})");
    });

    // Test: empty list
    router.get("/products")
        .assert_ok()
        .assert_json()
        .assert_exact("[]");

    // Test: create
    router.post("/products", R"({"name":"Widget","price":9.99})")
        .assert_created()
        .assert_json_contains("\"name\":\"Widget\"");

    // Test: show existing
    router.get("/products/1")
        .assert_ok()
        .assert_json_contains("Widget");

    // Test: show missing
    router.get("/products/999")
        .assert_not_found();

    require(passed > 0, "product API tests ran");
}

int main() {
    test_product_api();
    std::cout << "\nResult: " << passed << " passed, " << failed << " failed\n";
    return failed == 0 ? 0 : 1;
}
```

---

## Assertion Quick Reference

| Method                              | Checks                                    |
|-------------------------------------|-------------------------------------------|
| `assert_ok()`                       | Status == 200                             |
| `assert_created()`                  | Status == 201                             |
| `assert_no_content()`               | Status == 204                             |
| `assert_not_found()`                | Status == 404                             |
| `assert_forbidden()`                | Status == 403                             |
| `assert_unauthorized()`             | Status == 401                             |
| `assert_status(n)`                  | Status == n                               |
| `assert_successful()`               | Status in 200–299                         |
| `assert_failed()`                   | Status not in 200–299                     |
| `assert_redirect()`                 | Status in 300–399                         |
| `assert_redirect(loc)`              | Redirect with specific Location header    |
| `assert_see(str)`                   | Body contains `str`                       |
| `assert_dont_see(str)`              | Body does not contain `str`               |
| `assert_exact(str)`                 | Body equals `str` exactly                 |
| `assert_empty()`                    | Body is empty                             |
| `assert_json()`                     | Content-Type contains `application/json`  |
| `assert_json_contains(str)`         | JSON content-type + body contains `str`   |
| `assert_header(name)`               | Header `name` exists                      |
| `assert_header(name, val)`          | Header `name` equals `val`                |
| `assert_content_type(fragment)`     | Content-Type contains `fragment`          |

> **C++ Note:** All assertion methods throw `std::logic_error` on failure. This integrates with ctest: a thrown exception propagates through `main()`, the process exits non-zero, and ctest marks the test as failed. No separate assertion framework is needed.
