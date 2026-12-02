# Queues

Caramel's queue system allows you to defer time-consuming work, such as sending mail or processing uploads, to background workers. Jobs are plain structs or classes with a `handle()` method. The framework ships with a `SyncDriver` (runs jobs immediately, good for development) and an `ArrayDriver` (in-memory FIFO, good for testing and simple production use).

## Defining a Job

A job is any struct or class that provides a `handle()` method. No base class is required.

```cpp
#include <caramel/queue/queue.hpp>
using namespace caramel;

struct SendWelcomeEmail {
    std::string user_id;
    std::string email;

    void handle() {
        // send the email
        std::cout << "Sending welcome email to " << email << "\n";
    }
};

struct ProcessUpload {
    std::string path;
    int64_t user_id;

    void handle() {
        // process the uploaded file at `path`
    }
};
```

## Queue Connections / Drivers

Create a `Queue` with a specific driver:

```cpp
// SyncDriver: executes every job immediately (default for development)
Queue sync_queue = Queue::sync();

// ArrayDriver: buffers jobs in memory; a worker must drain them
Queue array_queue = Queue::array();

// Low-level: bring your own driver that implements QueueDriver
class MyDatabaseDriver : public QueueDriver {
public:
    void push(QueuePayload payload) override { /* persist to DB */ }
    std::optional<QueuePayload> pop(const std::string &queue) override { /* ... */ return {}; }
    int64_t size(const std::string &queue) override { return 0; }
    void clear(const std::string &queue) override {}
};
Queue custom_queue{std::make_unique<MyDatabaseDriver>(), "database"};
```

## Dispatching Jobs

### push() — immediate or buffered dispatch

```cpp
Queue queue = Queue::array();

// Push a job struct (handle() is called by the worker)
SendWelcomeEmail job{"user-1", "alice@example.com"};
queue.push(job);

// Push to a named queue other than "default"
queue.push(ProcessUpload{"uploads/file.bin", 42}, "processing");

// Push a closure
queue.push_fn([]{ std::cout << "closure job\n"; });
queue.push_fn([]{ /* work */ }, "low-priority", "my-label");
```

### later() — delayed dispatch

```cpp
// Delay by 300 seconds (5 minutes)
// SyncDriver ignores the delay; ArrayDriver stores it in metadata
queue.later(300, SendWelcomeEmail{"user-2", "bob@example.com"});
queue.later(60,  ProcessUpload{"file2.bin", 7}, "processing");
```

## Queue Inspection

```cpp
Queue q = Queue::array();
q.push(SendWelcomeEmail{"u1", "x@e.com"});
q.push(SendWelcomeEmail{"u2", "y@e.com"});

int64_t pending = q.size();             // 2
int64_t pending_named = q.size("processing"); // 0

// Peek at all payloads (ArrayDriver only via driver cast)
auto &arr = static_cast<ArrayDriver &>(q.driver());
auto payloads = arr.all("default");     // vector<QueuePayload>

// Pop one payload manually
auto payload = q.pop();                 // std::optional<QueuePayload>
if (payload) payload->handler();

// Clear a queue
q.clear("default");
```

## Running the Queue Worker

`QueueWorker` drains an `ArrayQueue` by processing all pending jobs:

```cpp
Queue q = Queue::array();
q.push(SendWelcomeEmail{"u1", "alice@example.com"});
q.push(ProcessUpload{"/tmp/upload.bin", 1});

QueueWorker worker(q);

// Process all jobs on "default" queue
WorkerResult result = worker.run();
result.processed;  // 2
result.failed;     // 0

// Process at most 10 jobs at a time
result = worker.run("default", 10);

// Process a named queue
result = worker.run("processing", -1);  // -1 = unlimited
```

### Handling Failures

```cpp
worker.on_failure([](const QueuePayload &payload, std::exception_ptr ep) {
    try {
        std::rethrow_exception(ep);
    } catch (const std::exception &e) {
        std::cerr << "Job failed [" << payload.job_class << "]: " << e.what() << "\n";
    }
});
```

## Retrying Jobs

`RetryWorker` from `caramel/queue/job_control.hpp` adds configurable retry logic:

```cpp
#include <caramel/queue/job_control.hpp>
using namespace caramel;

Queue q = Queue::array();
q.push(ProcessUpload{"/tmp/file.bin", 42});

// Retry up to 3 times with a fixed 5-second backoff
RetryPolicy policy = RetryPolicy::times(3).with_backoff(5);
RetryWorker retry_worker(q, policy);

retry_worker.on_retry([](const QueuePayload &p, int attempt) {
    std::cout << "Retrying " << p.job_class << " (attempt " << attempt << ")\n";
});

retry_worker.on_failure([](const QueuePayload &p, std::exception_ptr) {
    std::cerr << "Exhausted retries for " << p.job_class << "\n";
});

// Inject a sleeper for testing (skips actual sleep)
RetryWorkerResult result = retry_worker.run("default", -1,
    [](int64_t secs) { /* no-op in tests */ });

result.processed;  // jobs that succeeded on some attempt
result.failed;     // jobs that exhausted all retries
result.retried;    // total retry attempts
```

### Per-attempt Backoff Steps

```cpp
RetryPolicy policy;
policy.max_tries = 4;
policy.with_backoff(std::vector<int64_t>{5, 10, 30});  // attempt 1→5s, 2→10s, 3→30s
```

## Job Deduplication (Unique Jobs)

`UniqueQueue` rejects duplicate jobs identified by a caller-supplied key:

```cpp
#include <caramel/queue/job_control.hpp>
using namespace caramel;

Queue base_queue = Queue::array();
UniqueJobRegistry registry;
UniqueQueue uq(base_queue, registry);

struct GenerateReport { void handle() { /* ... */ } };

bool pushed = uq.push(GenerateReport{}, "report-user-42");   // true
bool dup    = uq.push(GenerateReport{}, "report-user-42");   // false (duplicate)

// Key is released automatically when the job finishes
// (registry.release() is called after handle() returns or throws)
```

## Rate-limiting Jobs

`RateLimiter` enforces sliding-window limits on arbitrary keys:

```cpp
#include <caramel/queue/job_control.hpp>
using namespace caramel;

// At most 100 SMS per minute
RateLimiter limiter(RateLimiter::Limit::per_minute(100));

// Before pushing a job:
if (limiter.attempt("sms-" + user_id)) {
    queue.push(SendSms{user_id, message});
} else {
    // rate limit exceeded; handle or re-queue later
}

int64_t remaining = limiter.remaining("sms-" + user_id);
limiter.clear();  // reset all counters
```

## Cancellable Jobs

```cpp
#include <caramel/queue/job_control.hpp>
using namespace caramel;

Queue q = Queue::array();
CancellableQueue cq(q);

auto token = cq.push([]{ std::cout << "working\n"; });

// Before the worker processes this job, cancel it:
token->cancel();
// The job's closure checks token->is_cancelled() and skips execution.
```

## QueuePayload Fields

```cpp
struct QueuePayload {
    std::string queue_name;        // target queue name
    std::string job_class;         // typeid name of the job
    std::string connection;        // driver name ("sync", "array", etc.)
    int         max_tries = 1;
    int         tries_so_far = 0;
    int64_t     delay_seconds = 0;
    int64_t     available_at = 0;  // epoch seconds
    std::function<void()> handler; // the actual work
};
```

## Testing with FakeQueue

`FakeQueue` records pushed jobs without executing them:

```cpp
FakeQueue fake;

fake.push(SendWelcomeEmail{"u1", "alice@example.com"});

fake.pushed_count();                        // 1
fake.was_pushed("SendWelcomeEmail");        // true (substring match on typeid name)
fake.assert_pushed("SendWelcomeEmail");     // passes
fake.assert_not_pushed("ProcessUpload");    // passes

// Replay all captured jobs (actually calls handle())
fake.replay_all();

// Assert nothing was pushed
FakeQueue clean;
clean.assert_nothing_pushed();  // passes

fake.reset();  // clear recorded payloads
```

## CLI

```bash
# Start the queue worker (drains the default queue in a loop)
./caramel queue:work

# Work a specific named queue
./caramel queue:work --queue=processing

# Retry failed jobs
./caramel queue:retry
```
