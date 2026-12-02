# Session

Caramel provides a unified session API backed by pluggable drivers. Sessions are stored
server-side and identified by a session ID that travels with the client as a cookie.
Every session is loaded at the start of a request, mutated during request handling, and
persisted back to the driver when `save()` is called (or when the middleware tears down).

## Configuration

Sessions are managed through `SessionManager`. The manager is constructed once — typically
in your application service provider — and shared for the lifetime of the process.

### File Driver

The file driver stores each session as a plain text file in a configurable directory.
It is the recommended driver for single-server deployments.

```cpp
#include <caramel/session/session_manager.hpp>

using namespace caramel;

// Store sessions under storage/framework/sessions
auto manager = SessionManager::with_files("storage/framework/sessions");
```

> **C++ Note:** `SessionManager::with_files()` calls `std::filesystem::create_directories`
> automatically, so the directory is created if it does not already exist. File writes
> are atomic: data is first written to a `.tmp` file, then renamed into place.

### Array Driver (Testing)

The array driver keeps session data in memory and is intended for unit tests and ephemeral
processes. Data is lost when the process exits.

```cpp
auto manager = SessionManager::with_array();
```

### Starting a Session

Call `start()` with a known session ID (e.g., read from a cookie), or `create()` to
generate a fresh session with a cryptographically random ID.

```cpp
// Resume an existing session from a cookie value
Session session = manager.start(cookie_value);

// Create a brand-new session (40-character hex ID, 160 bits of entropy)
Session session = manager.create();
```

> **C++ Note:** The session ID is generated using `RAND_bytes` from OpenSSL when
> available, falling back to `/dev/urandom`. The ID is a 40-character lowercase hex
> string (20 bytes = 160 bits). Session IDs are validated on read: only alphanumeric
> characters of length 1–128 are accepted by the file driver.

---

## Storing Data

### `put(key, value)`

Store a string or integer value in the session. Calling `put()` marks the session as
dirty so the data will be persisted on the next `save()`.

```cpp
session.put("user_id", "42");
session.put("role",    "admin");

// Integer overload: stored as a decimal string
session.put("login_count", int64_t(7));
```

### `set()` alias

`put()` is the canonical method. There is no separate `set()` alias in the API; use
`put()` for all writes.

---

## Retrieving Data

### `get(key)` — returning `std::optional<std::string>`

Returns `std::nullopt` when the key is absent, or the stored string value when present.

```cpp
auto uid = session.get("user_id");
if (uid.has_value()) {
    std::string id = uid.value();
}
```

### `get(key, fallback)` — returning `std::string`

Returns the stored value or `fallback` if the key does not exist.

```cpp
std::string role = session.get("role", "guest");
```

### `all()` — returning all session data

Returns a const reference to the internal `unordered_map<string, string>`. The map
includes all persisted keys, including internal metadata keys that begin with `_`.

```cpp
const auto &data = session.all();
for (const auto &[key, value] : data) {
    // iterate over all session keys
}
```

> **C++ Note:** The returned reference is valid only while the `Session` object is
> alive. Do not hold a reference across a `save()` call if you plan to mutate the
> session afterwards.

---

## Checking Existence

### `has(key)`

Returns `true` when the key exists in the session, regardless of its value.

```cpp
if (session.has("user_id")) {
    // user is authenticated
}
```

---

## Flash Data

Flash data is stored for exactly one request cycle. After the first read, the data is
automatically expired on the next `save()`. Flash is useful for one-time status messages
such as "User created successfully."

### `flash(key, value)`

Store a value that will survive the current request and be available on the next request,
then disappear.

```cpp
// In a controller, after a redirect:
session.flash("status", "Profile updated successfully.");
session.save();
```

```cpp
// On the next request:
std::string msg = session.get("status", "");
// After session.save() on this request, "status" will be gone
```

### `reflash()` — keeping flash alive

To keep flash data alive for another request cycle, re-flash each key explicitly before
calling `save()`:

```cpp
// Re-flash all currently flashed keys
for (const auto &[key, _] : session.all()) {
    auto val = session.get(key);
    if (val) session.flash(key, *val);
}
session.save();
```

> **C++ Note:** Flash aging is tracked internally using a `_flash_aging` metadata key
> stored in the session data. Keys in the aging set that are not re-flashed before
> `save()` are erased. This means flash data survives exactly one `save()` cycle after
> it was written.

---

## Removing Data

### `forget(key)`

Remove a single key from the session.

```cpp
session.forget("temp_token");
session.save();
```

### `flush()`

Remove all data from the session at once. The session ID is preserved.

```cpp
session.flush();
session.save();
```

---

## Session ID

### `id()`

Returns the current session ID as a `const std::string &`.

```cpp
std::string sid = session.id();
// Set the session cookie on the response:
response.headers["Set-Cookie"] = "session=" + sid + "; Path=/; HttpOnly; SameSite=Lax";
```

### `regenerate(destroy_old)`

Generates a new session ID and optionally destroys the old session's storage. This
should always be called after a successful login to prevent session fixation attacks.

```cpp
// Generate a new ID and destroy the old backing store
std::string new_id = session.regenerate(/*destroy_old=*/true);
session.save();

// Update the cookie on the response
response.headers["Set-Cookie"] = "session=" + new_id + "; Path=/; HttpOnly";
```

> **C++ Note:** `regenerate()` marks the session dirty automatically. You must still
> call `save()` to persist data under the new ID.

---

## Destroying a Session

To fully remove a session from the backing store (e.g., on logout), call
`SessionManager::destroy()` with the session ID:

```cpp
manager.destroy(session.id());
```

---

## Session in Middleware

The typical pattern is to wrap your route handler in a middleware function that starts
a session, passes it through, and saves it on the way out.

```cpp
#include <caramel/session/session_manager.hpp>
#include <caramel/http.hpp>

using namespace caramel;

// Global session manager, initialized at startup
SessionManager session_manager = SessionManager::with_files("storage/framework/sessions");

// Middleware: start → handle → save
Response session_middleware(const Request &req, Application::Next next) {
    // 1. Read session ID from cookie (empty string creates a new session)
    std::string sid = req.header("cookie");
    // Parse "session=<id>" from cookie string (simplified)
    std::string session_id;
    auto pos = sid.find("session=");
    if (pos != std::string::npos) {
        session_id = sid.substr(pos + 8);
        auto semi = session_id.find(';');
        if (semi != std::string::npos) session_id = session_id.substr(0, semi);
    }

    // 2. Resume or create
    Session session = session_id.empty()
        ? session_manager.create()
        : session_manager.start(session_id);

    // 3. Dispatch the request (the handler closes over session by reference)
    Response resp = next();

    // 4. Persist the session
    session.save();

    // 5. Set the session cookie if the ID changed or is new
    resp.headers["Set-Cookie"] =
        "session=" + session.id() + "; Path=/; HttpOnly; SameSite=Lax";

    return resp;
}
```

### Full Route Handler Example

```cpp
#include <caramel/session/session_manager.hpp>
#include <caramel/http.hpp>

using namespace caramel;

// In your router setup:
app.post("/login", [&](Request req) -> Response {
    std::string email    = req.input("email");
    std::string password = req.input("password");

    // ... authenticate user ...
    bool authenticated = check_credentials(email, password);
    if (!authenticated) {
        caramel::abort(401, "Invalid credentials");
    }

    // Resume the session from the cookie
    std::string sid = /* parse cookie */ "";
    Session session = session_manager.start(sid);

    // Regenerate session ID on login (prevents session fixation)
    session.regenerate(true);
    session.put("user_email", email);
    session.put("authenticated", "1");
    session.flash("status", "Welcome back!");
    session.save();

    return Response::redirect("/dashboard");
});

app.post("/logout", [&](Request req) -> Response {
    std::string sid = /* parse cookie */ "";
    Session session = session_manager.start(sid);
    session.flush();
    session.save();
    manager.destroy(sid);

    Response resp = Response::redirect("/login");
    resp.headers["Set-Cookie"] = "session=; Path=/; Max-Age=0";
    return resp;
});
```

---

## Implementing a Custom Driver

To store sessions in a custom backend (Redis, database, etc.), implement the
`SessionDriver` interface and register it with `SessionManager`:

```cpp
#include <caramel/session/session.hpp>

class RedisDriver : public caramel::SessionDriver {
public:
    explicit RedisDriver(RedisClient &redis) : redis_(redis) {}

    std::unordered_map<std::string, std::string>
    read(const std::string &id) override {
        auto raw = redis_.get("session:" + id);
        if (raw.empty()) return {};
        return decode(raw); // your serialization
    }

    void write(const std::string &id,
               const std::unordered_map<std::string, std::string> &data) override {
        redis_.setex("session:" + id, 86400, encode(data));
    }

    void destroy(const std::string &id) override {
        redis_.del("session:" + id);
    }

private:
    RedisClient &redis_;
};
```

> **C++ Note:** `SessionDriver::read()`, `write()`, and `destroy()` may be called
> from multiple threads. Your driver implementation must be thread-safe if the
> `SessionManager` is shared across request-handling threads.
