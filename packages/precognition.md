# Caramel Precognition

- [Introduction](#introduction)
- [Installation](#installation)
- [Configuration](#configuration)
  - [Supported Methods](#supported-methods)
  - [Custom Configuration](#custom-configuration)
- [The Precognition Protocol](#the-precognition-protocol)
  - [Request Headers](#request-headers)
  - [Response Headers and Status Codes](#response-headers-and-status-codes)
- [Registering the Middleware](#registering-the-middleware)
  - [Global Middleware](#global-middleware)
  - [Per-Route Middleware](#per-route-middleware)
- [Live Validation](#live-validation)
  - [How It Works](#how-it-works)
  - [Field-Level Validation Filtering](#field-level-validation-filtering)
- [Handling Precognitive Requests](#handling-precognitive-requests)
  - [Automatic Side-Effect Skipping](#automatic-side-effect-skipping)
  - [Explicitly Guarding Side Effects](#explicitly-guarding-side-effects)
- [Building Precognition Responses Manually](#building-precognition-responses-manually)
  - [Success Response](#success-response)
  - [Validation Error Response](#validation-error-response)
- [Service Provider](#service-provider)
- [Utility Helpers](#utility-helpers)
  - [is_precognitive](#is_precognitive)
  - [validate_only_fields](#validate_only_fields)
- [Testing Precognitive Requests](#testing-precognitive-requests)
- [Component Reference](#component-reference)

---

## Introduction

Caramel Precognition is a C++ port of [Laravel Precognition](https://laravel.com/docs/precognition). It enables **live validation** — clients send HTTP requests with a special `Precognition: true` header and receive validation results without triggering any side effects (database writes, emails, queued jobs, etc.).

The server responds with one of two outcomes:

- **422 Unprocessable Entity** — validation failed; the JSON body contains the field error messages.
- **204 No Content** — validation passed; the request would have succeeded.

This pattern lets front-end forms give users immediate inline feedback on individual fields as they type, without submitting the real form.

> **C++ Note:** Unlike Laravel's PHP implementation — where the Precognition middleware is a class resolved from the IoC container at request time — Caramel's `HandlePrecognitiveRequests` is a lightweight value type (struct) that you instantiate directly. No reflection or container resolution is required.

---

## Installation

Install the package using the Caramel CLI:

```bash
caramel install precognition
```

This single command:

1. Adds `caramel/precognition` to your `caramel.json` manifest.
2. Fetches the package source via CMake `FetchContent`.
3. Registers `PrecognitionServiceProvider` in `bootstrap/providers.cpp`.
4. Publishes the default config to `config/precognition.hpp`.
5. Re-configures the CMake build to link `Caramel::precognition`.

After installation, include the aggregate header to access all Precognition components:

```cpp
#include <caramel/precognition/precognition.hpp>
```

To remove the package:

```bash
caramel remove precognition
```

---

## Configuration

### Supported Methods

By default, Precognition intercepts `POST`, `PUT`, `PATCH`, and `DELETE` requests. `GET` and `HEAD` are excluded because they are semantically read-only and do not carry a request body to validate.

The published config file at `config/precognition.hpp` looks like this:

```cpp
#pragma once
// config/precognition.hpp — customize precognition settings

#include <caramel/precognition/config.hpp>

inline caramel::precognition::Config configure_precognition() {
    caramel::precognition::Config cfg;
    cfg.supported_methods = {"POST", "PUT", "PATCH", "DELETE"};
    return cfg;
}
```

### Custom Configuration

Pass a `Config` instance when constructing `HandlePrecognitiveRequests` to override the defaults. The example below limits precognitive validation to `POST` and `PUT` only:

```cpp
#include <caramel/precognition/precognition.hpp>

using namespace caramel::precognition;

Config cfg;
cfg.supported_methods = {"POST", "PUT"};

auto mw = HandlePrecognitiveRequests{cfg};
app.use(mw);
```

> **C++ Note:** `Config` is a plain aggregate struct. There is no config file parsing at runtime — values are set directly in C++. Compile-time configuration eliminates the overhead of JSON config loading on every request.

---

## The Precognition Protocol

Precognition is a header-based protocol. The client and server communicate purely through HTTP headers, so it is compatible with any HTTP client library or front-end framework.

### Request Headers

| Header | Value | Description |
|---|---|---|
| `Precognition` | `true` | Required. Marks the request as a validation probe. The server will not execute side effects. |
| `Precognition-Validate-Only` | `field1,field2,...` | Optional. Comma-separated list of field names. Only errors for those fields are returned in the 422 response. |

### Response Headers and Status Codes

| Status | Header(s) | Meaning |
|---|---|---|
| `204 No Content` | `Precognition: true`, `Precognition-Success: true`, `Vary: Precognition` | Validation passed. The real request would succeed. |
| `422 Unprocessable Entity` | `Precognition: true`, `Vary: Precognition` | Validation failed. The body contains the JSON error map. |

The `Vary: Precognition` header instructs caches not to serve a cached non-precognitive response to a precognitive request (and vice versa).

---

## Registering the Middleware

### Global Middleware

Apply `HandlePrecognitiveRequests` as global middleware to intercept precognitive probes on every eligible route:

```cpp
#include <caramel/application.hpp>
#include <caramel/precognition/precognition.hpp>

int main() {
    caramel::Application app;

    // Register globally — all POST/PUT/PATCH/DELETE routes can be probed.
    app.use(caramel::precognition::HandlePrecognitiveRequests{});

    app.post("/register", [](const caramel::Request& req) {
        auto data = req.validate({
            {"name",  {"required", "max:255"}},
            {"email", {"required", "email"}},
        });
        User::create(data);
        return caramel::Response::created(data);
    });

    app.listen(8080);
}
```

### Per-Route Middleware

Attach the middleware to individual routes when you only want certain endpoints to support live validation:

```cpp
#include <caramel/application.hpp>
#include <caramel/precognition/precognition.hpp>

using namespace caramel;
using namespace caramel::precognition;

int main() {
    Application app;

    // Precognition only on this route
    app.post("/register", [](const Request& req) {
        auto data = req.validate({
            {"name",  {"required", "max:255"}},
            {"email", {"required", "email"}},
            {"password", {"required", "min:8", "confirmed"}},
        });
        User::create(data);
        return Response::created(data);
    }).middleware(HandlePrecognitiveRequests{});

    // This route is NOT intercepted
    app.post("/contact", [](const Request& req) {
        // ...
        return Response::ok("sent");
    });

    app.listen(8080);
}
```

> **C++ Note:** In Laravel, middleware is registered as a string alias (`'precognition'`). In Caramel, middleware is a callable value type passed directly. This avoids the string-keyed registry lookup and gives you compile-time verification that the middleware type is valid.

---

## Live Validation

### How It Works

When the middleware receives a request with `Precognition: true`:

1. It calls the downstream route handler (via `next()`).
2. If the handler calls `req.validate(...)` and validation **fails**, a `ValidationException` is thrown. The middleware catches it and returns a **422** response with the error JSON — before any other handler code runs.
3. If `req.validate(...)` **passes** (no exception is thrown), the middleware discards the downstream response and returns a **204** to the client.
4. Any code in the handler that runs *after* the `validate()` call is never executed on a precognitive request, so side effects are automatically skipped.

```cpp
#include <caramel/application.hpp>
#include <caramel/precognition/precognition.hpp>

using namespace caramel;
using namespace caramel::precognition;

// Registration route that works for both real and precognitive requests.
app.post("/register", [](const Request& req) {
    // On a precognitive request, if this throws ValidationException
    // the middleware returns 422. If it passes, the middleware returns 204
    // and the rest of this handler never runs.
    auto data = req.validate({
        {"name",     {"required", "max:255"}},
        {"email",    {"required", "email", "unique:users"}},
        {"password", {"required", "min:8", "confirmed"}},
    });

    // These lines only execute on a real (non-precognitive) request.
    User::create(data);
    return Response::created({{"message", "Welcome!"}});
}).middleware(HandlePrecognitiveRequests{});
```

### Field-Level Validation Filtering

Front-end clients can send the `Precognition-Validate-Only` header to request errors for specific fields only. This is useful when validating a single field as the user finishes typing in it, without showing unrelated errors for fields they have not touched yet.

The header accepts a comma-separated list of field names:

```
Precognition: true
Precognition-Validate-Only: email
```

If the validation fails on both `name` and `email`, but only `email` is listed in `Precognition-Validate-Only`, the 422 response body will contain only the `email` errors:

```json
{
  "message": "The given data was invalid.",
  "errors": {
    "email": ["The email must be a valid email address."]
  }
}
```

This filtering is performed automatically by the middleware — no changes to route handlers are required.

> **C++ Note:** The field filter is parsed from the raw `Precognition-Validate-Only` header string using `validate_only_fields()`, which splits on commas and trims whitespace. The header value `"name, email , age"` correctly yields `{"name", "email", "age"}`.

---

## Handling Precognitive Requests

### Automatic Side-Effect Skipping

Because `req.validate(...)` throws a `ValidationException` on failure, and because the middleware replaces a successful downstream response with 204, **any code that follows a `validate()` call is never reached on a precognitive request**. In practice this means most handlers need no modification:

```cpp
#include <caramel/application.hpp>
#include <caramel/precognition/precognition.hpp>

using namespace caramel;
using namespace caramel::precognition;

app.post("/order", [](const Request& req) {
    // Validation — this is the only part that runs on a precognitive request.
    auto data = req.validate({
        {"product_id", {"required", "integer"}},
        {"quantity",   {"required", "integer", "min:1"}},
    });

    // Unreachable on a precognitive request:
    auto order = Order::create(data);
    Queue::push(ProcessOrder{order.id()});
    Notifications::send(req.user(), OrderConfirmation{order});

    return Response::created({{"order_id", order.id()}});
}).middleware(HandlePrecognitiveRequests{});
```

### Explicitly Guarding Side Effects

For handlers where side effects occur *before* the `validate()` call, or in code paths that bypass validation, use `is_precognitive()` to guard them explicitly:

```cpp
#include <caramel/application.hpp>
#include <caramel/precognition/precognition.hpp>
#include <caramel/precognition/validation_handler.hpp>

using namespace caramel;
using namespace caramel::precognition;

app.post("/contact", [](const Request& req) {
    auto data = req.validate({
        {"name",    {"required"}},
        {"email",   {"required", "email"}},
        {"message", {"required", "max:2000"}},
    });

    // Guard: only send email on a real (non-precognitive) request.
    if (!is_precognitive(req)) {
        Mailer::to("support@example.com")
              .send(ContactMessage{data["name"], data["email"], data["message"]});
    }

    return Response::ok({{"sent", true}});
}).middleware(HandlePrecognitiveRequests{});
```

Another common pattern is writing to an audit log on every real request but skipping it on probes:

```cpp
app.patch("/profile", [](const Request& req) {
    auto data = req.validate({
        {"bio",   {"max:500"}},
        {"avatar",{"nullable", "image", "max:2048"}},
    });

    if (!is_precognitive(req)) {
        AuditLog::record(req.user(), "profile.updated", data);
        req.user().update(data);
    }

    return Response::ok({{"message", "Profile updated."}});
}).middleware(HandlePrecognitiveRequests{});
```

---

## Building Precognition Responses Manually

The `ResponseBuilder` class constructs the correctly-headered precognition responses. The middleware uses it internally, but you can call it directly when building custom precognition-aware endpoints or middleware.

### Success Response

Returns `204 No Content` with `Precognition: true`, `Precognition-Success: true`, and `Vary: Precognition` headers:

```cpp
#include <caramel/precognition/response_builder.hpp>

using namespace caramel::precognition;

Response resp = ResponseBuilder::success();
// resp.status == 204
// resp.headers["Precognition"] == "true"
// resp.headers["Precognition-Success"] == "true"
// resp.headers["Vary"] == "Precognition"
```

### Validation Error Response

Returns `422 Unprocessable Entity` with a JSON body. Accepts an optional field filter to include only a subset of errors:

```cpp
#include <caramel/precognition/response_builder.hpp>
#include <caramel/validation/validator.hpp>

using namespace caramel;
using namespace caramel::precognition;

ValidationErrors errors;
errors.add("name",  "The name field is required.");
errors.add("email", "The email must be a valid email address.");

// Include all errors
Response all_errors = ResponseBuilder::validation_error(errors);

// Include only the email error
Response filtered = ResponseBuilder::validation_error(errors, {"email"});
```

The JSON body produced by `validation_error` follows the standard Caramel envelope format:

```json
{
  "message": "The given data was invalid.",
  "errors": {
    "name":  ["The name field is required."],
    "email": ["The email must be a valid email address."]
  }
}
```

> **C++ Note:** `ResponseBuilder` is a static-only class (all methods are `static`). It has no state and is not registered in the service container — call its methods directly without instantiation.

---

## Service Provider

`PrecognitionServiceProvider` is auto-registered in `bootstrap/providers.cpp` by `caramel install precognition`. It binds the default `Config` as a singleton in the service container:

```cpp
#include <caramel/precognition/service_provider.hpp>

// Auto-added by `caramel install precognition`:
// app.provider<caramel::precognition::PrecognitionServiceProvider>();
```

After registration, you can resolve the config from the container:

```cpp
auto& cfg = app.make<caramel::precognition::Config>();
```

The service provider does **not** register the middleware globally by default. Middleware registration is intentionally left to the application so you can apply it globally or per-route as needed.

> **C++ Note:** Unlike some Laravel packages that hook into the kernel's global middleware stack from inside the service provider, Caramel service providers only manage bindings. Middleware is wired at the application layer, keeping side-effect-free booting as an invariant.

---

## Utility Helpers

### is_precognitive

```cpp
#include <caramel/precognition/validation_handler.hpp>

bool caramel::precognition::is_precognitive(const caramel::Request& req);
```

Returns `true` if the request carries the `Precognition: true` header. Use this to branch on precognitive vs. real requests inside a handler:

```cpp
#include <caramel/precognition/validation_handler.hpp>

using namespace caramel::precognition;

app.post("/newsletter", [](const caramel::Request& req) {
    auto data = req.validate({{"email", {"required", "email"}}});

    if (!is_precognitive(req)) {
        Newsletter::subscribe(data["email"]);
    }

    return caramel::Response::ok({{"subscribed", true}});
}).middleware(HandlePrecognitiveRequests{});
```

### validate_only_fields

```cpp
#include <caramel/precognition/validation_handler.hpp>

std::vector<std::string>
caramel::precognition::validate_only_fields(const caramel::Request& req);
```

Parses the `Precognition-Validate-Only` request header into a `std::vector<std::string>`. Returns an empty vector if the header is absent. Whitespace around field names is trimmed automatically.

```cpp
#include <caramel/precognition/validation_handler.hpp>

using namespace caramel::precognition;

// Request header: "Precognition-Validate-Only: name, email , age"
auto fields = validate_only_fields(req);
// fields == {"name", "email", "age"}

// Request with no Precognition-Validate-Only header:
auto empty = validate_only_fields(req_without_header);
// empty.empty() == true
```

The middleware calls `validate_only_fields` internally and passes the result to `ResponseBuilder::validation_error`. You only need this function when writing custom middleware or response logic.

---

## Testing Precognitive Requests

Simulate precognitive requests in tests by setting the `Precognition: true` header on the request object. The test helper below shows the full pattern:

```cpp
#include <caramel/precognition/precognition.hpp>

using namespace caramel;
using namespace caramel::precognition;

// Build a precognitive POST request
Request req;
req.method  = "POST";
req.path    = "/register";
req.body    = "name=&email=not-an-email";
req.headers["content-type"]  = "application/x-www-form-urlencoded";
req.headers["precognition"]  = "true";

HandlePrecognitiveRequests mw;

// Handler that validates input
auto handler = []() -> Response {
    // simulate req.validate() throwing for bad input
    ValidationErrors errs;
    errs.add("name",  "The name field is required.");
    errs.add("email", "The email must be a valid email address.");
    throw ValidationException(std::move(errs));
};

Response resp = mw(req, handler);
assert(resp.status == 422);
assert(resp.headers.at("Precognition") == "true");
assert(resp.body.find("\"errors\"") != std::string::npos);
```

Testing the field filter:

```cpp
// Only request errors for the "email" field
Request req;
req.method  = "POST";
req.path    = "/register";
req.headers["precognition"]               = "true";
req.headers["precognition-validate-only"] = "email";

HandlePrecognitiveRequests mw;

Response resp = mw(req, []() -> Response {
    ValidationErrors errs;
    errs.add("name",  "The name field is required.");
    errs.add("email", "The email must be a valid email address.");
    throw ValidationException(std::move(errs));
});

assert(resp.status == 422);
// "name" error was filtered out
assert(resp.body.find("\"name\"")  == std::string::npos);
assert(resp.body.find("\"email\"") != std::string::npos);
```

Testing a successful probe:

```cpp
Request req;
req.method  = "POST";
req.path    = "/register";
req.headers["precognition"] = "true";

HandlePrecognitiveRequests mw;

Response resp = mw(req, []() -> Response {
    return Response::created({{"id", 1}});  // validation passed
});

assert(resp.status == 204);
assert(resp.headers.at("Precognition-Success") == "true");
```

> **C++ Note:** Because `HandlePrecognitiveRequests` is a plain callable struct, you can test it without spinning up a full application. Pass a `Request` and a lambda as `Application::Next` directly in a unit test binary, with no test-specific framework required.

---

## Component Reference

| Header | Type | Purpose |
|---|---|---|
| `caramel/precognition/precognition.hpp` | Aggregate include | Pulls in all Precognition headers with a single `#include`. |
| `caramel/precognition/middleware.hpp` | `HandlePrecognitiveRequests` | Middleware that intercepts `Precognition: true` requests and returns 422 or 204. |
| `caramel/precognition/validation_handler.hpp` | Free functions | `is_precognitive(req)` and `validate_only_fields(req)`. |
| `caramel/precognition/response_builder.hpp` | `ResponseBuilder` | Static factory for `success()` and `validation_error()` responses. |
| `caramel/precognition/config.hpp` | `Config` | Configuration struct; controls `supported_methods` and header name constants. |
| `caramel/precognition/service_provider.hpp` | `PrecognitionServiceProvider` | Binds `Config` singleton; auto-registered by `caramel install`. |

### Header Name Constants

Defined as `static constexpr const char*` on `Config`:

| Constant | Value |
|---|---|
| `Config::PRECOGNITION_HEADER` | `"Precognition"` |
| `Config::VALIDATE_ONLY_HEADER` | `"Precognition-Validate-Only"` |
| `Config::PRECOGNITION_SUCCESS_HEADER` | `"Precognition-Success"` |

Use these constants instead of bare string literals when building custom middleware or test assertions to guard against typos:

```cpp
#include <caramel/precognition/config.hpp>

using caramel::precognition::Config;

// In a test or custom middleware:
assert(resp.headers.at(Config::PRECOGNITION_HEADER) == "true");
assert(resp.headers.at(Config::PRECOGNITION_SUCCESS_HEADER) == "true");
```
