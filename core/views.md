# Views

Caramel ships a Blade-compatible template engine defined in
`include/caramel/view.hpp`. Templates are plain HTML files that use Blade
directives for logic and variable output. The engine is entirely header-only
and has no additional runtime dependencies.

---

## Template Files

By convention, templates live in `resources/views/` and use the `.blade.html`
extension. The directory and extension can both be changed on the engine
instance.

```
resources/
  views/
    home.blade.html
    layouts/
      app.blade.html
    users/
      index.blade.html
      show.blade.html
    components/
      card.blade.html
```

A minimal template:

```html
<!-- resources/views/home.blade.html -->
<!DOCTYPE html>
<html lang="en">
<head><title>Welcome</title></head>
<body>
  <h1>Hello, {{ $name }}!</h1>
</body>
</html>
```

---

## Setting Up the Engine

Create a `caramel::view::Engine` and point it at your template directory.
Register it with the static `View` facade so route handlers can call
`View::make()`:

```cpp
#include <caramel/view.hpp>

// In your bootstrap / service provider:
static caramel::view::Engine engine("resources/views");
caramel::view::View::set_engine(&engine);
```

The engine must remain alive for the application's lifetime. Storing it as a
`static` local or as a member of your `Application` subclass both work.

---

## Rendering a View

### From a route handler

```cpp
#include <caramel/view.hpp>
#include <caramel/http.hpp>

app.get("/home", [](const caramel::Request &) {
    std::string html = caramel::view::View::make("home");
    return caramel::Response{html, 200, "text/html; charset=utf-8", {}};
});
```

### Passing data to a view

Data is passed as a `caramel::view::TemplateMap` — a
`std::map<std::string, TemplateData>`. The `caramel::view::data()` helper
constructs one from a braced initialiser list:

```cpp
#include <caramel/view.hpp>

app.get("/user/:id", [](const caramel::Request &req) {
    using namespace caramel::view;
    std::string html = View::make("users.show", data({
        {"name",   "Alice"},
        {"email",  "alice@example.com"},
        {"admin",  true},
        {"score",  int64_t{42}}
    }));
    return caramel::Response{html, 200, "text/html; charset=utf-8", {}};
});
```

> **Note:** `TemplateData` accepts `bool`, `int`, `int64_t`, `double`,
> `std::string`, `const char *`, `TemplateArray` (a `std::vector<TemplateData>`),
> and `TemplateMap` (a `std::map<std::string, TemplateData>`).

### Rendering without the facade

If you hold an `Engine` instance directly, call `render()`:

```cpp
caramel::view::Engine engine("resources/views");
std::string html = engine.render("home", {{"title", "Welcome"}});
```

### Rendering a template string

For testing or inline templates, skip the file and render a string directly:

```cpp
caramel::view::Engine eng;
std::string out = eng.render_string("Hello, {{ $name }}!", {{"name", "Bob"}});
// out == "Hello, Bob!"
```

---

## Dot-Notation Template Names

A dot in the template name maps to a directory separator. `"users.show"`
resolves to `resources/views/users/show.blade.html`:

```cpp
View::make("users.show", data({{"user", user_map}}));
View::make("admin.dashboard");
View::make("components.card");
```

---

## Passing Arrays and Nested Maps

```cpp
using namespace caramel::view;

TemplateArray items;
items.push_back(TemplateData{"Alice"});
items.push_back(TemplateData{"Bob"});
items.push_back(TemplateData{"Carol"});

TemplateMap user_map;
user_map["name"]  = "Alice";
user_map["email"] = "alice@example.com";

std::string html = View::make("dashboard", data({
    {"users",    items},
    {"current",  user_map},
    {"count",    int64_t{3}}
}));
```

Access nested map keys in templates with dot notation:

```html
{{ $current.name }}   {{-- outputs: Alice --}}
```

---

## View Composers

A **view composer** is a callback that runs before a named view is rendered.
Use composers to inject data that is needed by a view in multiple places
without duplicating it in every handler.

```cpp
#include <caramel/view.hpp>

engine.composer("layouts.app", [](std::string_view name, caramel::view::TemplateMap &vars) {
    vars["app_name"] = caramel::view::TemplateData{"My App"};
    vars["version"]  = caramel::view::TemplateData{"1.0.0"};
});
```

Via the static facade:

```cpp
caramel::view::View::composer("users.show", [](std::string_view, caramel::view::TemplateMap &vars) {
    vars["sidebar_links"] = caramel::view::TemplateData{/* ... */};
});
```

### Wildcard composers

Pass `"*"` as the view name to run the composer before every view:

```cpp
engine.composer("*", [](std::string_view view_name, caramel::view::TemplateMap &vars) {
    vars["current_year"] = caramel::view::TemplateData{int64_t{2026}};
    vars["debug"]        = caramel::view::TemplateData{false};
});
```

Composers run in registration order. Per-render variables passed to
`View::make()` are merged after shared data, so they always take precedence.

---

## Sharing Data with All Views

`Engine::share()` permanently injects a variable into every render call.
It is the right place for application-wide data such as the site name or
authenticated user:

```cpp
engine.share("app_name", caramel::view::TemplateData{"Caramel"});
engine.share("locale",   caramel::view::TemplateData{"en"});
```

Via the facade:

```cpp
caramel::view::View::share("app_name", caramel::view::TemplateData{"Caramel"});
```

Variables set with `share()` can be overridden by per-render data passed to
`View::make()`.

---

## Authentication Directives

The engine supports `@auth` / `@guest` and `@can` / `@cannot` directives. Wire
them up by registering callbacks on the engine:

```cpp
// Set auth check (returns true when a user is authenticated)
engine.set_auth_check([] {
    return current_session_has_user();
});

// Set authorization check (returns true when the user has the ability)
engine.set_can_check([](std::string_view ability) {
    return current_user_can(ability);
});
```

When no `auth_check` callback is registered, `@auth` blocks are hidden and
`@guest` blocks are shown (the anonymous-user default).

---

## View Caching

The engine can cache template source files in memory so each file is read from
disk only once per process lifetime:

```cpp
engine.enable_cache(true);
```

Flush the in-memory cache (e.g. after hot-reloading templates in development):

```cpp
engine.flush_cache();
```

### Precompiling to disk

Write all templates in the template directory to a cache directory for fast
startup in production:

```cpp
engine.precompile("bootstrap/cache/views");
```

> **Note:** `precompile()` writes the raw template source strings, not compiled
> bytecode. The rendering step itself happens at request time regardless of
> caching strategy.

---

## Changing the Template Directory or Extension

```cpp
// Custom directory
caramel::view::Engine engine("/srv/app/templates");

// Custom file extension (default: ".blade.html")
engine.set_extension(".html");

// Query the current directory
std::filesystem::path dir = engine.template_dir();
```

---

## Route::view() Shorthand

For read-only routes that only render a template, register them directly on
`Application` without a handler lambda:

```cpp
app.view("/about", "pages.about");
app.view("/terms", "pages.terms", {{"company", "Acme"}});
```

---

## Error Handling

If the template file is not found or contains a syntax error that cannot be
recovered from, the engine throws `caramel::view::ViewError` (a subclass of
`std::runtime_error`).

Calling `View::make()` before `View::set_engine()` also throws `ViewError`.

```cpp
try {
    std::string html = caramel::view::View::make("missing");
} catch (const caramel::view::ViewError &e) {
    // log e.what() and fall back to a 500 response
}
```
