# Cache

Caramel's cache layer provides a unified API over multiple storage backends. The design mirrors Laravel's Cache facade: a single `caramel::Cache` class wraps a swappable `CacheDriver` and exposes a consistent interface for storing, retrieving and invalidating cached values.

```cpp
#include <caramel/cache/cache.hpp>
#include <caramel/cache/tagged_cache.hpp>  // for Cache::tags()
```

---

## Cache Drivers

Caramel ships two built-in drivers. Both implement the `CacheDriver` interface so they are interchangeable.

### Array Driver (in-memory)

Values are stored in a `std::unordered_map` protected by a `std::mutex`. All data is lost when the process exits. Ideal for tests or single-request caching.

```cpp
auto cache = caramel::Cache::array();
```

### File Driver (disk-based)

Each cache entry is serialised to a separate file under a directory you specify. Atomic writes are performed via a `.tmp` file + rename, ensuring no partially-written entries are ever read.

```cpp
auto cache = caramel::Cache::file("/var/cache/my-app");
```

The directory is created automatically if it does not exist.

---

## Cache Configuration

Instantiate a `Cache` object once at application startup and inject it wherever needed. In a service provider:

```cpp
// AppServiceProvider.hpp
#include <caramel/cache/cache.hpp>

struct AppServiceProvider {
    void register_(caramel::Application &app) {
        // Bind a singleton Cache to the container
        app.singleton<caramel::Cache>([] {
            return caramel::Cache::file("/storage/framework/cache");
        });
    }
};
```

Resolve it at the call site:

```cpp
auto &cache = app.make<caramel::Cache>();
```

---

## Storing Values

### `put` — Store with Optional TTL

```cpp
// Store for 60 seconds
cache.put("greeting", "Hello, world!", 60);

// Store permanently (ttl = 0 means no expiry)
cache.put("app_name", "Caramel");

// Returns true on success
bool ok = cache.put("user:42:token", token, 3600);
```

The TTL is specified in **seconds**. A TTL of `0` means the entry never expires.

### `forever` — Store Without Expiry

```cpp
// Equivalent to put(key, value, 0)
cache.forever("config:compiled", compiled_json);
```

### `remember` — Get or Compute

If the key exists in the cache the stored value is returned immediately. Otherwise the factory lambda is called, its result is stored with the given TTL, and that result is returned.

```cpp
std::string settings = cache.remember("settings:all", 300, [] {
    // Expensive DB query — only called on a cache miss
    return db_fetch_settings_as_json();
});
```

### `remember_forever` — Get or Compute Without Expiry

```cpp
std::string schema = cache.remember_forever("db:schema", [] {
    return introspect_schema();
});
```

---

## Retrieving Values

### `get` — Optional Return

```cpp
std::optional<std::string> val = cache.get("greeting");
if (val) {
    std::cout << *val << '\n';
}
```

### `get` with Fallback

```cpp
// Returns "default" when the key is absent or expired
std::string name = cache.get("app_name", "Caramel");
```

### `has` — Check Existence

```cpp
if (cache.has("user:42:token")) {
    // Token is present and not expired
}
```

Expired entries are treated as absent; `has` returns `false` for them.

---

## Removing Values

### `forget` — Remove a Single Key

```cpp
bool removed = cache.forget("user:42:token");
// true if the key existed, false if it was already absent
```

### `flush` — Clear All Entries

```cpp
// Removes every entry in the cache store
cache.flush();
```

For the file driver this deletes all `.cache` files in the directory. For the array driver it clears the in-memory map.

---

## Cache Tags

Tags allow you to group related cache entries so they can all be invalidated together. Obtain a `TaggedCache` view using `make_tagged_cache`:

```cpp
#include <caramel/cache/tagged_cache.hpp>

auto tc = caramel::make_tagged_cache(cache, {"posts", "users"});

tc.put("featured", serialised_post, 600);
tc.put("sidebar",  user_summary,    600);

// Retrieve tagged values
std::optional<std::string> post = tc.get("featured");
std::string sidebar = tc.get("sidebar", "{}");
```

### Flushing Tagged Entries

Calling `flush()` on a tagged cache does **not** scan the whole store. Instead it increments version counters for each tag, making all existing tagged keys unreachable:

```cpp
// Invalidate all "posts" and "users" tagged entries at once
tc.flush();

// Now tc.get("featured") returns nullopt
```

Individual tags can be flushed via the `TagSet`:

```cpp
tc.tags().flush_tag("posts");   // only "posts" tag version incremented
```

### remember on Tagged Cache

```cpp
auto tc = caramel::make_tagged_cache(cache, {"products"});

std::string catalogue = tc.remember("all_products", 3600, [] {
    return fetch_products_from_db();
});
```

### Tag Namespacing

Under the hood `TaggedCache` prefixes every key with the concatenated tag version strings (`"v1|v2:user-key"`). When a tag is flushed its version increments, so the namespace changes and old keys become orphaned rather than deleted. This is O(1) regardless of how many entries the tag covers.

---

## Atomic Locks

`Cache::lock` returns an `AtomicLock` backed by the same driver. Use locks to prevent race conditions in concurrent or distributed code.

```cpp
auto lock = cache.lock("process-payments", 30); // 30-second TTL

if (lock.acquire()) {
    // Critical section — only one process holds this lock at a time
    process_pending_payments();
    lock.release();
} else {
    // Another process is running; skip or queue
}
```

### Blocking Until Acquired

```cpp
auto lock = cache.lock("import-job", 120);

if (lock.block(std::chrono::seconds(10))) {
    // Acquired within 10 seconds
    run_import();
    lock.release();
} else {
    error("Could not acquire lock within 10 seconds.");
}
```

`block` polls every 50 ms by default. Pass a custom poll interval as the second argument:

```cpp
lock.block(std::chrono::seconds(5), std::chrono::milliseconds(100));
```

### Force Release

```cpp
// Release regardless of which process owns the lock
lock.force_release();
```

### Checking Lock State

```cpp
if (lock.is_locked()) {
    // Someone holds the lock
}

lock.owner();  // owner token string of this lock instance
lock.name();   // internal key: "lock:<name>"
```

---

## Increment and Decrement

Atomic integer operations are supported by both drivers. The key is treated as a 64-bit signed integer; it starts at 0 when absent.

```cpp
// Increment by 1 (default)
int64_t hits = cache.increment("page:home:hits");

// Increment by a custom amount
int64_t total = cache.increment("stats:bytes_served", 1024);

// Decrement
int64_t remaining = cache.decrement("credits:user:42", 5);
```

The file driver serialises the integer as a plain decimal string. Both drivers preserve the existing TTL of the key when incrementing.

---

## Cache in Service Providers

A common pattern is to warm the cache inside a boot method and flush it on config clear:

```cpp
struct CacheWarmProvider {
    void boot(caramel::Application &app) {
        auto &cache = app.make<caramel::Cache>();

        // Pre-populate slow configuration
        cache.remember("config:features", 3600, [] {
            return load_feature_flags_from_db();
        });
    }
};
```

To invalidate from the CLI:

```bash
./caramel cache:clear
```

---

## Writing a Custom Driver

Implement `caramel::CacheDriver` and pass a `unique_ptr` to the `Cache` constructor:

```cpp
class RedisCacheDriver : public caramel::CacheDriver {
public:
    bool put(const std::string &key, const std::string &value, int64_t ttl) override {
        if (ttl > 0)
            redis_.setex(key, ttl, value);
        else
            redis_.set(key, value);
        return true;
    }

    std::optional<std::string> get(const std::string &key) override {
        auto v = redis_.get(key);
        if (v.empty()) return std::nullopt;
        return v;
    }

    bool has(const std::string &key) override {
        return redis_.exists(key);
    }

    bool forget(const std::string &key) override {
        return redis_.del(key) > 0;
    }

    void flush() override {
        redis_.flushdb();
    }

    bool increment(const std::string &key, int64_t by, int64_t &result) override {
        result = redis_.incrby(key, by);
        return true;
    }

    bool decrement(const std::string &key, int64_t by, int64_t &result) override {
        result = redis_.decrby(key, by);
        return true;
    }

private:
    RedisClient redis_;
};

// Register
app.singleton<caramel::Cache>([] {
    return caramel::Cache{std::make_unique<RedisCacheDriver>()};
});
```

---

## Key Constraints (File Driver)

The file driver validates keys before every operation:

- Key length must be between 1 and 250 characters.
- Keys must not contain `/`, `\`, or null bytes.

Violations throw `caramel::CacheException`. The array driver imposes no key restrictions.

```cpp
try {
    cache.put("path/to/key", "value"); // throws for file driver
} catch (const caramel::CacheException &e) {
    // e.what(): "Cache key contains invalid character"
}
```
