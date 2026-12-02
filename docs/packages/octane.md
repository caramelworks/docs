# Caramel Octane

- [Introduction](#introduction)
- [Installation](#installation)
- [Configuration](#configuration)
- [Starting the Server](#starting-the-server)
- [The Persistent Worker](#the-persistent-worker)
  - [Worker Lifecycle](#worker-lifecycle)
  - [Worker State Machine](#worker-state-machine)
  - [Custom Warm-up Logic](#custom-warm-up-logic)
  - [Max Requests and Worker Recycling](#max-requests-and-worker-recycling)
  - [Handler Statistics](#handler-statistics)
- [Task Workers](#task-workers)
  - [Dispatching Tasks](#dispatching-tasks)
  - [Delayed Dispatch](#delayed-dispatch)
  - [Futures from Tasks](#futures-from-tasks)
  - [Task Worker Shutdown](#task-worker-shutdown)
- [Tick Management](#tick-management)
  - [Registering Ticks](#registering-ticks)
  - [Removing Ticks](#removing-ticks)
  - [Tick Lifecycle](#tick-lifecycle)
- [The Octane Cache Table](#the-octane-cache-table)
  - [Storing and Retrieving Values](#storing-and-retrieving-values)
  - [TTL Expiration](#ttl-expiration)
  - [Atomic Counters](#atomic-counters)
  - [Conditional Storage](#conditional-storage)
  - [The Remember Pattern](#the-remember-pattern)
  - [Maintenance Operations](#maintenance-operations)
  - [Thread Safety](#thread-safety)
- [Request Handling](#request-handling)
  - [RawRequest and RawResponse](#rawrequest-and-rawresponse)
  - [Wire Serialization](#wire-serialization)
  - [The Tracing Request Handler](#the-tracing-request-handler)
- [The Service Provider](#the-service-provider)
- [Concurrent Tasks](#concurrent-tasks)
- [Shared Memory and Singleton State](#shared-memory-and-singleton-state)
- [API Reference](#api-reference)

---

## Introduction

Caramel Octane is a high-performance persistent worker package that keeps your application bootstrapped in memory across requests. In a standard Caramel application the framework is initialized fresh for every request; with Octane the application boots once and the same in-memory state — parsed configuration, registered services, warmed caches — is reused for every subsequent request.

The result is dramatically lower per-request latency because the most expensive operations (parsing config, constructing service containers, warming caches) happen only once at boot time.

Octane provides four building blocks:

- **OctaneWorker** — the persistent process that owns the application lifecycle.
- **TaskWorker** — a thread pool for concurrent background tasks dispatched during request handling.
- **TickManager** — a background scheduler that fires named callbacks at a specified interval.
- **CacheTable** — an in-process key-value store that persists its contents across requests within the same worker process.

> **C++ Note:** Laravel Octane delegates to external servers (Swoole, RoadRunner, FrankenPHP) for the actual socket I/O. Caramel Octane models the same lifecycle and dispatch path using portable C++23 and POSIX threading. You layer `OctaneWorker` behind your own I/O loop (or the built-in `caramel serve` accept loop) and call `worker.handle(req)` once per connection.

---

## Installation

Install the Octane package with the Caramel CLI:

```bash
caramel install octane
```

The installer:

1. Fetches the `caramelworks/octane` package via CMake `FetchContent`.
2. Publishes the default configuration to `config/octane.hpp` in your project.
3. Registers `caramel::octane::OctaneServiceProvider` in `bootstrap/providers.cpp`.
4. Adds an `octane:start` Artisan command.

After installation, rebuild your application:

```bash
cmake --build build -j$(nproc)
```

---

## Configuration

The installer publishes a configuration header to `config/octane.hpp`. Edit it to tune the worker pool for your workload:

```cpp
// config/octane.hpp
#include <caramel/octane/config.hpp>

inline caramel::octane::OctaneConfig octane_config() {
    caramel::octane::OctaneConfig cfg;

    // Number of persistent worker threads
    cfg.workers        = 4;

    // Max concurrent requests per worker slot
    cfg.max_concurrent = 256;

    // Recycle a worker after this many requests (0 = never)
    cfg.max_requests   = 500;

    // Listen address and port
    cfg.host           = "0.0.0.0";
    cfg.port           = 8000;

    // Background task worker threads
    cfg.task_workers   = 2;

    // Call on_warm() when the worker boots (default: true)
    cfg.warm_on_boot   = true;

    // Flush per-request state after each request (default: true)
    cfg.flush_state    = true;

    return cfg;
}
```

All fields have sensible defaults. The defaults are:

| Field | Default | Description |
|---|---|---|
| `workers` | `4` | Persistent worker threads |
| `max_concurrent` | `256` | Max concurrent requests per worker |
| `max_requests` | `0` | Requests before worker recycles (0 = unlimited) |
| `host` | `"0.0.0.0"` | Listen address |
| `port` | `8000` | Listen port |
| `task_workers` | `2` | Background task pool threads |
| `warm_on_boot` | `true` | Call `on_warm()` during boot |
| `flush_state` | `true` | Flush per-request state after each request |

> **C++ Note:** In Laravel Octane the configuration is a PHP array in `config/octane.php`. In Caramel the configuration is a plain C++ struct (`OctaneConfig`) defined in a header. This means invalid configuration values are caught at compile time rather than at runtime.

---

## Starting the Server

After installation you can start the Octane server with the registered Artisan command:

```bash
caramel octane:start
```

Or, in code, call `start()` on the service provider directly:

```cpp
#include <caramel/octane/octane.hpp>

caramel::octane::OctaneServiceProvider sp;
sp.register_services();
sp.boot();
sp.start();   // calls worker.boot() internally

// ... accept loop ...

sp.stop();    // graceful shutdown
```

---

## The Persistent Worker

`OctaneWorker` is the central object in Caramel Octane. It owns the application handler, the task thread pool, the tick scheduler, and the in-process cache table.

### Worker Lifecycle

```cpp
#include <caramel/octane/octane.hpp>

using namespace caramel::octane;

// 1. Create the worker with a custom config
OctaneConfig cfg;
cfg.workers      = 8;
cfg.max_requests = 1000;
cfg.task_workers = 4;
OctaneWorker worker(cfg);

// 2. Register the application request handler (must be done before boot)
worker.set_handler([](const RawRequest& req) -> RawResponse {
    RawResponse resp;
    resp.status_code = 200;
    resp.body        = "Hello from Octane, path=" + req.path;
    resp.set_header("Content-Type", "text/plain");
    return resp;
});

// 3. Boot: starts the tick scheduler and transitions to Running state
worker.boot();

// 4. Handle requests (your accept loop calls this once per connection)
RawRequest req;
req.method = "GET";
req.path   = "/hello";
req.headers["Host"] = "localhost";

RawResponse resp = worker.handle(req);

// 5. Graceful shutdown: drains the task queue, stops tick scheduler
worker.shutdown();
```

> **C++ Note:** Unlike Laravel Octane where `boot()` is implicit when you run `artisan octane:start`, in Caramel you explicitly call `worker.boot()`. This makes the lifecycle testable — you can construct a worker, register handlers, dispatch tasks, and inspect state without spawning a socket server.

### Worker State Machine

The worker moves through four states in order:

```
Idle  ──boot()──▶  Running  ──shutdown()──▶  Draining  ──▶  Stopped
```

Calling `handle()` on a stopped worker returns a `503 Service Unavailable` response instead of throwing. Calling `boot()` a second time throws `std::runtime_error`.

```cpp
using namespace caramel::octane;

OctaneWorker worker;
// state() == WorkerState::Idle

worker.boot();
// state() == WorkerState::Running

worker.shutdown();
// state() == WorkerState::Stopped

// Safe: returns 503, does not crash
RawRequest req;
req.method = "GET"; req.path = "/";
auto resp = worker.handle(req);
// resp.status_code == 503
```

You can inspect the state and counters at any time:

```cpp
WorkerState  s       = worker.state();             // Idle | Running | Draining | Stopped
std::uint64_t reqs   = worker.requests_handled();  // requests handled since boot
std::uint64_t boots  = worker.boots();             // number of times boot() was called
```

### Custom Warm-up Logic

Override `on_warm()` to pre-populate caches, pre-compile templates, or establish connection pools before the worker begins accepting requests:

```cpp
#include <caramel/octane/octane.hpp>

using namespace caramel::octane;

class MyWorker : public OctaneWorker {
protected:
    void on_warm() override {
        // Pre-populate the cache table with application settings
        auto& tbl = table();
        tbl.set("app.name",    "My Application");
        tbl.set("app.version", "1.0.0");

        // Pre-heat any in-memory data structures here
    }

    void on_flush() override {
        // Called after every request when flush_state == true
        // Reset any per-request singletons or mutable shared state
    }
};

MyWorker worker;
worker.boot();  // on_warm() is called here if warm_on_boot == true
```

### Max Requests and Worker Recycling

Set `max_requests` to automatically recycle a worker after it has served a fixed number of requests. This prevents memory growth from long-running C++ code that accumulates state over time:

```cpp
using namespace caramel::octane;

OctaneConfig cfg;
cfg.max_requests = 500;   // recycle after 500 requests
cfg.task_workers = 2;
OctaneWorker worker(cfg);
```

When the counter reaches `max_requests`, the protected virtual `on_max_requests_reached()` is called. The default implementation resets the counter so the worker keeps running. Override it in a subclass to trigger a graceful process restart instead:

```cpp
class ManagedWorker : public OctaneWorker {
protected:
    void on_max_requests_reached() override {
        // Signal your process supervisor to restart this worker
        // e.g. write a sentinel file or send SIGUSR1 to the parent
    }
};
```

> **C++ Note:** In Laravel Octane the server process (Swoole or RoadRunner) handles worker recycling by fork/exec. In Caramel you manage the restart mechanism yourself since the framework is a library, not a daemon. A common pattern is to have the worker call `shutdown()` from `on_max_requests_reached()` and then have the main accept loop restart it.

### Handler Statistics

The worker wraps your handler in a `TracingRequestHandler` that records timing and error counts automatically:

```cpp
using namespace caramel::octane;

OctaneWorker worker;
worker.set_handler([](const RawRequest&) -> RawResponse {
    RawResponse r; r.status_code = 200; r.body = "ok"; return r;
});
worker.boot();

// Handle some requests...
for (int i = 0; i < 100; ++i) {
    RawRequest req; req.method = "GET"; req.path = "/";
    worker.handle(req);
}

const auto* stats = worker.handler_stats();
// stats->stats().requests_handled == 100
// stats->stats().requests_failed  == 0
// stats->stats().avg_duration_ms() returns average latency in milliseconds
```

---

## Task Workers

The task worker is a thread pool dedicated to background work dispatched during request handling. Use it to offload work that does not need to complete before the response is sent — sending emails, flushing analytics events, writing audit logs.

### Dispatching Tasks

```cpp
#include <caramel/octane/octane.hpp>

using namespace caramel::octane;
using namespace std::chrono_literals;

OctaneWorker worker;
worker.boot();

// Fire and forget — task runs on a background thread immediately
worker.tasks().dispatch([] {
    // Send a welcome email, write to an analytics sink, etc.
    send_welcome_email("user@example.com");
});

// Inspect the queue depth
std::size_t pending = worker.tasks().pending();
std::size_t threads = worker.tasks().thread_count();
```

You can also create a `TaskWorker` independently if you do not need the full `OctaneWorker`:

```cpp
#include <caramel/octane/task_worker.hpp>

caramel::octane::TaskWorker pool(4);   // 4 background threads

pool.dispatch([] { flush_cache(); });
pool.dispatch([] { write_audit_log(); });
pool.dispatch([] { send_notification(); });

pool.shutdown();   // waits for all queued tasks to finish
```

### Delayed Dispatch

Dispatch a task after a delay without blocking the calling thread:

```cpp
using namespace caramel::octane;
using namespace std::chrono_literals;

TaskWorker pool(2);

// Run after 5 seconds
pool.dispatch_after(5s, [] {
    expire_session("session-id-abc");
});

// Run after 500 milliseconds
pool.dispatch_after(500ms, [] {
    retry_failed_webhook("https://hooks.example.com/endpoint");
});
```

Tasks are ordered by their scheduled run time. If a new task with an earlier deadline is enqueued while a thread is sleeping, the thread wakes up immediately to pick it up.

> **C++ Note:** Laravel Octane's `Octane::concurrently()` runs tasks and collects results. Caramel separates fire-and-forget dispatch (`dispatch`) from result-bearing dispatch (`dispatch_future`). Use `dispatch_future` when you need to wait for and inspect the return value.

### Futures from Tasks

`dispatch_future()` returns a `std::future<R>` that you can block on when you need the result of a concurrent operation:

```cpp
using namespace caramel::octane;

TaskWorker pool(4);

// Returns std::future<int>
auto price_fut = pool.dispatch_future([] {
    return fetch_current_price("BTC-USD");
});

// Returns std::future<std::string>
auto geo_fut = pool.dispatch_future([] {
    return geoip_lookup("198.51.100.1");
});

// Block on both results
int         price    = price_fut.get();
std::string country  = geo_fut.get();
```

Exceptions thrown inside a dispatched future are propagated through the `std::future` and rethrown at `.get()`:

```cpp
auto fut = pool.dispatch_future([]() -> int {
    throw std::runtime_error("upstream error");
    return 0;
});

try {
    int v = fut.get();
} catch (const std::runtime_error& e) {
    std::cerr << "Task failed: " << e.what() << "\n";
}
```

### Task Worker Shutdown

`shutdown()` stops the pool from accepting new tasks and blocks until all currently queued and running tasks complete:

```cpp
pool.shutdown();

// After shutdown, dispatching throws std::runtime_error
try {
    pool.dispatch([] { /* ... */ });
} catch (const std::runtime_error& e) {
    // "TaskWorker: dispatch after shutdown"
}
```

The `TaskWorker` destructor calls `shutdown()` automatically, so RAII handles cleanup:

```cpp
{
    caramel::octane::TaskWorker pool(4);
    pool.dispatch([] { do_work(); });
    // pool destructs here -> shutdown() is called -> all tasks complete
}
```

---

## Tick Management

The tick manager runs a background thread that fires named callbacks at a fixed interval. Use ticks for periodic housekeeping: health probes, metric flushes, cache pruning, connection keep-alives.

### Registering Ticks

Register ticks on the worker before calling `boot()`. The tick scheduler starts when `boot()` is called.

```cpp
#include <caramel/octane/octane.hpp>

using namespace caramel::octane;
using namespace std::chrono_literals;

OctaneWorker worker;

// Fire "heartbeat" every 30 seconds
worker.tick("heartbeat", 30s, [] {
    report_health_to_monitor();
});

// Prune expired cache entries every 60 seconds
worker.tick("cache:prune", 60s, [&worker] {
    worker.table().prune();
});

// Flush buffered metrics every 10 seconds
worker.tick("metrics:flush", 10s, [] {
    MetricsBuffer::instance().flush();
});

worker.boot();   // tick scheduler starts here
```

You can also interact with the `TickManager` directly:

```cpp
#include <caramel/octane/tick_manager.hpp>

caramel::octane::TickManager ticks;

ticks.add("slow_job",  std::chrono::minutes(5),   [] { run_slow_job(); });
ticks.add("fast_ping", std::chrono::seconds(1),   [] { ping_upstream(); });

ticks.start();

// Check status
bool  running = ticks.is_running();     // true
std::size_t n = ticks.tick_count();     // 2

ticks.stop();   // blocks until the background thread exits
```

### Removing Ticks

Remove a tick by name. This is safe to call while the scheduler is running:

```cpp
using namespace caramel::octane;

TickManager ticks;
ticks.add("temporary", std::chrono::seconds(5), [] { /* ... */ });
ticks.start();

// Later, remove the tick dynamically
ticks.remove("temporary");
// ticks.tick_count() == 0
```

### Tick Lifecycle

```
add() can be called any time before or after start()
start() launches the background scheduler thread
stop()  signals the thread to exit and joins it
         Destructor calls stop() automatically (RAII)
```

> **C++ Note:** Unlike Laravel's `Octane::tick()` which is defined in a service provider's `boot()` method via a fluent API, Caramel ticks are registered directly on the `TickManager` or `OctaneWorker` before `boot()` is called. Exceptions thrown inside a tick callback are silently swallowed by the scheduler so a misbehaving tick cannot crash the worker.

---

## The Octane Cache Table

The Octane cache table is an in-process, thread-safe key-value store that persists its contents across requests within a single worker process. Unlike the application cache (which may be backed by the filesystem or Redis and survives process restarts), the cache table lives exclusively in worker memory and is wiped when the process exits.

Use it for data that is expensive to compute, changes infrequently, and does not need to be shared between multiple worker processes.

### Storing and Retrieving Values

Access the global singleton via `CacheTable::instance()` or through the worker:

```cpp
#include <caramel/octane/octane.hpp>

using namespace caramel::octane;

OctaneWorker worker;
worker.boot();

// Access via the worker
auto& table = worker.table();

// Or access the singleton directly
auto& table = caramel::octane::CacheTable::instance();

// Store a value (persists across all subsequent requests on this worker)
table.set("feature_flags", R"({"dark_mode": true, "beta_ui": false})");

// Retrieve a value — returns std::optional<std::string>
std::optional<std::string> flags = table.get("feature_flags");
if (flags) {
    // process *flags
}

// Retrieve with a default
std::string val = table.get("missing_key", "default-value");

// Check existence
bool exists = table.has("feature_flags");   // true

// Remove a key
table.forget("feature_flags");
```

### TTL Expiration

Values can carry an optional TTL (`std::chrono::seconds`). Expired entries are invisible to `get()` and `has()` but are only removed from storage when you call `prune()` or the entry is overwritten:

```cpp
using namespace caramel::octane;
using namespace std::chrono_literals;

CacheTable& table = CacheTable::instance();

// Expires in 60 seconds
table.set("exchange_rate", "1.0842", std::chrono::seconds(60));

// Live immediately after setting
assert(table.has("exchange_rate") == true);

// After the TTL elapses, get() returns nullopt
// std::this_thread::sleep_for(61s);
// assert(table.has("exchange_rate") == false);
```

Pull an entry and delete it atomically in one operation:

```cpp
// Pull removes the key and returns the value in one operation
std::optional<std::string> token = table.pull("one_time_token");
// Key is gone regardless of whether it existed
```

### Atomic Counters

`increment()` and `decrement()` parse the stored string as a 64-bit integer and update it atomically under a mutex. The initial value is `0` if the key does not exist:

```cpp
using namespace caramel::octane;

CacheTable& table = CacheTable::instance();

// Initialize
table.set("request_count", "0");

// Atomically increment; returns new value
std::int64_t v = table.increment("request_count");        // 1
v = table.increment("request_count", 4);                  // 5
v = table.decrement("request_count", 2);                  // 3

// Works without prior initialization (starts from 0)
table.forget("hits");
v = table.increment("hits");   // 1
```

### Conditional Storage

`add()` stores a value only if the key does not already exist (or has expired). It returns `true` if the value was stored, `false` if the key was already present:

```cpp
using namespace caramel::octane;
using namespace std::chrono_literals;

CacheTable& table = CacheTable::instance();

bool stored = table.add("lock:job_42", "1", std::chrono::seconds(30));
// stored == true  — key was absent

bool stored2 = table.add("lock:job_42", "1", std::chrono::seconds(30));
// stored2 == false — key already present; value unchanged
```

This is the standard distributed-lock pattern. Within a single worker process, `add()` is atomic under the internal mutex.

### The Remember Pattern

`remember()` checks whether a key exists, calls the factory callback if it does not, stores the result, and returns it. Subsequent calls skip the factory entirely:

```cpp
using namespace caramel::octane;
using namespace std::chrono_literals;

CacheTable& table = CacheTable::instance();

int compute_calls = 0;

// First call: computes and stores
std::string result = table.remember("config_hash", std::chrono::seconds(300), [&] {
    ++compute_calls;
    return compute_config_hash();
});

// Second call: returns cached value, factory not called
std::string cached = table.remember("config_hash", std::chrono::seconds(300), [&] {
    ++compute_calls;   // never reached
    return compute_config_hash();
});

// compute_calls == 1
```

Pass `std::nullopt` as the TTL for entries that should never expire within the worker's lifetime:

```cpp
std::string routes = table.remember("compiled_routes", std::nullopt, [] {
    return compile_routes();
});
```

### Maintenance Operations

```cpp
using namespace caramel::octane;

CacheTable& table = CacheTable::instance();

// Count non-expired entries
std::size_t n = table.count();

// Remove all expired entries (reclaims memory without discarding live data)
table.prune();

// Remove all entries (live and expired)
table.flush();
```

Schedule periodic pruning with a tick to prevent unbounded memory growth:

```cpp
using namespace caramel::octane;
using namespace std::chrono_literals;

OctaneWorker worker;
worker.tick("table:prune", 5min, [&worker] {
    worker.table().prune();
});
worker.boot();
```

### Thread Safety

Every public method on `CacheTable` acquires an internal `std::mutex` before reading or writing. The table is safe to call concurrently from multiple threads — from within request handlers, task workers, and tick callbacks simultaneously.

> **C++ Note:** The global singleton (`CacheTable::instance()`) is shared by all threads in the same process. If you run multiple `OctaneWorker` instances in a single process they all share the same cache table. Create a local `CacheTable` instance (`CacheTable local_table;`) in tests to avoid cross-test contamination.

---

## Request Handling

### RawRequest and RawResponse

`RawRequest` and `RawResponse` are the lightweight wire-format structs that sit between the I/O layer and the application handler:

```cpp
#include <caramel/octane/request_handler.hpp>

using namespace caramel::octane;

// Build a request (your I/O layer populates this from the socket)
RawRequest req;
req.method      = "POST";
req.path        = "/api/users";
req.body        = R"({"name": "Alice"})";
req.headers["Content-Type"]   = "application/json";
req.headers["Authorization"]  = "Bearer token123";
req.remote_addr = "203.0.113.42";

// Build a response
RawResponse resp;
resp.status_code = 201;
resp.body        = R"({"id": 1, "name": "Alice"})";
resp.set_header("Content-Type", "application/json");

// Add multiple values for the same header (e.g. Set-Cookie)
resp.add_header("Set-Cookie", "session=abc; Path=/; HttpOnly");
resp.add_header("Set-Cookie", "csrf=xyz; Path=/");
// resp.headers["Set-Cookie"] now has two values
```

### Wire Serialization

`RawResponse::to_http()` serializes the response to HTTP/1.1 wire format. This is useful when writing a simple socket server or for testing:

```cpp
using namespace caramel::octane;

RawResponse resp;
resp.status_code = 200;
resp.body        = "Hello, World!";
resp.set_header("Content-Type", "text/plain");

std::string wire = resp.to_http();
// "HTTP/1.1 200 OK\r\n"
// "Content-Type: text/plain\r\n"
// "Content-Length: 13\r\n"
// "\r\n"
// "Hello, World!"

// Content-Length is added automatically if not already set
```

Supported status phrases: 200 OK, 201 Created, 204 No Content, 301 Moved Permanently, 302 Found, 304 Not Modified, 400 Bad Request, 401 Unauthorized, 403 Forbidden, 404 Not Found, 405 Method Not Allowed, 422 Unprocessable Entity, 429 Too Many Requests, 500 Internal Server Error, 503 Service Unavailable. Unknown codes produce `"Unknown"` as the reason phrase.

### The Tracing Request Handler

`TracingRequestHandler` wraps any `HandlerFn` to record per-request timing and error counts. `OctaneWorker` wraps your handler in one automatically; you can also use it standalone:

```cpp
#include <caramel/octane/request_handler.hpp>

using namespace caramel::octane;

TracingRequestHandler tracing([](const RawRequest& req) -> RawResponse {
    RawResponse r;
    r.status_code = 200;
    r.body        = "ok:" + req.path;
    return r;
});

RawRequest req;
req.method = "GET";
req.path   = "/ping";

auto resp = tracing.handle(req);
// resp.status_code == 200

const auto& stats = tracing.stats();
// stats.requests_handled.load() == 1
// stats.requests_failed.load()  == 0
// stats.avg_duration_ms()       returns average latency

// Exceptions from the handler produce 500 and increment requests_failed
TracingRequestHandler bad([](const RawRequest&) -> RawResponse {
    throw std::runtime_error("boom");
});
auto err = bad.handle(req);
// err.status_code == 500
// bad.stats().requests_failed.load() == 1
```

The `HandlerFn` type alias is `std::function<RawResponse(const RawRequest&)>`. Use it when storing or passing handler callbacks:

```cpp
using namespace caramel::octane;

HandlerFn make_router() {
    return [](const RawRequest& req) -> RawResponse {
        RawResponse r;
        if (req.path == "/health") {
            r.status_code = 200;
            r.body        = R"({"status": "ok"})";
            r.set_header("Content-Type", "application/json");
        } else {
            r.status_code = 404;
            r.body        = "Not Found";
        }
        return r;
    };
}
```

---

## The Service Provider

`OctaneServiceProvider` is the integration point with the Caramel application. It is registered automatically by `caramel install octane` and handles the full setup-boot-stop lifecycle:

```cpp
#include <caramel/octane/service_provider.hpp>

using namespace caramel::octane;

OctaneServiceProvider sp;

// Step 1: register — creates OctaneWorker and applies config
sp.register_services();

// Step 2: boot — registers default ticks (health probe every 60s)
sp.boot();

// Step 3: install your application handler before starting
sp.set_handler([](const RawRequest& req) -> RawResponse {
    // This is where you invoke the Caramel router
    RawResponse r;
    r.status_code = 200;
    r.body        = "Welcome to Caramel Octane";
    return r;
});

// Step 4: start — calls worker.boot()
sp.start();
// sp.worker()->state() == WorkerState::Running

// Step 5: shutdown
sp.stop();
// sp.worker()->state() == WorkerState::Stopped
```

Override `on_health_tick()` to integrate with your monitoring stack:

```cpp
class AppOctaneProvider : public OctaneServiceProvider {
protected:
    void on_health_tick() override {
        auto& table = worker()->table();

        // Record the last health probe timestamp
        table.set("last_health_at", std::to_string(
            std::chrono::system_clock::now().time_since_epoch().count()
        ));

        // Report to an external metrics endpoint
        report_metrics_to_datadog();
    }
};
```

---

## Concurrent Tasks

A common Octane pattern is to run several independent tasks concurrently during request processing and collect their results before building the response. Use `TaskWorker::dispatch_future()` for this:

```cpp
#include <caramel/octane/octane.hpp>

using namespace caramel::octane;

OctaneWorker worker;
worker.boot();

worker.set_handler([&](const RawRequest& req) -> RawResponse {
    // Launch three tasks concurrently
    auto user_fut    = worker.tasks().dispatch_future([] {
        return fetch_user_from_db(42);
    });
    auto orders_fut  = worker.tasks().dispatch_future([] {
        return fetch_orders_from_db(42);
    });
    auto notifs_fut  = worker.tasks().dispatch_future([] {
        return fetch_notifications_from_db(42);
    });

    // Collect results (each .get() blocks until that task finishes)
    auto user    = user_fut.get();
    auto orders  = orders_fut.get();
    auto notifs  = notifs_fut.get();

    RawResponse resp;
    resp.status_code = 200;
    resp.body        = build_json_response(user, orders, notifs);
    resp.set_header("Content-Type", "application/json");
    return resp;
});
```

> **C++ Note:** Laravel Octane provides `Octane::concurrently()` which accepts an array of closures and returns all results in one call. Caramel achieves the same pattern using `dispatch_future()` on the task worker; you collect results with individual `.get()` calls. This is more explicit and allows you to wait on results in any order.

---

## Shared Memory and Singleton State

Because Octane keeps the application bootstrapped across requests, state stored in process memory — including static variables and singletons — persists between requests. This is the primary source of performance gains, but it also requires care.

### What Persists

- The `CacheTable` singleton — explicitly designed for cross-request state.
- C++ `static` local variables and class-level statics.
- Any global or thread-local variable modified during a request.
- Objects stored in a service container bound as singletons (if the container itself persists).

### What You Should Flush

Enable `flush_state = true` (the default) and override `on_flush()` in your worker subclass to reset any mutable per-request state after each request completes:

```cpp
using namespace caramel::octane;

class FlushingWorker : public OctaneWorker {
protected:
    void on_flush() override {
        // Reset per-request state: authentication context, tenant ID,
        // request-scoped log context, etc.
        AuthContext::clear_current();
        TenantScope::clear();
        LogContext::reset_request_id();
    }
};

OctaneConfig cfg;
cfg.flush_state = true;    // on_flush() called after every request
FlushingWorker worker(cfg);
worker.boot();
```

### Using the Cache Table for Cross-Request Shared State

The idiomatic way to share state between requests in the same worker process is through the cache table:

```cpp
using namespace caramel::octane;
using namespace std::chrono_literals;

OctaneWorker worker;
worker.boot();

worker.set_handler([&](const RawRequest& req) -> RawResponse {
    auto& table = worker.table();

    // Atomically record each hit; value persists across requests
    std::int64_t hits = table.increment("total_hits");

    // Expensive computation cached for 5 minutes across all requests
    std::string settings = table.remember("app_settings", 5min, [] {
        return load_settings_from_db();
    });

    RawResponse resp;
    resp.status_code = 200;
    resp.body        = "Hits: " + std::to_string(hits);
    return resp;
});
```

> **C++ Note:** In PHP/Laravel, global state is impossible because each PHP-FPM worker process handles exactly one request before the runtime resets. In C++, statics and globals survive the entire process lifetime. This means memory leaks, unbounded growth, and data races are real concerns when running under Octane. Always prefer the `CacheTable` for intentional shared state, and always flush accidental per-request state via `on_flush()`.

---

## API Reference

### `OctaneConfig`

```cpp
struct OctaneConfig {
    std::size_t   workers        = 4;
    std::size_t   max_concurrent = 256;
    std::size_t   max_requests   = 0;        // 0 = unlimited
    std::string   host           = "0.0.0.0";
    std::uint16_t port           = 8000;
    std::size_t   task_workers   = 2;
    bool          warm_on_boot   = true;
    bool          flush_state    = true;
};

OctaneConfig default_config();   // returns OctaneConfig{}
```

### `OctaneWorker`

```cpp
class OctaneWorker {
public:
    explicit OctaneWorker(OctaneConfig cfg = {});

    // Configuration
    const OctaneConfig& config() const;

    // Set the application request handler (call before boot())
    void set_handler(HandlerFn fn);

    // Register a named tick (call before boot())
    template <typename Duration>
    void tick(const std::string& name, Duration interval, std::function<void()> cb);

    // Lifecycle
    void boot();       // throws std::runtime_error if not Idle
    RawResponse handle(const RawRequest& req);  // returns 503 if not Running
    void shutdown();   // drains tasks + stops ticks

    // Accessors
    WorkerState   state()             const;
    std::uint64_t requests_handled()  const;
    std::uint64_t boots()             const;
    TaskWorker&   tasks();
    TickManager&  ticks();
    CacheTable&   table();           // returns CacheTable::instance()
    const TracingRequestHandler* handler_stats() const;

protected:
    virtual void on_warm();
    virtual void on_flush();
    virtual void on_max_requests_reached();
};
```

### `TaskWorker`

```cpp
class TaskWorker {
public:
    explicit TaskWorker(std::size_t thread_count = 2);

    void dispatch(std::function<void()> fn);

    template <typename Duration>
    void dispatch_after(Duration delay, std::function<void()> fn);

    template <typename F, typename R = std::invoke_result_t<F>>
    std::future<R> dispatch_future(F&& fn);

    void        shutdown();
    std::size_t pending()      const;   // approximate queue depth
    std::size_t thread_count() const;
};
```

### `TickManager`

```cpp
class TickManager {
public:
    template <typename Duration>
    void add(const std::string& name, Duration interval, std::function<void()> cb);

    void remove(const std::string& name);
    void start();
    void stop();

    bool        is_running()  const;
    std::size_t tick_count()  const;
};
```

### `CacheTable`

```cpp
class CacheTable {
public:
    static CacheTable& instance();   // global singleton
    CacheTable();                    // local instance (for testing)

    void set(const std::string& key, std::string value,
             std::optional<std::chrono::seconds> ttl = std::nullopt);

    std::optional<std::string> get(const std::string& key) const;
    std::string                get(const std::string& key,
                                   const std::string& default_val) const;
    bool                       has(const std::string& key) const;

    void forget(const std::string& key);
    void flush();

    std::int64_t increment(const std::string& key, std::int64_t by = 1);
    std::int64_t decrement(const std::string& key, std::int64_t by = 1);

    bool add(const std::string& key, std::string value,
             std::optional<std::chrono::seconds> ttl = std::nullopt);

    std::optional<std::string> pull(const std::string& key);

    std::string remember(const std::string& key,
                         std::optional<std::chrono::seconds> ttl,
                         std::function<std::string()> callback);

    std::size_t count() const;
    void        prune();
};
```

### `RawRequest` / `RawResponse` / `HandlerFn`

```cpp
struct RawRequest {
    std::string method;
    std::string path;
    std::string body;
    std::unordered_map<std::string, std::string> headers;
    std::string remote_addr;
    std::chrono::steady_clock::time_point received_at;
};

struct RawResponse {
    int status_code = 200;
    std::unordered_map<std::string, std::vector<std::string>> headers;
    std::string body;

    void        set_header(const std::string& name, std::string value);
    void        add_header(const std::string& name, std::string value);
    std::string to_http() const;
};

using HandlerFn = std::function<RawResponse(const RawRequest&)>;
```

### `OctaneServiceProvider`

```cpp
class OctaneServiceProvider {
public:
    void register_services();
    void boot();
    void start();
    void stop();

    std::shared_ptr<OctaneWorker> worker();
    void set_handler(HandlerFn fn);
    std::string name() const;   // "OctaneServiceProvider"

protected:
    virtual void on_health_tick();
};
```

### `WorkerState`

```cpp
enum class WorkerState {
    Idle,       // created, not yet booted
    Running,    // handling requests
    Draining,   // shutting down, no new requests accepted
    Stopped,    // fully stopped
};
```
