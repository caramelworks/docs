# HTTP Responses

Caramel routes return a `caramel::Response` struct. Every factory method and
fluent builder is defined in `include/caramel/http.hpp` and returns a fully
self-contained value — no dynamic allocation required.

---

## Basic String Response

The simplest response is plain text. Use `Response::text()` or
`Response::ok()` (they are identical):

```cpp
#include <caramel/http.hpp>

app.get("/hello", [](const caramel::Request &) {
    return caramel::Response::text("Hello, world!");
});
```

The default status code is 200 and the `Content-Type` is
`text/plain; charset=utf-8`.

You can also construct a `Response` struct aggregate directly when you need
full control:

```cpp
app.get("/raw", [](const caramel::Request &) {
    return caramel::Response{
        "<h1>Hello</h1>",          // body
        200,                        // status
        "text/html; charset=utf-8", // content_type
        {}                          // extra headers
    };
});
```

> **Note:** The aggregate constructor sets `body`, `status`, `content_type`,
> and the extra `headers` map — in that order.

---

## JSON Responses

Use `Response::json()` to send a JSON body. The `Content-Type` is set to
`application/json` automatically:

```cpp
#include <caramel/http.hpp>

app.get("/user", [](const caramel::Request &) {
    std::string json_body = R"({"id":1,"name":"Alice","active":true})";
    return caramel::Response::json(json_body);
});
```

Pass a second argument to override the status code:

```cpp
app.post("/users", [](const caramel::Request &req) {
    // ... create user ...
    std::string body = R"({"id":42,"name":"Bob"})";
    return caramel::Response::json(body, 201);
});
```

> **Note:** Caramel does not ship a JSON serialiser — build your JSON string
> with `nlohmann/json`, `rapidjson`, or `std::format`. `Response::json()`
> sends whatever string you provide verbatim.

---

## HTML Responses

Compose an HTML string and return it with the HTML content type:

```cpp
app.get("/page", [](const caramel::Request &) {
    return caramel::Response{
        "<html><body><h1>Welcome</h1></body></html>",
        200,
        "text/html; charset=utf-8",
        {}
    };
});
```

When using the View engine, the rendered string is typically wrapped in a
`Response` by the route handler:

```cpp
#include <caramel/view.hpp>

app.get("/home", [](const caramel::Request &req) {
    using namespace caramel::view;
    std::string html = View::make("home", data({{"name", "Alice"}}));
    return caramel::Response{html, 200, "text/html; charset=utf-8", {}};
});
```

---

## Status Codes

### Setting status at construction time

All factory methods accept an optional status code as the last parameter:

```cpp
return caramel::Response::text("Not here", 404);
return caramel::Response::json(R"({"error":"bad request"})", 400);
```

### Fluent `with_status()`

Attach or change a status code on any existing `Response` with the fluent
builder:

```cpp
return caramel::Response::text("Created").with_status(201);
```

### Semantic shortcuts

Caramel provides factory methods for the most common non-200 statuses:

```cpp
// 204 No Content — body is empty, no Content-Type needed
return caramel::Response::no_content();

// 201 Created — optional Location header and optional body
return caramel::Response::created("/users/42", R"({"id":42})");

// 202 Accepted — request queued for async processing
return caramel::Response::accepted("Your job is queued.");
```

---

## Response Headers

### Adding a single header

```cpp
app.get("/info", [](const caramel::Request &) {
    return caramel::Response::text("ok")
        .with_header("X-Request-Id", "abc-123")
        .with_header("X-Powered-By", "Caramel");
});
```

Calls may be chained because `with_header()` returns `*this` by reference.

### Overriding the Content-Type

```cpp
return caramel::Response::text(xml_body)
    .with_content_type("application/xml");
```

> **Note:** `with_header("Content-Type", ...)` and `with_content_type(...)` both
> write to the same underlying `content_type` field. Prefer `with_content_type`
> for clarity.

---

## Cookies

### Raw cookie string

Pass a pre-formatted `Set-Cookie` value:

```cpp
return caramel::Response::text("ok")
    .with_cookie("session=abc123; Path=/; HttpOnly; Secure");
```

### Named cookie with attributes

The named overload formats the `name=value` pair for you and accepts an
attribute map:

```cpp
return caramel::Response::text("ok")
    .with_cookie("token", "xyz789", {
        {"Path",     "/"},
        {"HttpOnly", ""},
        {"SameSite", "Lax"},
        {"MaxAge",   "3600"}
    });
```

An empty string value means the attribute has no `=value` part (e.g.
`HttpOnly` rather than `HttpOnly=`).

### Multiple cookies

Each `with_cookie()` call appends an independent `Set-Cookie` header. The
framework stores them under unique internal keys (`Set-Cookie:0`,
`Set-Cookie:1`, …) and serialises them correctly during response dispatch:

```cpp
return caramel::Response::text("ok")
    .with_cookie("session", "s1", {{"Path", "/"}})
    .with_cookie("remember", "r1", {{"Path", "/"}, {"MaxAge", "86400"}});
```

---

## Redirects

```cpp
// 302 Found (default)
return caramel::Response::redirect("/dashboard");

// 301 Permanent
return caramel::Response::redirect("/new-path", 301);

// Alias: redirect_to() is identical to redirect()
return caramel::Response::redirect_to("https://example.com", 302);
```

You can also register a redirect directly on the application without a handler:

```cpp
// 302 by default
app.redirect("/old", "/new");

// 301 permanent
app.permanent_redirect("/legacy", "/modern");
```

---

## File Responses

### Serving a file inline

`Response::file()` reads the file from disk, auto-detects the MIME type from
the file extension, and returns the content with a 200 status:

```cpp
#include <filesystem>

app.get("/logo.png", [](const caramel::Request &) {
    return caramel::Response::file("public/images/logo.png");
});
```

Supported MIME types include: `text/html`, `text/css`, `application/javascript`,
`application/json`, `application/pdf`, `image/png`, `image/jpeg`, `image/gif`,
`image/svg+xml`, `image/webp`, `application/zip`, `application/wasm`, and
`application/octet-stream` for unknown extensions.

If the file does not exist the response is `404 Not Found`.

### Forcing a download

`Response::download()` sets `Content-Disposition: attachment` so browsers
prompt the user to save rather than display the file:

```cpp
app.get("/export", [](const caramel::Request &) {
    return caramel::Response::download("storage/exports/report.csv", "report.csv");
});
```

The second argument is the download filename shown to the user. If omitted the
filesystem filename is used.

> **Note:** `Response::file()` and `Response::download()` both read the entire
> file into memory before sending. For very large files consider a streaming
> approach (see below).

---

## Streaming Responses

Caramel does not currently have a built-in chunked-transfer streaming API.
For large binary payloads, serve files via `Response::file()` or use a
reverse proxy (nginx/caddy) for range-request support.

For server-sent events or incremental JSON, write to the socket directly
through the worker's low-level API, or use the `caramel::http::Worker`
class (available in `include/caramel/http/worker.hpp`) from an async handler.

---

## HttpException and Abort Helpers

Throw an `HttpException` to abort the current request and return an error
response. Caramel catches it automatically and sends the correct status code:

```cpp
#include <caramel/http.hpp>

app.get("/admin", [](const caramel::Request &req) -> caramel::Response {
    // Terminate with 403 Forbidden
    caramel::abort(403, "Forbidden");
});
```

Three helpers cover the most common patterns:

```cpp
// Always throws
caramel::abort(404, "Not Found");

// Throws when condition is true
caramel::abort_if(user_id == 0, 401, "Unauthenticated");

// Throws unless condition is true
caramel::abort_unless(req.has_header("x-api-key"), 403, "Missing API key");
```

`HttpException` has built-in default messages for standard codes (400, 401,
403, 404, 405, 408, 409, 410, 422, 429, 500, 503):

```cpp
try {
    caramel::abort(404);
} catch (const caramel::HttpException &e) {
    // e.what()   → "Not Found"
    // e.status() → 404
}
```

---

## Putting It All Together

```cpp
#include <caramel/http.hpp>

app.post("/articles", [](const caramel::Request &req) -> caramel::Response {
    auto data = req.validate({
        {"title",   {"required", "max:255"}},
        {"content", {"required"}}
    });

    // ... persist article, get new id ...
    int64_t id = 7;

    return caramel::Response::json(
        R"({"id":)" + std::to_string(id) + R"(,"title":")" + data["title"] + R"("})",
        201
    )
    .with_header("X-Article-Id", std::to_string(id))
    .with_cookie("last_article", std::to_string(id), {{"Path", "/"}});
});
```
