# Rate Limiting

Caramel provides HTTP-level rate limiting via the `caramel::http::Throttle` middleware, and a general-purpose `RateLimiter` class for use inside application logic (jobs, controllers, etc.).

## HTTP Throttle Middleware

`caramel::http::Throttle` implements a sliding-window counter keyed by the client's IP address (or a custom key). Exceeded requests receive HTTP 429 with standard rate-limit headers.

### Basic Usage

```cpp
#include <caramel/http/throttle.hpp>
using namespace caramel;
using namespace caramel::http;

// 60 requests per minute, keyed by remote IP (default key function)
auto throttle = Throttle::per_minute(60);

// Register as global middleware
app.use(throttle);

// Or attach to a specific route group
app.group("/api", [](Application &api) {
    api.use(Throttle::per_minute(100));
    api.get("/users", UsersController::index);
});
```

### Convenience Factories

```cpp
// N requests per minute (window = 60 seconds)
Throttle::per_minute(60);

// N requests per second (window = 1 second)
Throttle::per_second(10);

// N requests per hour (window = 3600 seconds)
Throttle::per_hour(1000);
```

### Custom Window

```cpp
using namespace std::chrono_literals;

// 500 requests in a 15-minute sliding window
auto throttle = Throttle::make(500, 15min);

// 5 requests in a 10-second burst window
auto burst = Throttle::make(5, 10s);
```

### Custom Key Function

By default the key is extracted from `X-Forwarded-For` (first IP) or `request.remote_addr`. Provide a custom `KeyFn` to key by user, API token, or any request attribute.

```cpp
// Key by authenticated user ID (falls back to IP if header is missing)
auto throttle = Throttle::make(
    200,                        // max hits
    std::chrono::minutes(1),    // window
    [](const Request &req) -> std::string {
        auto user_id = req.header("X-User-Id");
        return user_id.empty() ? req.remote_addr : user_id;
    }
);

app.use(throttle);
```

### Response Headers

When a request is allowed, the middleware adds:

```
X-RateLimit-Limit:     60
X-RateLimit-Remaining: 54
```

When the limit is exceeded (HTTP 429):

```json
{"message": "Too Many Requests", "retry_after": 23}
```

```
X-RateLimit-Limit:     60
X-RateLimit-Remaining: 0
Retry-After:           23
```

### Route-level Throttle (throttle shorthand)

Attach throttle directly to a route definition:

```cpp
// In route registration (use middleware inline)
app.group("/api/v1", [](Application &api) {
    api.use(Throttle::per_minute(60));

    api.post("/login", [](const Request &req) {
        // Handle login
        return Response::json(R"({"token":"..."})");
    });
});

// Different limits for different route groups
app.group("/public", [](Application &pub) {
    pub.use(Throttle::per_minute(300));
    pub.get("/feed", FeedController::index);
});

app.group("/admin", [](Application &admin) {
    admin.use(Throttle::per_hour(5000));
    admin.get("/stats", AdminController::stats);
});
```

### Middleware Operator

`Throttle` is a callable middleware: `Response operator()(const Request &, const Application::Next &)`:

```cpp
// Use directly as a middleware callable
auto throttle = Throttle::per_minute(10);

// In a middleware chain: calls next() if allowed, returns 429 if not
Response handle(const Request &req, const Application::Next &next) {
    return throttle(req, next);
}
```

## Application-level RateLimiter

`caramel::RateLimiter` from `caramel/queue/job_control.hpp` provides sliding-window rate limiting for use in application logic, job dispatchers, or anywhere outside the HTTP layer.

```cpp
#include <caramel/queue/job_control.hpp>
using namespace caramel;

// 100 hits per minute per key
RateLimiter limiter(RateLimiter::Limit::per_minute(100));

// Attempt to consume one slot for key "user-42"
bool allowed = limiter.attempt("user-42");

if (allowed) {
    // proceed with the action
} else {
    // limit exceeded
}

// Check remaining capacity without consuming a slot
int64_t remaining = limiter.remaining("user-42");

// Reset all keys
limiter.clear();
```

### Limit Factories

```cpp
RateLimiter::Limit::per_second(10);    // 10 hits per second
RateLimiter::Limit::per_minute(60);   // 60 hits per minute
RateLimiter::Limit::per_hour(1000);   // 1000 hits per hour

// Custom duration
RateLimiter limiter({500, std::chrono::minutes(15)});
```

### Named Rate Limiters (Custom Limiters Pattern)

Encapsulate named limiters in a service or provider:

```cpp
#include <caramel/queue/job_control.hpp>
#include <unordered_map>
#include <memory>

class RateLimiterRegistry {
public:
    // Define a named limiter
    void for_name(const std::string &name, RateLimiter::Limit limit) {
        limiters_.emplace(name, std::make_unique<RateLimiter>(limit));
    }

    // Look up a named limiter
    RateLimiter &get(const std::string &name) {
        return *limiters_.at(name);
    }

private:
    std::unordered_map<std::string, std::unique_ptr<RateLimiter>> limiters_;
};

// In bootstrap
RateLimiterRegistry registry;
registry.for_name("api",         RateLimiter::Limit::per_minute(60));
registry.for_name("login",       RateLimiter::Limit::per_minute(5));
registry.for_name("sms",         RateLimiter::Limit::per_hour(10));
registry.for_name("file-upload", RateLimiter::Limit::per_minute(20));
```

### Dynamic Rate Limits Based on User

Implement user-aware limits by using the user ID (or tier) as part of the key, or by selecting a different limit dynamically:

```cpp
// Key by user to give each user their own independent quota
bool can_proceed = limiter.attempt("api-" + user.id);

// Different quotas for different user tiers (use separate limiters)
RateLimiter free_limiter({60,  std::chrono::hours(1)});
RateLimiter pro_limiter( {600, std::chrono::hours(1)});

auto &chosen = user.is_pro ? pro_limiter : free_limiter;
bool allowed = chosen.attempt("user-" + user.id);

int64_t remaining = chosen.remaining("user-" + user.id);
```

### Combined HTTP + Application Limiting

You can stack both layers: the HTTP middleware throttles incoming requests globally, while the application-level `RateLimiter` enforces per-action business rules.

```cpp
// HTTP layer: 200 req/min per IP
app.use(Throttle::per_minute(200));

// Application layer (inside a controller action): 10 SMS per hour per user
app.post("/send-sms", [&sms_limiter](const Request &req) {
    std::string user_id = req.input("user_id");
    if (!sms_limiter.attempt("sms-" + user_id)) {
        return Response::json(
            R"({"error":"SMS rate limit exceeded"})", 429);
    }
    // send SMS
    return Response::json(R"({"status":"sent"})");
});
```

## Throttle Internals

The `Throttle` middleware maintains a shared `State` struct containing a per-key `deque<time_point>`. On each request:

1. Timestamps older than the window are pruned from the front of the deque.
2. If `deque.size() >= max_hits`, the request is denied (HTTP 429). `Retry-After` is computed as `oldest_hit + window - now`.
3. Otherwise, the current timestamp is appended and the request proceeds.

The `State` is shared between copies of `Throttle` (via `shared_ptr`), so attaching the same throttle instance to multiple routes shares the counter.

```cpp
// Both routes share the same counter
auto shared_throttle = Throttle::per_minute(100);
app.use(shared_throttle);  // global

// Or per-route copies share independently if constructed separately
auto t1 = Throttle::per_minute(50);   // independent counter
auto t2 = Throttle::per_minute(200);  // independent counter
```
