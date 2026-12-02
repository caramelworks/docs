# Concurrency

Caramel provides a high-level concurrency API through `caramel::Concurrency` and a low-level `caramel::ThreadPool`, both in `caramel/concurrency/pool.hpp`. They build on C++23 standard facilities: `std::thread`, `std::future`, `std::packaged_task`, and `std::atomic`.

## Include

```cpp
#include <caramel/concurrency/pool.hpp>
using namespace caramel;
```

## Concurrency::run() — Run Multiple Tasks in Parallel

Run a vector of callables concurrently and collect their results in submission order. Blocks until all tasks complete.

```cpp
// Run three string-returning tasks concurrently
auto results = Concurrency::run<std::function<std::string()>, std::string>({
    []{ return std::string("task-a"); },
    []{ return std::string("task-b"); },
    []{ return std::string("task-c"); },
});

// results[0] == "task-a", results[1] == "task-b", results[2] == "task-c"
// Order of results matches submission order regardless of completion order
```

### Numeric Results

```cpp
auto sums = Concurrency::run<std::function<int()>, int>({
    []{ return 1 + 2; },      // 3
    []{ return 10 * 10; },    // 100
    []{ return 7 - 3; },      // 4
});
// sums == {3, 100, 4}
```

### Void Tasks: run_void()

For tasks with no return value:

```cpp
Concurrency::run_void({
    []{ write_log("event-a"); },
    []{ write_log("event-b"); },
    []{ flush_cache();        },
});
// All three run concurrently; run_void blocks until all complete
// Any exception is rethrown from run_void
```

## Concurrency::defer() — Fire and Forget / Future

Launch a single task on a detached thread and get a `std::future<R>` back:

```cpp
// Deferred computation — returns immediately
std::future<int> fut = Concurrency::defer([]{
    // some expensive computation
    return expensive_calculation();
});

// Do other work...

// Block until result is available
int value = fut.get();
```

```cpp
// defer with no return value
auto fut = Concurrency::defer([]{ send_welcome_email(user_id); });
// fut is std::future<void>; call fut.get() to wait and rethrow exceptions
```

## Concurrency::map() — Parallel Map

Apply a function to each element of a collection concurrently, returning results in input order:

```cpp
std::vector<std::string> urls = {
    "https://example.com/api/1",
    "https://example.com/api/2",
    "https://example.com/api/3",
};

auto responses = Concurrency::map(urls, [](const std::string &url) {
    return http_client_get(url);  // runs concurrently for each URL
});
// responses[0] = response for urls[0], etc.
```

```cpp
// Square a vector of numbers in parallel
std::vector<int> numbers = {1, 2, 3, 4, 5};
auto squares = Concurrency::map(numbers, [](const int &n) {
    return n * n;
});
// squares == {1, 4, 9, 16, 25}
```

## Concurrency::each() — Parallel For-Each

Apply a void function to each element concurrently:

```cpp
std::vector<User> users = get_all_users();

Concurrency::each(users, [](const User &user) {
    send_notification(user);  // runs concurrently for each user
});
// Blocks until all calls complete
```

## Concurrency::first_completed() — Race

Return the result of whichever task completes first. The other tasks continue in the background but their results are discarded.

```cpp
auto first = Concurrency::first_completed<std::function<std::string()>, std::string>({
    []{ /* try server A */ return fetch_from_a(); },
    []{ /* try server B */ return fetch_from_b(); },
    []{ /* try server C */ return fetch_from_c(); },
});
// first == result from whichever server responded first
```

## ThreadPool — Low-level Thread Pool

`ThreadPool` maintains a bounded pool of worker threads and processes submitted tasks from a shared queue.

### Creating a Thread Pool

```cpp
// Use hardware_concurrency threads (auto-detect)
ThreadPool pool;

// Explicit thread count
ThreadPool pool4(4);
ThreadPool pool1(1);  // single-threaded

std::cout << pool4.thread_count() << "\n";  // 4
```

### Submitting Tasks

`submit()` returns a `std::future<R>` for the return value of the callable:

```cpp
// Submit a task returning int
std::future<int> f1 = pool.submit([]{ return 42; });

// Submit multiple tasks
std::future<std::string> f2 = pool.submit([]{ return std::string("hello"); });
std::future<void>        f3 = pool.submit([]{ do_some_work(); });

// Retrieve results (blocks until ready)
int    v1 = f1.get();         // 42
auto   v2 = f2.get();         // "hello"
        f3.get();             // rethrows any exception from the task
```

### Waiting for Completion

```cpp
ThreadPool pool(4);

for (int i = 0; i < 100; ++i) {
    pool.submit([i]{ process_item(i); });
}

// Block until all 100 tasks have finished
pool.wait();
```

### Pending Count

```cpp
int64_t pending = pool.pending_count();  // tasks queued + currently running
```

### Shutdown

The destructor calls `shutdown()` automatically, which stops accepting new tasks and joins all worker threads. You can call it explicitly:

```cpp
pool.shutdown();
// pool.submit(...);  // throws std::runtime_error("ThreadPool is stopped")
```

`ThreadPool` is non-copyable and non-movable (workers hold a pointer to the pool).

## Mutex and Shared Mutex

Caramel uses standard C++23 `std::mutex` and `std::shared_mutex` for thread synchronization internally. Use them directly in application code:

```cpp
#include <mutex>
#include <shared_mutex>

std::mutex mu;
std::shared_mutex shared_mu;

// Exclusive lock (write)
{
    std::lock_guard lock(mu);
    shared_state = new_value;
}

// Shared lock (read) — multiple threads can hold simultaneously
{
    std::shared_lock lock(shared_mu);
    auto value = shared_state;
}

// Upgrade to exclusive write
{
    std::unique_lock lock(shared_mu);
    shared_state = updated_value;
}
```

## Atomic Operations

For simple counters and flags, prefer `std::atomic` to avoid mutex overhead:

```cpp
#include <atomic>

std::atomic<int> counter{0};
std::atomic<bool> done{false};

// Submit tasks that increment the counter safely
ThreadPool pool(8);
for (int i = 0; i < 1000; ++i) {
    pool.submit([&counter]{ counter.fetch_add(1, std::memory_order_relaxed); });
}
pool.wait();

std::cout << "Counter: " << counter.load() << "\n";  // 1000

// Signal across threads
pool.submit([&done]{
    do_long_work();
    done.store(true);
});

while (!done.load()) {
    std::this_thread::yield();
}
```

## std::async Integration

`Concurrency::defer()` is equivalent to `std::async(std::launch::async, ...)` but uses a detached thread. For finer control, use `std::async` directly:

```cpp
#include <future>

// Launch asynchronously (may use a thread pool internally)
auto fut = std::async(std::launch::async, []{ return compute(); });

// Launch deferred (runs in the calling thread when .get() is called)
auto lazy = std::async(std::launch::deferred, []{ return compute(); });

int r1 = fut.get();    // blocks until done
int r2 = lazy.get();   // runs compute() now in this thread
```

## Exception Handling in Concurrent Tasks

Exceptions thrown inside tasks are stored in the `std::future` and rethrown when you call `.get()`:

```cpp
ThreadPool pool(2);

auto fut = pool.submit([]() -> int {
    throw std::runtime_error("task failed");
    return 0;
});

try {
    int v = fut.get();  // rethrows the exception
} catch (const std::runtime_error &e) {
    std::cerr << "Caught: " << e.what() << "\n";
}
```

`Concurrency::run_void()` rethrows the first exception encountered after all tasks complete.

## Practical Examples

### Parallel Database Queries

```cpp
// Fetch user, orders, and notifications concurrently
auto results = Concurrency::run<std::function<std::string()>, std::string>({
    [&]{ return db.query("SELECT * FROM users WHERE id = ?", {user_id}); },
    [&]{ return db.query("SELECT * FROM orders WHERE user_id = ?", {user_id}); },
    [&]{ return db.query("SELECT * FROM notifications WHERE user_id = ?", {user_id}); },
});

auto user_data  = results[0];
auto orders     = results[1];
auto notifs     = results[2];
```

### Fan-out Worker

```cpp
ThreadPool pool(std::thread::hardware_concurrency());
std::atomic<int64_t> processed{0};

auto items = get_work_items();
for (auto &item : items) {
    pool.submit([&processed, item]() mutable {
        process(item);
        processed.fetch_add(1);
    });
}

pool.wait();
std::cout << "Processed: " << processed.load() << "\n";
```

### Once Flag for Singleton Initialization

```cpp
#include <mutex>

std::once_flag init_flag;
std::string shared_config;

void ensure_initialized() {
    std::call_once(init_flag, []{
        shared_config = load_config();
    });
}
```

## API Reference

### ThreadPool

```cpp
class ThreadPool {
public:
    explicit ThreadPool(std::size_t num_threads = std::thread::hardware_concurrency());
    ~ThreadPool();                              // calls shutdown()

    template <typename F, typename R = std::invoke_result_t<F>>
    std::future<R> submit(F &&fn);

    void     wait();                            // block until pending == 0
    void     shutdown();                        // stop + join workers
    std::size_t thread_count() const;
    int64_t  pending_count()   const;           // queued + running tasks
};
```

### Concurrency

```cpp
class Concurrency {
public:
    template <typename F, typename R = std::invoke_result_t<F>>
    static std::vector<R> run(std::vector<F> tasks);

    static void run_void(std::vector<std::function<void()>> tasks);

    template <typename F, typename R = std::invoke_result_t<F>>
    static std::future<R> defer(F &&fn);

    template <typename T, typename F, typename R = std::invoke_result_t<F, const T &>>
    static std::vector<R> map(const std::vector<T> &collection, F fn);

    template <typename T, typename F>
    static void each(const std::vector<T> &collection, F fn);

    template <typename F, typename R = std::invoke_result_t<F>>
    static R first_completed(std::vector<F> tasks);
};
```
