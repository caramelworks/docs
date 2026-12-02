# Controllers

Controllers group related request-handling logic into a struct or class. Caramel resolves
controller instances through the service container (`Container`), so dependencies declared in a
constructor are injected automatically.

## Creating a Controller

Generate the scaffolding with the Artisan CLI:

```
caramel make:controller UserController
```

This creates `app/Http/Controllers/UserController.hpp` with an empty struct ready for action
methods. You can also write a controller by hand — it is just a plain C++ struct.

## Basic Controller Structure

A controller is any struct (or class) whose action methods match the signature:

```cpp
caramel::Response action_name(const caramel::Request &req);
// or the const variant:
caramel::Response action_name(const caramel::Request &req) const;
```

```cpp
// app/Http/Controllers/UserController.hpp
#pragma once
#include <caramel/http.hpp>

struct UserController {
    caramel::Response index(const caramel::Request &req) {
        // List all users
        return caramel::Response::json(R"({"users":[]})");
    }

    caramel::Response show(const caramel::Request &req) {
        auto id = req.param("user_id");
        return caramel::Response::json(R"({"id":")" + id + R"("})");
    }

    caramel::Response store(const caramel::Request &req) {
        auto data = req.validate({
            {"name",  {"required", "max:255"}},
            {"email", {"required", "email"}},
        });
        // persist data...
        return caramel::Response::created("/users/1");
    }

    caramel::Response update(const caramel::Request &req) {
        return caramel::Response::text("updated");
    }

    caramel::Response destroy(const caramel::Request &req) {
        return caramel::Response::no_content();
    }
};
```

Register individual actions in `routes/web.cpp`:

```cpp
#include <caramel/http.hpp>
#include "app/Http/Controllers/UserController.hpp"

void web_routes(caramel::Application &app) {
    app.get("/users",        &UserController::index);
    app.post("/users",       &UserController::store);
    app.get("/users/:user_id",    &UserController::show);
    app.put("/users/:user_id",    &UserController::update);
    app.patch("/users/:user_id",  &UserController::update);
    app.delete_("/users/:user_id",&UserController::destroy);
}
```

> **C++ Note:** In Laravel, routes pass the controller class name as a string
> (`[UserController::class, 'index']`). In Caramel, you pass a pointer-to-member-function
> (`&UserController::index`). This is verified at compile time — typos in method names are caught
> by the compiler.

---

## Dependency Injection in Controllers

Caramel resolves controllers through the `Container`. Any type registered in the container can be
injected via the constructor.

```cpp
// app/Http/Controllers/OrderController.hpp
#pragma once
#include <caramel/http.hpp>
#include "app/Services/OrderService.hpp"
#include <memory>

struct OrderController {
    // The container calls this constructor and resolves OrderService automatically
    explicit OrderController(std::shared_ptr<OrderService> orders)
        : orders_(std::move(orders)) {}

    caramel::Response index(const caramel::Request &req) {
        auto list = orders_->all();
        return caramel::Response::json(list.to_json());
    }

    caramel::Response store(const caramel::Request &req) {
        auto data = req.validate({
            {"product_id", {"required", "integer"}},
            {"quantity",   {"required", "integer", "min:1"}},
        });
        auto order = orders_->create(data);
        return caramel::Response::created("/orders/" + std::to_string(order.id));
    }

private:
    std::shared_ptr<OrderService> orders_;
};
```

Register the service in a service provider or during bootstrapping:

```cpp
// In AppServiceProvider::register_() or main bootstrap
app.services().singleton<OrderService>();
app.services().singleton<OrderController>();

app.get("/orders",  &OrderController::index);
app.post("/orders", &OrderController::store);
```

For multi-dependency constructors, use `Container::inject<T, Dep1, Dep2, ...>()`:

```cpp
app.services().singleton<OrderController>(
    caramel::Container::inject<OrderController, OrderService, Mailer>()
);
```

> **C++ Note:** Unlike Laravel's automatic zero-config autowiring, Caramel requires that every
> type the container needs to construct is explicitly registered (via `bind()`, `singleton()`, or
> `instance()`). The `inject<>` helper handles multi-argument constructors.

---

## Resource Controllers

A resource controller declares the standard seven RESTful action methods. Register all routes with
one call to `resource<C>()`:

```cpp
// app/Http/Controllers/PhotoController.hpp
#pragma once
#include <caramel/http.hpp>

struct PhotoController {
    // GET /photos
    caramel::Response index(const caramel::Request &req) {
        return caramel::Response::json(R"({"photos":[]})");
    }

    // GET /photos/create
    caramel::Response create(const caramel::Request &req) {
        return caramel::Response::text("show create form");
    }

    // POST /photos
    caramel::Response store(const caramel::Request &req) {
        auto data = req.validate({{"title", {"required"}}});
        return caramel::Response::created("/photos/1");
    }

    // GET /photos/:photo_id
    caramel::Response show(const caramel::Request &req) {
        return caramel::Response::text("photo " + req.param("photo_id"));
    }

    // GET /photos/:photo_id/edit
    caramel::Response edit(const caramel::Request &req) {
        return caramel::Response::text("edit form");
    }

    // PUT /photos/:photo_id  AND  PATCH /photos/:photo_id
    caramel::Response update(const caramel::Request &req) {
        return caramel::Response::text("updated");
    }

    // DELETE /photos/:photo_id
    caramel::Response destroy(const caramel::Request &req) {
        return caramel::Response::no_content();
    }
};
```

```cpp
// routes/web.cpp
app.resource<PhotoController>("photos");
```

This registers these eight routes:

| Verb          | Path                       | Action    |
|---------------|----------------------------|-----------|
| GET           | `/photos`                  | `index`   |
| GET           | `/photos/create`           | `create`  |
| POST          | `/photos`                  | `store`   |
| GET           | `/photos/:photo_id`        | `show`    |
| GET           | `/photos/:photo_id/edit`   | `edit`    |
| PUT           | `/photos/:photo_id`        | `update`  |
| PATCH         | `/photos/:photo_id`        | `update`  |
| DELETE        | `/photos/:photo_id`        | `destroy` |

If your controller only declares a subset of these methods, only those routes are registered. This
is enforced at compile time:

```cpp
struct ReadOnlyController {
    caramel::Response index(const caramel::Request &) const;
    caramel::Response show(const caramel::Request &)  const;
};

app.resource<ReadOnlyController>("reports");
// Registers only: GET /reports, GET /reports/:report_id
```

---

## Model Binding in Resource Controllers

Combine model binding with resource controllers to have the framework look up a model by its ID
automatically. The action's second parameter declares the model type:

```cpp
#include <caramel/http.hpp>
#include <caramel/database/model.hpp>

struct Article : caramel::db::Model<Article> {
    static std::string table() { return "articles"; }
    std::string title() const { return string("title"); }
};

struct ArticleController {
    caramel::Response show(const caramel::Request &req, const Article &article) {
        return caramel::Response::json(
            R"({"title":")" + article.title() + R"("})");
    }

    caramel::Response update(const caramel::Request &req, Article article) {
        // 'article' is a copy; mutate and save
        return caramel::Response::text("updated");
    }
};

// Register db::Connection in the container
app.services().singleton<caramel::db::Connection>(
    [](caramel::Container &) {
        return std::make_shared<caramel::db::Connection>("app.db");
    });

app.get("/articles/:article_id", &ArticleController::show);
app.put("/articles/:article_id", &ArticleController::update);
```

If no record matches the ID in the route parameter, Caramel automatically returns a 404 response
without invoking the controller action.

---

## Invokable (Single-Action) Controllers

For controllers with only one responsibility, omit named action methods and define `operator()`:

```cpp
// app/Http/Controllers/ShowDashboardController.hpp
#pragma once
#include <caramel/http.hpp>

struct ShowDashboardController {
    caramel::Response operator()(const caramel::Request &req) const {
        return caramel::Response::text("Dashboard");
    }
};
```

Register it like any other callable:

```cpp
app.get("/dashboard", [](const caramel::Request &req, caramel::Container &sc) {
    return sc.make<ShowDashboardController>()->operator()(req);
});
```

Or wrap it in a lambda directly (simpler for one-off single-action controllers):

```cpp
app.get("/dashboard", [](const caramel::Request &req) {
    return ShowDashboardController{}(req);
});
```

---

## Controller Middleware

Apply middleware to routes registered for a controller's actions by wrapping the registrations in
a group:

```cpp
auto auth_middleware = [](const caramel::Request &req,
                           caramel::RouteGroup::Next next) -> caramel::Response {
    if (req.header("authorization").empty())
        return caramel::Response::json(R"({"error":"unauthenticated"})", 401);
    return next();
};

app.group("/", [&](caramel::RouteGroup &g) {
    g.middleware(auth_middleware);

    g.get("/profile",         &ProfileController::show);
    g.post("/profile",        &ProfileController::update);
    g.resource<OrderController>("orders");
});
```

You can also apply different middleware to different subsets of actions in the same controller by
using multiple groups:

```cpp
// Public routes — no auth required
app.get("/posts",       &PostController::index);
app.get("/posts/:post_id", &PostController::show);

// Protected routes — require auth
app.group("/", [&](caramel::RouteGroup &g) {
    g.middleware(auth_middleware);
    g.post("/posts",             &PostController::store);
    g.put("/posts/:post_id",     &PostController::update);
    g.patch("/posts/:post_id",   &PostController::update);
    g.delete_("/posts/:post_id", &PostController::destroy);
});
```

---

## Generating Controllers with the CLI

The Caramel CLI provides several controller-related generators:

```
# Plain controller
caramel make:controller ArticleController

# Resource controller (generates all 7 stubs)
caramel make:controller ArticleController --resource

# Invokable single-action controller
caramel make:controller ShowArticleController --invokable
```

Generated files are placed in `app/Http/Controllers/`.
