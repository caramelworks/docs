# Caramel Pulse

Caramel Pulse is a real-time application performance monitoring package for Caramel applications. It records HTTP requests, slow database queries, exceptions, queue job completions, and cache interactions, then exposes the aggregated metrics through a JSON dashboard API.

Pulse is a C++ adaptation of [Laravel Pulse](https://laravel.com/docs/pulse), reimplemented to work within Caramel's service container, middleware pipeline, and header-only package model.

---

## Installation

Install Pulse via the Caramel CLI:

```bash
caramel install pulse
```

This single command:

1. Adds `caramel/pulse` to your `caramel.json` manifest
2. Fetches the package source via CMake FetchContent
3. Registers `PulseServiceProvider` in `bootstrap/providers.cpp`
4. Publishes the default config to `config/pulse.hpp`
5. Re-configures the CMake build to link `Caramel::pulse`

After installation, the package is immediately available:

```cpp
#include <caramel/pulse/pulse.hpp>

// Resolve the singleton from the container
auto& pulse = app.make<caramel::pulse::PulseManager>();
pulse.record_request("GET", "/api/users", 200, 42);
```

> **C++ Note:** There is no Artisan publish step. Configuration is a plain C++ struct in `config/pulse.hpp`, which you edit directly. No PHP arrays, no `.env` lookups — values are set at compile time or via C++ expressions.

---

## Configuration

After installation, `config/pulse.hpp` is published to your project. Edit it to customize Pulse behavior:

```cpp
#pragma once
#include <caramel/pulse/config.hpp>

// config/pulse.hpp — customize and recompile to apply changes
inline caramel::pulse::PulseConfig configure_pulse() {
    caramel::pulse::PulseConfig cfg;

    // Enable or disable all recording globally
    cfg.enabled = true;

    // Fraction of requests to sample (0.0 = none, 1.0 = all)
    cfg.sample_rate = 1.0;

    // Queries slower than this many milliseconds are recorded
    cfg.slow_query_threshold_ms = 1000;

    // How long to retain raw entries (default: 7 days)
    cfg.retain_hours = 7 * 24;

    // Storage backend: "memory" (default) or "database" (future)
    cfg.storage_driver = "memory";

    // HTTP path prefix for dashboard JSON routes
    cfg.dashboard_path = "/pulse";

    // Middleware name applied to dashboard routes (empty = no middleware)
    cfg.dashboard_middleware = "auth:web";

    return cfg;
}
```

Pass your config when registering the service provider in `bootstrap/providers.cpp` (the CLI does this automatically):

```cpp
#include <caramel/pulse/service_provider.hpp>
#include "config/pulse.hpp"

// In register_providers():
app.provider<caramel::pulse::PulseServiceProvider>(configure_pulse());
```

### Configuration Reference

| Field | Type | Default | Description |
|---|---|---|---|
| `enabled` | `bool` | `true` | Master switch — disables all recorders when `false` |
| `sample_rate` | `double` | `1.0` | Request sampling fraction (`0.0`–`1.0`) |
| `slow_query_threshold_ms` | `int64_t` | `1000` | Minimum query duration to record (ms) |
| `retain_hours` | `int` | `168` (7 days) | How long entries are kept before `trim()` removes them |
| `storage_driver` | `std::string` | `"memory"` | Storage backend (`"memory"` or `"database"`) |
| `dashboard_path` | `std::string` | `"/pulse"` | URL prefix for dashboard JSON endpoints |
| `dashboard_middleware` | `std::string` | `""` | Middleware applied to dashboard routes |

---

## The Dashboard

The `Dashboard` class produces JSON for each monitoring card. In a Caramel application, `PulseServiceProvider` wires up routes automatically at `dashboard_path`. You can also wire them manually:

```cpp
#include <caramel/pulse/pulse.hpp>
using namespace caramel::pulse;

// In your route provider or bootstrap:
auto& pulse = app.make<PulseManager>();
Dashboard dash(pulse);

auto prefix = pulse.config().dashboard_path; // "/pulse"

router.get(prefix, [&dash](auto& req, auto& res) {
    res.json(dash.summary_json());
});

router.get(prefix + "/requests", [&dash](auto& req, auto& res) {
    res.json(dash.requests_json());
});

router.get(prefix + "/exceptions", [&dash](auto& req, auto& res) {
    res.json(dash.exceptions_json());
});

router.get(prefix + "/slow-queries", [&dash](auto& req, auto& res) {
    res.json(dash.slow_queries_json());
});

router.get(prefix + "/queue", [&dash](auto& req, auto& res) {
    res.json(dash.queue_json());
});

router.get(prefix + "/cache", [&dash](auto& req, auto& res) {
    res.json(dash.cache_json());
});
```

### Dashboard Cards

#### Summary

`Dashboard::summary_json()` returns a single-object overview of all metrics:

```json
{
  "requests": 1402,
  "exceptions": 3,
  "slow_queries": 7,
  "queue_jobs": 88,
  "cache_hit_rate": 0.924
}
```

`cache_hit_rate` is `null` in the JSON when no cache interactions have been recorded yet.

#### Requests Card

`Dashboard::requests_json(int limit = 50)` returns recent request entries plus a per-route count aggregate:

```json
{
  "entries": [
    {"type":"request","key":"GET /api/users 200","value":34,"timestamp":1717200000},
    {"type":"request","key":"POST /api/orders 201","value":88,"timestamp":1717199998}
  ],
  "count_by_route": {
    "GET /api/users 200": 412,
    "POST /api/orders 201": 97
  }
}
```

#### Exceptions Card

`Dashboard::exceptions_json(int limit = 50)` returns recent exceptions with per-message counts:

```json
{
  "entries": [
    {"type":"exception","key":"Connection refused","value":1,"timestamp":1717199990}
  ],
  "count_by_message": {
    "Connection refused": 3
  }
}
```

#### Slow Queries Card

`Dashboard::slow_queries_json(int limit = 50)` returns slow query entries plus total milliseconds per query:

```json
{
  "entries": [
    {"type":"slow_query","key":"SELECT * FROM orders WHERE ...","value":2340,"timestamp":1717199985}
  ],
  "total_ms_by_query": {
    "SELECT * FROM orders WHERE ...": 7020
  }
}
```

#### Queue Jobs Card

`Dashboard::queue_json(int limit = 50)` returns job entries plus a count-by-job aggregate:

```json
{
  "entries": [
    {"type":"queue_job","key":"SendEmailJob:success","value":300,"timestamp":1717199980},
    {"type":"queue_job","key":"ProcessPaymentJob:failed","value":-150,"timestamp":1717199970}
  ],
  "count_by_job": {
    "SendEmailJob:success": 55,
    "ProcessPaymentJob:failed": 2
  }
}
```

> **C++ Note:** Failed jobs have a negative `value` (negated duration in ms). This lets you distinguish success from failure without a separate `status` field, keeping `Entry` a plain aggregate struct.

#### Cache Card

`Dashboard::cache_json()` returns hit/miss totals and the computed hit rate:

```json
{
  "hits": 924,
  "misses": 76,
  "hit_rate": 0.924
}
```

---

## Recorders

Recorders are the objects that convert raw application events into `Entry` values. Each recorder applies the global `enabled` flag and its own filtering logic before producing an entry. `PulseManager` owns one of each and delegates to them through its `record_*` convenience methods.

You can also construct recorders directly when you need fine-grained control:

```cpp
#include <caramel/pulse/recorders.hpp>
#include <caramel/pulse/config.hpp>
using namespace caramel::pulse;
```

### Request Recorder

Records HTTP requests with method, path, status code, and duration.

```cpp
PulseConfig cfg;
cfg.sample_rate = 0.25; // sample 25% of traffic

RequestRecorder recorder(cfg);

auto entry = recorder.record("GET", "/api/users", 200, 42 /*ms*/);
if (entry) {
    // entry->key == "GET /api/users 200"
    // entry->value == 42
}
```

The key format is `"METHOD path status"` — for example `"GET /api/users 200"`.

**Sampling** is applied probabilistically per-request using a thread-local Mersenne Twister. At `sample_rate = 1.0` every request is recorded; at `0.0` none are.

Integrating with Caramel middleware:

```cpp
// In your app's HTTP middleware (e.g., app/middleware/pulse_middleware.hpp)
struct PulseMiddleware {
    caramel::pulse::PulseManager& pulse;

    void handle(caramel::Request& req, caramel::Response& res,
                std::function<void()> next)
    {
        auto start = std::chrono::steady_clock::now();
        next();
        auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(
                      std::chrono::steady_clock::now() - start).count();
        pulse.record_request(req.method(), req.path(), res.status(), ms);
    }
};
```

### Slow Query Recorder

Records database queries that exceed the configured threshold. Queries below the threshold are silently ignored.

```cpp
SlowQueryRecorder recorder; // uses default config (threshold = 1000 ms)

// Fast query — returns nullopt
auto e1 = recorder.record("SELECT id FROM users WHERE id = 1", 12);
// e1 == nullopt

// Slow query — returns Entry
auto e2 = recorder.record("SELECT * FROM orders JOIN ...", 2340);
// e2->type  == EntryType::SlowQuery
// e2->value == 2340
// e2->key   == "SELECT * FROM orders JOIN ..."  (truncated to 200 chars if longer)
```

> **C++ Note:** SQL strings longer than 200 characters are automatically truncated and suffixed with `"..."` before being stored as the entry key. This prevents unbounded key sizes in the storage backend.

Integrating with Caramel's query builder via an event listener:

```cpp
// Listen for the QueryExecuted event (Caramel ORM fires this automatically)
app.on<caramel::db::QueryExecuted>([&pulse](const auto& event) {
    pulse.record_query(event.sql, event.duration_ms);
});
```

### Exception Recorder

Records caught exceptions. Accepts either a `std::exception` reference or a plain message string.

```cpp
ExceptionRecorder recorder;

// From a std::exception (uses e.what() as the key)
try {
    risky_operation();
} catch (const std::exception& e) {
    auto entry = recorder.record(e);
    // entry->key == e.what()
}

// From an arbitrary message string
auto entry = recorder.record("Payment gateway timeout");
// entry->key   == "Payment gateway timeout"
// entry->value == 1  (always 1 — count semantics)
```

Exception messages longer than 200 characters are truncated to `200 + "..."`.

Integrating with Caramel's exception handler:

```cpp
// In app/exceptions/handler.hpp
class Handler : public caramel::ExceptionHandler {
    caramel::pulse::PulseManager& pulse_;
public:
    explicit Handler(caramel::pulse::PulseManager& p) : pulse_(p) {}

    void report(const std::exception& e) override {
        pulse_.record_exception(e);
        caramel::ExceptionHandler::report(e);
    }
};
```

### Queue Recorder

Records queue job completions and failures. Successful jobs store the duration in milliseconds as the entry value; failed jobs store the negated duration.

```cpp
QueueRecorder recorder;

// Successful job
auto e1 = recorder.record("SendEmailJob", /*success=*/true, /*duration_ms=*/300);
// e1->key   == "SendEmailJob:success"
// e1->value == 300

// Failed job
auto e2 = recorder.record("ProcessPaymentJob", /*success=*/false, /*duration_ms=*/150);
// e2->key   == "ProcessPaymentJob:failed"
// e2->value == -150  (negative signals failure)
```

Integrating with Caramel's queue worker:

```cpp
// Listen for job completion events
app.on<caramel::queue::JobProcessed>([&pulse](const auto& ev) {
    pulse.record_job(ev.job_name, /*success=*/true, ev.duration_ms);
});

app.on<caramel::queue::JobFailed>([&pulse](const auto& ev) {
    pulse.record_job(ev.job_name, /*success=*/false, ev.duration_ms);
});
```

### Cache Recorder

Records cache hits and misses. The entry value is `1` for a hit and `0` for a miss.

```cpp
CacheRecorder recorder;

// Hit
auto e1 = recorder.record("user:42", /*hit=*/true);
// e1->type  == EntryType::CacheHit
// e1->value == 1

// Miss
auto e2 = recorder.record("user:99", /*hit=*/false);
// e2->type  == EntryType::CacheMiss
// e2->value == 0
```

The cache hit rate across all recorded interactions is available on `PulseManager`:

```cpp
double rate = pulse.cache_hit_rate();
// Returns -1.0 if no cache entries have been recorded yet
// Returns 0.0–1.0 (e.g. 0.924 = 92.4% hit rate) otherwise
```

---

## The PulseManager

`PulseManager` is the central facade. It owns one of each recorder and a `Storage` backend, and exposes convenience methods used throughout your application.

```cpp
#include <caramel/pulse/manager.hpp>
using namespace caramel::pulse;

// Default construction uses InMemoryStorage and default config
PulseManager pulse;

// Or with explicit storage and config
auto storage = std::make_shared<InMemoryStorage>();
PulseConfig  cfg;
cfg.slow_query_threshold_ms = 500;
PulseManager pulse(storage, cfg);
```

### Recording Methods

```cpp
// Record an HTTP request
pulse.record_request("GET", "/api/users", 200, 34 /*ms*/);

// Record a database query (only stored if duration >= threshold)
pulse.record_query("SELECT * FROM orders WHERE status = 'pending'", 1500 /*ms*/);

// Record an exception (two overloads)
pulse.record_exception(std::runtime_error{"Connection refused"});
pulse.record_exception("Payment gateway timeout");

// Record a queue job result
pulse.record_job("SendEmailJob", /*success=*/true, 300 /*ms*/);

// Record a cache interaction
pulse.record_cache("user:42", /*hit=*/true);
```

### Query Methods

```cpp
// Retrieve the most recent N entries of each type (newest first)
std::vector<Entry> requests    = pulse.recent_requests(50);
std::vector<Entry> exceptions  = pulse.recent_exceptions(50);
std::vector<Entry> slow_queries = pulse.recent_slow_queries(50);
std::vector<Entry> jobs        = pulse.recent_jobs(50);

// Cache statistics
double rate = pulse.cache_hit_rate(); // -1.0 if no data, else 0.0–1.0
```

### Maintenance

```cpp
// Remove entries older than retain_hours (from config).
// Call this periodically from a scheduled task.
pulse.trim();
```

Schedule trimming with Caramel's scheduler:

```cpp
schedule.call([&pulse]{ pulse.trim(); }).daily();
```

---

## Storage

### Storage Interface

`Storage` is a pure abstract class. All built-in backends and custom implementations inherit from it:

```cpp
#include <caramel/pulse/storage.hpp>
using namespace caramel::pulse;

class Storage {
public:
    virtual ~Storage() = default;

    // Persist a single entry
    virtual void record(Entry e) = 0;

    // Retrieve the most recent `limit` entries of `type` (newest first)
    virtual std::vector<Entry> entries(EntryType type, int limit = 100) const = 0;

    // Aggregation queries
    virtual std::map<std::string, int64_t> count_by_key(EntryType type) const = 0;
    virtual std::map<std::string, int64_t> sum_by_key(EntryType type)   const = 0;
    virtual std::map<std::string, double>  avg_by_key(EntryType type)   const = 0;
    virtual size_t count(EntryType type) const = 0;

    // Remove entries with timestamp < before_timestamp (Unix seconds)
    virtual void trim(int64_t before_timestamp) = 0;
};
```

### InMemoryStorage

The default backend. Thread-safe (uses `std::mutex` internally), suitable for development and single-process deployments. Data is not persisted across restarts.

```cpp
auto storage = std::make_shared<InMemoryStorage>();
PulseManager pulse(storage, cfg);

// Direct storage access (useful in tests)
size_t total = storage->total_count();
size_t reqs  = storage->count(EntryType::Request);

auto count_map = storage->count_by_key(EntryType::Request);
// {"GET /api/users 200": 412, "POST /api/orders 201": 97}

auto sum_map   = storage->sum_by_key(EntryType::SlowQuery);
// {"SELECT * FROM orders ...": 7020}  (total ms)

auto avg_map   = storage->avg_by_key(EntryType::Request);
// {"GET /api/users 200": 34.5}  (average duration ms)
```

> **C++ Note:** Unlike Laravel Pulse's Redis-backed storage, `InMemoryStorage` holds all data in a `std::map<EntryType, std::vector<Entry>>`. It is not distributed — each process has its own isolated store. For multi-process deployments, implement a custom `Storage` backed by a shared database or Redis.

### Custom Storage Backend

Implement the `Storage` interface to persist metrics to a database, Redis, or any external system:

```cpp
#include <caramel/pulse/storage.hpp>
#include <caramel/pulse/manager.hpp>
using namespace caramel::pulse;

class DatabaseStorage : public Storage {
public:
    explicit DatabaseStorage(caramel::DB& db) : db_(db) {}

    void record(Entry e) override {
        db_.table("pulse_entries").insert({
            {"type",      e.type_string()},
            {"key",       e.key},
            {"value",     e.value},
            {"timestamp", e.timestamp},
        });
    }

    std::vector<Entry> entries(EntryType type, int limit) const override {
        auto rows = db_.table("pulse_entries")
            .where("type", entry_type_string(type))
            .order_by("timestamp", "desc")
            .limit(limit)
            .get();

        std::vector<Entry> out;
        for (auto& row : rows) {
            out.push_back(Entry{
                type,
                row["key"].as<std::string>(),
                row["value"].as<int64_t>(),
                row["timestamp"].as<int64_t>(),
            });
        }
        return out;
    }

    std::map<std::string, int64_t> count_by_key(EntryType type) const override {
        // GROUP BY key, COUNT(*) ...
        // implementation omitted for brevity
        return {};
    }

    std::map<std::string, int64_t> sum_by_key(EntryType type) const override {
        return {};
    }

    std::map<std::string, double> avg_by_key(EntryType type) const override {
        return {};
    }

    size_t count(EntryType type) const override {
        return db_.table("pulse_entries")
            .where("type", entry_type_string(type))
            .count();
    }

    void trim(int64_t before_timestamp) override {
        db_.table("pulse_entries")
            .where("timestamp", "<", before_timestamp)
            .delete_();
    }

private:
    caramel::DB& db_;
};

// Wire it up in the service provider or bootstrap
auto storage = std::make_shared<DatabaseStorage>(app.make<caramel::DB>());
PulseConfig cfg;
PulseManager pulse(storage, cfg);
```

---

## Custom Recorders

A recorder is any callable or class that produces an `std::optional<Entry>`. Use `Entry::make()` to construct entries:

```cpp
#include <caramel/pulse/entry.hpp>
#include <caramel/pulse/manager.hpp>
using namespace caramel::pulse;

// Custom recorder: tracks memory allocations above a threshold
class MemoryRecorder {
public:
    explicit MemoryRecorder(size_t threshold_bytes = 50 * 1024 * 1024)
        : threshold_(threshold_bytes) {}

    std::optional<Entry> record(const std::string& operation,
                                size_t             bytes_allocated) {
        if (bytes_allocated < threshold_) return std::nullopt;
        std::string key = "memory:" + operation;
        // Store bytes allocated as the entry value (cast to int64_t)
        return Entry::make(EntryType::Request,  // reuse an existing type, or extend EntryType
                           std::move(key),
                           static_cast<int64_t>(bytes_allocated));
    }

private:
    size_t threshold_;
};

// Use in application code
MemoryRecorder mem_rec(10 * 1024 * 1024); // threshold: 10 MB

auto& pulse = app.make<PulseManager>();

auto entry = mem_rec.record("image_resize", bytes_used);
if (entry) {
    pulse.storage()->record(std::move(*entry));
}
```

> **C++ Note:** Unlike Laravel Pulse where custom recorders implement a `Recorder` contract and are auto-discovered, Caramel custom recorders are plain structs or classes with no required base class. You call `pulse.storage()->record()` directly to store their entries. This keeps the API composable without requiring virtual dispatch or reflection.

---

## Entries

The `Entry` struct is the fundamental data type. Every recorder produces `Entry` values; every storage backend consumes and returns them.

```cpp
#include <caramel/pulse/entry.hpp>
using namespace caramel::pulse;

// Entry fields:
struct Entry {
    EntryType    type;       // What kind of metric this is
    std::string  key;        // Identifier: route, SQL, job class, cache key
    int64_t      value;      // Duration (ms), count, 0/1, etc.
    int64_t      timestamp;  // Unix timestamp in seconds
};

// Construct with Entry::make() — timestamp is set to now automatically
Entry e = Entry::make(EntryType::Request, "GET /api/users 200", 42);
```

### Entry Types

| `EntryType` | `type_string()` | `key` format | `value` semantics |
|---|---|---|---|
| `Request` | `"request"` | `"METHOD path status"` | Duration in ms |
| `SlowQuery` | `"slow_query"` | SQL string (truncated to 200 chars) | Duration in ms |
| `Exception` | `"exception"` | Exception message (truncated to 200 chars) | Always `1` |
| `QueueJob` | `"queue_job"` | `"JobClass:success"` or `"JobClass:failed"` | Duration ms (negative if failed) |
| `CacheHit` | `"cache_hit"` | Cache key | Always `1` |
| `CacheMiss` | `"cache_miss"` | Cache key | Always `0` |

---

## Service Provider

`PulseServiceProvider` binds a singleton `PulseManager` into the Caramel container. It is auto-registered by `caramel install pulse`.

```cpp
#include <caramel/pulse/service_provider.hpp>
using namespace caramel::pulse;

// Auto-registered in bootstrap/providers.cpp:
app.provider<PulseServiceProvider>(configure_pulse());

// Resolve anywhere in the application:
auto& pulse = app.make<PulseManager>();

// Also resolvable by string key (for generic container lookups):
// "pulse"
// "caramel::pulse::PulseManager"
```

The service provider builds the storage backend based on `PulseConfig::storage_driver`. Currently `"memory"` and `"database"` both resolve to `InMemoryStorage`; pass a custom `std::shared_ptr<Storage>` directly to `PulseManager` when you need a different backend.

---

## Testing

`InMemoryStorage` makes Pulse easy to test without a database. Construct `PulseManager` directly in tests — no container or service provider required.

```cpp
#include <caramel/pulse/pulse.hpp>
#include <cassert>
using namespace caramel::pulse;

void test_slow_query_threshold() {
    PulseConfig cfg;
    cfg.slow_query_threshold_ms = 500;

    PulseManager pulse(std::make_shared<InMemoryStorage>(), cfg);

    // Fast query — should not be recorded
    pulse.record_query("SELECT 1", 200);
    assert(pulse.storage()->count(EntryType::SlowQuery) == 0);

    // Slow query — should be recorded
    pulse.record_query("SELECT * FROM orders", 750);
    assert(pulse.storage()->count(EntryType::SlowQuery) == 1);
}

void test_cache_hit_rate() {
    PulseManager pulse;

    pulse.record_cache("user:1", true);
    pulse.record_cache("user:2", true);
    pulse.record_cache("user:3", false);

    double rate = pulse.cache_hit_rate();
    assert(std::abs(rate - (2.0 / 3.0)) < 1e-9);
}

void test_dashboard_json() {
    PulseManager pulse;
    pulse.record_request("GET", "/", 200, 10);
    pulse.record_exception("oh no");

    Dashboard dash(pulse);
    std::string summary = dash.summary_json();

    assert(summary.find("\"requests\":1") != std::string::npos);
    assert(summary.find("\"exceptions\":1") != std::string::npos);
}
```

> **C++ Note:** Since `InMemoryStorage` is thread-safe (mutex-guarded), you can safely record entries from multiple threads in concurrent tests without additional synchronization.

---

## Disabling Pulse

Set `enabled = false` in your config to disable all recording globally:

```cpp
PulseConfig cfg;
cfg.enabled = false;
// All record_*() calls on PulseManager become no-ops.
// No entries are written to storage.
```

You can also disable recording for a specific request type by constructing a recorder with `enabled = false` and not storing the result:

```cpp
// Zero sampling: record no requests
PulseConfig cfg;
cfg.sample_rate = 0.0;
RequestRecorder rec(cfg);
// rec.record(...) always returns nullopt
```
