# Caramel Folio

Caramel Folio provides page-based routing: files placed in a `pages/` directory automatically become HTTP routes, eliminating the need to register every route in `routes/web.cpp`. It is a C++ port of Laravel Folio.

> **Status — Implemented.** `PageRouter`, `ModelBindingRegistry`, `PageMiddlewareRegistry`, `MiddlewareGroup`, `FolioConfig`, and `FolioServiceProvider` are all fully implemented in the package headers.

---

## Installation

```bash
caramel install folio
```

The installer:
1. Publishes `config/folio.hpp` with the pages directory path and middleware defaults.
2. Registers `caramel::folio::FolioServiceProvider` in `bootstrap/providers.cpp`.
3. Creates the `resources/views/pages/` directory.

---

## How It Works

Folio scans a directory tree at application boot and derives a URI pattern from each file's path. The mapping rules are:

| File path (relative to pages/) | Derived URI |
|--------------------------------|-------------|
| `index.blade.html` | `/` |
| `about.blade.html` | `/about` |
| `users/index.blade.html` | `/users` |
| `users/[id].blade.html` | `/users/{id}` |
| `users/[User].blade.html` | `/users/{user}` (model binding) |
| `users/[...slug].blade.html` | `/users/{slug}*` (wildcard) |

**Naming rules:**
- `index.*` files collapse to the directory URI.
- Segments wrapped in `[brackets]` become route parameters.
- A bracket segment starting with an uppercase letter (e.g., `[User]`) triggers model binding.
- A bracket segment prefixed with `...` (e.g., `[...slug]`) is a wildcard that captures all remaining path segments.

**Recognized file extensions** (in priority order): `.blade.php`, `.blade.html`, `.html`, `.htm`, `.php`.

---

## Configuration

```cpp
#include <caramel/folio/config.hpp>

namespace caramel::folio {

struct FolioConfig {
    std::string pages_path = "resources/views/pages"; // Pages directory
    std::string uri_prefix = "";                       // Optional URI prefix
    std::vector<std::string> middleware = {"web"};     // Applied to all pages
    std::vector<std::string> extensions = {
        ".blade.php", ".blade.html", ".html", ".htm"
    };
};

} // namespace caramel::folio
```

The published `config/folio.hpp` lets you customize these values without editing framework code.

---

## Page Router

`PageRouter` scans the pages directory and returns a sorted list of `PageRoute` objects.

### Basic Discovery

```cpp
#include <caramel/folio/folio.hpp>

// Discover all page routes under resources/views/pages/
caramel::folio::PageRouter router("resources/views/pages");
auto routes = router.discover();

for (const auto& route : routes) {
    std::cout << route.uri << " → " << route.file_path << "\n";

    for (const auto& param : route.params) {
        std::cout << "  param: " << param.name
                  << (param.model_binding ? " [model]" : "")
                  << (param.wildcard      ? " [wildcard]" : "") << "\n";
    }
}
```

### With a URI Prefix

```cpp
using namespace caramel::folio;

// All discovered routes will be prefixed with /admin
PageRouter admin_router("resources/views/pages/admin", "/admin");
auto admin_routes = admin_router.discover();
// pages/admin/users/index.blade.html → /admin/users
// pages/admin/users/[id].blade.html  → /admin/users/{id}
```

### PageRoute Structure

```cpp
struct PageRoute {
    std::string uri;                    // e.g. "/users/{id}"
    std::string file_path;              // Absolute filesystem path
    std::vector<PageParam> params;      // Ordered parameter metadata
    std::vector<std::string> middleware; // Per-page middleware (after assignment)

    bool has_model_binding() const;    // True if any param is a model binding
    bool has_wildcard()      const;    // True if any param is a wildcard
};

struct PageParam {
    std::string name;      // Lowercase name, e.g. "user", "id"
    bool model_binding;    // Uppercase filename segment → model lookup needed
    bool wildcard;         // ... prefix → captures multiple path segments
};
```

### Route Ordering

Routes are sorted by specificity automatically:

1. Static routes (no parameters) — highest priority
2. Parameterised routes — second priority
3. Wildcard routes — lowest priority

Within each group, routes are ordered lexicographically by URI. This mirrors Laravel Folio's ordering behaviour.

> **C++ Note:** Route discovery happens at boot time by calling `PageRouter::discover()`, not lazily on first request. This means all file I/O occurs at startup — keep your pages directory clean and avoid deeply nested empty directories.

---

## Route Matching

Use `match_route` to match a request URI against a discovered `PageRoute` and extract parameter values:

```cpp
#include <caramel/folio/route_binding.hpp>
using namespace caramel::folio;

PageRoute route;
route.uri = "/users/{id}";

auto bound = match_route(route, "/users/42");
if (bound) {
    std::cout << bound->values.at("id") << "\n"; // "42"
}

// Wildcard example
PageRoute wildcard_route;
wildcard_route.uri = "/docs/{slug}*";

auto wbound = match_route(wildcard_route, "/docs/getting-started/installation");
if (wbound) {
    // slug = "getting-started/installation"
    std::cout << wbound->values.at("slug") << "\n";
}
```

The `BoundParams` structure:

```cpp
struct BoundParams {
    std::unordered_map<std::string, std::string> values; // name → raw string value
    std::vector<std::string> model_bound_names;          // params requiring model lookup
};
```

---

## Model Binding

When a filename segment is capitalized (`[User].blade.html`), Folio expects a registered resolver that converts the raw URL string to a model object.

### Registering a Binding

```cpp
#include <caramel/folio/route_binding.hpp>
#include <caramel/folio/folio.hpp>
using namespace caramel::folio;

// In AppServiceProvider::boot() or bootstrap
ModelBindingRegistry::instance().bind("user", [](const std::string& id) -> void* {
    return new User(User::find_or_fail(std::stoi(id)));
});

ModelBindingRegistry::instance().bind("post", [](const std::string& slug) -> void* {
    return new Post(Post::where("slug", slug)->first_or_fail());
});
```

### Using Bound Models

After `match_route` returns a `BoundParams`, resolve each model-bound parameter:

```cpp
auto bound = match_route(route, request_uri);
if (bound) {
    for (const auto& name : bound->model_bound_names) {
        void* model_ptr = ModelBindingRegistry::instance().resolve(
            name, bound->values.at(name)
        );
        // Cast to the appropriate type and use
        auto* user = static_cast<User*>(model_ptr);
        // ... handle the request using user
        delete user; // manage ownership appropriately
    }
}
```

> **C++ Note:** The binding resolver returns `void*` for type erasure. Unlike Laravel where PHP's dynamic typing handles model hydration transparently, in C++ you must cast the pointer to the correct type. Use `std::unique_ptr` or a wrapper to manage the object's lifetime safely.

### Checking for Registered Bindings

```cpp
if (ModelBindingRegistry::instance().has("user")) {
    // A resolver is registered for "user"
}

// Clear all bindings (useful in tests)
ModelBindingRegistry::instance().clear();
```

---

## Middleware

### Global Middleware

Apply middleware to every Folio page using `PageMiddlewareRegistry` or the `folio_middleware()` fluent builder:

```cpp
#include <caramel/folio/middleware.hpp>
using namespace caramel::folio;

// Set global middleware for all pages
folio_middleware()
    .global({"web", "auth"});

// Or use the registry directly
PageMiddlewareRegistry::instance().global({"web"});
```

### Per-Page Middleware

Assign middleware to specific URI patterns:

```cpp
folio_middleware()
    .global({"web"})
    .page("/admin/{any}", {"auth", "role:admin"})
    .page("/users/{id}", {"auth"})
    .page("/dashboard", {"auth", "verified"});
```

### Retrieving Middleware for a URI

```cpp
auto mw = PageMiddlewareRegistry::instance().for_uri("/admin/settings");
// Returns global middleware merged with any per-page middleware for /admin/settings
// e.g. {"web", "auth", "role:admin"}
```

> **C++ Note:** In Laravel Folio, per-page middleware is declared inside the page file itself with `middleware(['auth'])`. In Caramel Folio, page files are static view templates and cannot execute C++ at declaration time. Middleware is therefore registered programmatically in your service provider or bootstrap, keyed by URI pattern.

---

## Service Provider Integration

The `FolioServiceProvider` is registered automatically by `caramel install folio`. In your own service provider you can customize the boot sequence:

```cpp
#include <caramel/folio/folio.hpp>
using namespace caramel::folio;

class AppServiceProvider : public caramel::ServiceProvider {
public:
    void boot(caramel::Application& app) override {
        // 1. Configure
        FolioConfig cfg;
        cfg.pages_path = "resources/views/pages";
        cfg.uri_prefix = "";

        // 2. Discover routes
        PageRouter router(cfg.pages_path, cfg.uri_prefix);
        auto routes = router.discover();

        // 3. Assign middleware
        folio_middleware()
            .global({"web"})
            .page("/admin/{any}", {"auth", "admin"});

        // 4. Register with the router
        auto& web_router = app.make<caramel::Router>();
        for (auto& page_route : routes) {
            page_route.middleware = PageMiddlewareRegistry::instance()
                                        .for_uri(page_route.uri);

            web_router.get(page_route.uri, [&page_route](Request& req, Response& res) {
                res.view(page_route.file_path, {});
            })->middleware(page_route.middleware);
        }
    }
};
```

---

## Nested Routes and Directory Structure

```
resources/views/pages/
  index.blade.html              → GET /
  about.blade.html              → GET /about
  contact.blade.html            → GET /contact
  users/
    index.blade.html            → GET /users
    create.blade.html           → GET /users/create
    [id].blade.html             → GET /users/{id}       (string param)
    [User].blade.html           → GET /users/{user}     (model binding)
  posts/
    index.blade.html            → GET /posts
    [Post].blade.html           → GET /posts/{post}     (model binding)
    [...slug].blade.html        → GET /posts/{slug}*    (wildcard)
  admin/
    index.blade.html            → GET /admin
    users/
      index.blade.html          → GET /admin/users
      [id].blade.html           → GET /admin/users/{id}
```

---

## Testing

The `PageRouter` and `match_route` are pure C++ with no I/O beyond filesystem scanning, making them straightforward to test:

```cpp
#include <caramel/folio/folio.hpp>
using namespace caramel::folio;

// Unit test: verify route discovery
void test_discovery() {
    // Create a temp directory structure and run discover()
    PageRouter router("/tmp/test-pages");
    auto routes = router.discover();

    // Check ordering: static routes before parameterised
    assert(!routes.empty());
    // All static routes come before parameterised ones
}

// Unit test: match_route
void test_match() {
    PageRoute route;
    route.uri    = "/users/{id}";
    route.params = {PageParam{"id", false, false}};

    auto bound = match_route(route, "/users/99");
    assert(bound.has_value());
    assert(bound->values.at("id") == "99");

    auto no_match = match_route(route, "/posts/99");
    assert(!no_match.has_value());
}
```
