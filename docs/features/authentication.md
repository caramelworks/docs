# Authentication

Caramel's authentication system is built around `SessionGuard<User>`, a type-safe, session-backed guard that authenticates users through a pluggable `UserProvider`. The API closely mirrors Laravel's Auth facade while remaining fully statically typed in C++23.

## Includes

```cpp
#include <caramel/auth/guard.hpp>
#include <caramel/auth/user_provider.hpp>
#include <caramel/hashing/hash.hpp>
#include <caramel/session/session_manager.hpp>
```

## The Authenticatable Concept

Any type used as a user model must satisfy the `Authenticatable` concept:

```cpp
template<typename T>
concept Authenticatable = requires(const T &u) {
    { u.auth_id() }       -> std::convertible_to<std::string>;
    { u.auth_password() } -> std::convertible_to<std::string>;
};
```

A minimal user model looks like this:

```cpp
struct User {
    std::string id;
    std::string email;
    std::string password_hash;

    std::string auth_id()       const { return id; }
    std::string auth_password() const { return password_hash; }
    std::string email_field()   const { return email; }

    // Optional: override the default "email" identifier column
    static std::string auth_identifier_name() { return "email"; }
};

static_assert(caramel::auth::Authenticatable<User>);
```

> **C++ Note:** `auth_id()` returns the value stored in the session (typically a stringified primary key). `auth_password()` returns the stored PBKDF2 hash, never the plaintext password.

## Customizing the User Model

The framework provides two user providers out of the box.

### ModelUserProvider (database-backed)

```cpp
#include <caramel/auth/user_provider.hpp>
#include <caramel/database/connection.hpp>

caramel::db::Connection conn = /* ... */;
caramel::auth::ModelUserProvider<User> provider(conn);
```

`ModelUserProvider<M>` looks up users by calling `M::query(conn).where(col, value).first()` and validates passwords with `Hash::check()`. The identifier column defaults to `"email"` unless `M::auth_identifier_name()` is defined.

### ArrayUserProvider (testing / in-memory)

```cpp
caramel::auth::ArrayUserProvider<User> provider;
provider.add(User{"1", "alice@example.com", caramel::Hash::make("secret")});
provider.add(User{"2", "bob@example.com",   caramel::Hash::make("hunter2")});
```

> **C++ Note:** Always store hashed passwords. Pass the plaintext only once to `Hash::make()` at registration time — it is never stored.

## Constructing a SessionGuard

`SessionGuard<User>` takes a `Session` reference and a `UserProvider<User>` reference. Both must outlive the guard.

```cpp
caramel::Session session{caramel::Session::generate_id(), driver};
caramel::auth::ModelUserProvider<User> provider(conn);

caramel::auth::SessionGuard<User> guard(session, provider);
```

## Authenticating Users

### attempt()

Validates credentials and, on success, writes the user's ID to the session and regenerates the session ID (session fixation protection).

```cpp
bool ok = guard.attempt({
    {"email",    "alice@example.com"},
    {"password", "secret"}
});

if (ok) {
    // User is now logged in; session has been regenerated
}
```

Pass `remember = true` as the second argument to signal long-lived sessions (the guard stores the flag; your session driver handles cookie lifetime):

```cpp
bool ok = guard.attempt(credentials, /*remember=*/true);
```

### login()

Log in an already-validated user object directly, without credential checking:

```cpp
User alice = User::find(conn, 1).value();
guard.login(alice);
// Session written + regenerated
```

### logout()

Clears the session key and regenerates the session ID:

```cpp
guard.logout();
// session.forget("auth_id") + session.regenerate(true)
```

### once()

Authenticate for the current request only. The session is never written, so the authentication does not persist across requests. Useful for stateless API tokens:

```cpp
bool ok = guard.once({{"email", "alice@example.com"}, {"password", "secret"}});
if (ok) {
    // guard.check() == true within this request
    // but session remains empty
}
```

## Checking Authentication State

```cpp
// Is a user currently authenticated?
bool authenticated = guard.check();

// Is the request unauthenticated?
bool is_guest = guard.guest();

// Get the authenticated user (loads from session if needed)
std::optional<User> user = guard.user();
if (user) {
    std::cout << "Hello, " << user->email_field() << "\n";
}

// Get the authenticated user's ID
std::optional<std::string> uid = guard.id();
if (uid) {
    std::cout << "User ID: " << *uid << "\n";
}
```

> **C++ Note:** `guard.user()` is lazy — it reads from the in-memory cache first, then falls back to the session and provider. It is safe to call multiple times per request with no extra DB queries.

## Session Persistence Across Requests

Authentication persists automatically across requests because the session stores the user's `auth_id`. On the next request, construct a `SessionGuard` with the same session ID and the guard resolves the user transparently:

```cpp
// Request 1 — login
{
    caramel::Session s1{caramel::Session::generate_id(), driver};
    caramel::auth::SessionGuard<User> guard(s1, provider);
    guard.attempt({{"email", "alice@example.com"}, {"password", "secret"}});
    std::string sid = s1.id();  // regenerated by login
    s1.save();
    // Store sid in a cookie and send to browser
}

// Request 2 — read the session ID from cookie
{
    caramel::Session s2{sid_from_cookie, driver};
    caramel::auth::SessionGuard<User> guard(s2, provider);

    if (guard.check()) {
        auto user = guard.user(); // resolved from session
    }
}
```

## Session Fixation Protection

`login()` and `logout()` both call `session.regenerate(/*destroy_old=*/true)` automatically. The old session is invalidated and a new session ID is generated, preventing session fixation attacks:

```cpp
std::string old_id = session.id();
guard.attempt(credentials);
assert(session.id() != old_id); // ID has changed
```

## Multiple Guards

Use separate `SessionGuard` instances with distinct session keys to support multiple authentication contexts (e.g. user vs. admin):

```cpp
caramel::auth::SessionGuard<User>  user_guard(session, user_provider);
caramel::auth::SessionGuard<Admin> admin_guard(session, admin_provider);

user_guard.set_session_key("user_auth_id");
admin_guard.set_session_key("admin_auth_id");

// Check each guard independently
bool user_logged_in  = user_guard.check();
bool admin_logged_in = admin_guard.check();
```

The default session key is `"auth_id"`. Always set a custom key when using multiple guards on the same session.

## Auth Middleware

Protect routes by checking `guard.check()` before dispatching to your controller:

```cpp
auto auth_middleware = [&guard](caramel::Request &req, auto next) {
    if (!guard.check()) {
        return caramel::Response::make(401).body("Unauthorized");
    }
    return next(req);
};

router.middleware(auth_middleware).get("/dashboard", dashboard_handler);
```

For guest-only routes (login, register):

```cpp
auto guest_middleware = [&guard](caramel::Request &req, auto next) {
    if (guard.check()) {
        return caramel::Response::redirect("/dashboard");
    }
    return next(req);
};
```

## Retrieving the Authenticated User from a Request

The common pattern is to resolve the guard from the application container and pass the user into controller handlers:

```cpp
router.get("/profile", [&guard](caramel::Request &req) {
    auto user = guard.user();
    if (!user) {
        return caramel::Response::make(401).body("Unauthenticated");
    }
    return caramel::Response::json({{"email", user->email_field()}});
});
```

## Full Login / Logout Example

```cpp
// POST /login
router.post("/login", [&guard](caramel::Request &req) {
    std::string email    = req.input("email");
    std::string password = req.input("password");

    bool remember = req.input("remember") == "1";

    if (guard.attempt({{"email", email}, {"password", password}}, remember)) {
        return caramel::Response::redirect("/dashboard");
    }

    return caramel::Response::make(422).body("Invalid credentials");
});

// POST /logout
router.post("/logout", [&guard](caramel::Request &req) {
    guard.logout();
    return caramel::Response::redirect("/");
});
```

## Registering a New User

Passwords must be hashed with `Hash::make()` before persisting:

```cpp
router.post("/register", [&conn](caramel::Request &req) {
    auto input = req.validate({
        {"name",     {"required", "min:2"}},
        {"email",    {"required", "email"}},
        {"password", {"required", "min:8"}},
    });

    User user;
    user.name          = input.at("name");
    user.email         = input.at("email");
    user.password_hash = caramel::Hash::make(input.at("password"));
    user.save(conn);

    return caramel::Response::redirect("/login");
});
```

## Configuration Reference

| Setting | Type | Default | Description |
|---|---|---|---|
| `session_key` | `std::string` | `"auth_id"` | Session key storing the user ID |
| `identifier_column` | `std::string` | `"email"` | DB column used for credential lookup |

Change the session key at construction time:

```cpp
guard.set_session_key("my_guard_key");
std::string key = guard.session_key(); // "my_guard_key"
```
