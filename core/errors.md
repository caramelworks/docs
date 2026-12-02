# Error Handling

Caramel handles errors through C++ exceptions. The framework provides a small set of
primitives for aborting request processing with specific HTTP status codes, as well as
integration points for custom error responses and logging.

---

## `HttpException`

`HttpException` is the base class for all HTTP-level errors. Throw it (or use the
helper functions below) to terminate a request and return a specific HTTP status code
to the client.

```cpp
#include <caramel/http.hpp>

using namespace caramel;

// Throw directly
throw HttpException(404, "The article you requested does not exist.");

// Access the status code
try {
    // ...
} catch (const HttpException &e) {
    int code    = e.status();       // e.g. 404
    const char *msg = e.what();    // "The article you requested does not exist."
}
```

The constructor accepts an integer status code and an optional message string. When no
message is provided, a default message is derived from the status code:

| Code | Default message |
|---|---|
| 400 | Bad Request |
| 401 | Unauthorized |
| 403 | Forbidden |
| 404 | Not Found |
| 405 | Method Not Allowed |
| 408 | Request Timeout |
| 409 | Conflict |
| 410 | Gone |
| 422 | Unprocessable Entity |
| 429 | Too Many Requests |
| 500 | Internal Server Error |
| 503 | Service Unavailable |

> **C++ Note:** `HttpException` inherits from `std::runtime_error`, so `e.what()`
> returns the message string. The framework router catches `HttpException` and uses
> `e.status()` to set the HTTP response status code.

---

## `abort()`

The `abort()` free function throws an `HttpException`. It is marked `[[noreturn]]`,
so the compiler understands that code after it is unreachable.

```cpp
#include <caramel/http.hpp>

using namespace caramel;

// Abort with a status code and default message
caramel::abort(404);

// Abort with a custom message
caramel::abort(403, "You do not have permission to access this resource.");

// 500 for unexpected situations
caramel::abort(500, "Something went wrong on our end.");
```

> **C++ Note:** Because `abort` is a common name, always qualify it as `caramel::abort`
> to avoid ambiguity with `::abort()` from `<cstdlib>`. The `[[noreturn]]` attribute
> allows the compiler to omit "control reaches end of non-void function" warnings.

### Common Status Code Shortcuts

```cpp
app.get("/admin", [](Request req) -> Response {
    if (!is_admin(req)) {
        caramel::abort(403); // Forbidden
    }
    // ...
    return Response::text("Admin panel");
});

app.get("/articles/:id", [&db](Request req) -> Response {
    auto id      = std::stoi(req.param("id"));
    auto article = db.find_article(id);
    if (!article) {
        caramel::abort(404); // Not Found
    }
    return Response::json(article->to_json());
});
```

---

## `abort_if()`

Throw an `HttpException` only when a condition is true. This is a convenience wrapper
that keeps error handling inline without an explicit `if` block.

```cpp
using namespace caramel;

// Abort if the user is not authenticated
abort_if(!user.authenticated(), 401, "Please log in to continue.");

// Abort if the resource belongs to another user
abort_if(post.user_id != current_user.id, 403);

// Abort if the requested page does not exist
abort_if(page_number > total_pages, 404, "Page out of range.");
```

---

## `abort_unless()`

Throw an `HttpException` unless a condition is true. This reads more naturally when the
"success" condition is what you have in hand.

```cpp
using namespace caramel;

// Proceed only when the user is verified
abort_unless(user.email_verified, 403, "Please verify your email first.");

// Proceed only when the feature flag is enabled
abort_unless(features.enabled("new_ui"), 404);

// Proceed only for POST requests
abort_unless(req.method == "POST", 405, "Method Not Allowed");
```

---

## 404 Not Found

```cpp
app.get("/products/:id", [&db](Request req) -> Response {
    int64_t id = std::stoll(req.param("id"));
    auto product = db.find<Product>(id);

    // Using abort_unless for clean conditional abort
    abort_unless(product.has_value(), 404, "Product not found.");

    return Response::json(product->to_json());
});
```

---

## 403 Forbidden

```cpp
app.delete_("/posts/:id", [&](Request req) -> Response {
    auto post = db.find<Post>(std::stoll(req.param("id")));
    abort_unless(post.has_value(), 404);

    // Only the post author may delete
    abort_if(post->user_id != current_user_id(req), 403,
             "You are not allowed to delete this post.");

    post->delete_();
    return Response::no_content();
});
```

---

## 500 Internal Server Error

For unrecoverable server-side conditions, throw a 500. The framework will catch it and
return an error response without leaking internal details to the client.

```cpp
app.get("/export", [&](Request req) -> Response {
    auto result = generate_report();
    if (!result.ok()) {
        caramel::abort(500, "Report generation failed.");
    }
    return Response::text(result.content);
});
```

---

## Validation Exceptions

When `req.validate()` or `Validator::validated()` fails, a `ValidationException` is
thrown. It carries the full set of field-level error messages.

```cpp
#include <caramel/validation/validator.hpp>

using namespace caramel;

try {
    auto data = req.validate({
        {"email",    {"required", "email"}},
        {"password", {"required", "min:8"}},
    });
} catch (const ValidationException &e) {
    const ValidationErrors &errors = e.errors();

    // Check a specific field
    if (errors.has("email")) {
        std::string first_error = errors.first("email");
    }

    // Iterate all failures
    for (const auto &[field, messages] : errors.all()) {
        for (const auto &msg : messages) {
            std::cerr << field << ": " << msg << "\n";
        }
    }

    // Return a 422 with error details (e.g. JSON)
    std::string json = build_error_json(errors);
    return Response::json(json, 422);
}
```

> **C++ Note:** `ValidationException` inherits from `std::runtime_error`. Its
> `errors()` method returns a `const ValidationErrors &`. The `ValidationErrors` type
> is defined in `<caramel/validation/validator.hpp>` and is not tied to any HTTP
> request object.

### Authorization Exceptions

`FormRequest::validate()` throws `AuthorizationException` when `authorize()` returns
`false`. Catch it separately to return a 403:

```cpp
#include <caramel/validation/form_request.hpp>

try {
    auto data = form.validate();
} catch (const AuthorizationException &e) {
    return Response::text(e.what(), 403);
} catch (const ValidationException &e) {
    return Response::json(build_error_json(e.errors()), 422);
}
```

---

## Custom Error Pages

Caramel does not prescribe a template for error pages. Handle `HttpException` in your
route dispatcher or a top-level middleware to render custom HTML:

```cpp
// Global error wrapper middleware
Response error_handler(const Request &req, Application::Next next) {
    try {
        return next();

    } catch (const ValidationException &e) {
        if (req.wants_json()) {
            return Response::json(validation_errors_to_json(e.errors()), 422);
        }
        // Redirect back with errors flashed to session
        // (session management handled elsewhere)
        return Response::redirect("/back");

    } catch (const HttpException &e) {
        int code = e.status();
        if (req.wants_json()) {
            std::string body = R"({"error":")" + std::string(e.what()) + R"("})";
            return Response::json(body, code);
        }
        // Render a custom HTML error page
        std::string page = render_error_page(code, e.what());
        return Response{page, code, "text/html; charset=utf-8", {}};

    } catch (const std::exception &e) {
        // Unexpected exceptions become 500
        log_exception(e);
        if (req.wants_json()) {
            return Response::json(R"({"error":"Internal Server Error"})", 500);
        }
        return Response{render_error_page(500, "Internal Server Error"),
                        500, "text/html; charset=utf-8", {}};
    }
}
```

---

## Error Reporting and Logging

Log exceptions to a named channel before returning the error response:

```cpp
#include <caramel/log/logger.hpp>

using namespace caramel::log;

// In your error handler:
} catch (const std::exception &e) {
    Log::channel("errors").error(
        std::string("Unhandled exception: ") + e.what()
    );
    return Response::json(R"({"error":"Internal Server Error"})", 500);
}
```

For structured context (request ID, user ID, remote address):

```cpp
} catch (const std::exception &e) {
    Log::with_context({
        {"path",        req.path},
        {"method",      req.method},
        {"remote_addr", req.remote_addr},
    }).error(std::string("Unhandled exception: ") + e.what());

    return Response{render_error_page(500, ""), 500, "text/html; charset=utf-8", {}};
}
```

---

## Global Exception Handler

Wrap the entire request dispatch loop in a `try`/`catch` to ensure no exception
escapes to the HTTP worker level unhandled:

```cpp
// In your worker or Application::dispatch override:
Response dispatch(const Request &req) {
    try {
        return router_.dispatch(req);

    } catch (const ValidationException &e) {
        return Response::json(validation_errors_to_json(e.errors()), 422);

    } catch (const HttpException &e) {
        return Response{std::string(e.what()), e.status(),
                        "text/plain; charset=utf-8", {}};

    } catch (const std::exception &e) {
        Log::emergency(std::string("Fatal: ") + e.what());
        return Response::json(R"({"error":"Internal Server Error"})", 500);

    } catch (...) {
        Log::emergency("Unknown exception type caught in dispatch");
        return Response::json(R"({"error":"Internal Server Error"})", 500);
    }
}
```

> **C++ Note:** Always catch `const std::exception &` before the catch-all `(...)`.
> The `HttpException` catch must come before `std::exception` because it is a subclass;
> the order of catch clauses matters.

---

## Throwing HttpException from Helper Functions

You can throw `HttpException` from any depth of the call stack — model finders, service
classes, middleware — and the global error handler will catch it:

```cpp
// In a repository or service class:
Post find_post_or_fail(db::Connection &conn, int64_t id) {
    auto row = conn.query("SELECT * FROM posts WHERE id = ?", {id}).first();
    if (!row) {
        throw caramel::HttpException(404, "Post not found.");
    }
    return Post::from_row(*row);
}

// In a controller:
app.get("/posts/:id", [&](Request req) -> Response {
    int64_t id   = std::stoll(req.param("id"));
    Post    post = find_post_or_fail(db, id); // throws 404 if absent
    return Response::json(post.to_json());
});
```

---

## Summary

| Mechanism | When to use |
|---|---|
| `caramel::abort(code)` | Abort with a standard HTTP status code |
| `caramel::abort_if(cond, code)` | Conditional abort — cleaner than `if (cond) abort(...)` |
| `caramel::abort_unless(cond, code)` | Inverse conditional abort |
| `throw HttpException(code, msg)` | When you need to construct the exception explicitly |
| `ValidationException` | Thrown automatically by `req.validate()` and `Validator::validated()` |
| `AuthorizationException` | Thrown by `FormRequest::validate()` when `authorize()` returns false |
| Global catch block | Catch all exceptions, log them, and return appropriate responses |
