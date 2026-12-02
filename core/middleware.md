# Middleware

Middleware in Caramel is a callable that sits between the router and a route handler. Each
middleware receives the current `Request` and a `Next` callable. Invoking `next()` passes control
to the next layer in the pipeline; returning without calling `next()` short-circuits the chain.

## The Middleware Signature

```cpp
using Next       = std::function<caramel::Response()>;
using Middleware = std::function<caramel::Response(const caramel::Request &, Next)>;
```

A minimal middleware that does nothing but pass through:

```cpp
auto pass_through = [](const caramel::Request &req, caramel::Application::Next next) {
    return next();
};
```

A middleware that wraps the response:

```cpp
auto logger = [](const caramel::Request &req, caramel::Application::Next next) {
    // Before the handler
    std::cerr << "[LOG] " << req.method << " " << req.path << "\n";

    caramel::Response resp = next();   // call the next layer

    // After the handler
    std::cerr << "[LOG] status=" << resp.status << "\n";
    return resp;
};
```

> **C++ Note:** In Laravel, middleware is a class with a `handle()` method. In Caramel, middleware
> is any callable matching `Response(const Request &, Next)`. Lambdas, `std::function` objects,
> and callable structs all work. The `Next` type alias is defined on both `Application` and
> `RouteGroup`.

---

## Writing a Middleware Struct

For reusable middleware, define a callable struct:

```cpp
#include <caramel/http.hpp>

struct TimingMiddleware {
    caramel::Response operator()(const caramel::Request &req,
                                  caramel::Application::Next next) const {
        auto start = std::chrono::steady_clock::now();
        auto resp  = next();
        auto ms    = std::chrono::duration_cast<std::chrono::milliseconds>(
                         std::chrono::steady_clock::now() - start).count();
        resp.headers["X-Response-Time"] = std::to_string(ms) + "ms";
        return resp;
    }
};
```

Register it on the application:

```cpp
app.use(TimingMiddleware{});
```

---

## Global Middleware

Global middleware runs for every route, in the order the calls to `use()` are made:

```cpp
#include <caramel/http.hpp>

int main(int argc, char **argv) {
    caramel::Application app;

    // Applied first (outermost layer)
    app.use([](const caramel::Request &req, caramel::Application::Next next) {
        auto resp = next();
        resp.headers["X-Frame-Options"] = "DENY";
        return resp;
    });

    // Applied second
    app.use(TimingMiddleware{});

    app.get("/hello", [](const caramel::Request &) {
        return caramel::Response::text("hello");
    });

    return app.run(argc, argv);
}
```

The pipeline order for a request to `/hello` is:

```
X-Frame-Options middleware
  -> TimingMiddleware
       -> handler  (returns "hello")
     <- TimingMiddleware adds X-Response-Time
  <- X-Frame-Options middleware adds header
```

---

## Route (Group) Middleware

Attach middleware to a subset of routes by calling `middleware()` inside a `RouteGroup`. Group
middleware only runs for routes registered within that group, including nested sub-groups.

```cpp
app.group("/api", [](caramel::RouteGroup &g) {
    // Applied to every route inside this group
    g.middleware([](const caramel::Request &req, caramel::RouteGroup::Next next) {
        auto token = req.header("authorization");
        if (token.empty())
            return caramel::Response::json(R"({"error":"unauthorized"})", 401);
        return next();
    });

    g.get("/users",  UserController::index);
    g.post("/users", UserController::store);

    g.group("/admin", [](caramel::RouteGroup &sub) {
        // Both the parent's middleware AND this one run for /api/admin/* routes
        sub.middleware([](const caramel::Request &req, caramel::RouteGroup::Next next) {
            auto role = req.header("x-role");
            if (role != "admin")
                return caramel::Response::json(R"({"error":"forbidden"})", 403);
            return next();
        });

        sub.get("/stats", AdminController::stats);
    });
});
```

Execution order for a request to `/api/admin/stats`:

```
global middleware(s)
  -> /api group middleware (auth check)
       -> /api/admin group middleware (admin check)
            -> handler
```

---

## Named Middleware Groups

Collect related middleware into a named group with `middleware_group()`. Apply the group by name
when creating a route group:

```cpp
#include <caramel/http.hpp>
#include <caramel/http/csrf.hpp>
#include <caramel/http/throttle.hpp>

int main(int argc, char **argv) {
    caramel::Application app;

    // Define the "web" group: CSRF protection + rate limiting
    app.middleware_group("web", {
        caramel::http::Csrf::make("your-32-byte-secret-key!!"),
        caramel::http::Throttle::per_minute(60)
    });

    // Define the "api" group: higher rate limit, no CSRF
    app.middleware_group("api", {
        caramel::http::Throttle::per_minute(300)
    });

    // Routes under "web" receive CSRF + throttle
    app.group("web", "/", [](caramel::RouteGroup &g) {
        g.get("/dashboard", DashboardController::index);
        g.post("/profile",  ProfileController::update);
    });

    // Routes under "api" receive only the higher throttle
    app.group("api", "/api", [](caramel::RouteGroup &g) {
        g.resource<UserController>("users");
    });

    return app.run(argc, argv);
}
```

Using an unknown group name does not throw; the group simply has no extra middleware attached to it.

---

## Middleware Parameters

Because middleware in Caramel is a plain callable, parameters are captured by value in the closure:

```cpp
// A middleware that enforces a minimum required role level
auto require_role = [](std::string required_role) {
    return [role = std::move(required_role)](
        const caramel::Request &req,
        caramel::Application::Next next) -> caramel::Response
    {
        if (req.header("x-role") != role)
            return caramel::Response::json(R"({"error":"forbidden"})", 403);
        return next();
    };
};

app.group("/admin", [&](caramel::RouteGroup &g) {
    g.middleware(require_role("admin"));
    g.get("/panel", AdminController::panel);
});
```

---

## Built-in Middleware: CSRF

`caramel::http::Csrf` implements the double-submit cookie pattern:

1. On every request the middleware reads (or generates) a nonce stored in the `_caramel_token`
   cookie.
2. For state-changing verbs (POST, PUT, PATCH, DELETE) it checks for a matching token in:
   - The `_token` form field, or
   - The `X-CSRF-Token` or `X-XSRF-Token` request header.
3. On mismatch it returns HTTP 419 with a JSON error body.

```cpp
#include <caramel/http/csrf.hpp>

auto csrf = caramel::http::Csrf::make("your-32-byte-secret-key!!");
app.use(csrf);
```

In HTML forms, embed the token in a hidden field:

```html
<form method="POST" action="/profile">
  <input type="hidden" name="_token" value="{{ csrf_token }}">
  ...
</form>
```

For AJAX requests, send the token in the `X-CSRF-Token` header:

```js
fetch('/api/data', {
  method: 'POST',
  headers: { 'X-CSRF-Token': document.cookie.match(/_caramel_token=([^;]+)/)[1] }
});
```

---

## Built-in Middleware: Throttle

`caramel::http::Throttle` implements a sliding-window rate limiter, keyed by client IP by default.

```cpp
#include <caramel/http/throttle.hpp>

// 60 requests per minute (default key: IP address)
app.use(caramel::http::Throttle::per_minute(60));

// 10 requests per second
app.use(caramel::http::Throttle::per_second(10));

// 1000 requests per hour
app.use(caramel::http::Throttle::per_hour(1000));

// Custom window and key function
app.use(caramel::http::Throttle::make(
    100,
    std::chrono::minutes(5),
    [](const caramel::Request &req) {
        // Key by authenticated user ID header
        auto uid = req.header("x-user-id");
        return uid.empty() ? req.remote_addr : uid;
    }
));
```

When a client exceeds the limit, the response is HTTP 429 with the headers:

| Header                  | Value                                |
|-------------------------|--------------------------------------|
| `X-RateLimit-Limit`     | Maximum requests in the window       |
| `X-RateLimit-Remaining` | `0` (when exceeded)                  |
| `Retry-After`           | Seconds until the window resets      |

Allowed requests also receive `X-RateLimit-Limit` and `X-RateLimit-Remaining` headers.

---

## Terminable Middleware

Caramel does not have a separate "terminable" lifecycle hook. The equivalent pattern is to perform
work after `next()` returns, which is already how all middleware operates:

```cpp
app.use([](const caramel::Request &req, caramel::Application::Next next) {
    auto resp = next();   // handler has run

    // Post-response work (runs before the response is sent over the wire)
    log_response(req, resp);

    return resp;
});
```

For asynchronous background work, capture the information you need from the request before calling
`next()`, launch the work after, and return the response immediately:

```cpp
app.use([](const caramel::Request &req, caramel::Application::Next next) {
    auto path   = req.path;
    auto method = req.method;
    auto resp   = next();

    // Fire-and-forget (detached thread or queue)
    std::thread([path, method, status = resp.status]() {
        analytics::record(method, path, status);
    }).detach();

    return resp;
});
```

---

## Short-Circuiting the Pipeline

Return a response without calling `next()` to prevent the route handler from executing. All outer
middleware layers still receive and can modify the short-circuited response.

```cpp
// Maintenance mode: reject everything
app.use([](const caramel::Request &req, caramel::Application::Next next) {
    if (maintenance_mode_enabled())
        return caramel::Response::text("Service Unavailable", 503);
    return next();
});

// Block a specific path
app.use([](const caramel::Request &req, caramel::Application::Next next) {
    if (req.path == "/blocked")
        return caramel::Response{"blocked", 403};
    return next();
});
```
