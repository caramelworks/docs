# URL Generation

Caramel provides helpers for generating URLs to named routes, signing URLs
with HMAC-SHA256, and handling redirects. URL generation is defined in
`include/caramel/http.hpp`; signed URL cryptography lives in
`include/caramel/http/signed_url.hpp`.

---

## Named Routes

A **named route** is a route registered with an explicit string identifier.
Naming routes decouples your URL structure from the rest of the codebase —
when you rename a URL path you only change the registration, not every link.

### Registering a named route

Use `Application::route_name()` to associate a name with a route:

```cpp
#include <caramel/http.hpp>

// route_name(name, method, path, handler)
app.route_name("home",        "GET",  "/",           home_handler);
app.route_name("users.index", "GET",  "/users",       users_handler);
app.route_name("users.show",  "GET",  "/users/:id",   show_handler);
app.route_name("posts.store", "POST", "/posts",       store_handler);
```

Both `Handler` (plain lambda) and `ScopedHandler` (lambda with `Container &`)
overloads are available:

```cpp
app.route_name("scoped.route", "GET", "/scoped",
    caramel::Application::ScopedHandler(
        [](const caramel::Request &, caramel::Container &sc) {
            return caramel::Response::text("ok");
        }));
```

---

## `url()` — Generating Named Route URLs

Call `Application::url()` to generate a path string for a named route.
Any `:param` placeholders in the route path are substituted from the provided
parameter map:

```cpp
// No parameters
std::string home = app.url("home");
// → "/"

// Single parameter
std::string show_url = app.url("users.show", {{"id", "42"}});
// → "/users/42"

// Multiple parameters
app.route_name("posts.comments.show", "GET",
               "/posts/:post_id/comments/:comment_id", handler);

std::string comment_url = app.url("posts.comments.show", {
    {"post_id",    "5"},
    {"comment_id", "12"}
});
// → "/posts/5/comments/12"
```

If the name does not exist, `url()` throws `std::invalid_argument`.

> **Note:** `url()` generates a **path** (starting with `/`), not a full
> absolute URL. Prepend the base URL manually or use `signed_route()` /
> `temporary_signed_route()` which include the scheme and host.

---

## Route Parameters in URL Generation

Parameters in the route path are defined with a colon prefix (`:`). When
generating a URL, every `:param` segment must be supplied in the parameter map:

```cpp
// Route: /orgs/:org_id/repos/:repo_id
app.route_name("repos.show", "GET", "/orgs/:org_id/repos/:repo_id", handler);

std::string url = app.url("repos.show", {
    {"org_id",  "acme"},
    {"repo_id", "widget"}
});
// → "/orgs/acme/repos/widget"
```

Surplus entries in the map that do not match any `:param` in the path are
silently ignored.

---

## Listing All Routes

`Application::routes()` returns a vector of `RouteInfo` structs that includes
each route's name (empty string for anonymous routes):

```cpp
for (const auto &r : app.routes()) {
    // r.method  → "GET", "POST", etc.
    // r.path    → "/users/:id"
    // r.name    → "users.show" (or "" for anonymous)
    std::cout << r.method << " " << r.path;
    if (!r.name.empty())
        std::cout << " [" << r.name << "]";
    std::cout << "\n";
}
```

---

## Signed URLs

A **signed URL** contains an HMAC-SHA256 signature appended as a
`?signature=` query parameter. The signature covers the entire URL, so any
modification — to the path, query string, or parameters — invalidates it.

Signed URLs are useful for:

- Password-reset links
- Email-verification links
- Secure file download links
- Unsubscribe links that require no authentication

### Configuration

Set the application key and base URL before generating signed URLs. These
default to the `APP_KEY` and `APP_URL` environment variables:

```cpp
app.set_key("your-secret-application-key-32-chars");
app.set_base_url("https://myapp.example.com");
```

> **Note:** `APP_KEY` must be kept secret. It is the HMAC-SHA256 signing key.
> Never commit it to source control. Set it via environment variable in
> production.

### `signed_route()` — Permanent signed URLs

A permanent signed URL has no expiry. It remains valid indefinitely as long
as the application key does not change:

```cpp
// Register the named route
app.route_name("profile", "GET", "/profile", profile_handler);

// Generate a signed URL
std::string signed_url = app.signed_route("profile");
// → "https://myapp.example.com/profile?signature=<hmac>"
```

With route parameters:

```cpp
app.route_name("users.show", "GET", "/users/:id", show_handler);

std::string url = app.signed_route("users.show", {{"id", "42"}});
// → "https://myapp.example.com/users/42?signature=<hmac>"
```

### `temporary_signed_route()` — Expiring signed URLs

A temporary signed URL includes an `expires=<unix_timestamp>` parameter that
is included in the signed payload. The URL becomes invalid after the given
duration:

```cpp
#include <chrono>

// Valid for 24 hours
std::string url = app.temporary_signed_route(
    "password.reset",
    std::chrono::seconds{86400},   // 24 hours
    {{"token", reset_token}}
);
// → "https://myapp.example.com/password/reset?token=xyz&expires=1769990400&signature=<hmac>"
```

Common duration values:

```cpp
std::chrono::seconds{3600}    // 1 hour
std::chrono::seconds{86400}   // 24 hours
std::chrono::seconds{604800}  // 7 days
```

### `has_valid_signature()` — Verifying signed URLs

Verify the signature on the full URL received in a request:

```cpp
app.get("/password/reset", [&app](const caramel::Request &req) -> caramel::Response {
    // Build the full URL from the incoming request
    std::string full_url = "https://myapp.example.com" + req.path;
    if (!req.query.empty()) {
        full_url += "?";
        bool first = true;
        for (const auto &[k, v] : req.query) {
            if (!first) full_url += "&";
            full_url += k + "=" + v;
            first = false;
        }
    }

    if (!app.has_valid_signature(full_url)) {
        caramel::abort(403, "Invalid or expired link.");
    }

    // Proceed with password reset
    return caramel::Response{/* ... */};
});
```

`has_valid_signature()` returns `false` when:
- The `signature` query parameter is missing
- The HMAC does not match (URL has been tampered with)
- The `expires` timestamp is in the past

---

## Direct `SignedUrl` API

You can use the lower-level `caramel::SignedUrl` class directly without named
routes, for example when constructing URLs from external data:

```cpp
#include <caramel/http/signed_url.hpp>

const std::string key = "my-app-secret";

// Permanent signed URL
std::string url = caramel::SignedUrl::create(
    "https://myapp.example.com/download?file=report.pdf",
    key
);
// → "https://myapp.example.com/download?file=report.pdf&signature=<hmac>"

// Temporary signed URL with explicit expiry timestamp
std::time_t expires_at = std::time(nullptr) + 3600; // 1 hour from now
std::string temp_url = caramel::SignedUrl::create_temporary(
    "https://myapp.example.com/invoice/42",
    expires_at,
    key
);

// Temporary signed URL with duration (std::chrono::seconds overload)
std::string temp_url2 = caramel::SignedUrl::create_temporary(
    "https://myapp.example.com/invoice/42",
    std::chrono::seconds{3600},
    key
);

// Verify
bool valid = caramel::SignedUrl::verify(url, key);       // true
bool tampered = caramel::SignedUrl::verify("https://myapp.example.com/download?file=evil.php&signature=bad", key); // false
```

### How the signature is computed

1. For a permanent URL: the signature is `HMAC-SHA256(base_url, key)` where
   `base_url` does not include the `signature=` parameter.
2. For a temporary URL: `expires=<ts>` is appended to the base URL first,
   then the whole string (without `signature=`) is signed.
3. The digest is base64url-encoded (URL-safe alphabet: `-` for `+`, `_` for `/`).
4. Verification uses a constant-time comparison to prevent timing attacks.

> **Note:** The `SignedUrl` class requires OpenSSL at link time. The framework
> `CMakeLists.txt` links `OpenSSL::Crypto` automatically when the HTTP target
> is built.

---

## Redirect Helpers

Named route URLs work naturally with `Response::redirect()`:

```cpp
app.post("/login", [&app](const caramel::Request &req) -> caramel::Response {
    // ... validate credentials ...
    return caramel::Response::redirect(app.url("dashboard"));
});
```

For permanent redirects from an old URL to a new one, register them directly
on the application without a lambda:

```cpp
app.redirect("/old-path", "/new-path");            // 302
app.permanent_redirect("/legacy", "/modern");      // 301
```

---

## Current and Previous URL

Caramel does not automatically track the current or previous URL in the same
way Laravel does via sessions — but you can reconstruct them from the `Request`
struct:

```cpp
app.get("/any", [](const caramel::Request &req) -> caramel::Response {
    // Current path
    std::string current_path = req.path;

    // Full URL requires prepending the base URL (not stored on Request)
    // The Referer header holds the previous URL when sent by the browser
    std::string previous_url = req.header("referer", "/");

    return caramel::Response::redirect(previous_url);
});
```

For a richer "redirect back" pattern, store the intended URL in the session
before authentication redirects and read it after a successful login.

---

## Asset URLs

There is no dedicated `asset()` helper. Serve static assets through the web
server (nginx, caddy) or use a fixed base path:

```html
{{-- In a Blade template --}}
<link rel="stylesheet" href="/css/app.css">
<script src="/js/app.js"></script>
<img src="/images/logo.png" alt="Logo">
```

For cache-busted asset URLs, append a version query parameter:

```cpp
engine.share("asset_version", caramel::view::TemplateData{"v3.1.0"});
```

```html
<link rel="stylesheet" href="/css/app.css?{{ $asset_version }}">
```

---

## Complete Example — Email Verification Flow

```cpp
#include <caramel/http.hpp>
#include <chrono>

// Setup
app.set_key(std::getenv("APP_KEY"));
app.set_base_url(std::getenv("APP_URL"));

// Route that sends a verification email
app.route_name("verify.email", "GET", "/email/verify/:id", verify_handler);

app.post("/register", [&app](const caramel::Request &req) -> caramel::Response {
    auto data = req.validate({
        {"name",  {"required"}},
        {"email", {"required", "email"}}
    });

    int64_t user_id = /* create user */ 99;

    // Generate a signed link valid for 24 hours
    std::string link = app.temporary_signed_route(
        "verify.email",
        std::chrono::seconds{86400},
        {{"id", std::to_string(user_id)}}
    );

    // Send link via email (using caramel::mail or your mailer)
    send_verification_email(data["email"], link);

    return caramel::Response::redirect(app.url("dashboard"))
        .with_cookie("flash", "Check your email to verify your account.",
                     {{"Path", "/"}, {"MaxAge", "60"}});
});

// Route that handles verification
app.get("/email/verify/:id", [&app](const caramel::Request &req) -> caramel::Response {
    std::string full_url = app.url("verify.email", {{"id", req.param("id")}});
    // Note: in a real app, reconstruct the full URL with query params from req

    if (!app.has_valid_signature(full_url)) {
        caramel::abort(403, "This verification link is invalid or has expired.");
    }

    int64_t user_id = std::stoll(req.param("id"));
    // ... mark user as verified ...

    return caramel::Response::redirect(app.url("home"));
});
```
