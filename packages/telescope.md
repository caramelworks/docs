# Caramel Telescope

Caramel Telescope is a debug assistant for your Caramel application. It provides insight into the requests coming into your application, the database queries being executed, log messages, cache interactions, mail, notifications, and fired events — all in a JSON-driven dashboard accessible over HTTP.

Telescope is a development-time tool. It records entries in-memory and surfaces them through a lightweight HTTP dashboard at `/telescope`.

---

## Installation

Install Telescope using the Caramel CLI:

```bash
caramel install telescope
```

This single command:

1. Adds `caramel/telescope` to `caramel.json`
2. Fetches the package source via CMake `FetchContent`
3. Auto-registers `TelescopeServiceProvider` in `bootstrap/providers.cpp`
4. Publishes the default configuration to `config/telescope.hpp`
5. Re-configures the CMake build to link `Caramel::telescope`

After installation, Telescope is active immediately. No manual wiring is needed.

> **C++ Note:** Unlike Laravel Telescope, which runs against a persistent database, Caramel Telescope uses an in-memory `EntryStorage` by default. All entries are lost when the process exits. This is intentional for the initial release — it keeps the dependency footprint zero and avoids SQLite linkage requirements in every project.

---

## Configuration

After installation, `config/telescope.hpp` is published to your project. Customize it freely:

```cpp
#include <caramel/telescope/config.hpp>

// config/telescope.hpp — customize as needed
inline caramel::telescope::Config configure_telescope() {
    caramel::telescope::Config cfg;

    // Dashboard URL prefix (default: "/telescope")
    cfg.path = "/telescope";

    // Storage driver: "memory" (default)
    cfg.driver = "memory";

    // Prune entries older than N hours (default: 24)
    cfg.prune_after_hours = 48;

    // Slow query threshold: queries >= this duration get a "slow" tag
    cfg.slow_query_threshold_ms = 100;

    // Per-watcher enable flags
    cfg.watchers.requests      = true;
    cfg.watchers.queries       = true;
    cfg.watchers.logs          = true;
    cfg.watchers.events        = true;
    cfg.watchers.cache         = true;
    cfg.watchers.mail          = true;
    cfg.watchers.notifications = true;

    return cfg;
}
```

Pass your configuration to the service provider in `bootstrap/providers.cpp`:

```cpp
#include <caramel/telescope/service_provider.hpp>
#include "config/telescope.hpp"

// In register_providers():
app.provider<caramel::telescope::TelescopeServiceProvider>(configure_telescope());
```

> **C++ Note:** In Laravel, Telescope configuration lives in `config/telescope.php` and is loaded at runtime by the framework's Config repository. In Caramel, configuration is a compile-time `Config` struct that is passed directly to the service provider constructor — removing any runtime reflection overhead.

---

## Service Provider

`TelescopeServiceProvider` registers all Telescope services as singletons in the container. It is auto-registered by `caramel install`. Its `register_services()` call creates:

| Service tag | Type | Description |
|---|---|---|
| `telescope.storage` | `EntryStorage` | Thread-safe in-memory entry store |
| `telescope.request_watcher` | `RequestWatcher` | Records HTTP requests |
| `telescope.query_watcher` | `QueryWatcher` | Records SQL queries |
| `telescope.log_watcher` | `LogWatcher` | Records log messages |
| `telescope.event_watcher` | `EventWatcher` | Records fired events |
| `telescope.cache_watcher` | `CacheWatcher` | Records cache operations |
| `telescope.mail_watcher` | `MailWatcher` | Records outgoing mail |
| `telescope.notification_watcher` | `NotificationWatcher` | Records sent notifications |
| `telescope.dashboard` | `Dashboard` | Serializes entries to JSON for the UI |
| `telescope.pruner` | `Pruner` | Removes old entries |

After `register_services()` is called you can retrieve any of these via the provider's typed accessors:

```cpp
#include <caramel/telescope/service_provider.hpp>

// Somewhere after boot — e.g. in a middleware or test:
using caramel::telescope::TelescopeServiceProvider;

auto& provider = /* resolve from container */;
auto storage   = provider.storage();
auto dashboard = provider.dashboard();
auto pruner    = provider.pruner();
```

---

## The Dashboard

The `Dashboard` class produces JSON responses for the Telescope inspection UI. Routes are registered automatically at the configured `path` prefix.

### Available Endpoints

| Route | Description |
|---|---|
| `GET /telescope/summary` | Count of entries per type |
| `GET /telescope/entries/{type}` | All entries for a type |
| `GET /telescope/entries/{type}/{id}` | Single entry by ID |

The `type` path segment is one of: `request`, `query`, `log`, `event`, `cache`, `mail`, `notification`, `exception`, `job`, `command`.

### Using the Dashboard Directly

```cpp
#include <caramel/telescope/dashboard.hpp>
#include <caramel/telescope/storage.hpp>
#include <iostream>

using namespace caramel::telescope;

auto storage = std::make_shared<EntryStorage>();

// Populate some entries...
storage->store(Entry{EntryType::Request, {{"method", "GET"}, {"uri", "/"}}});
storage->store(Entry{EntryType::Query,   {{"sql", "SELECT * FROM users"}}});

Dashboard dash(storage, "/telescope");

// Summary: {"request":1,"query":1,"log":0,...}
std::cout << dash.summary_json() << "\n";

// All request entries as a JSON array
std::cout << dash.entries_json("request") << "\n";

// Single entry by ID
auto all = storage->all();
std::cout << dash.entry_json(all[0].id) << "\n";
```

### JSON Entry Format

Each entry is serialized as:

```json
{
  "id": "1",
  "type": "request",
  "content": {
    "method": "GET",
    "uri": "/api/users",
    "status": "200",
    "duration_ms": "42"
  },
  "tags": ["slow"]
}
```

> **C++ Note:** All `content` values are stored as `std::string`. Numeric values such as `status` and `duration_ms` are converted with `std::to_string()` at record time and appear as JSON strings, not JSON numbers, in the dashboard output.

---

## Entries and Storage

### The `Entry` Type

```cpp
#include <caramel/telescope/entry.hpp>

using namespace caramel::telescope;

// Construct an entry manually:
Entry e{
    EntryType::Log,
    {{"level", "info"}, {"message", "Application started"}},
    {"startup", "info"}   // optional tags
};

// entry.id           — assigned by storage on store()
// entry.type         — EntryType enum value
// entry.content      — std::map<std::string, std::string>
// entry.tags         — std::vector<std::string>
// entry.recorded_at  — std::chrono::system_clock::time_point
```

### `EntryType` Values

```cpp
enum class EntryType {
    Request,
    Query,
    Log,
    Event,
    Cache,
    Mail,
    Notification,
    Exception,
    Job,
    Command,
};
```

Use `entry_type_name(type)` to get the lowercase string representation used in URLs and JSON.

### `EntryStorage`

`EntryStorage` is a thread-safe in-memory store. All public methods acquire an internal `std::mutex`.

```cpp
#include <caramel/telescope/storage.hpp>
#include <iostream>

using namespace caramel::telescope;

EntryStorage storage;

// Store an entry
storage.store(Entry{EntryType::Query, {{"sql", "SELECT 1"}, {"duration_ms", "5"}}});

// Count total entries
std::cout << storage.count() << "\n";  // 1

// Retrieve by type
auto queries = storage.for_type(EntryType::Query);

// Retrieve by tag
auto slow = storage.for_tag("slow");

// Find a single entry by its ID
auto found = storage.find("1");
if (found) {
    std::cout << found->content.at("sql") << "\n";
}

// All entries (returns a copy)
auto all = storage.all();

// Prune entries older than 1 hour
std::size_t removed = storage.prune(std::chrono::seconds{3600});

// Clear all entries
storage.clear();
```

> **C++ Note:** `EntryStorage::all()`, `for_type()`, and `for_tag()` all return copies of the matching entries, not references or views. This is deliberate — the internal `std::mutex` cannot be held across the return boundary safely. For high-frequency recording, prefer using the typed watcher accessors rather than calling `all()` in a hot path.

---

## Watchers

Watchers are thin recording adapters that accept domain-specific arguments and push a typed `Entry` into the shared `EntryStorage`. Each watcher can be enabled or disabled independently at construction time or at runtime via `set_enabled()`.

> **C++ Note:** In Laravel, watchers hook into framework events automatically via the event dispatcher. In Caramel, watchers are called explicitly at the instrumentation site. Automatic hooking of framework internals is planned for a future release.

### Request Watcher

Records HTTP request and response metadata.

```cpp
#include <caramel/telescope/watchers.hpp>
#include <caramel/telescope/storage.hpp>

using namespace caramel::telescope;

auto storage = std::make_shared<EntryStorage>();
RequestWatcher watcher(storage, /*enabled=*/true);

// Record a completed request:
// record(method, uri, http_status, duration_ms, optional_tags)
watcher.record("GET",  "/api/users", 200,  15);
watcher.record("POST", "/api/login", 401,   5, {"auth-failure"});
watcher.record("GET",  "/api/slow",  200, 320, {"slow"});
```

Recorded content keys: `method`, `uri`, `status`, `duration_ms`.

### Query Watcher

Records SQL query executions.

```cpp
QueryWatcher watcher(storage);

// record(sql, duration_ms, optional_tags)
watcher.record("SELECT * FROM users WHERE active = 1", 42);
watcher.record("INSERT INTO audit_log VALUES (?)",     3,  {"write"});
watcher.record("SELECT * FROM reports JOIN ...",       450, {"slow"});
```

Recorded content keys: `sql`, `duration_ms`.

> **C++ Note:** Caramel does not automatically tag slow queries with the `"slow"` tag. The `slow_query_threshold_ms` value in `Config` is a documentation convention — your middleware or ORM integration layer is responsible for comparing the duration against the threshold and passing `{"slow"}` as the tags vector when appropriate.

### Log Watcher

Records log entries.

```cpp
LogWatcher watcher(storage);

// record(level, message, optional_tags)
watcher.record("info",    "Application booted");
watcher.record("warning", "Config value missing, using default");
watcher.record("error",   "Database connection failed", {"db", "critical"});
```

Recorded content keys: `level`, `message`.

Conventional log levels (matching Caramel's logging component): `debug`, `info`, `notice`, `warning`, `error`, `critical`, `alert`, `emergency`.

### Event Watcher

Records application events fired through the event dispatcher.

```cpp
EventWatcher watcher(storage);

// record(event_name, payload_map, optional_tags)
watcher.record("UserRegistered", {{"user_id", "42"}, {"email", "alice@example.com"}});
watcher.record("OrderPlaced",    {{"order_id", "7"}, {"total", "99.95"}});
```

The `event_name` is automatically inserted into the `content` map under the key `"event"`. Additional payload entries are merged alongside it.

Recorded content keys: `event`, plus any keys from the payload map.

### Cache Watcher

Records cache hits, misses, writes, and deletes.

```cpp
CacheWatcher watcher(storage);

// record(cache_key, action, optional_tags)
watcher.record("user:1",   CacheWatcher::Action::Hit);
watcher.record("user:999", CacheWatcher::Action::Miss);
watcher.record("user:999", CacheWatcher::Action::Write);
watcher.record("session:abc", CacheWatcher::Action::Forget);
```

The `Action` enum has four members:

| Enum value | String stored |
|---|---|
| `Action::Hit` | `"hit"` |
| `Action::Miss` | `"miss"` |
| `Action::Write` | `"write"` |
| `Action::Forget` | `"forget"` |

Recorded content keys: `key`, `action`.

### Mail Watcher

Records outgoing mail.

```cpp
MailWatcher watcher(storage);

// record(to_address, subject, optional_tags)
watcher.record("alice@example.com", "Welcome to Caramel!");
watcher.record("bob@example.com",   "Password Reset",  {"transactional"});
```

Recorded content keys: `to`, `subject`.

### Notification Watcher

Records sent notifications across any channel.

```cpp
NotificationWatcher watcher(storage);

// record(notifiable, notification_class, channel, optional_tags)
watcher.record("User#1",  "NewMessageNotification",    "mail");
watcher.record("User#2",  "OrderShippedNotification",  "database");
watcher.record("User#42", "SecurityAlertNotification", "slack", {"security"});
```

Recorded content keys: `notifiable`, `notification`, `channel`.

### Enabling and Disabling Watchers at Runtime

All watchers inherit `Watcher::enabled()` and `Watcher::set_enabled()`:

```cpp
using namespace caramel::telescope;

auto storage = std::make_shared<EntryStorage>();
QueryWatcher watcher(storage, /*enabled=*/false);  // disabled at construction

// No entry recorded — watcher is disabled
watcher.record("SELECT 1", 1);
assert(storage->count() == 0);

// Re-enable at runtime
watcher.set_enabled(true);
watcher.record("SELECT 1", 1);
assert(storage->count() == 1);
```

---

## Tagging Entries

Every watcher's `record()` method accepts an optional `std::vector<std::string> tags` as its last parameter. Tags are stored on the entry and can be used for filtering via `EntryStorage::for_tag()`.

```cpp
using namespace caramel::telescope;

auto storage = std::make_shared<EntryStorage>();
QueryWatcher watcher(storage);

watcher.record("SELECT * FROM reports JOIN ...", 512, {"slow", "reports"});
watcher.record("SELECT 1", 1, {"health-check"});

// All slow entries across all types
auto slow = storage->for_tag("slow");   // 1 entry

// All health-check entries
auto hc   = storage->for_tag("health-check"); // 1 entry
```

Recommended tag conventions:

| Tag | Meaning |
|---|---|
| `"slow"` | Query or request exceeded the slow threshold |
| `"write"` | Mutating database query |
| `"critical"` | High-severity log entry |
| `"transactional"` | Mail/notification is transactional (not marketing) |
| `"auth-failure"` | Authentication-related failure |

---

## Pruning

`Pruner` removes entries from storage that are older than a configured maximum age. It delegates directly to `EntryStorage::prune()`.

```cpp
#include <caramel/telescope/pruning.hpp>
#include <caramel/telescope/storage.hpp>
#include <chrono>

using namespace caramel::telescope;

auto storage = std::make_shared<EntryStorage>();

// Keep entries for 48 hours
Pruner pruner(storage, std::chrono::hours{48});

// Execute pruning — returns count of removed entries
std::size_t removed = pruner.prune();

// Change max age at runtime
pruner.set_max_age(std::chrono::hours{72});

// Read current max age
auto age = pruner.max_age();  // std::chrono::hours
```

### Scheduled Pruning

The recommended pattern is to call `pruner.prune()` from a scheduled Caramel command:

```cpp
// In your app's scheduler setup (e.g. app/Console/Kernel.cpp):
schedule.call([&pruner]() {
    std::size_t n = pruner.prune();
    // optionally log: "Telescope: pruned N entries"
}).hourly();
```

> **C++ Note:** Unlike Laravel Telescope, which provides a first-class `telescope:prune` Artisan command, Caramel Telescope exposes `Pruner` as a plain class. You wire it into your scheduler or any periodic mechanism of your choice. This keeps the package free of Artisan command registration boilerplate until your application actually needs it.

---

## Authorization

Telescope should only be accessible in environments where it is safe to expose internal application data. By default, `TelescopeServiceProvider` registers the dashboard routes unconditionally.

### Restricting by Environment

The simplest approach is to only register the provider in non-production environments:

```cpp
// bootstrap/providers.cpp
#include <caramel/telescope/service_provider.hpp>
#include <cstdlib>

// In register_providers():
const char* env = std::getenv("APP_ENV");
if (env && std::string(env) != "production") {
    app.provider<caramel::telescope::TelescopeServiceProvider>();
}
```

### Restricting by IP

Gate dashboard routes by checking the remote address in a middleware:

```cpp
// In routes/web.cpp or bootstrap after provider registration:
router.middleware([](Request& req, Response& res, auto next) {
    // Allow only localhost
    if (req.ip() != "127.0.0.1" && req.ip() != "::1") {
        return res.status(403).body("Forbidden");
    }
    return next(req, res);
}, [&](auto& group) {
    group.get("/telescope/summary", [&dashboard](Request&, Response& res) {
        return res.json(dashboard->summary_json());
    });
    group.get("/telescope/entries/{type}", [&dashboard](Request& req, Response& res) {
        return res.json(dashboard->entries_json(req.param("type")));
    });
    group.get("/telescope/entries/{type}/{id}", [&dashboard](Request& req, Response& res) {
        return res.json(dashboard->entry_json(req.param("id")));
    });
});
```

### Restricting by User Role

If you are using an authentication guard, check the authenticated user inside the middleware:

```cpp
router.middleware("auth", [&dashboard](Request& req, Response& res, auto next) {
    auto user = req.user();
    if (!user || !user->has_role("developer")) {
        return res.status(403).json(R"({"error":"Unauthorized"})");
    }
    return next(req, res);
}, [&](auto& group) {
    group.get("/telescope/summary", [&dashboard](Request&, Response& res) {
        return res.json(dashboard->summary_json());
    });
});
```

> **C++ Note:** Laravel Telescope ships a built-in `gate` callback (`Telescope::auth(fn)`) that guards the dashboard. Caramel Telescope leaves authorization entirely to your application's routing middleware. This aligns with Caramel's philosophy of composable middleware rather than framework-internal gates.

---

## Custom Watchers

You can create your own watcher by extending `Watcher`:

```cpp
#include <caramel/telescope/watcher.hpp>
#include <caramel/telescope/entry.hpp>
#include <caramel/telescope/storage.hpp>

namespace myapp {

class RedisWatcher : public caramel::telescope::Watcher {
public:
    using caramel::telescope::Watcher::Watcher;

    void record(const std::string& command,
                const std::string& key,
                long duration_ms,
                std::vector<std::string> tags = {}) {
        if (!enabled_) return;
        caramel::telescope::Entry e{
            caramel::telescope::EntryType::Command,  // reuse Command type or add your own
            {{"command", command}, {"key", key},
             {"duration_ms", std::to_string(duration_ms)}},
            std::move(tags)
        };
        storage_->store(std::move(e));
    }
};

} // namespace myapp
```

Instantiate and use it alongside the standard watchers:

```cpp
auto storage      = provider.storage();
auto redis_watcher = std::make_shared<myapp::RedisWatcher>(storage, /*enabled=*/true);

// Later, instrument your Redis calls:
redis_watcher->record("GET", "user:42", 1);
redis_watcher->record("SET", "session:abc", 2, {"write"});
```

---

## Full Integration Example

The following example shows Telescope wired into a minimal Caramel application with request recording middleware and scheduled pruning:

```cpp
#include <caramel/application.hpp>
#include <caramel/telescope/telescope.hpp>
#include <chrono>
#include <cstdlib>

int main() {
    caramel::Application app;

    // Only enable Telescope outside production
    const char* raw_env = std::getenv("APP_ENV");
    std::string app_env = raw_env ? raw_env : "local";

    if (app_env != "production") {
        caramel::telescope::Config cfg;
        cfg.path                    = "/telescope";
        cfg.prune_after_hours       = 24;
        cfg.slow_query_threshold_ms = 100;

        app.provider<caramel::telescope::TelescopeServiceProvider>(cfg);
    }

    app.boot();

    // Resolve watcher and dashboard singletons
    auto& tsp      = app.resolve<caramel::telescope::TelescopeServiceProvider>();
    auto  req_w    = tsp.request_watcher();
    auto  query_w  = tsp.query_watcher();
    auto  log_w    = tsp.log_watcher();
    auto  dashboard = tsp.dashboard();
    auto  pruner    = tsp.pruner();

    // --- Global request recording middleware ---
    app.middleware([&req_w](auto& req, auto& res, auto next) {
        auto start = std::chrono::steady_clock::now();
        auto result = next(req, res);
        auto elapsed = std::chrono::duration_cast<std::chrono::milliseconds>(
            std::chrono::steady_clock::now() - start).count();
        req_w->record(req.method(), req.path(), res.status(), elapsed);
        return result;
    });

    // --- Application routes ---
    app.router().get("/api/users", [&query_w](auto& req, auto& res) {
        // Record the query before execution
        query_w->record("SELECT * FROM users", 12);
        return res.json(R"([{"id":1,"name":"Alice"}])");
    });

    // --- Dashboard routes (dev only) ---
    if (app_env != "production") {
        app.router().get("/telescope/summary", [&dashboard](auto& req, auto& res) {
            return res.json(dashboard->summary_json());
        });
        app.router().get("/telescope/entries/{type}", [&dashboard](auto& req, auto& res) {
            return res.json(dashboard->entries_json(req.param("type")));
        });
        app.router().get("/telescope/entries/{type}/{id}", [&dashboard](auto& req, auto& res) {
            return res.json(dashboard->entry_json(req.param("id")));
        });
    }

    // --- Hourly pruning ---
    app.scheduler().call([&pruner]() {
        pruner->prune();
    }).hourly();

    return app.run();
}
```

---

## Header Reference

| Header | Contents |
|---|---|
| `<caramel/telescope/telescope.hpp>` | All-in-one include; also defines `caramel::Telescope` namespace alias |
| `<caramel/telescope/entry.hpp>` | `EntryType`, `entry_type_name()`, `Entry` struct |
| `<caramel/telescope/storage.hpp>` | `EntryStorage` thread-safe store |
| `<caramel/telescope/watcher.hpp>` | `Watcher` base class |
| `<caramel/telescope/watchers.hpp>` | `RequestWatcher`, `QueryWatcher`, `LogWatcher`, `EventWatcher`, `CacheWatcher`, `MailWatcher`, `NotificationWatcher` |
| `<caramel/telescope/dashboard.hpp>` | `Dashboard` JSON serializer |
| `<caramel/telescope/pruning.hpp>` | `Pruner` |
| `<caramel/telescope/config.hpp>` | `Config` struct, `default_config()` |
| `<caramel/telescope/service_provider.hpp>` | `TelescopeServiceProvider` |

The convenience alias `caramel::Telescope` refers to `caramel::telescope`, so you can write:

```cpp
#include <caramel/telescope/telescope.hpp>

caramel::Telescope::Config cfg;
caramel::Telescope::EntryStorage storage;
caramel::Telescope::RequestWatcher watcher(
    std::make_shared<caramel::Telescope::EntryStorage>());
```

or use a standard `using` directive:

```cpp
using namespace caramel::telescope;

Config cfg;
EntryStorage storage;
RequestWatcher watcher(std::make_shared<EntryStorage>());
```
