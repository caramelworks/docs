# HTTP Client

Caramel includes a fluent HTTP client for making outgoing requests to external APIs. The client
is provided by the `caramel::Http` static facade in `<caramel/http_client.hpp>`. It supports
common HTTP verbs, custom headers, authentication, timeouts, retries, asynchronous requests, and
a comprehensive test-double (fake) system.

```cpp
#include <caramel/http_client.hpp>
```

## Making Basic Requests

The `Http` class provides direct static methods for each HTTP verb.

```cpp
// GET
caramel::HttpResponse res = caramel::Http::get("https://api.example.com/users");

// POST with a body
caramel::HttpResponse res = caramel::Http::post(
    "https://api.example.com/users",
    R"({"name":"Alice","email":"alice@example.com"})"
);

// PUT
caramel::HttpResponse res = caramel::Http::put(
    "https://api.example.com/users/1",
    R"({"name":"Alice Smith"})"
);

// PATCH
caramel::HttpResponse res = caramel::Http::patch(
    "https://api.example.com/users/1",
    R"({"email":"alice.smith@example.com"})"
);

// DELETE
caramel::HttpResponse res = caramel::Http::delete_("https://api.example.com/users/1");

// HEAD
caramel::HttpResponse res = caramel::Http::head("https://api.example.com/users");
```

> **C++ Note:** The DELETE method is named `delete_()` because `delete` is a reserved keyword in C++.

## Inspecting Responses

`HttpResponse` exposes the status code, body, and headers.

```cpp
caramel::HttpResponse res = caramel::Http::get("https://api.example.com/data");

// Status code
int code = res.status();  // e.g. 200

// Raw body string
const std::string &body = res.body();

// Status predicates
bool success     = res.ok();           // 200–299
bool success2    = res.successful();   // alias for ok()
bool bad         = res.failed();       // !ok()
bool client_err  = res.client_error(); // 400–499
bool server_err  = res.server_error(); // 500–599

// Headers (case-insensitive lookup)
std::string ct = res.header("Content-Type");           // "application/json"
std::string ct2 = res.header("content-type");          // same result
std::string x  = res.header("X-Rate-Limit", "none");  // default if absent
bool has       = res.has_header("X-Request-ID");
```

### Parsing JSON Responses

The HTTP client returns a raw string body. Use the Caramel JSON library to parse it:

```cpp
#include <caramel/support/json.hpp>

auto res = caramel::Http::get("https://api.example.com/users/1");
if (res.ok()) {
    auto j = caramel::json::parse(res.body());
    std::string name = j["name"].as_string();
    int id = static_cast<int>(j["id"].as_number());
}
```

## Request Options: Fluent Builder

All options are set on a `PendingRequest` builder. Static methods on `Http` create a builder and
return it for chaining.

### Custom Headers

```cpp
auto res = caramel::Http::with_headers({
    {"Accept",       "application/json"},
    {"X-Request-ID", "abc-123"},
    {"X-API-Version","2"},
}).get("https://api.example.com/data");

// Single header shorthand
auto res2 = caramel::Http::with_header("X-Client", "caramel")
    .get("https://api.example.com/data");
```

### Bearer Token Authentication

```cpp
auto res = caramel::Http::bearer_token("my-secret-token")
    .get("https://api.example.com/protected");
// Sends: Authorization: Bearer my-secret-token
```

### HTTP Basic Authentication

```cpp
auto res = caramel::Http::basic_auth("alice", "s3cret")
    .get("https://api.example.com/admin");
// Sends: Authorization: Basic YWxpY2U6czNjcmV0
```

### Content Type

```cpp
auto res = caramel::Http::with_header("Content-Type", "application/json")
    .post("https://api.example.com/items", R"({"name":"Widget"})");
```

### Accept Header

```cpp
auto res = caramel::Http::accept("application/json")
    .get("https://api.example.com/data");
```

## Request Body

Pass a `std::string` as the body for POST, PUT, and PATCH requests. The default `Content-Type`
is `application/json`.

### JSON Data

```cpp
std::string payload = R"({"email":"alice@example.com","role":"admin"})";

auto res = caramel::Http::with_header("Content-Type", "application/json")
    .post("https://api.example.com/users", payload);
```

### Form Data

For `application/x-www-form-urlencoded` or `multipart/form-data`, build the body manually or
using the `str` helpers:

```cpp
std::string form_body = "name=Alice&email=alice%40example.com&role=admin";

auto res = caramel::Http::with_header("Content-Type", "application/x-www-form-urlencoded")
    .post("https://api.example.com/register", form_body);
```

## Timeouts

Set a per-request timeout in seconds using `timeout()`. The default is 30 seconds.

```cpp
// 5-second timeout
auto res = caramel::Http::timeout(5).get("https://slow.example.com/data");

// Combine with other options
auto res2 = caramel::Http::timeout(10)
    .bearer_token("token")
    .post("https://api.example.com/items", R"({"x":1})");
```

## Retries

`retry(times, delay_seconds)` automatically resends the request on failure up to `times`
additional attempts, waiting `delay_seconds` between each attempt.

```cpp
// Retry up to 3 times with a 2-second delay
auto res = caramel::Http::retry(3, 2)
    .get("https://unstable.example.com/data");

// Combine retry with timeout
auto res2 = caramel::Http::timeout(5).retry(3, 1)
    .post("https://api.example.com/jobs", body);
```

## Error Handling

### Manual Status Check

```cpp
auto res = caramel::Http::get("https://api.example.com/items");

if (res.failed()) {
    std::cerr << "Request failed with status " << res.status() << "\n";
} else {
    process(res.body());
}
```

### throw_if_failed()

`throw_if_failed()` throws `caramel::HttpClientError` (a `std::runtime_error`) when the response
status is not in the 200–299 range. It returns a const reference to the response when successful,
allowing chaining.

```cpp
try {
    auto res = caramel::Http::get("https://api.example.com/items")
                   .throw_if_failed();
    // Only reached on 2xx status
    auto body = res.body();
} catch (const caramel::HttpClientError &ex) {
    std::cerr << "HTTP error: " << ex.what() << "\n";
}
```

## Async Requests

`get_async()` and `post_async()` return `std::future<HttpResponse>`, enabling concurrent
outgoing requests without blocking the calling thread.

```cpp
// Fire two requests in parallel
auto future_users  = caramel::Http::timeout(10).get_async("https://api.example.com/users");
auto future_orders = caramel::Http::timeout(10).get_async("https://api.example.com/orders");

// Block until both complete
caramel::HttpResponse users_res  = future_users.get();
caramel::HttpResponse orders_res = future_orders.get();

if (users_res.ok() && orders_res.ok()) {
    // process both responses
}
```

```cpp
// POST async
auto future = caramel::Http::bearer_token("token")
                  .post_async("https://api.example.com/jobs", R"({"type":"export"})");
// ... do other work ...
auto res = future.get();
```

## Building a Response Object Directly

The static `Http::response()` factory creates an `HttpResponse` from code, body, and headers.
This is primarily useful when constructing fake responses in tests.

```cpp
auto ok_response = caramel::Http::response(200, R"({"status":"ok"})");

auto created_response = caramel::Http::response(
    201,
    R"({"id":42})",
    {{"Location", "/items/42"}}
);
```

## Testing: Faking HTTP Requests

The fake system intercepts all outgoing requests while active and returns predefined responses.
No real network connections are made.

### Fake All Requests (200 OK)

Calling `Http::fake()` with no arguments makes every request return `200 OK` with an empty body:

```cpp
caramel::Http::fake();

auto res = caramel::Http::get("https://api.example.com/users");
// res.ok()   == true
// res.body() == ""
```

### Fake with a Handler

Provide a callback that inspects each `HttpRequestRecord` and returns the desired response:

```cpp
caramel::Http::fake([](const caramel::HttpRequestRecord &req) {
    if (req.url.find("/users") != std::string::npos) {
        return caramel::HttpResponse{200, R"([{"id":1,"name":"Alice"}])"};
    }
    return caramel::HttpResponse{404, R"({"error":"not found"})"};
});

auto res = caramel::Http::get("https://api.example.com/users");
// res.body() contains the user list JSON
```

The `HttpRequestRecord` carries the method, URL, body, headers, and content type:

```cpp
caramel::Http::fake([](const caramel::HttpRequestRecord &req) {
    // req.method       — "GET", "POST", etc.
    // req.url          — full URL string
    // req.body         — request body
    // req.headers      — map<string,string>
    // req.content_type — Content-Type header value
    return caramel::HttpResponse{200, "echo:" + req.url};
});
```

### Fake a Sequence

`fake_sequence()` returns responses in order, one per request. Throws `HttpClientError` if the
sequence is exhausted:

```cpp
caramel::Http::fake_sequence({
    caramel::HttpResponse{503, "Service Unavailable"},
    caramel::HttpResponse{503, "Service Unavailable"},
    caramel::HttpResponse{200, R"({"ok":true})"},
});

// First two requests → 503, third → 200
auto r1 = caramel::Http::get("https://api.example.com/data"); // 503
auto r2 = caramel::Http::get("https://api.example.com/data"); // 503
auto r3 = caramel::Http::get("https://api.example.com/data"); // 200
```

### Assertions

While the fake is active, every request is recorded. Use these assertion helpers in tests:

```cpp
caramel::Http::fake();

// Make some requests
caramel::Http::get("https://api.example.com/users");
caramel::Http::post("https://api.example.com/items", R"({"name":"X"})");

// Assert total request count
caramel::Http::assert_request_count(2);

// Assert a specific URL was requested
caramel::Http::assert_sent_to("https://api.example.com/users");

// Assert no requests were made
caramel::Http::assert_not_sent(); // throws — 2 requests were made
```

Retrieve the full list of recorded requests for more detailed assertions:

```cpp
caramel::Http::fake();
caramel::Http::post("https://api.example.com/data", R"({"x":1})");

auto records = caramel::Http::recorded_requests();
// records[0].method == "POST"
// records[0].url    == "https://api.example.com/data"
// records[0].body   == R"({"x":1})"
```

### Resetting Fake State

Call `reset_fake()` after each test to restore real HTTP behaviour and clear recorded requests:

```cpp
// RAII helper pattern
struct FakeGuard {
    ~FakeGuard() { caramel::Http::reset_fake(); }
};

void test_something() {
    FakeGuard guard;  // fake is reset when guard goes out of scope
    caramel::Http::fake();
    // ... test code ...
}
```

## Full Example: Calling a Third-Party API

```cpp
#include <caramel/http_client.hpp>
#include <caramel/support/json.hpp>
#include <iostream>
#include <stdexcept>

struct GithubUser {
    std::string login;
    std::string name;
    int         public_repos;
};

GithubUser fetch_github_user(const std::string &username) {
    auto res = caramel::Http::with_header("Accept", "application/vnd.github+json")
                   .with_header("User-Agent", "caramel-app/1.0")
                   .timeout(10)
                   .retry(2, 1)
                   .get("https://api.github.com/users/" + username)
                   .throw_if_failed();

    auto j = caramel::json::parse(res.body());
    return GithubUser{
        .login        = j["login"].as_string(),
        .name         = j["name"].as_string(),
        .public_repos = static_cast<int>(j["public_repos"].as_number()),
    };
}
```

## Full Example: Testing with Fakes

```cpp
#include <caramel/http_client.hpp>
#include <cassert>

void test_fetch_github_user() {
    caramel::Http::fake([](const caramel::HttpRequestRecord &req) {
        // Verify the URL contains the expected username
        assert(req.url.find("/users/octocat") != std::string::npos);
        return caramel::HttpResponse{
            200,
            R"({"login":"octocat","name":"The Octocat","public_repos":8})"
        };
    });

    GithubUser user = fetch_github_user("octocat");

    assert(user.login == "octocat");
    assert(user.name  == "The Octocat");
    assert(user.public_repos == 8);

    caramel::Http::assert_request_count(1);
    caramel::Http::assert_sent_to("https://api.github.com/users/octocat");

    caramel::Http::reset_fake();
}
```
