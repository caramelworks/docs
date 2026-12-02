# Caramel Sanctum

- [Introduction](#introduction)
- [Installation](#installation)
  - [Running the Migration](#running-the-migration)
  - [Configuration](#configuration)
- [How It Works](#how-it-works)
- [API Token Authentication](#api-token-authentication)
  - [The HasApiTokens Mixin](#the-hasapitokens-mixin)
  - [The TokenRepository Interface](#the-tokenrepository-interface)
  - [Issuing API Tokens](#issuing-api-tokens)
  - [Token Abilities](#token-abilities)
  - [Revoking Tokens](#revoking-tokens)
  - [Token Expiration](#token-expiration)
- [SPA Authentication](#spa-authentication)
  - [The EnsureFrontendRequestsAreStateful Middleware](#the-ensurefrontendrequestsarestateful-middleware)
  - [Authenticating SPA Requests](#authenticating-spa-requests)
- [Mobile Application Authentication](#mobile-application-authentication)
  - [Issuing Mobile Tokens](#issuing-mobile-tokens)
  - [Authenticating Mobile Requests](#authenticating-mobile-requests)
- [The SanctumGuard](#the-sanctumguard)
  - [Constructing the Guard](#constructing-the-guard)
  - [The User Loader](#the-user-loader)
  - [Checking Authentication State](#checking-authentication-state)
- [Protecting Routes](#protecting-routes)
  - [Ability Middleware](#ability-middleware)
  - [CheckAbilities — Require All](#checkabilities--require-all)
  - [CheckForAnyAbility — Require One](#checkforanyability--require-one)
  - [The AbilityException](#the-abilityexception)
- [Testing](#testing)
  - [InMemoryTokenRepository](#inmemorytokenrepository)
  - [Simulating Token Authentication](#simulating-token-authentication)

---

## Introduction

Caramel Sanctum provides a lightweight but complete API token authentication system, as well as cookie-based authentication for single-page applications (SPAs) and mobile clients. It is a C++23 adaptation of [Laravel Sanctum](https://laravel.com/docs/sanctum).

Sanctum supports two distinct authentication mechanisms:

1. **API Tokens** — opaque bearer tokens scoped by named *abilities*. Each token is stored as a SHA-256 hash in the database; the plaintext is shown to the client exactly once at creation time and never recorded.
2. **SPA Authentication** — first-party SPAs authenticate via the existing session and cookie infrastructure. No tokens are issued; Caramel's `SessionGuard` handles the credential exchange and the `EnsureFrontendRequestsAreStateful` middleware enforces origin restrictions.

Both mechanisms are handled by a single `SanctumGuard<User>` that checks for a bearer token first, then falls back to the session.

---

## Installation

Install Sanctum using the Caramel package manager:

```bash
caramel install sanctum
```

This command:
- Fetches the `caramel/sanctum` package via CMake `FetchContent`
- Registers `caramel::sanctum::SanctumServiceProvider` in your `bootstrap/providers.cpp`
- Publishes the default configuration to `config/sanctum.hpp`
- Publishes the migration stub to `database/migrations/`

> **C++ Note:** Unlike Laravel's `php artisan vendor:publish`, Caramel copies header stubs directly into your project tree so they become part of your compiled binary. There is no runtime configuration loading from a vendor directory.

### Running the Migration

After installation, run the published migration to create the `personal_access_tokens` table:

```bash
caramel migrate
```

The migration (published to `database/migrations/create_personal_access_tokens_table.cpp`) creates the following schema:

```cpp
#include <caramel/database/migration.hpp>

using namespace caramel::db;

struct CreatePersonalAccessTokensTable : Migration {
    void up(Schema &schema) override {
        schema.create("personal_access_tokens", [](Blueprint &t) {
            t.big_increments("id");
            t.string("tokenable_type");
            t.big_integer("tokenable_id");
            t.string("name");
            t.string("token", 64).unique();
            t.text("abilities").nullable();
            t.timestamp("last_used_at").nullable();
            t.timestamp("expires_at").nullable();
            t.timestamps();
        });
        schema.index("personal_access_tokens", {"tokenable_type", "tokenable_id"});
    }

    void down(Schema &schema) override {
        schema.drop_if_exists("personal_access_tokens");
    }
};
```

The `token` column stores a 64-character SHA-256 hex digest of the token's secret. The `tokenable_type` and `tokenable_id` columns form a polymorphic index so that multiple model types can own tokens.

> **C++ Note:** The `token` column is 64 characters because SHA-256 produces a 32-byte digest, which hex-encodes to exactly 64 ASCII characters. Laravel stores the same value but in a differently sized column depending on the hash algorithm — Sanctum for C++ always uses SHA-256.

### Configuration

The published configuration lives at `config/sanctum.hpp`. Edit it to change token expiration, the token prefix, and stateful middleware behaviour:

```cpp
// config/sanctum.hpp
#include <caramel/sanctum/config.hpp>

inline caramel::sanctum::SanctumConfig sanctum_config() {
    caramel::sanctum::SanctumConfig cfg;

    // Expire tokens after 60 minutes. Set to std::nullopt for tokens that never expire.
    cfg.expiration = 60;

    // Prefix prepended to all plain-text tokens (e.g. "myapp_").
    cfg.token_prefix = "";

    // Guard names used as the SPA session fallback.
    cfg.guard = {"web"};

    // Stateful SPA middleware pipeline options.
    cfg.middleware.encrypt_cookies    = true;
    cfg.middleware.add_queued_cookies = true;
    cfg.middleware.start_session      = true;
    cfg.middleware.verify_csrf_token  = true;

    return cfg;
}
```

> **C++ Note:** In Laravel, Sanctum reads configuration from `config/sanctum.php` at runtime. In Caramel, the configuration is a plain C++ struct (`SanctumConfig`) compiled into your binary. This eliminates dynamic config parsing overhead and surfaces misconfiguration at compile time.

---

## How It Works

Sanctum's token format is `{id}|{secret}`, where:

- `id` is the integer primary key of the token row in `personal_access_tokens`.
- `secret` is a 40-character cryptographically random string.

When a client sends a request with `Authorization: Bearer {id}|{secret}`, Sanctum:

1. Splits the token at the `|` separator.
2. Computes `SHA-256({secret})`.
3. Looks up the token row by its hash via `TokenRepository::find_by_hash()`.
4. Checks expiry (`expires_at`) and updates `last_used_at`.
5. Calls the user loader to resolve the authenticated `User` model.

Only the hash is stored in the database. Even if the `personal_access_tokens` table is compromised, an attacker cannot reconstruct the original tokens.

> **C++ Note:** Laravel Sanctum uses SHA-256 for the same reason — tokens are long random values, so a fast hash is appropriate. This is different from password hashing, where Caramel uses PBKDF2 (see [Hashing](../features/encryption.md)).

---

## API Token Authentication

### The HasApiTokens Mixin

Add the `HasApiTokens<Derived>` CRTP mixin to any model that should be able to issue tokens:

```cpp
#include <caramel/sanctum/sanctum.hpp>

class User : public caramel::sanctum::HasApiTokens<User> {
public:
    int64_t     id;
    std::string email;
    std::string password_hash;

    // Required by HasApiTokens
    std::string auth_id()       const { return std::to_string(id); }

    // Required by HasApiTokens: identifies this model type in the DB
    std::string sanctum_type()  const { return "App\\Models\\User"; }
};
```

> **C++ Note:** In Laravel, `HasApiTokens` is a trait applied with `use`. In Caramel it is a CRTP (Curiously Recurring Template Pattern) base class. The derived class passes itself as the template argument so the mixin can call back into `auth_id()` and `sanctum_type()` via `static_cast<const Derived &>(*this)`. No virtual dispatch is involved.

The `sanctum_type()` method returns the string stored in the `tokenable_type` column. It identifies which model type owns a given token for polymorphic lookups. Override it with a stable string; the default falls back to `typeid(Derived).name()`, which is compiler-specific and not portable across builds.

### The TokenRepository Interface

`HasApiTokens` requires a `TokenRepository` to persist and retrieve token records. Provide a concrete implementation backed by your database connection:

```cpp
#include <caramel/sanctum/sanctum.hpp>
#include <caramel/database/connection.hpp>

using namespace caramel::sanctum;
using namespace caramel::db;

class DatabaseTokenRepository : public TokenRepository {
public:
    explicit DatabaseTokenRepository(Connection &conn) : conn_(conn) {}

    PersonalAccessToken save(PersonalAccessToken tok) override {
        // INSERT INTO personal_access_tokens ... RETURNING id
        // Set tok.id from the returned row id.
        // (Implementation depends on your ORM layer.)
        return tok;
    }

    std::optional<PersonalAccessToken>
    find_by_hash(const std::string &hash) override {
        // SELECT * FROM personal_access_tokens WHERE token = hash LIMIT 1
        return std::nullopt; // replace with actual query
    }

    void touch(int64_t token_id) override {
        // UPDATE personal_access_tokens SET last_used_at = NOW() WHERE id = token_id
    }

    void revoke(int64_t token_id) override {
        // DELETE FROM personal_access_tokens WHERE id = token_id
    }

private:
    Connection &conn_;
};
```

Wire the repository into the user model before calling `create_token()`:

```cpp
auto repo = std::make_shared<DatabaseTokenRepository>(conn);
user.with_token_repository(repo);
```

> **C++ Note:** Laravel's Sanctum binds `PersonalAccessToken` as an Eloquent model and the repository is implicit. In Caramel, the repository is an explicit dependency injected via `with_token_repository()`. This design avoids global singletons and makes testing straightforward — swap in `InMemoryTokenRepository` for unit tests.

### Issuing API Tokens

After attaching a repository, call `create_token()` on a user model instance:

```cpp
using namespace caramel::sanctum;

// Issue a token with wildcard abilities (can do anything)
NewAccessToken token = user.create_token("my-app");

// The plain-text token — show this ONCE to the user and discard it.
std::string plain = token.plain_text_token;  // e.g. "7|aB3dE..."

// Return it to the caller as JSON
return caramel::Response::json({
    {"token", plain}
});
```

`create_token()` returns a `NewAccessToken` struct:

```cpp
struct NewAccessToken {
    PersonalAccessToken access_token;    // the persisted record
    std::string         plain_text_token; // "{prefix}{id}|{secret}" — shown once

    // Convenience: format as an Authorization header value
    std::string bearer_header() const;   // "Bearer {plain_text_token}"
};
```

> **C++ Note:** The `plain_text_token` field is the only time the secret portion appears in plaintext. The persisted `access_token.token` field is a SHA-256 hex digest. There is no way to recover the plaintext from the hash. Store the `plain_text_token` in your response and discard the object — do not log it.

#### Token Prefix

If you set `cfg.token_prefix` in the configuration, that prefix is prepended to every plain-text token:

```cpp
cfg.token_prefix = "myapp_";
// Issued tokens will look like: "myapp_7|aB3dE..."
```

Clients send the full prefixed token in the `Authorization` header. The prefix is stripped automatically during parsing.

### Token Abilities

Token abilities work like OAuth scopes. Specify abilities as a vector of strings when issuing a token:

```cpp
using namespace caramel::sanctum;

// Token that can only read servers, not write
NewAccessToken token = user.create_token("deploy-key", {"server:read"});

// Token with multiple abilities
NewAccessToken token = user.create_token("ci-bot", {"server:read", "server:write"});

// Wildcard token — can do anything (the default when no abilities are specified)
NewAccessToken token = user.create_token("admin-token", {"*"});
```

The abilities are stored in the `abilities` column as a text representation. At validation time, `PersonalAccessToken::can()` checks the list:

```cpp
bool PersonalAccessToken::can(std::string_view ability) const;
bool PersonalAccessToken::cant(std::string_view ability) const;
```

The wildcard ability `"*"` grants all abilities. `can("server:write")` returns `true` if either `"*"` or `"server:write"` appears in the abilities list.

#### Checking Abilities on the Current Token

After authentication, call `token_can()` or `token_cant()` directly on the user model:

```cpp
// (guard has resolved the user and attached the current token)
auto user = guard.user().value();

if (user.token_can("invoices:create")) {
    // process request
}

if (user.token_cant("invoices:delete")) {
    return caramel::Response::make(403).json({{"error", "Insufficient token scope"}});
}
```

`token_can()` and `token_cant()` are defined on `HasApiTokens` and delegate to the `current_access_token()` that `SanctumGuard` attaches during resolution.

> **C++ Note:** In Laravel, `$request->user()->tokenCan('ability')` reads the token from the `Auth` facade. In Caramel, `SanctumGuard` calls `user.with_access_token(tok)` during resolution, which stores the token in the `current_token_` member. `token_can()` queries that stored value directly — no global state is involved.

### Revoking Tokens

Delete a token by calling `TokenRepository::revoke()` with the token's ID:

```cpp
using namespace caramel::sanctum;

// Revoke the token that authenticated the current request
if (auto tok = user.current_access_token()) {
    repo->revoke(tok->id);
}

// Revoke all tokens for a user (requires a custom repository query)
// SELECT id FROM personal_access_tokens
//   WHERE tokenable_id = user.auth_id()
//   AND tokenable_type = user.sanctum_type()
// for each id: repo->revoke(id);
```

> **C++ Note:** Laravel's `HasApiTokens` provides `tokens()` as a `hasMany` relationship and `currentAccessToken()` on the model. In Caramel, `current_access_token()` returns `std::optional<PersonalAccessToken>` directly on the model (set by the guard). Bulk revocation requires a custom query on your `TokenRepository`.

### Token Expiration

Set a global expiration in minutes via the configuration:

```cpp
cfg.expiration = 60; // tokens expire 60 minutes after creation
```

You can also set per-token expiration at issue time by writing to the token's `expires_at` field before saving — implement this in your `DatabaseTokenRepository::save()` by reading `cfg.expiration` and computing the absolute timestamp.

At validation time, `SanctumGuard` calls `PersonalAccessToken::is_expired()`:

```cpp
bool PersonalAccessToken::is_expired() const {
    if (!expires_at) return false;
    return std::chrono::system_clock::now() > *expires_at;
}
```

If a token is expired, the guard treats it as if it does not exist and returns `std::nullopt` from `user()`.

---

## SPA Authentication

For first-party SPAs hosted on the same top-level domain as your API, Sanctum provides cookie-based authentication using the existing Caramel session infrastructure. No tokens are issued; the browser cookie acts as the credential.

### The EnsureFrontendRequestsAreStateful Middleware

Add `EnsureFrontendRequestsAreStateful` to your API middleware group so that requests from your SPA are routed through session authentication:

```cpp
#include <caramel/sanctum/middleware.hpp>

using namespace caramel::sanctum;

// In your route or middleware configuration:
EnsureFrontendRequestsAreStateful spa_guard({"yourdomain.com", "localhost:3000"});
```

This middleware inspects the `Origin` or `Referer` header on incoming requests that do not carry a bearer token. If the origin matches a configured stateful domain, the request is allowed to proceed and the `SanctumGuard` will fall back to session authentication. If the origin does not match, a `403 Forbidden` response is returned.

```cpp
// Using it inside a route handler (manual wiring):
caramel::Response handle(const caramel::Request &req) {
    return spa_guard.handle(req, [](const caramel::Request &r) {
        // handler logic
        return caramel::Response::json({{"ok", true}});
    });
}
```

> **C++ Note:** In Laravel, `EnsureFrontendRequestsAreStateful` also prepends several middleware (session start, CSRF verification, cookie encryption) to the pipeline for stateful requests. In Caramel, those middleware are configured separately via `SanctumConfig::middleware` flags and your service provider's pipeline setup. `EnsureFrontendRequestsAreStateful` itself only validates the origin header.

#### Configuring Stateful Domains

Pass the list of allowed origins to the constructor:

```cpp
EnsureFrontendRequestsAreStateful guard({
    "localhost",
    "localhost:3000",
    "app.yourdomain.com",
});
```

A request is considered stateful when it has no `Authorization: Bearer ...` header. The middleware checks whether the `Origin` (or, for navigation requests, the `Referer`) contains any of the listed domain strings. Same-origin requests that omit both headers pass automatically.

You can also check whether a request is stateful without constructing the middleware:

```cpp
bool is_spa = EnsureFrontendRequestsAreStateful::is_stateful_request(request);
```

### Authenticating SPA Requests

An SPA authenticates by posting credentials to your login route exactly as a regular web application does. Sanctum uses the session-backed `SessionGuard`:

```cpp
#include <caramel/sanctum/sanctum.hpp>
#include <caramel/auth/guard.hpp>

// POST /login — SPA authenticates here, receives a session cookie
app.post("/login", [&guard](const caramel::Request &req) {
    std::string email    = req.input("email");
    std::string password = req.input("password");

    if (guard.attempt({{"email", email}, {"password", password}})) {
        return caramel::Response::json({{"message", "Authenticated"}});
    }

    return caramel::Response::make(422).json({
        {"message", "These credentials do not match our records."}
    });
});

// POST /logout — invalidate the session
app.post("/logout", [&guard](const caramel::Request &req) {
    guard.logout();
    return caramel::Response::json({{"message", "Logged out"}});
});
```

After login, the browser retains the session cookie. Subsequent requests to protected routes include that cookie automatically. The `SanctumGuard` resolves the user via its `SessionFallback` callback when no bearer token is present.

> **C++ Note:** In Laravel, `Auth::guard('sanctum')` is a named guard resolved from the auth configuration. In Caramel, you wire the `SanctumGuard` manually with a `SessionFallback` function (see [The SanctumGuard](#the-sanctumguard)). There is no global `Auth` facade.

#### CSRF Protection

SPA requests that mutate state (`POST`, `PUT`, `PATCH`, `DELETE`) must include a CSRF token. Caramel's CSRF middleware checks the `X-XSRF-TOKEN` or `_token` fields. Your SPA should read the CSRF token from the session cookie or a dedicated endpoint and include it in every mutating request header:

```
X-XSRF-TOKEN: <token-from-cookie>
```

This matches the behaviour of Axios and other HTTP clients that automatically attach the `XSRF-TOKEN` cookie value.

---

## Mobile Application Authentication

Mobile applications cannot use cookies, so they use bearer tokens. The flow is:

1. The mobile app posts credentials to a login endpoint.
2. If valid, the endpoint issues a token with `create_token()` and returns the plaintext token.
3. The app stores the token securely (e.g. in the platform keychain) and attaches it as `Authorization: Bearer {token}` on every subsequent request.
4. When the user logs out, the app calls the logout endpoint, which revokes the token.

### Issuing Mobile Tokens

```cpp
#include <caramel/sanctum/sanctum.hpp>
#include <caramel/http.hpp>

using namespace caramel::sanctum;

app.post("/mobile/login", [&](const caramel::Request &req) {
    std::string email    = req.input("email");
    std::string password = req.input("password");
    std::string device   = req.input("device_name", "mobile");

    // Validate credentials with your user provider / guard
    auto user_opt = authenticate_credentials(email, password);
    if (!user_opt) {
        return caramel::Response::make(422).json({
            {"message", "Invalid credentials"}
        });
    }

    User &user = *user_opt;
    user.with_token_repository(repo);

    // Issue a token scoped to what the mobile app needs
    NewAccessToken tok = user.create_token(device, {"*"});

    return caramel::Response::json({
        {"token", tok.plain_text_token}
    });
});
```

> **C++ Note:** Unlike Laravel's example, there is no `User::where('email', $request->email)->firstOrFail()` call, because Caramel's ORM uses explicit connection objects rather than static facades. Pass your `Connection` reference wherever you query models.

### Authenticating Mobile Requests

After login the mobile app sends every request with:

```
Authorization: Bearer 7|aB3dE...
```

Wire a `SanctumGuard` without a session fallback for pure API endpoints:

```cpp
using namespace caramel::sanctum;

SanctumGuard<User> guard(request, repo);
// No session fallback — mobile clients are always token-authenticated
guard.set_user_loader([&](const PersonalAccessToken &tok) -> std::optional<User> {
    return User::find(conn, std::stoll(tok.tokenable_id));
});

auto user = guard.user();
if (!user) {
    return caramel::Response::make(401).json({{"message", "Unauthenticated"}});
}
```

#### Mobile Logout

```cpp
app.post("/mobile/logout", [&](const caramel::Request &req) {
    SanctumGuard<User> guard(req, repo);
    guard.set_user_loader(user_loader);

    if (auto user = guard.user()) {
        if (auto tok = guard.current_token()) {
            repo->revoke(tok->id);
        }
    }
    return caramel::Response::json({{"message", "Logged out"}});
});
```

---

## The SanctumGuard

`SanctumGuard<User>` is a template class parameterized on the user model type. It performs bearer token lookup and optional session fallback for SPA requests.

### Constructing the Guard

```cpp
#include <caramel/sanctum/guard.hpp>

using namespace caramel::sanctum;

// API-only guard (no SPA session fallback)
SanctumGuard<User> api_guard(request, repo);

// Guard with SPA session fallback
SanctumGuard<User> spa_guard(
    request,
    repo,
    [&session_guard]() -> std::optional<User> {
        return session_guard.user();
    }
);
```

The third constructor argument is a `SessionFallback` — a `std::function<std::optional<User>()>` called when no bearer token is found. Pass an empty function or omit it entirely to disable SPA fallback.

> **C++ Note:** In Laravel, the Sanctum guard is registered in `config/auth.php` and resolved by the `Auth` manager. In Caramel, `SanctumGuard` is a plain C++ object constructed where you need it. This avoids global state and makes the dependency on the token repository and session explicit.

### The User Loader

Because `SanctumGuard` is a template on `User` but only has a `PersonalAccessToken` after authentication, it cannot know how to load the `User` model on its own. Provide a user loader function:

```cpp
guard.set_user_loader([&conn](const PersonalAccessToken &tok) -> std::optional<User> {
    int64_t uid = std::stoll(tok.tokenable_id);
    return User::find(conn, uid);
});
```

The loader receives the validated (not-expired) token and must return the corresponding user, or `std::nullopt` if not found (e.g. the user was deleted after the token was issued).

After the loader returns a user, the guard automatically calls `user.with_access_token(tok)` to attach the current token to the model, enabling `token_can()` / `token_cant()` calls without re-fetching the token.

### Checking Authentication State

```cpp
// Is a user authenticated (via token or session)?
bool ok = guard.check();
bool is_guest = guard.guest();

// Retrieve the authenticated user (std::nullopt if unauthenticated)
std::optional<User> user = guard.user();

// Get the authenticated user's string ID
std::optional<std::string> id = guard.id();

// Get the token that authenticated the current request
// (std::nullopt when authenticated via session)
std::optional<PersonalAccessToken> tok = guard.current_token();
```

`guard.user()` caches its result on the first call. Subsequent calls within the same request return the cached value with no additional token lookups or database queries.

---

## Protecting Routes

### Ability Middleware

Sanctum provides two middleware classes for enforcing token abilities on individual routes. Both throw `AbilityException` (HTTP 403) when the requirement is not met.

### CheckAbilities — Require All

`CheckAbilities` requires that the authenticated token possesses **every** ability in the list:

```cpp
#include <caramel/sanctum/middleware.hpp>

using namespace caramel::sanctum;

// Token must have BOTH "invoices:read" AND "invoices:write"
CheckAbilities mw(
    {"invoices:read", "invoices:write"},
    [&guard]() { return guard.current_token(); }
);

app.post("/invoices", [&](const caramel::Request &req) {
    return mw.handle(req, [](const caramel::Request &r) {
        // Handler runs only when both abilities are present
        return caramel::Response::json({{"created", true}});
    });
});
```

> **C++ Note:** In Laravel, middleware are registered by string name in `app/Http/Kernel.php`. In Caramel, middleware are plain objects invoked by calling `handle()`. Compose them using lambdas or Caramel's `Pipeline`. See [Middleware](../core/middleware.md) for the pipeline API.

### CheckForAnyAbility — Require One

`CheckForAnyAbility` requires that the authenticated token possesses **at least one** of the listed abilities:

```cpp
using namespace caramel::sanctum;

// Token must have EITHER "invoices:read" OR "*"
CheckForAnyAbility mw(
    {"invoices:read", "invoices:manage"},
    [&guard]() { return guard.current_token(); }
);

app.get("/invoices", [&](const caramel::Request &req) {
    return mw.handle(req, [](const caramel::Request &r) {
        return caramel::Response::json({{"invoices", {}}});
    });
});
```

### The AbilityException

Both middleware classes throw `AbilityException` when a check fails. `AbilityException` extends `caramel::HttpException` with a fixed status of `403`:

```cpp
class AbilityException : public caramel::HttpException {
public:
    explicit AbilityException(const std::string &message
                              = "This action is unauthorized.");
};
```

Your application's error handler will catch this automatically and return a `403` JSON response if you use Caramel's built-in exception handling. To catch it manually:

```cpp
try {
    return mw.handle(req, handler);
} catch (const caramel::sanctum::AbilityException &ex) {
    return caramel::Response::make(403).json({{"error", ex.what()}});
}
```

#### The TokenResolver Callback

Both middleware classes accept a `TokenResolver` — a `std::function<std::optional<PersonalAccessToken>()>`:

```cpp
using TokenResolver = std::function<std::optional<PersonalAccessToken>()>;
```

Typically you close over the `SanctumGuard` and return `guard.current_token()`. Because `guard.user()` must be called first (it populates `current_token_`), ensure the guard has resolved the user before invoking ability middleware:

```cpp
// 1. Resolve the user (also populates current_token)
auto user = guard.user();
if (!user) {
    return caramel::Response::make(401).json({{"message", "Unauthenticated."}});
}

// 2. Check abilities
CheckAbilities ability_mw({"server:write"}, [&guard]() {
    return guard.current_token();
});
return ability_mw.handle(req, handler);
```

---

## Testing

### InMemoryTokenRepository

Sanctum ships `InMemoryTokenRepository` for use in tests. It satisfies the `TokenRepository` interface and stores tokens in an `std::unordered_map` — no database required:

```cpp
#include <caramel/sanctum/sanctum.hpp>

using namespace caramel::sanctum;

auto repo = std::make_shared<InMemoryTokenRepository>();

User user;
user.id    = 1;
user.email = "alice@example.com";
user.with_token_repository(repo);

// Issue a token
NewAccessToken tok = user.create_token("test-token", {"read", "write"});
assert(!tok.plain_text_token.empty());

// Verify it was persisted
assert(repo->all().size() == 1);
```

Access all stored tokens via `InMemoryTokenRepository::all()`:

```cpp
const auto &tokens = repo->all();
// tokens is a std::unordered_map<int64_t, PersonalAccessToken>
```

### Simulating Token Authentication

To unit-test code that relies on `SanctumGuard`, construct the guard with an `InMemoryTokenRepository` and a pre-populated token:

```cpp
#include <caramel/sanctum/sanctum.hpp>

using namespace caramel::sanctum;

// Setup
auto repo = std::make_shared<InMemoryTokenRepository>();
User alice;
alice.id = 42;
alice.with_token_repository(repo);

NewAccessToken tok = alice.create_token("test", {"invoices:read"});

// Build a fake request with the bearer token
caramel::Request req;
req.set_header("authorization", tok.bearer_header());

// Construct the guard with a user loader
SanctumGuard<User> guard(req, repo);
guard.set_user_loader([&alice](const PersonalAccessToken &) -> std::optional<User> {
    return alice; // return the user directly in tests
});

// Verify resolution
assert(guard.check());
assert(guard.id() == std::to_string(alice.id));
assert(guard.current_token().has_value());

// Verify abilities
User resolved = guard.user().value();
assert(resolved.token_can("invoices:read"));
assert(resolved.token_cant("invoices:write"));
```

#### Testing Ability Middleware

```cpp
using namespace caramel::sanctum;

// Arrange: authenticated guard with limited token
auto guard_ptr = /* guard as above, resolved */;

CheckAbilities mw({"invoices:write"}, [&guard_ptr]() {
    return guard_ptr->current_token();
});

bool threw = false;
try {
    mw.handle(req, [](const caramel::Request &) {
        return caramel::Response::make(200).body("ok");
    });
} catch (const AbilityException &) {
    threw = true;
}
assert(threw); // token only has "invoices:read"

// Now with a wildcard token
NewAccessToken wildcard = alice.create_token("admin", {"*"});
// rebuild guard with this token and verify no exception is thrown
```

#### Testing Token Expiration

```cpp
using namespace caramel::sanctum;

auto repo = std::make_shared<InMemoryTokenRepository>();
User user;
user.id = 1;
user.with_token_repository(repo);

NewAccessToken tok = user.create_token("expiring");

// Manually expire the token in the repository
auto &record = repo->all().at(tok.access_token.id);
record.expires_at = std::chrono::system_clock::now() - std::chrono::seconds(1);

// Build a request and verify that the guard rejects the expired token
caramel::Request req;
req.set_header("authorization", tok.bearer_header());

SanctumGuard<User> guard(req, repo);
guard.set_user_loader([&user](const PersonalAccessToken &) -> std::optional<User> {
    return user;
});

assert(!guard.check()); // expired token is rejected
```

> **C++ Note:** Because `InMemoryTokenRepository::all()` returns a `const` reference, you need to cast or use a mutable accessor to modify records in tests. Consider adding a `set(PersonalAccessToken)` test helper to your repository subclass, or simply call `repo->save(modified_tok)` to overwrite the record.

---

## Configuration Reference

The `SanctumConfig` struct (from `config/sanctum.hpp`) exposes the following fields:

| Field | Type | Default | Description |
|---|---|---|---|
| `expiration` | `std::optional<int>` | `std::nullopt` | Token lifetime in minutes. `nullopt` means tokens never expire. |
| `token_prefix` | `std::string` | `""` | Prefix prepended to every plain-text token. |
| `guard` | `std::vector<std::string>` | `{"web"}` | Guard names used as the SPA session fallback. |
| `middleware.encrypt_cookies` | `bool` | `true` | Encrypt cookies for stateful SPA requests. |
| `middleware.add_queued_cookies` | `bool` | `true` | Flush queued cookies for stateful requests. |
| `middleware.start_session` | `bool` | `true` | Start the session for stateful requests. |
| `middleware.verify_csrf_token` | `bool` | `true` | Verify the CSRF token for stateful mutating requests. |
