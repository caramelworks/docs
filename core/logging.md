# Logging

Caramel's logging system is modelled after the PSR-3 log level hierarchy and Laravel's
channel-based `Log` facade. Logging is structured around three concepts:

- **Sinks** — destinations that receive formatted log records (file, stderr, memory, null).
- **Channels** — named loggers that filter by minimum level and fan out to one or more sinks.
- **LogManager** — a registry that creates `Logger` instances from named channels or stacks.

The global `Log` facade wraps a singleton `LogManager` and provides static shortcut methods
for the most common case of writing to the default channel.

---

## Includes

```cpp
#include <caramel/log/logger.hpp>

using namespace caramel::log;
```

All logging types live in the `caramel::log` namespace.

---

## Log Levels

Caramel defines eight log levels in ascending severity order:

| Level | Enum value | `level_name()` string |
|---|---|---|
| `Level::Debug` | 0 | `"DEBUG"` |
| `Level::Info` | 1 | `"INFO"` |
| `Level::Notice` | 2 | `"NOTICE"` |
| `Level::Warning` | 3 | `"WARNING"` |
| `Level::Error` | 4 | `"ERROR"` |
| `Level::Critical` | 5 | `"CRITICAL"` |
| `Level::Alert` | 6 | `"ALERT"` |
| `Level::Emergency` | 7 | `"EMERGENCY"` |

Channels suppress records below their configured minimum level, so setting a channel to
`Level::Warning` means only `Warning`, `Error`, `Critical`, `Alert`, and `Emergency`
records pass through.

> **C++ Note:** `Level` is a strongly-typed `enum class : int`. You can compare levels
> with `<`, `>`, etc.: `Level::Debug < Level::Warning` is `true`. The free function
> `level_name(Level)` returns a `const char *` suitable for embedding in log output.

---

## Log Record Format

Every log entry produces a line in this format:

```
[2026-12-02T15:04:05] channel.LEVEL: message {key=value, key2=value2}
```

The timestamp is ISO 8601 UTC (via `strftime`). Context key-value pairs appear in
curly braces after the message, omitted entirely when the context map is empty.

---

## Sink Types

### `StderrSink`

Writes formatted records to `stderr`. Thread-safe via an internal mutex.

```cpp
auto sink = std::make_shared<StderrSink>();
```

### `FileSink`

Appends formatted records to a file. Thread-safe. The file is opened in append mode;
writes are flushed on demand via `flush()`.

```cpp
auto sink = std::make_shared<FileSink>("storage/logs/app.log");
```

> **C++ Note:** `FileSink` throws `std::runtime_error` from its constructor if the
> file cannot be opened. Wrap creation in a try/catch during application bootstrap if
> the log path may not be writable.

### `NullSink`

Discards all records. Used in tests to suppress output.

```cpp
auto sink = std::make_shared<NullSink>();
```

### `MemorySink`

Captures records in memory for inspection in tests.

```cpp
auto sink = std::make_shared<MemorySink>();

logger.info("user logged in");

// Inspect captured records
auto records = sink->records();          // std::vector<LogRecord>
bool has_error = sink->has_level(Level::Error);
bool has_msg   = sink->has_message("user logged in");

sink->clear(); // reset for next test
```

---

## Channels

A `Channel` is a named logger that holds a minimum level filter and one or more sinks.

```cpp
// Create a channel and attach sinks
auto ch = std::make_shared<Channel>("app");
ch->add_sink(std::make_shared<FileSink>("storage/logs/app.log"))
  .add_sink(std::make_shared<StderrSink>());

// Set a minimum level (default: Debug — everything passes through)
ch->min_level(Level::Info);

// Create a Logger that writes to this channel
Logger log{{ch}};
log.info("Application started");
log.debug("This is suppressed because min_level is Info");
```

> **C++ Note:** `Channel::add_sink()` returns `Channel &` (fluent interface), so you
> can chain `.add_sink(...).min_level(...)`. The `Logger` constructor takes a
> `std::vector<std::shared_ptr<Channel>>`, so a single-channel logger is constructed
> with a brace-enclosed initializer list: `Logger{{ch}}`.

---

## Logger

`Logger` is the object you interact with to emit log records. Each `Logger` instance
carries its own context map (key-value pairs attached to every record it emits).

### All Eight Log Methods

```cpp
Logger log{{ch}};

log.debug    ("Detailed diagnostic information");
log.info     ("Application started on port 8080");
log.notice   ("Configuration reloaded");
log.warning  ("Disk space below 10%");
log.error    ("Failed to send email: connection refused");
log.critical ("Database connection pool exhausted");
log.alert    ("Intrusion attempt detected from 192.168.1.42");
log.emergency("Service is down. Immediate action required.");
```

---

## Logging with Context

Context is a map of string key-value pairs attached to every record emitted by a logger.
Context is included in the formatted output and preserved on `LogRecord::context`.

### `context()` — mutating

Adds key-value pairs to the logger's context in place. Subsequent log calls from the
same logger instance include this context.

```cpp
Logger log{{ch}};
log.context({{"user_id", "42"}, {"ip", "10.0.0.1"}});
log.info("login");   // record has user_id=42, ip=10.0.0.1
log.error("failed"); // same context persists
```

### `with_context()` — non-mutating copy

Returns a new `Logger` with merged context, without altering the original.

```cpp
Logger base_log{{ch}};
base_log.context({{"service", "api"}});

// Per-request logger with additional context
Logger req_log = base_log.with_context({
    {"request_id", "abc-123"},
    {"method",     req.method},
    {"path",       req.path},
});

req_log.info("Request received");
// Record has: service=api, request_id=abc-123, method=GET, path=/users

base_log.info("Still no request context here");
// Record has: service=api  (original is unchanged)
```

> **C++ Note:** `with_context()` creates a copy of the internal context map and
> channels vector. For long-lived loggers, prefer `with_context()` to create
> per-request scoped loggers rather than mutating a shared instance.

---

## `LogManager`

`LogManager` is the registry for named channels. Use it to configure and retrieve
loggers in your application bootstrap.

```cpp
LogManager mgr;

// Register channels
mgr.channel("app")
   .add_sink(std::make_shared<FileSink>("storage/logs/app.log"))
   .min_level(Level::Info);

mgr.channel("errors")
   .add_sink(std::make_shared<FileSink>("storage/logs/error.log"))
   .add_sink(std::make_shared<StderrSink>())
   .min_level(Level::Error);

mgr.channel("debug")
   .add_sink(std::make_shared<FileSink>("storage/logs/debug.log"))
   .min_level(Level::Debug);

// Set the default channel
mgr.set_default("app");

// Retrieve a Logger for the default channel
Logger log = mgr.logger();
log.info("Service started");

// Retrieve a Logger for a named channel
Logger err_log = mgr.driver("errors");
err_log.error("Startup error detected");
```

### `LogManager::driver(name)`

Returns a `Logger` writing to the named channel. If the channel has not been registered,
it is created with no sinks and no minimum level (all records discarded).

```cpp
Logger payments_log = mgr.driver("payments");
payments_log.info("Charge processed: $49.00");
```

---

## Writing to Multiple Channels: Stacks

A stack logger writes every record to all named channels simultaneously. This is useful
for routing the same log message to both a general log file and a specialized audit log.

```cpp
// Setup
LogManager mgr;
mgr.channel("app")
   .add_sink(std::make_shared<FileSink>("storage/logs/app.log"))
   .min_level(Level::Info);
mgr.channel("audit")
   .add_sink(std::make_shared<FileSink>("storage/logs/audit.log"))
   .min_level(Level::Notice);

// Create a stack logger
Logger log = mgr.stack({"app", "audit"});

// This record is delivered to both channels
log.notice("User alice deleted record #42");
```

Using the global `Log` facade for a stack:

```cpp
// Write to both "daily" and "slack" channels
Log::stack({"daily", "slack"}).critical("Payment processor is unreachable");
```

> **C++ Note:** Each channel in the stack applies its own minimum level filter
> independently. A record sent to the stack is delivered only to channels whose
> `min_level` is at or below the record's level. In the example above, a `Debug`
> record would reach `app` (min Info — suppressed) but also `audit` (min Notice —
> suppressed). A `Notice` record reaches `audit` but not an Info-only channel.

---

## The Global `Log` Facade

The `Log` class wraps a process-wide singleton `LogManager` with static methods. It is
convenient for quick logging without passing a logger instance through the call stack.

```cpp
#include <caramel/log/logger.hpp>

using namespace caramel::log;

// Write to the default channel
Log::debug    ("Cache miss for key: user:42");
Log::info     ("User alice signed in");
Log::notice   ("Config file reloaded");
Log::warning  ("Response time exceeded 500ms");
Log::error    ("Could not connect to Redis");
Log::critical ("All database connections failed");
Log::alert    ("Brute-force login attempt from 203.0.113.0");
Log::emergency("Service completely down — restarting");
```

### `Log::channel(name)` — write to a specific channel

```cpp
Log::channel("payments").info("Subscription renewed for user 99");
Log::channel("security").warning("Invalid CSRF token from 10.0.0.5");
```

### `Log::stack(names)` — write to multiple channels

```cpp
Log::stack({"app", "slack"}).critical("Disk full on node-3");
```

### `Log::with_context(ctx)` — structured logging on the default channel

```cpp
Log::with_context({
    {"user_id",    "42"},
    {"action",     "password_reset"},
    {"ip_address", req.remote_addr},
}).info("Password reset email sent");
```

### `Log::flush()`

Flush all sink buffers across all channels registered with the global manager.

```cpp
// At the end of a request or before process shutdown:
Log::flush();
```

---

## Configuring Log Channels

Configure channels during your application bootstrap, typically in a service provider:

```cpp
class LoggingProvider : public caramel::ServiceProvider {
public:
    void register_services(caramel::Container &app) override {
        auto &mgr = caramel::log::Log::manager();

        // Default application channel: info and above, file only
        mgr.channel("app")
           .add_sink(std::make_shared<caramel::log::FileSink>(
               "storage/logs/caramel.log"))
           .min_level(caramel::log::Level::Info);

        // Error channel: errors and above, file + stderr
        mgr.channel("errors")
           .add_sink(std::make_shared<caramel::log::FileSink>(
               "storage/logs/error.log"))
           .add_sink(std::make_shared<caramel::log::StderrSink>())
           .min_level(caramel::log::Level::Error);

        // Debug channel: everything, separate file (disable in production)
        mgr.channel("debug")
           .add_sink(std::make_shared<caramel::log::FileSink>(
               "storage/logs/debug.log"))
           .min_level(caramel::log::Level::Debug);

        mgr.set_default("app");
    }
};
```

---

## Daily Log Rotation

The `FileSink` appends to a fixed path; it does not rotate files automatically. For
daily log rotation, generate a date-stamped filename at bootstrap time:

```cpp
#include <caramel/log/logger.hpp>
#include <chrono>
#include <ctime>
#include <string>

std::string dated_log_path(const std::string &prefix) {
    auto now  = std::chrono::system_clock::to_time_t(
                    std::chrono::system_clock::now());
    char buf[16];
    std::strftime(buf, sizeof(buf), "%Y-%m-%d", std::gmtime(&now));
    return "storage/logs/" + prefix + "-" + buf + ".log";
}

// In bootstrap:
auto &mgr = caramel::log::Log::manager();
mgr.channel("daily")
   .add_sink(std::make_shared<caramel::log::FileSink>(
       dated_log_path("app")))   // e.g. storage/logs/app-2026-12-02.log
   .min_level(caramel::log::Level::Debug);
```

> **C++ Note:** The log file path is resolved once at construction time. Each
> application restart generates a new filename reflecting the current date. For
> long-running processes, restart the application or implement a custom `Sink` that
> reopens the file when the date changes.

---

## Using `MemorySink` in Tests

In unit and integration tests, attach a `MemorySink` to capture and assert on log output:

```cpp
#include <caramel/log/logger.hpp>

using namespace caramel::log;

// Arrange
auto sink = std::make_shared<MemorySink>();
auto ch   = std::make_shared<Channel>("test");
ch->add_sink(sink);
Logger log{{ch}};

// Act
log.warning("disk space low");
log.error("write failed");

// Assert
auto records = sink->records();
assert(records.size() == 2);
assert(records[0].level   == Level::Warning);
assert(records[0].message == "disk space low");
assert(sink->has_level(Level::Error));
assert(sink->has_message("write failed"));
assert(!sink->has_message("missing"));

// Reset between tests
sink->clear();
assert(sink->records().empty());
```

---

## Full Example: Per-Request Logging

```cpp
#include <caramel/log/logger.hpp>
#include <caramel/http.hpp>
#include <chrono>
#include <string>

using namespace caramel;
using namespace caramel::log;

// Middleware that attaches a per-request logger with structured context
Response logging_middleware(const Request &req, Application::Next next) {
    // Build a request-scoped logger from the global default channel
    Logger log = Log::with_context({
        {"method",      req.method},
        {"path",        req.path},
        {"remote_addr", req.remote_addr},
    });

    auto t0 = std::chrono::steady_clock::now();
    log.info("Request started");

    Response resp = next();

    auto t1 = std::chrono::steady_clock::now();
    auto ms  = std::chrono::duration_cast<std::chrono::milliseconds>(t1 - t0).count();

    log.with_context({
        {"status",      std::to_string(resp.status)},
        {"duration_ms", std::to_string(ms)},
    }).info("Request completed");

    return resp;
}
```

---

## Summary

| API | Description |
|---|---|
| `Log::debug(msg)` ... `Log::emergency(msg)` | Write to the default channel (static) |
| `Log::channel(name)` | Logger for a named channel |
| `Log::stack(names)` | Logger that fans out to multiple channels |
| `Log::with_context(ctx)` | Logger copy with merged context on default channel |
| `Log::flush()` | Flush all channel sinks |
| `Log::manager()` | Access the global `LogManager` |
| `LogManager::channel(name)` | Get or create a named `Channel` |
| `LogManager::set_default(name)` | Set the default channel name |
| `LogManager::driver(name)` | Logger for a named channel |
| `LogManager::stack(names)` | Logger for a channel stack |
| `Logger::context(ctx)` | Mutate this logger's context |
| `Logger::with_context(ctx)` | Non-mutating copy with extra context |
| `FileSink(path)` | Append to a file |
| `StderrSink` | Write to stderr |
| `NullSink` | Discard all records |
| `MemorySink` | Capture records for testing |
