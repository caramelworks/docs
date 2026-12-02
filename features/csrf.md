# CSRF Protection

Caramel protects all state-changing HTTP requests against Cross-Site Request Forgery (CSRF) attacks using the double-submit cookie pattern backed by HMAC-SHA256.

```cpp
#include <caramel/http/csrf.hpp>
```

---

## How It Works

The `caramel::http::Csrf` middleware implements the **double-submit cookie** pattern:

1. On every request the middleware inspects the incoming `Cookie` header for a cookie named `_caramel_token`.
2. If the cookie is absent, a 16-byte cryptographically random nonce is generated and set on the response as `_caramel_token`.
3. For state-changing methods (`POST`, `PUT`, `PATCH`, `DELETE`) the middleware checks that the request also includes the **computed CSRF token** (HMAC-SHA256 of the nonce with the application secret) in one of:
   - The `_token` field of a URL-encoded form body
   - The `X-CSRF-Token` request header
   - The `X-XSRF-Token` request header
4. If the submitted token does not match, the request is rejected with **HTTP 419 Page Expired**.
5. After a successful state-changing request the nonce is regenerated, so the cookie rotates on every write.

The HMAC computation uses OpenSSL's `HMAC(EVP_sha256(), ...)` and the comparison is performed in constant time (`volatile` XOR accumulator) to prevent timing attacks.

---

## Registering the Middleware

Create a `Csrf` instance with your application secret and register it as global middleware. The secret should be at least 32 bytes; store it in your `config/app.cpp` or environment:

```cpp
#include <caramel/http.hpp>
#include <caramel/http/csrf.hpp>

int main() {
    caramel::Application app;

    // Register CSRF middleware globally (before route handlers)
    auto csrf = caramel::http::Csrf::make("your-32-byte-secret-key!!");
    app.use(csrf);

    app.get("/", [](const caramel::Request &) {
        return caramel::Response::view("home");
    });

    app.post("/profile", [](const caramel::Request &req) {
        // This handler is only reached when the CSRF token is valid
        return caramel::Response::redirect("/profile");
    });

    app.listen(8080);
}
```

---

## CSRF Token in Forms (Blade Syntax)

Every HTML form that submits via `POST`, `PUT`, `PATCH` or `DELETE` must include the CSRF token as a hidden field. In Blade templates use the `{{ csrf_token }}` directive:

```blade
<form method="POST" action="/profile">
    <input type="hidden" name="_token" value="{{ csrf_token }}">

    <input type="text" name="name">
    <button type="submit">Update</button>
</form>
```

For convenience you may also use the `@csrf` shorthand (if defined in your view macros):

```blade
<form method="POST" action="/profile">
    @csrf

    <input type="text" name="name">
    <button type="submit">Save</button>
</form>
```

The `_token` field name is defined as `caramel::http::Csrf::FIELD_NAME` and the cookie name as `caramel::http::Csrf::COOKIE_NAME` (`"_caramel_token"`).

---

## Retrieving the Token Programmatically

To generate the token value for the current request (e.g. to inject into a JSON response or a custom template engine), call `token_for`:

```cpp
app.get("/csrf-token", [&csrf](const caramel::Request &req) {
    std::string token = csrf.token_for(req);
    return caramel::Response::json(R"({"token":")" + token + R"("})");
});
```

`token_for` reads the `_caramel_token` cookie from the request and computes HMAC-SHA256(nonce, secret). It returns an empty string when no cookie is present yet.

---

## X-CSRF-Token Header (SPA / AJAX)

For single-page applications or AJAX requests that cannot use form fields, include the CSRF token in the `X-CSRF-Token` request header. Retrieve the token from the `_caramel_token` cookie (available via JavaScript when the cookie is not `HttpOnly`) or from a meta tag:

```html
<!-- In your base layout -->
<meta name="csrf-token" content="{{ csrf_token }}">
```

```javascript
// Vanilla JS
const token = document.querySelector('meta[name="csrf-token"]').content;

fetch('/api/data', {
    method: 'POST',
    headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': token,
    },
    body: JSON.stringify({ key: 'value' }),
});
```

The middleware checks the `X-CSRF-Token` header before the `X-XSRF-Token` header and before the form field.

---

## X-XSRF-Token Cookie

Caramel also accepts the token via the `X-XSRF-Token` header. This matches the convention used by Axios and other HTTP client libraries which automatically read a cookie named `XSRF-TOKEN` and send it back as `X-XSRF-Token`.

If you configure your application to also set an `XSRF-TOKEN` cookie (non-HttpOnly so JavaScript can read it), Axios will handle the token automatically without any additional configuration:

```cpp
// Optionally set an additional readable XSRF-TOKEN cookie in middleware
app.use([](const caramel::Request &req, const caramel::Application::Next &next) {
    auto resp = next();
    // Expose the token value via a readable cookie for Axios compatibility
    resp.headers["Set-Cookie:1"] =
        "XSRF-TOKEN=" + compute_token_for(req) +
        "; Path=/; SameSite=Strict";
    return resp;
});
```

```javascript
// With Axios — no extra configuration needed when XSRF-TOKEN cookie is set
axios.post('/api/users', { name: 'Alice' });
```

The header name lookup in the middleware is case-normalised; `x-xsrf-token` and `X-XSRF-Token` are both accepted.

---

## Excluding URIs from CSRF Verification

Webhooks and third-party callbacks must be excluded from CSRF verification because the initiating server cannot know your session cookie.

Wrap the CSRF middleware to pass through selected URI prefixes before it runs:

```cpp
auto csrf = caramel::http::Csrf::make(app_secret);

// Exempt webhook endpoints
auto selective_csrf = [&csrf](
    const caramel::Request &req,
    const caramel::Application::Next &next) -> caramel::Response
{
    // Paths exempt from CSRF
    static const std::vector<std::string> exempt = {
        "/webhooks/",
        "/stripe/webhook",
        "/api/mobile/",
    };

    for (const auto &prefix : exempt) {
        if (req.path.starts_with(prefix)) {
            return next();  // skip CSRF check
        }
    }

    return csrf(req, next);
};

app.use(selective_csrf);
```

Alternatively, build a utility function that accepts a list of patterns and returns a middleware callable:

```cpp
auto make_csrf_except(caramel::http::Csrf csrf_mw,
                      std::vector<std::string> exempt_prefixes) {
    return [csrf_mw = std::move(csrf_mw),
            exempt  = std::move(exempt_prefixes)]
           (const caramel::Request &req,
            const caramel::Application::Next &next) -> caramel::Response
    {
        for (const auto &p : exempt)
            if (req.path.starts_with(p)) return next();
        return csrf_mw(req, next);
    };
}

app.use(make_csrf_except(
    caramel::http::Csrf::make(secret),
    {"/webhooks/stripe", "/webhooks/github"}
));
```

---

## Response on CSRF Failure

When validation fails, the middleware returns HTTP **419** with a JSON body:

```json
{"message": "CSRF token mismatch."}
```

The status code 419 is "Page Expired" — the same convention used by Laravel. Front-end code can detect this status and prompt the user to refresh:

```javascript
axios.interceptors.response.use(
    response => response,
    error => {
        if (error.response?.status === 419) {
            alert('Your session has expired. Please refresh the page.');
        }
        return Promise.reject(error);
    }
);
```

---

## Cookie Attributes

The `_caramel_token` cookie is set with the following attributes by default:

```
_caramel_token=<nonce>; Path=/; HttpOnly; SameSite=Strict
```

| Attribute | Value | Reason |
|---|---|---|
| `Path=/` | Site-wide scope | Token must be sent for all paths |
| `HttpOnly` | Present | Prevents JavaScript access to the nonce (not the token) |
| `SameSite=Strict` | Strict | Additional CSRF defence layer |

The computed CSRF **token** (HMAC of the nonce) is what goes into forms and headers, not the nonce itself. The nonce is kept server-side in the cookie, never directly exposed.

---

## Security Notes

- The secret passed to `Csrf::make` should be the same value as your application encryption key (`APP_KEY`), or a dedicated CSRF secret. Keep it out of source control.
- Minimum recommended secret length is 16 bytes; 32 bytes (256 bits) is preferred.
- The constant-time comparison (`secure_compare`) prevents timing-based token oracle attacks.
- Cookie rotation after each state-changing request limits the window for token theft via log injection.
