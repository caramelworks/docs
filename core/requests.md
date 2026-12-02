# Requests

The `caramel::Request` struct carries everything the framework knows about an incoming HTTP
request: method, path, headers, query string, route parameters, and the raw body. It also exposes
convenient input-reading and validation helpers.

## Accessing the Request Object

Every route handler and middleware receives a `const caramel::Request &` as its first parameter.

```cpp
#include <caramel/http.hpp>

app.get("/info", [](const caramel::Request &req) {
    // req is fully populated at this point
    return caramel::Response::text(req.method + " " + req.path);
});
```

> **C++ Note:** In Laravel, the `Request` object is injected via type-hinted method parameters and
> can be pulled from the container anywhere. In Caramel, the `Request` is a plain struct passed
> explicitly to every handler and middleware. It is never stored in a global or thread-local slot.

---

## Request Path, URL, and Method

```cpp
app.get("/users/:id", [](const caramel::Request &req) {
    std::string method = req.method;      // "GET"
    std::string path   = req.path;        // "/users/42"
    std::string remote = req.remote_addr; // "127.0.0.1"

    return caramel::Response::text(method + " " + path);
});
```

Convenience predicates check the content type and Accept header:

```cpp
app.post("/api", [](const caramel::Request &req) {
    bool is_json  = req.is_json();      // Content-Type: application/json
    bool is_form  = req.is_form();      // Content-Type: application/x-www-form-urlencoded
    bool wants_j  = req.wants_json();   // Accept: application/json
    bool expects  = req.expects_json(); // is_json() || wants_json()
    bool is_ajax  = req.ajax();         // X-Requested-With: XMLHttpRequest

    return caramel::Response::text("ok");
});
```

---

## Request Headers

```cpp
app.get("/secure", [](const caramel::Request &req) {
    // Case-insensitive lookup (all stored lowercase internally)
    std::string auth  = req.header("authorization");          // value or ""
    std::string token = req.header("x-api-key", "none");     // with default

    bool present = req.has_header("x-custom-header");

    // Headers are stored in req.headers with lowercase keys
    for (const auto &[name, value] : req.headers) {
        // iterate all headers
    }

    return caramel::Response::text(auth);
});
```

> **C++ Note:** Caramel normalises all header names to lowercase before storing them. The lookup
> in `header()` and `has_header()` is also case-insensitive. This matches RFC 7230 semantics.

---

## Query String Parameters

Query parameters from the URL (`?key=value`) are pre-parsed into `Request::query`.

```cpp
// GET /search?q=caramel&page=2
app.get("/search", [](const caramel::Request &req) {
    std::string query = req.query_param("q");           // "caramel"
    std::string page  = req.query_param("page", "1");   // "2"
    bool has_q        = req.has_query("q");             // true

    return caramel::Response::text("q=" + query + " page=" + page);
});
```

---

## Route Parameters

Named segments from the URL pattern are stored in `Request::params`.

```cpp
// Route: /users/:id/posts/:post_id
app.get("/users/:id/posts/:post_id", [](const caramel::Request &req) {
    std::string user_id = req.param("id");               // "42"
    std::string post_id = req.param("post_id");          // "7"
    std::string missing = req.param("other", "default"); // "default"

    bool exists = req.has_param("id");   // true

    return caramel::Response::text(user_id + "/" + post_id);
});
```

---

## Input Methods

The `input()` family reads values from the request body. It transparently handles both
`application/json` and `application/x-www-form-urlencoded` bodies.

### `input(key, default)`

Returns the string value for `key`, or `default_val` (empty string by default) if absent.

```cpp
app.post("/login", [](const caramel::Request &req) {
    std::string email    = req.input("email");
    std::string password = req.input("password");
    std::string remember = req.input("remember", "0");

    return caramel::Response::text("ok");
});
```

For JSON bodies, primitive values are converted to strings:

| JSON value     | `input()` result |
|----------------|------------------|
| `"Alice"`      | `"Alice"`        |
| `30`           | `"30"`           |
| `true`         | `"true"`         |
| `null`         | `""`             |
| `[1,2,3]`      | _(skipped)_      |
| `{"a":"b"}`    | _(skipped)_      |

```cpp
// JSON body: {"name":"Alice","age":30,"active":true}
std::string name   = req.input("name");    // "Alice"
std::string age    = req.input("age");     // "30"
std::string active = req.input("active");  // "true"
```

For form-encoded bodies, percent-encoding and `+` spaces are decoded automatically:

```cpp
// Body: city=New+York&code=100%25
std::string city = req.input("city");  // "New York"
std::string code = req.input("code");  // "100%"
```

### `input_opt(key)`

Returns `std::optional<std::string>`. Use when you need to distinguish "not present" from
"present but empty".

```cpp
auto val = req.input_opt("field");
if (val.has_value()) {
    // key was present in the body (may still be empty string)
} else {
    // key was absent entirely
}
```

### `filled(key)`

Returns `true` when the key is present **and** its value is non-empty. This mirrors Laravel's
`$request->filled()`.

```cpp
// JSON: {"name":"Bob","empty":""}
bool has_name  = req.filled("name");   // true
bool has_empty = req.filled("empty");  // false — empty string
bool has_gone  = req.filled("gone");   // false — absent
```

### `has(key)` / `has_any()` / `has_all()`

```cpp
bool any_of = req.has_any({"email", "username"});  // true if either is non-empty
bool all_of = req.has_all({"email", "password"});   // true if both are non-empty
```

> **C++ Note:** Caramel does not expose a bare `has()` method on the request (unlike
> `$request->has()` in Laravel). Use `has_any({"key"})` for a single-key check, or call
> `filled("key")` directly.

---

## Retrieving All Input

### `all_input()`

Returns a `std::map<std::string, std::string>` of all top-level string values from the body. Nested
objects and arrays in JSON are omitted.

```cpp
// JSON body: {"a":"1","b":"2"}
auto all = req.all_input();
// all == {{"a","1"},{"b","2"}}
```

### `only(keys)`

Returns a subset of `all_input()`:

```cpp
// JSON: {"a":"1","b":"2","c":"3"}
auto subset = req.only({"a", "c"});
// subset == {{"a","1"},{"c","3"}}
```

### `except(keys)`

Returns all input minus the specified keys:

```cpp
auto safe = req.except({"password", "password_confirmation"});
```

---

## JSON Input

When the Content-Type is `application/json`, `input()` and `all_input()` parse the body as JSON
automatically. No separate JSON library call is needed.

```cpp
app.post("/api/users", [](const caramel::Request &req) {
    if (!req.is_json())
        return caramel::Response::json(R"({"error":"expected JSON"})", 415);

    std::string name  = req.input("name");
    std::string email = req.input("email");

    // all_input() gives every top-level scalar field
    auto fields = req.all_input();

    return caramel::Response::json(R"({"created":true})", 201);
});
```

---

## Request Validation

Call `validate()` on the request to run validation rules against the body. On success it returns the
validated input map. On failure it throws `caramel::ValidationException`.

```cpp
#include <caramel/http.hpp>
#include <caramel/validation/validator.hpp>

app.post("/users", [](const caramel::Request &req) {
    auto data = req.validate({
        {"name",  {"required", "string", "max:255"}},
        {"email", {"required", "email"}},
        {"age",   {"required", "integer", "min:18", "max:120"}},
    });

    // data is std::map<std::string, std::string> with validated values
    std::string name  = data.at("name");
    std::string email = data.at("email");

    return caramel::Response::created("/users/1");
});
```

Catch `ValidationException` to handle errors explicitly:

```cpp
app.post("/register", [](const caramel::Request &req) -> caramel::Response {
    try {
        auto data = req.validate({
            {"email",    {"required", "email"}},
            {"password", {"required", "min:8"}},
        });
        // success path
        return caramel::Response::created("/profile");
    } catch (const caramel::ValidationException &e) {
        // e.errors() returns an ErrorBag with per-field messages
        return caramel::Response::json(
            R"({"error":"validation failed"})", 422);
    }
});
```

Commonly used validation rules:

| Rule            | Description                                      |
|-----------------|--------------------------------------------------|
| `required`      | Field must be present and non-empty              |
| `string`        | Value must be a string                           |
| `integer`       | Value must be a whole number                     |
| `numeric`       | Value must be numeric (integer or decimal)       |
| `email`         | Value must be a valid email address              |
| `min:N`         | String length or numeric value >= N              |
| `max:N`         | String length or numeric value <= N              |
| `between:A,B`   | Numeric value or string length between A and B  |
| `in:a,b,c`      | Value must be one of the listed options          |
| `confirmed`     | Matching `field_confirmation` key must equal it  |
| `url`           | Value must be a valid URL                        |
| `alpha`         | Letters only                                     |
| `alpha_num`     | Letters and digits only                          |
| `boolean`       | Accepts "1", "0", "true", "false"                |

---

## FormRequest: Self-Validating Request Objects

For complex validation scenarios, subclass `FormRequest` and override `rules()`:

```cpp
#include <caramel/validation/form_request.hpp>

struct StoreUserRequest : caramel::FormRequest {
    using FormRequest::FormRequest;

    Rules rules() const override {
        return {
            {"name",  {"required", "string", "max:100"}},
            {"email", {"required", "email"}},
            {"age",   {"required", "integer", "min:18"}},
        };
    }

    bool authorize() const override {
        // Return false to reject the request with HTTP 403
        return true;
    }
};
```

Use in a handler:

```cpp
app.post("/users", [](const caramel::Request &req) {
    // Build input map from the request body
    StoreUserRequest form(req.all_input());

    if (form.fails()) {
        return caramel::Response::json(R"({"error":"validation failed"})", 422);
    }

    auto data = form.validate(); // throws if fails(); safe to call after passes()
    return caramel::Response::created("/users/1");
});
```

---

## File Uploads

File uploads arrive as `multipart/form-data`. Use `caramel::http::UploadedRequest` to parse the
body and access uploaded files.

```cpp
#include <caramel/http/upload.hpp>

app.post("/upload", [](const caramel::Request &req) {
    auto parsed = caramel::http::UploadedRequest::from(req);

    if (!parsed.has_file("avatar")) {
        return caramel::Response::json(R"({"error":"no file"})", 422);
    }

    const caramel::http::UploadedFile &file = parsed.file("avatar");

    // UploadedFile properties
    std::string field   = file.field_name;    // "avatar"
    std::string name    = file.original_name; // "photo.jpg"
    std::string mime    = file.content_type;  // "image/jpeg"
    std::size_t size    = file.size();        // bytes
    std::string ext     = file.extension();   // "jpg" (no leading dot)
    bool valid          = file.is_valid();

    // Store to disk
    std::string stored_path = file.store("/var/uploads");
    // Store with a custom filename
    std::string custom_path = file.store("/var/uploads", "user_42_avatar.jpg");

    return caramel::Response::json(
        R"({"path":")" + stored_path + R"("})");
});
```

Access non-file form fields alongside files:

```cpp
auto parsed = caramel::http::UploadedRequest::from(req);

std::string caption = parsed.field("caption");   // from multipart text field
bool has_caption    = parsed.has_field("caption");

// All files
for (const auto &[field_name, file] : parsed.all_files()) {
    file.store("/var/uploads");
}
```

Alternatively, parse the boundary manually:

```cpp
auto boundary_opt = caramel::http::MultipartParser::extract_boundary(req.content_type());
if (boundary_opt) {
    auto result = caramel::http::MultipartParser::parse(req.body, *boundary_opt);
    // result.files  — std::unordered_map<std::string, UploadedFile>
    // result.fields — std::unordered_map<std::string, std::string>
}
```

> **C++ Note:** Unlike Laravel's `$request->file('avatar')`, which returns `null` for missing
> files, Caramel's `parsed.file("avatar")` throws `std::out_of_range` when the field is absent.
> Always call `has_file()` first, or use the `UploadedRequest::from()` idiom shown above.

---

## Abort Helpers

Throw an `HttpException` from any handler to terminate the request with a specific status code:

```cpp
app.get("/admin", [](const caramel::Request &req) {
    // Unconditionally abort
    caramel::abort(403, "Forbidden");

    // Abort if a condition is true
    caramel::abort_if(req.header("x-role") != "admin", 403);

    // Abort unless a condition is true
    caramel::abort_unless(req.has_header("authorization"), 401, "Login required");

    return caramel::Response::text("admin panel");
});
```

Catch `HttpException` in a middleware to customise error responses:

```cpp
app.use([](const caramel::Request &req, caramel::Application::Next next) {
    try {
        return next();
    } catch (const caramel::HttpException &e) {
        return caramel::Response::json(
            R"({"error":")" + std::string(e.what()) + R"("})",
            e.status());
    }
});
```
