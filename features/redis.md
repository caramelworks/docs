# Redis

Caramel ships with a native Redis client implementing the RESP2 wire protocol over POSIX TCP sockets. No external C++ library is required. The client lives in `caramel/redis/redis.hpp` under the `caramel::redis` namespace.

## Include

```cpp
#include <caramel/redis/redis.hpp>
using namespace caramel::redis;
```

## Connecting

```cpp
// Connect to localhost:6379 (defaults)
Redis redis;

// Connect to a specific host and port
Redis redis("redis.example.com", 6379);
Redis redis("127.0.0.1", 6380);
```

The constructor throws `std::runtime_error` if the connection fails. Use `try_connect()` for non-throwing connection attempts:

```cpp
auto maybe = try_connect("127.0.0.1", 6379);
if (!maybe.has_value()) {
    std::cerr << "Redis unavailable — using fallback\n";
} else {
    Redis &redis = *maybe;
    redis.ping();  // true
}
```

## Connection Health

```cpp
bool ok = redis.ping();   // sends PING, expects PONG; returns true/false
```

## String Commands

### set() and get()

```cpp
// SET key value
bool ok = redis.set("greeting", "Hello, World!");  // true on success

// SET key value EX seconds
redis.set("session:abc", "data", std::chrono::seconds(3600));

// GET key
std::optional<std::string> val = redis.get("greeting");
if (val.has_value()) {
    std::cout << *val << "\n";   // "Hello, World!"
}

// Key not found
auto missing = redis.get("nonexistent");
// missing == std::nullopt
```

### del()

```cpp
// Delete a single key; returns number of keys deleted (0 or 1)
int64_t removed = redis.del("greeting");   // 1

// Delete multiple keys at once
int64_t removed2 = redis.del({"key1", "key2", "key3"});  // 0–3
```

### exists(), expire(), ttl()

```cpp
redis.set("temp", "value");

bool found = redis.exists("temp");   // true
bool gone  = redis.exists("nope");   // false

// Set a TTL (time-to-live) in seconds
bool set = redis.expire("temp", std::chrono::seconds(60));  // true if key exists

// Get remaining TTL in seconds (-1 = no TTL, -2 = key does not exist)
int64_t secs = redis.ttl("temp");   // e.g. 59

// Set TTL at creation time
redis.set("short-lived", "v", std::chrono::seconds(10));
redis.ttl("short-lived");   // ~10
```

### incr(), incrby(), decr()

```cpp
redis.set("counter", "0");

int64_t v1 = redis.incr("counter");        // 1
int64_t v2 = redis.incr("counter");        // 2
int64_t v3 = redis.incrby("counter", 10);  // 12
int64_t v4 = redis.decr("counter");        // 11
```

### mset() and mget()

```cpp
// Set multiple keys at once
redis.mset({
    {"user:1:name",  "Alice"},
    {"user:1:email", "alice@example.com"},
    {"user:1:role",  "admin"},
});

// Get multiple keys at once
auto vals = redis.mget({"user:1:name", "user:1:email", "missing-key"});
// vals[0] == std::optional{"Alice"}
// vals[1] == std::optional{"alice@example.com"}
// vals[2] == std::nullopt
```

## List Commands

```cpp
// LPUSH — push to the left (head) of the list; returns new list length
int64_t len1 = redis.lpush("tasks", "task-3");  // 1
int64_t len2 = redis.lpush("tasks", "task-2");  // 2
int64_t len3 = redis.lpush("tasks", "task-1");  // 3

// RPUSH — push to the right (tail)
redis.rpush("log", "entry-1");
redis.rpush("log", "entry-2");

// LRANGE key start stop (-1 = last element)
auto tasks = redis.lrange("tasks", 0, -1);
// tasks == {"task-1", "task-2", "task-3"}

auto first_two = redis.lrange("tasks", 0, 1);
// first_two == {"task-1", "task-2"}

// LPOP / RPOP — remove and return an element
std::optional<std::string> head = redis.lpop("tasks");  // "task-1"
std::optional<std::string> tail = redis.rpop("tasks");  // "task-3"

// LLEN — list length
int64_t size = redis.llen("log");  // 2
```

### Queue Pattern with Lists

```cpp
// Enqueue (producer)
redis.rpush("job-queue", serialize_job(job));

// Dequeue (consumer worker loop)
while (true) {
    auto item = redis.lpop("job-queue");
    if (!item.has_value()) break;
    process(deserialize_job(*item));
}
```

## Hash Commands

```cpp
// HSET key field value
redis.hset("user:42", "name",  "Alice");
redis.hset("user:42", "email", "alice@example.com");
redis.hset("user:42", "role",  "editor");

// HGET key field
std::optional<std::string> name = redis.hget("user:42", "name");
// name == "Alice"

std::optional<std::string> missing = redis.hget("user:42", "phone");
// missing == std::nullopt

// HGETALL key — returns all field-value pairs as a map
auto fields = redis.hgetall("user:42");
// fields == {{"name","Alice"}, {"email","alice@example.com"}, {"role","editor"}}

for (auto &[field, value] : fields) {
    std::cout << field << " = " << value << "\n";
}

// HDEL key field
bool deleted = redis.hdel("user:42", "role");   // true if field existed
```

### Session Storage Pattern with Hashes

```cpp
std::string session_key = "session:" + session_id;

// Store session data
redis.hset(session_key, "user_id",    user_id);
redis.hset(session_key, "ip_address", client_ip);
redis.hset(session_key, "last_seen",  std::to_string(std::time(nullptr)));

// Expire the session in 2 hours
redis.expire(session_key, std::chrono::seconds(7200));

// Read session
auto data = redis.hgetall(session_key);
auto uid  = redis.hget(session_key, "user_id");
```

## Pub/Sub — publish() and subscribe()

Publish messages to a channel using the raw `command()` passthrough:

```cpp
// PUBLISH channel message
auto result = redis.command({"PUBLISH", "notifications", "user-logged-in"});
int64_t subscribers_notified = result.as_integer();

// SUBSCRIBE (note: blocks; use a dedicated connection/thread for subscribers)
auto sub_result = redis.command({"SUBSCRIBE", "notifications"});
// sub_result is an array response indicating subscription confirmation
```

For long-lived subscriptions, use a dedicated Redis connection and read messages in a loop:

```cpp
// In a background thread or async context:
Redis subscriber;
subscriber.command({"SUBSCRIBE", "notifications", "alerts"});

// Read messages manually using the raw command interface
while (true) {
    // In a real implementation, receive the next RESP array message:
    // [0] = "message", [1] = channel, [2] = payload
    auto msg = subscriber.command({""}); // placeholder — use raw socket recv in practice
    if (msg.is_array() && msg.size() == 3) {
        std::string type    = msg[0].as_string();
        std::string channel = msg[1].as_string();
        std::string payload = msg[2].as_string();
        handle_message(channel, payload);
    }
}
```

## Server Commands

```cpp
// Flush the current database (deletes all keys)
redis.flush_db();

// Get server info
std::string all_info     = redis.info();
std::string server_info  = redis.info("server");
std::string memory_info  = redis.info("memory");
std::string keyspace     = redis.info("keyspace");
```

## Raw Command Passthrough

For any Redis command not covered by the high-level API, use `command()`:

```cpp
// KEYS pattern
auto keys = redis.command({"KEYS", "user:*"});
for (auto &k : keys.as_array()) {
    std::cout << k.as_string() << "\n";
}

// TYPE key
auto type = redis.command({"TYPE", "my-list"});
std::cout << type.as_string() << "\n";   // "list"

// OBJECT ENCODING key
auto enc = redis.command({"OBJECT", "ENCODING", "user:42"});
std::cout << enc.as_string() << "\n";    // "ziplist" or "hashtable"

// SCAN cursor MATCH pattern COUNT count
auto scan = redis.command({"SCAN", "0", "MATCH", "session:*", "COUNT", "100"});
auto cursor    = scan[0].as_string();    // next cursor ("0" = complete)
auto batch     = scan[1].as_array();     // matching keys

// ZADD sorted-set score member
redis.command({"ZADD", "leaderboard", "1500", "alice"});
redis.command({"ZADD", "leaderboard", "2000", "bob"});

// ZRANGE sorted-set start stop WITHSCORES
auto ranked = redis.command({"ZRANGE", "leaderboard", "0", "-1", "WITHSCORES"});
```

## RespValue — RESP Response Type

All commands return `RespValue`, a discriminated union over RESP types:

```cpp
RespValue val = redis.command({"GET", "my-key"});

val.is_null();     // true if key does not exist (nil bulk string)
val.is_string();   // true for simple strings and bulk strings
val.is_integer();  // true for integer replies
val.is_error();    // true for RESP error replies
val.is_array();    // true for array replies

val.as_string();   // std::string — throws if not a string type
val.as_integer();  // int64_t — throws if not an integer
val.as_error();    // RespError{message} — throws if not an error
val.as_array();    // std::vector<RespValue> — throws if not an array

val.ok();          // true if string == "OK" OR integer != 0

// Array indexing
val[0];            // RespValue — element 0 of array
val.size();        // number of elements (0 if not an array)
```

## Redis in Cache / Queue Configuration

Configure Redis as the backing store for cache or queue by wrapping the `Redis` client in your service provider:

```cpp
// Cache provider using Redis
class RedisCacheDriver {
public:
    explicit RedisCacheDriver(Redis &redis) : redis_(redis) {}

    std::optional<std::string> get(const std::string &key) {
        return redis_.get("cache:" + key);
    }

    void put(const std::string &key, const std::string &value,
             std::chrono::seconds ttl) {
        redis_.set("cache:" + key, value, ttl);
    }

    bool forget(const std::string &key) {
        return redis_.del("cache:" + key) > 0;
    }

    void flush() {
        redis_.flush_db();
    }

private:
    Redis &redis_;
};

// Queue driver using Redis lists
class RedisQueueDriver {
public:
    explicit RedisQueueDriver(Redis &redis) : redis_(redis) {}

    void push(const std::string &queue, const std::string &payload) {
        redis_.rpush("queue:" + queue, payload);
    }

    std::optional<std::string> pop(const std::string &queue) {
        return redis_.lpop("queue:" + queue);
    }

    int64_t size(const std::string &queue) {
        return redis_.llen("queue:" + queue);
    }

private:
    Redis &redis_;
};
```

## Redis Connections in Config

A typical bootstrap sets up one or more named connections:

```cpp
// Bootstrap — create connections
auto cache_redis = try_connect("127.0.0.1", 6379);
auto queue_redis = try_connect("127.0.0.1", 6379);
auto session_redis = try_connect("redis-session.internal", 6379);

if (!cache_redis) throw std::runtime_error("Cannot connect to cache Redis");

// Register in service container
app.bind<Redis>("redis.cache",   [&]{ return &*cache_redis; });
app.bind<Redis>("redis.queue",   [&]{ return &*queue_redis; });
app.bind<Redis>("redis.session", [&]{ return &*session_redis; });
```

## API Reference

```cpp
class Redis {
public:
    // Connection
    explicit Redis(const std::string &host = "127.0.0.1",
                   int port = 6379);
    bool ping();

    // Strings
    bool set(const std::string &key, const std::string &value);
    bool set(const std::string &key, const std::string &value, std::chrono::seconds ttl);
    std::optional<std::string> get(const std::string &key);
    int64_t del(const std::string &key);
    int64_t del(const std::vector<std::string> &keys);
    bool    exists(const std::string &key);
    bool    expire(const std::string &key, std::chrono::seconds ttl);
    int64_t ttl(const std::string &key);
    int64_t incr(const std::string &key);
    int64_t incrby(const std::string &key, int64_t amount);
    int64_t decr(const std::string &key);
    bool    mset(const std::unordered_map<std::string,std::string> &kvs);
    std::vector<std::optional<std::string>> mget(const std::vector<std::string> &keys);

    // Lists
    int64_t lpush(const std::string &key, const std::string &value);
    int64_t rpush(const std::string &key, const std::string &value);
    std::optional<std::string> lpop(const std::string &key);
    std::optional<std::string> rpop(const std::string &key);
    int64_t llen(const std::string &key);
    std::vector<std::string> lrange(const std::string &key, int64_t start, int64_t stop);

    // Hashes
    bool hset(const std::string &key, const std::string &field, const std::string &value);
    std::optional<std::string> hget(const std::string &key, const std::string &field);
    bool hdel(const std::string &key, const std::string &field);
    std::unordered_map<std::string,std::string> hgetall(const std::string &key);

    // Server
    bool        flush_db();
    std::string info(const std::string &section = "");

    // Raw passthrough
    RespValue command(std::vector<std::string> args);
};

// Non-throwing connection
std::optional<Redis> try_connect(const std::string &host = "127.0.0.1",
                                  int port = 6379);
```
