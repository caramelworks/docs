# Caramel Horizon

## Introduction

Caramel Horizon provides a beautiful queue-monitoring dashboard and auto-scaling worker supervisor for Caramel's queue system. It gives you full visibility into your job throughput, failure rates, wait times, and worker pool health — all from a JSON API you wire into your application routes, or inspect programmatically in C++.

Horizon is the C++ counterpart to Laravel Horizon. Because Caramel workers are **threads** rather than separate processes, Horizon's supervisor manages a pool of `std::thread` workers per queue within your application process. This makes startup and teardown faster and avoids inter-process communication overhead, at the cost of sharing a single process address space.

> **C++ Note:** Laravel Horizon spawns and monitors child processes via `pcntl_fork`. Caramel Horizon uses `std::thread` worker pools inside the application process. There is no separate `horizon` daemon binary — the supervisor runs embedded in your server or queue-worker executable. This means a single crash can take down all workers; use a process manager such as systemd or supervisord to guard the outer process.

---

## Installation

```bash
caramel install horizon
```

This single command:

1. Adds `caramel/horizon` to `caramel.json`.
2. Fetches the package source via CMake `FetchContent`.
3. Registers `HorizonServiceProvider` in `bootstrap/providers.cpp`.
4. Publishes the default configuration to `config/horizon.hpp`.
5. Re-configures the CMake build to link `Caramel::horizon`.

After installation you can verify the package is listed:

```bash
caramel packages
# caramel/horizon  0.1.0  installed
```

To remove Horizon:

```bash
caramel remove horizon
```

---

## Configuration

The installer publishes a default configuration to `config/horizon.hpp`. This is a plain C++ header you edit directly — no YAML or JSON parsing is required at runtime.

```cpp
// config/horizon.hpp
#pragma once
#include <caramel/horizon/config.hpp>

inline caramel::horizon::Config configure_horizon()
{
    using caramel::horizon::BalanceStrategy;

    caramel::horizon::Config cfg;

    cfg.environment      = "production";
    cfg.dark_mode        = false;
    cfg.trim_recent_jobs = 60;      // minutes to keep recent job records
    cfg.trim_failed_jobs = 10080;   // minutes to keep failed job records (7 days)
    cfg.memory_limit     = "64";    // MB per worker thread

    // --- production supervisor ---
    cfg.environments["production"] = {
        .connection          = "default",
        .queue               = "default,emails,payments",
        .balance             = BalanceStrategy::Auto,
        .workers             = 4,
        .min_processes       = 2,
        .max_processes       = 20,
        .tries               = 3,
        .timeout             = 60,
        .sleep               = 3,
        .nice                = 0,
        .auto_scaling_enabled = true,
    };

    // --- local supervisor ---
    cfg.environments["local"] = {
        .connection          = "default",
        .queue               = "default",
        .balance             = BalanceStrategy::Simple,
        .workers             = 1,
        .min_processes       = 1,
        .max_processes       = 3,
        .tries               = 1,
        .timeout             = 30,
        .sleep               = 1,
        .auto_scaling_enabled = false,
    };

    return cfg;
}
```

> **C++ Note:** Laravel Horizon stores configuration in `config/horizon.php` as a plain PHP array. Caramel uses a typed C++ struct (`caramel::horizon::Config`) so misconfiguration is caught at compile time rather than at runtime.

### Configuration Reference

| Field | Type | Default | Description |
|---|---|---|---|
| `environment` | `std::string` | `"production"` | Active environment name |
| `dark_mode` | `bool` | `false` | Enable dark mode in the dashboard UI |
| `trim_recent_jobs` | `int` | `60` | Minutes to retain recent job history |
| `trim_failed_jobs` | `int` | `10080` | Minutes to retain failed job records |
| `memory_limit` | `std::string` | `"64"` | MB limit per worker (advisory) |
| `environments` | `unordered_map` | see defaults | Named supervisor configurations |

### `SupervisorConfig` Reference

| Field | Type | Default | Description |
|---|---|---|---|
| `connection` | `std::string` | `"default"` | Queue connection name |
| `queue` | `std::string` | `"default"` | Comma-separated queue priority list |
| `balance` | `BalanceStrategy` | `Auto` | Worker balancing strategy |
| `workers` | `int` | `1` | Initial worker count |
| `min_processes` | `int` | `1` | Minimum workers (auto-scaler lower bound) |
| `max_processes` | `int` | `10` | Maximum workers (auto-scaler upper bound) |
| `tries` | `int` | `3` | Maximum job attempts before marking failed |
| `timeout` | `int` | `60` | Seconds before a job is considered timed out |
| `sleep` | `int` | `3` | Seconds to sleep when queue is empty |
| `nice` | `int` | `0` | Thread scheduling priority (0 = normal) |
| `auto_scaling_enabled` | `bool` | `true` | Enable automatic worker scaling |

### Balance Strategies

```cpp
#include <caramel/horizon/config.hpp>

using caramel::horizon::BalanceStrategy;

// Auto — Horizon inspects pending job depth and scales workers up/down automatically.
// This is the recommended strategy for production.
BalanceStrategy::Auto

// Simple — Workers are assigned to queues in round-robin order.
// Use when queue depths are predictable.
BalanceStrategy::Simple

// False — No balancing. Static worker counts are used exactly as configured.
BalanceStrategy::False
```

---

## Service Provider

After `caramel install horizon`, your `bootstrap/providers.cpp` will contain:

```cpp
#include <caramel/horizon/service_provider.hpp>

// inside register_providers():
app.provider<caramel::horizon::HorizonServiceProvider>();
```

The `HorizonServiceProvider` registers three singletons into the IoC container:

| Type | Key | Description |
|---|---|---|
| `caramel::horizon::MetricsStore` | `caramel::horizon::MetricsStore` | Global thread-safe metrics collector |
| `caramel::horizon::Supervisor` | `caramel::horizon::Supervisor` | Worker pool manager |
| `caramel::horizon::DashboardHandler` | `caramel::horizon::DashboardHandler` | JSON API route handlers |

You can resolve them from the container anywhere in your application:

```cpp
#include <caramel/horizon/horizon.hpp>
#include <caramel/app.hpp>

auto& metrics  = *app.make<caramel::horizon::MetricsStore>();
auto& sup      = *app.make<caramel::horizon::Supervisor>();
auto& dash     = *app.make<caramel::horizon::DashboardHandler>();
```

---

## Supervisors

A `Supervisor` manages a pool of worker threads, each of which pulls jobs from a named queue using a callback you provide. The callback returns `true` if it processed a job, or `false` if the queue was empty (causing the worker to sleep for `cfg.sleep` seconds).

### Starting a Supervisor

```cpp
#include <caramel/horizon/supervisor.hpp>
#include <caramel/horizon/config.hpp>

using namespace caramel::horizon;

SupervisorConfig cfg{
    .connection = "default",
    .queue      = "emails",
    .workers    = 4,
    .min_processes = 2,
    .max_processes = 10,
    .tries      = 3,
    .timeout    = 60,
    .sleep      = 3,
};

Supervisor sup(cfg);

// Supply the callback that fetches and processes one job.
// Return true if a job was handled, false if the queue was empty.
sup.on_work([](const std::string& queue) -> bool {
    // Fetch one job from your queue backend
    auto job = queue_backend::pop(queue);
    if (!job) return false;

    job->handle();
    return true;
});

// Start 4 worker threads on the "emails" queue.
sup.start();

// ... application runs ...

// Graceful shutdown: waits for all workers to finish their current job.
sup.stop();
```

> **C++ Note:** In Laravel Horizon `start()` launches child processes via `pcntl_fork`. In Caramel, `start()` launches `std::thread` workers inside the current process. The `Supervisor` destructor calls `stop()` automatically, so RAII applies — but you should call `stop()` explicitly before process exit to ensure clean join.

### Multiple Queues

Create one `Supervisor` per queue (or queue group) with different priorities:

```cpp
using namespace caramel::horizon;

SupervisorConfig high_cfg{
    .queue   = "payments",
    .workers = 8,
    .min_processes = 4,
    .max_processes = 20,
};

SupervisorConfig low_cfg{
    .queue   = "notifications",
    .workers = 2,
    .min_processes = 1,
    .max_processes = 5,
};

Supervisor high_sup(high_cfg);
Supervisor low_sup(low_cfg);

auto work_fn = [](const std::string& q) -> bool {
    return dispatch_one_job(q);
};

high_sup.on_work(work_fn).start();
low_sup.on_work(work_fn).start();
```

### Pausing and Resuming

```cpp
using namespace caramel::horizon;

Supervisor sup(cfg);
sup.on_work(work_fn);
sup.start();

// Pause: workers finish their current job and then wait.
sup.pause();

// Deploy code, run migrations, etc.

// Resume: workers start picking up jobs again.
sup.resume();
```

### Inspecting Worker State

```cpp
using namespace caramel::horizon;

// Total active (non-stopped) worker count.
int count = sup.worker_count();

// Detailed snapshot of every worker thread.
std::vector<WorkerInfo> workers = sup.worker_infos();
for (const auto& w : workers) {
    // w.id        — integer worker ID
    // w.queue     — queue name this worker pulls from
    // w.status    — WorkerStatus::{Idle, Running, Paused, Stopped}
    // w.processed — jobs completed by this worker
    // w.failed    — jobs that threw an exception in this worker
}
```

### Manual Scaling

```cpp
using namespace caramel::horizon;

// Scale the "emails" queue to exactly 6 workers.
sup.scale(6, "emails");

// Scale the default queue (from SupervisorConfig::queue) to 3 workers.
sup.scale(3);
```

---

## Metrics

`MetricsStore` is a thread-safe, in-process metrics collector. Workers call its record methods as jobs pass through the lifecycle. You can also call these methods directly when integrating with an existing queue system.

### Recording Job Lifecycle Events

```cpp
#include <caramel/horizon/metrics.hpp>

using namespace caramel::horizon;

MetricsStore& metrics = MetricsStore::instance();

// When a job is pushed onto the queue.
metrics.record_pushed("emails");

// When a worker picks up the job (pass wait time in milliseconds).
metrics.record_started("emails", wait_ms);

// When the job completes successfully (pass execution time in milliseconds).
metrics.record_processed("emails", runtime_ms);

// When the job fails (throws or exceeds max tries).
metrics.record_failed("emails");
```

> **C++ Note:** Laravel Horizon stores metrics in Redis. Caramel's `MetricsStore` is an in-process, in-memory store using `std::atomic` counters and a `std::mutex`-protected rolling window. Metrics are lost on process restart. For persistent metrics, snapshot them periodically and write to your database.

### Using `JobTimer` for Automatic Timing

`JobTimer` is an RAII helper that records wait time, runtime, and success/failure automatically:

```cpp
#include <caramel/horizon/metrics.hpp>

using namespace caramel::horizon;

// enqueued_at_ms is the Unix-millisecond timestamp when the job was pushed.
int64_t enqueued_at_ms = /* from job payload */;

{
    JobTimer timer(MetricsStore::instance(), "emails", enqueued_at_ms);

    try {
        process_email_job(job);
        // timer destructor records: record_processed("emails", elapsed_ms)
    } catch (...) {
        timer.mark_failed();
        // timer destructor records: record_failed("emails")
        throw;
    }
}
```

### Reading Metrics

```cpp
using namespace caramel::horizon;

MetricsStore& metrics = MetricsStore::instance();

// Snapshot for a single queue.
MetricSnapshot snap = metrics.snapshot("emails");
// snap.name           — "emails"
// snap.processed      — total jobs completed (all time)
// snap.failed         — total jobs failed (all time)
// snap.throughput     — jobs completed in the last 60 seconds (jobs/min)
// snap.avg_wait_ms    — rolling average wait time in milliseconds
// snap.avg_runtime_ms — rolling average execution time in milliseconds
// snap.pending        — current estimated pending job count

// Snapshot all tracked queues at once.
std::vector<MetricSnapshot> all = metrics.all_snapshots();

// Reset metrics for a specific queue (useful in tests).
metrics.reset("emails");

// Reset all metrics.
metrics.reset();
```

### `MetricSnapshot` Fields

| Field | Type | Description |
|---|---|---|
| `name` | `std::string` | Queue or job class name |
| `processed` | `int64_t` | Total jobs completed since last reset |
| `failed` | `int64_t` | Total jobs failed since last reset |
| `throughput` | `double` | Jobs completed in the last 60-second window |
| `avg_wait_ms` | `double` | Rolling average wait time (enqueue → start) in ms |
| `avg_runtime_ms` | `double` | Rolling average job execution time in ms |
| `pending` | `int64_t` | Estimated pending job count (pushed minus started) |

---

## Dashboard

`DashboardHandler` provides a set of JSON API handlers that you wire into your Caramel router. There is no built-in HTML frontend — the JSON API is the stable interface, and you can connect any frontend to it (or use the reference React dashboard shipped separately).

### Mounting Dashboard Routes

```cpp
#include <caramel/horizon/dashboard.hpp>
#include <caramel/horizon/supervisor.hpp>
#include <caramel/horizon/metrics.hpp>

using namespace caramel::horizon;

// Resolve from the container (after caramel install horizon):
auto& dash = *app.make<DashboardHandler>();

// Or construct manually:
Supervisor* sup     = /* your supervisor */;
MetricsStore* store = &MetricsStore::instance();
DashboardHandler dash(sup, store);

// Wire handlers into your Caramel router.
router.get("/horizon/api/metrics",        dash.metrics_handler());
router.get("/horizon/api/metrics/{queue}", dash.queue_metrics_handler());
router.get("/horizon/api/workers",        dash.workers_handler());
router.get("/horizon/api/stats",          dash.stats_handler());
router.post("/horizon/api/pause",         dash.pause_handler());
router.post("/horizon/api/resume",        dash.resume_handler());
```

The route prefix constant `caramel::horizon::kHorizonPrefix` equals `"/horizon"` and is available for use with Caramel route groups:

```cpp
#include <caramel/horizon/dashboard.hpp>

using namespace caramel::horizon;

router.prefix(kHorizonPrefix, [&](auto& group) {
    group.middleware("auth", [&](auto& protected_group) {
        protected_group.get("/api/metrics", dash.metrics_handler());
        protected_group.get("/api/workers", dash.workers_handler());
        protected_group.get("/api/stats",   dash.stats_handler());
        protected_group.post("/api/pause",  dash.pause_handler());
        protected_group.post("/api/resume", dash.resume_handler());
    });
});
```

### Dashboard API Reference

| Method | Path | Handler | Description |
|---|---|---|---|
| `GET` | `/horizon/api/metrics` | `metrics_handler()` | JSON array of `MetricSnapshot` for all queues |
| `GET` | `/horizon/api/metrics/{queue}` | `queue_metrics_handler()` | `MetricSnapshot` for one queue |
| `GET` | `/horizon/api/workers` | `workers_handler()` | JSON array of `WorkerInfo` |
| `GET` | `/horizon/api/stats` | `stats_handler()` | Aggregate totals across all queues |
| `POST` | `/horizon/api/pause` | `pause_handler()` | Pause all workers |
| `POST` | `/horizon/api/resume` | `resume_handler()` | Resume paused workers |

### Example API Responses

**`GET /horizon/api/stats`**

```json
{
  "total_processed":  14230,
  "total_failed":     42,
  "total_pending":    87,
  "total_throughput": 320.0,
  "workers":          8,
  "queues":           3
}
```

**`GET /horizon/api/metrics`**

```json
[
  {
    "name":           "emails",
    "processed":      9400,
    "failed":         12,
    "throughput":     180.0,
    "avg_wait_ms":    43.2,
    "avg_runtime_ms": 210.5,
    "pending":        31
  },
  {
    "name":           "payments",
    "processed":      4830,
    "failed":         30,
    "throughput":     140.0,
    "avg_wait_ms":    12.1,
    "avg_runtime_ms": 95.3,
    "pending":        56
  }
]
```

**`GET /horizon/api/workers`**

```json
[
  { "id": 0, "queue": "emails",   "status": "running", "processed": 1200, "failed": 2 },
  { "id": 1, "queue": "emails",   "status": "idle",    "processed": 940,  "failed": 0 },
  { "id": 2, "queue": "payments", "status": "running", "processed": 603,  "failed": 1 }
]
```

### Protecting the Dashboard

Horizon's dashboard routes should be gated behind authentication. The recommended pattern is an `auth` middleware check in your routes file:

```cpp
router.prefix("/horizon", [&](auto& group) {
    group.middleware("auth", [&](auto& authed) {
        authed.get("/api/stats",   dash.stats_handler());
        authed.get("/api/metrics", dash.metrics_handler());
        authed.get("/api/workers", dash.workers_handler());
        authed.post("/api/pause",  dash.pause_handler());
        authed.post("/api/resume", dash.resume_handler());
    });
});
```

For production you may also want an IP-allowlist middleware or a role check:

```cpp
router.prefix("/horizon", [&](auto& group) {
    group.middleware({"auth", "role:admin"}, [&](auto& admin) {
        admin.get("/api/stats",   dash.stats_handler());
        // ...
    });
});
```

> **C++ Note:** Laravel Horizon ships a built-in `gate` callback (`Horizon::auth`). Caramel delegates access control entirely to Caramel middleware and the standard `auth` guard — no Horizon-specific gate callback is needed.

---

## Auto-Scaling

`AutoScaler` examines `MetricsStore` data and advises the `Supervisor` to add or remove workers. It is the C++ equivalent of Laravel Horizon's auto-balancing algorithm.

### How It Works

1. For each queue, the auto-scaler reads the current pending job count from `MetricsStore`.
2. If `pending > scale_up_threshold * current_workers`, it scales up (capped at `max_processes`).
3. If `pending == 0` and `current_workers > min_processes`, it scales down to `min_processes`.
4. Otherwise it leaves the worker count unchanged.

### Standalone Usage

```cpp
#include <caramel/horizon/auto_scaler.hpp>

using namespace caramel::horizon;

AutoScaler::Options opts{
    .min_processes         = 2,
    .max_processes         = 20,
    .scale_up_threshold    = 5,   // add a worker per 5 pending jobs
    .scale_down_cooldown   = 10,  // seconds idle before removing a worker
    .max_throughput_per_worker = 50.0,
};

MetricsStore& metrics = MetricsStore::instance();
AutoScaler scaler(opts, &metrics);

// Inspect a single scaling decision without applying it.
ScalingDecision d = scaler.decide("emails", /*current_workers=*/4);

if (d.needs_scale_up()) {
    std::cout << "Scale UP  " << d.queue
              << ": " << d.current_workers << " -> " << d.target_workers
              << " (" << d.reason << ")\n";
} else if (d.needs_scale_down()) {
    std::cout << "Scale DOWN " << d.queue
              << ": " << d.current_workers << " -> " << d.target_workers
              << " (" << d.reason << ")\n";
} else {
    std::cout << "No change for " << d.queue << "\n";
}
```

### Applying Decisions to a Supervisor

```cpp
using namespace caramel::horizon;

AutoScaler scaler(opts, &metrics);
Supervisor sup(sup_cfg);
sup.on_work(work_fn);
sup.start();

// balance(supervisor) inspects all queues the supervisor tracks,
// computes decisions, and calls supervisor.scale() automatically.
std::vector<ScalingDecision> decisions = scaler.balance(sup);

for (const auto& d : decisions) {
    if (!d.no_change()) {
        std::printf("[horizon] scaled %s: %d -> %d  (%s)\n",
            d.queue.c_str(), d.current_workers,
            d.target_workers, d.reason.c_str());
    }
}
```

### Custom Scale Function

If you manage workers outside of a `Supervisor` you can pass a custom scale callback:

```cpp
using namespace caramel::horizon;

std::unordered_map<std::string, int> current_counts = {
    {"emails",   4},
    {"payments", 2},
};

scaler.balance(current_counts, [](const std::string& queue, int target) {
    my_pool_manager::set_workers(queue, target);
});
```

### Periodic Auto-Scaling Loop

Integrate the auto-scaler into a background timer or scheduler:

```cpp
#include <caramel/horizon/auto_scaler.hpp>
#include <thread>
#include <chrono>

using namespace caramel::horizon;

std::atomic<bool> running{true};

std::thread scaling_thread([&]() {
    AutoScaler scaler({
        .min_processes      = 2,
        .max_processes      = 20,
        .scale_up_threshold = 5,
    });
    while (running.load()) {
        scaler.balance(sup);
        std::this_thread::sleep_for(std::chrono::seconds(5));
    }
});

// On shutdown:
running = false;
scaling_thread.join();
```

> **C++ Note:** Laravel Horizon runs the balancer loop inside a long-lived supervisor process. In Caramel you must start the loop yourself — typically in a dedicated thread or by integrating with Caramel's `Scheduler`. Horizon does not start this loop automatically; you opt in explicitly to retain control of the scheduling interval.

### `ScalingDecision` Fields

| Field | Type | Description |
|---|---|---|
| `queue` | `std::string` | Queue name the decision applies to |
| `current_workers` | `int` | Workers active before scaling |
| `target_workers` | `int` | Workers the auto-scaler recommends |
| `reason` | `std::string` | Human-readable explanation |

| Method | Returns | Description |
|---|---|---|
| `needs_scale_up()` | `bool` | `target_workers > current_workers` |
| `needs_scale_down()` | `bool` | `target_workers < current_workers` |
| `no_change()` | `bool` | `target_workers == current_workers` |

---

## Notifications

Horizon does not ship a notification driver of its own — it integrates with Caramel's `Notification` system. You can send alerts when queues back up or failure rates spike by polling metrics in a scheduled command.

### Failed-Job Threshold Notification

```cpp
// In a Caramel scheduled command or scheduler callback:
#include <caramel/horizon/metrics.hpp>
#include <caramel/notifications/mail.hpp>

using namespace caramel::horizon;

MetricsStore& metrics = MetricsStore::instance();
auto snap = metrics.snapshot("payments");

if (snap.failed > 100) {
    app.make<caramel::Notifier>()->send(
        admin_user,
        caramel::mail::Message{}
            .subject("Horizon: payment queue failure spike")
            .line("Failed job count has exceeded 100 on the payments queue.")
            .line("Failed: " + std::to_string(snap.failed))
            .line("Throughput: " + std::to_string(snap.throughput) + " jobs/min")
    );
}
```

### Queue Depth Notification

```cpp
auto snap = metrics.snapshot("emails");

if (snap.pending > 1000) {
    // Notify ops team via Slack, PagerDuty, etc.
    app.make<caramel::Notifier>()->send(
        ops_channel,
        caramel::slack::Message{}
            .text(":warning: Horizon: emails queue depth is " +
                  std::to_string(snap.pending) + " — consider scaling up workers.")
    );
}
```

---

## Running Horizon in Production

### Recommended Setup

Because Horizon workers run as threads inside your process, deploy it as a long-running background binary (separate from your HTTP server):

```bash
# Start the queue-worker binary (which boots Horizon inside it)
./my-app queue:work &

# Or, with systemd:
# /etc/systemd/system/my-app-horizon.service
```

A minimal systemd unit:

```ini
[Unit]
Description=Caramel Horizon Queue Workers
After=network.target

[Service]
User=www-data
WorkingDirectory=/var/www/my-app
ExecStart=/var/www/my-app/build/my-app queue:work
Restart=on-failure
RestartSec=5s
KillSignal=SIGTERM
TimeoutStopSec=30

[Install]
WantedBy=multi-user.target
```

### Graceful Shutdown

Call `sup.stop()` in your signal handler to let workers finish current jobs before the process exits:

```cpp
#include <csignal>
#include <caramel/horizon/supervisor.hpp>

static caramel::horizon::Supervisor* g_sup = nullptr;

void handle_sigterm(int) {
    if (g_sup) g_sup->stop();
}

int main() {
    // ...
    caramel::horizon::Supervisor sup(cfg);
    g_sup = &sup;
    std::signal(SIGTERM, handle_sigterm);
    std::signal(SIGINT,  handle_sigterm);

    sup.on_work(work_fn);
    sup.start();

    // Block until stop() is called by the signal handler.
    while (sup.worker_count() > 0) {
        std::this_thread::sleep_for(std::chrono::milliseconds(100));
    }
}
```

### Pausing Before Deployment

```bash
# Via the Horizon HTTP API (requires a running instance):
curl -X POST https://my-app.example.com/horizon/api/pause \
     -H "Authorization: Bearer $TOKEN"

# Deploy your new binary...

curl -X POST https://my-app.example.com/horizon/api/resume \
     -H "Authorization: Bearer $TOKEN"
```

---

## Testing

Caramel Horizon components are plain C++ classes with no global state required (the `MetricsStore` singleton is opt-in — construct `MetricsStore store;` locally in tests). The test file at `packages/horizon/tests/horizon.cpp` illustrates all patterns.

### Testing Metrics

```cpp
#include <caramel/horizon/metrics.hpp>

// Use a local store — not the global singleton — to avoid test cross-contamination.
caramel::horizon::MetricsStore store;

store.record_pushed("emails");
store.record_started("emails", 50);   // 50 ms wait
store.record_processed("emails", 120); // 120 ms runtime

auto snap = store.snapshot("emails");
assert(snap.processed      == 1);
assert(snap.failed         == 0);
assert(snap.pending        == 0);
assert(snap.avg_wait_ms    >= 50.0);
assert(snap.avg_runtime_ms >= 120.0);
```

### Testing the Supervisor

```cpp
#include <caramel/horizon/supervisor.hpp>
#include <atomic>
#include <thread>
#include <chrono>

using namespace caramel::horizon;

std::atomic<int> processed{0};

SupervisorConfig cfg{};
cfg.queue   = "test";
cfg.workers = 2;
cfg.sleep   = 1;

Supervisor sup(cfg);
sup.on_work([&](const std::string&) -> bool {
    ++processed;
    return true;
});

sup.start(2);
std::this_thread::sleep_for(std::chrono::milliseconds(50));
sup.stop();

assert(processed.load() > 0);
assert(sup.worker_count() == 0);
```

### Testing the AutoScaler

```cpp
#include <caramel/horizon/auto_scaler.hpp>

using namespace caramel::horizon;

MetricsStore metrics;
for (int i = 0; i < 20; ++i) metrics.record_pushed("busy");

AutoScaler::Options opts{
    .min_processes      = 1,
    .max_processes      = 10,
    .scale_up_threshold = 3,
};
AutoScaler scaler(opts, &metrics);

auto d = scaler.decide("busy", 1);
assert(d.needs_scale_up());
assert(d.target_workers >= 2);
assert(d.target_workers <= 10);
```

### Testing the Dashboard

```cpp
#include <caramel/horizon/dashboard.hpp>

using namespace caramel::horizon;

MetricsStore metrics;
metrics.record_pushed("orders");
metrics.record_started("orders", 10);
metrics.record_processed("orders", 50);

DashboardHandler dash(nullptr, &metrics);

auto resp = dash.metrics_handler()();
assert(resp.status == 200);
assert(resp.content_type == "application/json");
assert(resp.body.find("orders") != std::string::npos);

// Workers handler returns 503 when no supervisor is configured.
auto workers_resp = dash.workers_handler()();
assert(workers_resp.status == 503);
```

---

## Umbrella Header

Include a single header to get all Horizon types:

```cpp
#include <caramel/horizon/horizon.hpp>

// Provides:
//   caramel::horizon::Config
//   caramel::horizon::SupervisorConfig
//   caramel::horizon::BalanceStrategy
//   caramel::horizon::MetricsStore
//   caramel::horizon::MetricSnapshot
//   caramel::horizon::JobTimer
//   caramel::horizon::Supervisor
//   caramel::horizon::WorkerInfo
//   caramel::horizon::WorkerStatus
//   caramel::horizon::WorkerCallback
//   caramel::horizon::AutoScaler
//   caramel::horizon::AutoScalerOptions
//   caramel::horizon::ScalingDecision
//   caramel::horizon::DashboardHandler
//   caramel::horizon::DashboardResponse
//   caramel::horizon::kHorizonPrefix
//   caramel::horizon::HorizonServiceProvider
//   caramel::horizon::default_config()
```

---

## Summary of Differences from Laravel Horizon

| Concern | Laravel Horizon | Caramel Horizon |
|---|---|---|
| Worker model | Child processes (`pcntl_fork`) | `std::thread` per worker |
| Metrics storage | Redis | In-process `MetricsStore` (RAM) |
| Supervisor daemon | `php artisan horizon` | Embedded in your binary; no separate daemon |
| Configuration | `config/horizon.php` (array) | `config/horizon.hpp` (typed C++ struct) |
| Dashboard UI | Built-in SPA (Blade + Vue) | JSON API only; frontend is separate |
| Auth gate | `Horizon::auth(callback)` | Standard Caramel middleware |
| Auto-balancer loop | Built into supervisor | Opt-in background thread |
| Persistence | Redis snapshots | Reset on process restart; snapshot manually |
| Notifications | `Horizon::routeMailNotificationsTo` | Caramel `Notifier` + your preferred channel |
