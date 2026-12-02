# Routing

Caramel's router maps HTTP requests to handler functions or controller methods. All routes are
registered on an `Application` instance, which owns both the route table and the service container.

## Basic Route Registration

The `Application` class exposes one method per HTTP verb. Every handler receives a `const Request &`
and returns a `Response`.

```cpp
#include <caramel/http.hpp>

int main() {
    caramel::Application app;

    app.get("/hello", [](const caramel::Request &req) {
        return caramel::Response::text("Hello, world!");
    });

    app.post("/users", [](const caramel::Request &req) {
        return caramel::Response::json(R"({"created":true})", 201);
    });

    app.put("/users/:id", [](const caramel::Request &req) {
        return caramel::Response::text("updated " + req.param("id"));
    });

    app.patch("/users/:id", [](const caramel::Request &req) {
        return caramel::Response::text("patched");
    });

    app.delete_("/users/:id", [](const caramel::Request &req) {
        return caramel::Response::no_content();
    });

    return app.run(argc, argv);
}
```

> **C++ Note:** The DELETE verb method is named `delete_()` because `delete` is a reserved keyword
> in C++. There is no such restriction in PHP.

### Matching Multiple Verbs

Use `any()` to register a handler for GET, POST, PUT, PATCH, and DELETE simultaneously:

```cpp
app.any("/webhook", [](const caramel::Request &req) {
    return caramel::Response::text("got " + req.method);
});
```

Use `match()` to restrict to a subset of verbs:

```cpp
app.match({"GET", "POST"}, "/form", [](const caramel::Request &req) {
    return caramel::Response::text("ok");
});
```

### View and Redirect Shortcuts

```cpp
// Render a Blade template at /welcome (requires a view engine configured)
app.view("/welcome", "welcome");

// Permanent redirect
app.permanent_redirect("/old-path", "/new-path");

// Temporary (302) redirect
app.redirect("/here", "/there");
```

---

## Route Parameters

Parameters are introduced with a leading colon. The router captures the segment value and stores it
in `Request::params`.

```cpp
app.get("/users/:id", [](const caramel::Request &req) {
    std::string id = req.param("id");           // "42"
    std::string safe = req.param("id", "0");    // default if missing
    return caramel::Response::text("user " + id);
});

// Multiple parameters
app.get("/posts/:post_id/comments/:comment_id", [](const caramel::Request &req) {
    auto post    = req.param("post_id");
    auto comment = req.param("comment_id");
    return caramel::Response::text(post + "/" + comment);
});
```

> **C++ Note:** Unlike Laravel, Caramel does not support optional parameters or regex constraints
> inline in the path string. All `:param` segments are required and match a single non-slash
> segment. Validation of the captured value should be done inside the handler.

---

## Named Routes and URL Generation

Assign a name to a route with `route_name()`. Named routes can later be resolved to URL paths with
`url()`.

```cpp
// Registration
app.route_name("users.show", "GET", "/users/:id",
    [](const caramel::Request &req) {
        return caramel::Response::text("user " + req.param("id"));
    });

app.route_name("home", "GET", "/",
    [](const caramel::Request &req) {
        return caramel::Response::text("home");
    });

// URL generation (parameter substitution)
std::string path = app.url("users.show", {{"id", "42"}}); // "/users/42"
std::string home = app.url("home");                        // "/"

// Throws std::invalid_argument for unknown route names
try {
    app.url("does.not.exist");
} catch (const std::invalid_argument &e) {
    // handle error
}
```

### Signed URLs

Caramel can generate HMAC-signed URLs for secure, shareable links (e.g. password reset, email
verification). Set `APP_KEY` and `APP_URL` in the environment, or call the setters directly.

```cpp
app.set_key("your-32-byte-secret-key");
app.set_base_url("https://example.com");

// Permanent signed URL
std::string signed_url = app.signed_route("users.show", {{"id", "5"}});

// Temporary signed URL (expires in 1 hour)
std::string tmp = app.temporary_signed_route(
    "download",
    std::chrono::seconds{3600}
);

// Verify on the receiving side
bool valid = app.has_valid_signature(full_url_from_request);
```

---

## Route Groups

Groups let you share a URL prefix, middleware, or both across a set of routes.

```cpp
app.group("/api", [](caramel::RouteGroup &g) {
    g.get("/users",    [](const caramel::Request &) { return caramel::Response::text("list"); });
    g.post("/users",   [](const caramel::Request &) { return caramel::Response::text("store"); });
    g.delete_("/users/:id", [](const caramel::Request &) { return caramel::Response::no_content(); });
});
```

Groups can be nested to arbitrary depth:

```cpp
app.group("/api", [](caramel::RouteGroup &g) {
    g.group("/admin", [](caramel::RouteGroup &sub) {
        sub.get("/stats", [](const caramel::Request &) {
            return caramel::Response::json(R"({"users":0})");
        });
    });
});
// Registers: GET /api/admin/stats
```

### Named Middleware Groups

Define a reusable middleware bundle with `middleware_group()`, then apply it to a route group by
passing the group name as the first argument to the two-parameter `group()` overload.

```cpp
app.middleware_group("web", {
    caramel::http::Csrf::make(app_key),
    caramel::http::Throttle::per_minute(60)
});

app.middleware_group("api", {
    caramel::http::Throttle::per_minute(120)
});

// Apply "web" middleware group to all routes under /
app.group("web", "/", [](caramel::RouteGroup &g) {
    g.get("/dashboard", DashboardController::index);
});

// Apply "api" middleware group to all routes under /api
app.group("api", "/api", [](caramel::RouteGroup &g) {
    g.resource<UserController>("users");
});
```

---

## Resource Routes

`resource<C>(name)` registers up to eight RESTful routes for a controller class. Only the actions
that actually exist on `C` are registered — Caramel uses `if constexpr` checks at compile time.

```cpp
#include <caramel/http.hpp>

struct UserController {
    caramel::Response index(const caramel::Request &req);    // GET  /users
    caramel::Response create(const caramel::Request &req);   // GET  /users/create
    caramel::Response store(const caramel::Request &req);    // POST /users
    caramel::Response show(const caramel::Request &req);     // GET  /users/:user_id
    caramel::Response edit(const caramel::Request &req);     // GET  /users/:user_id/edit
    caramel::Response update(const caramel::Request &req);   // PUT  /users/:user_id
                                                             // PATCH /users/:user_id
    caramel::Response destroy(const caramel::Request &req);  // DELETE /users/:user_id
};

app.resource<UserController>("users");
```

The URL parameter name is derived automatically from the resource name:

| Resource name  | Parameter     |
|----------------|---------------|
| `users`        | `:user_id`    |
| `photos`       | `:photo_id`   |
| `categories`   | `:category_id`|
| `boxes`        | `:box_id`     |

A partial (read-only) resource controller only registers the actions it declares:

```cpp
struct ReadOnlyController {
    caramel::Response index(const caramel::Request &req) const;
    caramel::Response show(const caramel::Request &req) const;
};

app.resource<ReadOnlyController>("photos");
// Registers only: GET /photos, GET /photos/:photo_id
```

Resource routes also work inside groups:

```cpp
app.group("/api/v1", [](caramel::RouteGroup &g) {
    g.resource<PostController>("posts");
});
// Registers: POST /api/v1/posts, PUT /api/v1/posts/:post_id, etc.
```

> **C++ Note:** Unlike Laravel's `Route::resource()`, Caramel's `resource<C>()` checks for action
> existence at **compile time** using C++20 `requires` expressions. Missing action methods simply
> produce no route — no runtime error.

---

## Route Model Binding

When a controller action accepts a model as its second argument, Caramel automatically looks up the
model by the last `:param` in the route path. The model type must satisfy the `DatabaseModel`
concept, which requires a static `find(db::Connection &, int64_t)` method returning
`std::optional<M>`.

```cpp
#include <caramel/http.hpp>
#include <caramel/database/model.hpp>

struct Article : caramel::db::Model<Article> {
    static std::string table() { return "articles"; }
    std::string title() const { return string("title"); }
};

struct ArticleController {
    // Takes (Request, const Article &) — model is injected automatically
    caramel::Response show(const caramel::Request &req, const Article &article) {
        return caramel::Response::json(R"({"title":")" + article.title() + R"("})");
    }
};

// Register db::Connection in the container first
app.services().singleton<caramel::db::Connection>(
    [](caramel::Container &) {
        return std::make_shared<caramel::db::Connection>("app.db");
    });

// Register the model-binding route — same syntax as a regular controller route
app.get("/articles/:article_id", &ArticleController::show);
```

If the model is not found, Caramel automatically returns a 404 response without calling the
controller action.

---

## Fallback Routes

A fallback route catches all requests that did not match any other registered route. Register it
last, as a plain `get()` with a wildcard handler:

```cpp
// All unmatched requests land here
app.any("/*", [](const caramel::Request &req) {
    return caramel::Response::text("Not Found", 404);
});
```

You can also abort with a standard HTTP exception from any handler:

```cpp
app.get("/guarded", [](const caramel::Request &req) {
    caramel::abort_unless(req.has_header("x-api-key"), 401, "Unauthorized");
    return caramel::Response::text("ok");
});
```

---

## Listing Routes

The `routes()` method returns a `std::vector<RouteInfo>` describing every registered route:

```cpp
for (const caramel::RouteInfo &r : app.routes()) {
    // r.method           — "GET", "POST", etc.
    // r.path             — "/users/:user_id"
    // r.name             — "users.show" or "" if unnamed
    // r.middleware_count — number of route-scoped middleware
    std::cout << r.method << " " << r.path;
    if (!r.name.empty()) std::cout << "  [" << r.name << "]";
    std::cout << "\n";
}
```

From the command line, run:

```
caramel route:list
```

This prints a formatted table of all routes with their method, path, name, and middleware count,
equivalent to iterating `app.routes()` above.
