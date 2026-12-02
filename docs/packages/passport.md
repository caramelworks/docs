# Caramel Passport

Caramel Passport is a full OAuth2 authorization server for Caramel applications. It is a C++ port of Laravel Passport, providing grant types, token management, scope enforcement, and protecting API routes with bearer token middleware.

> **Status — Planned.** The Passport package is fully specified but not yet implemented. No header files exist in the repository at this time. This document describes the intended API based on `SPEC.md`. All code examples are forward-looking and will be accurate once implementation is complete.

---

## Installation

```bash
caramel install passport
```

The installer:
1. Publishes `config/passport.hpp` with key paths and token lifetimes.
2. Publishes migrations to `database/migrations/` for `oauth_clients`, `oauth_access_tokens`, `oauth_refresh_tokens`, `oauth_auth_codes`, and `oauth_personal_access_clients`.
3. Registers `caramel::passport::PassportServiceProvider` in `bootstrap/providers.cpp`.
4. Generates RSA key pair in `storage/` for JWT signing.

After installation, run migrations:

```bash
caramel migrate
```

---

## Dependencies

Passport depends on several Caramel framework modules and one system library:

- `caramel::auth`, `caramel::session`, `caramel::encryption`, `caramel::hashing`
- `caramel::database` (models, query builder, migrations)
- `caramel::http`, `caramel::routing`
- OpenSSL (RSA key generation, JWT signing/verification)

---

## Configuration

After installation, `config/passport.hpp` is published to your project:

```cpp
// config/passport.hpp
#pragma once
#include <caramel/passport/config.hpp>

inline void configure_passport(caramel::passport::PassportConfig& cfg) {
    // RSA private key path (generated during install)
    cfg.private_key_path  = "storage/oauth-private.key";
    cfg.public_key_path   = "storage/oauth-public.key";

    // Token lifetimes
    cfg.personal_access_token_ttl = std::chrono::hours(24 * 365); // 1 year
    cfg.access_token_ttl          = std::chrono::hours(1);
    cfg.refresh_token_ttl         = std::chrono::hours(24 * 30);  // 30 days

    // Enable or disable grant types
    cfg.enable_password_grant           = true;
    cfg.enable_client_credentials_grant = true;
    cfg.enable_implicit_grant           = false;  // disabled by default

    // Revoke tokens on password change
    cfg.revoke_tokens_on_password_reset = true;
}
```

---

## OAuth2 Routes

Passport registers the following routes automatically:

| Method | URI | Description |
|--------|-----|-------------|
| GET/POST | `/oauth/authorize` | Authorization endpoint (auth code flow) |
| POST | `/oauth/token` | Token endpoint (all grant types) |
| GET | `/oauth/clients` | List the user's clients |
| POST | `/oauth/clients` | Create a new client |
| PUT | `/oauth/clients/{client_id}` | Update a client |
| DELETE | `/oauth/clients/{client_id}` | Revoke a client |
| GET | `/oauth/tokens` | List the user's authorized tokens |
| DELETE | `/oauth/tokens/{token_id}` | Revoke an authorized token |
| POST | `/oauth/personal-access-tokens` | Create personal access tokens |
| DELETE | `/oauth/personal-access-tokens/{token_id}` | Revoke a personal access token |

---

## Grant Types

### Authorization Code Grant

The authorization code flow is intended for third-party applications that act on behalf of a user. It is a two-step redirect flow.

**Step 1 — Redirect the user to authorize:**

```cpp
#include <caramel/passport/passport.hpp>

// In routes/web.cpp
caramel::Router::get("/auth/redirect", [](Request& req, Response& res) {
    std::string url = caramel::passport::authorization_url({
        .client_id     = "my-client-id",
        .redirect_uri  = "https://example.com/callback",
        .scope         = "read:users write:posts",
        .state         = generate_state_token(),  // CSRF protection
    });
    res.redirect(url);
});
```

**Step 2 — Exchange the code for a token:**

```cpp
// In routes/web.cpp
using namespace caramel::passport;

Router::get("/callback", [](Request& req, Response& res) {
    auto token = exchange_auth_code({
        .code          = req.query("code"),
        .redirect_uri  = "https://example.com/callback",
        .client_id     = "my-client-id",
        .client_secret = "my-client-secret",
    });

    // Store the token for the session
    req.session().put("access_token", token.access_token);
    res.redirect("/dashboard");
});
```

> **C++ Note:** Unlike Laravel Passport where the token exchange is handled by Guzzle HTTP client calls, in Caramel Passport the exchange happens via the internal `OAuthServer` directly within the same process — no HTTP round-trip is needed if your app is both the client and the authorization server.

---

### Client Credentials Grant

Used for machine-to-machine requests where no user is involved (e.g., cron jobs, microservices).

```cpp
#include <caramel/passport/passport.hpp>
using namespace caramel::passport;

// Request a token programmatically
auto token = OAuthServer::instance().grant_client_credentials({
    .client_id     = "service-client-id",
    .client_secret = "service-client-secret",
    .scope         = "process:jobs",
});

// Use the token in an HTTP request
HttpClient::create()
    .with_token(token.access_token)
    .get("https://api.example.com/jobs");
```

Protect routes that require client credential tokens:

```cpp
using namespace caramel::passport;

// Only client credential tokens can access this route
Router::middleware("client", [](auto& route) {
    route.get("/api/internal/stats", [](Request& req, Response& res) {
        res.json(Stats::summary());
    });
});
```

---

### Password Grant

Allows clients to exchange a user's credentials for a token directly. Useful for first-party clients (your own mobile app) where the redirect flow is not feasible.

```cpp
using namespace caramel::passport;

auto token = OAuthServer::instance().grant_password({
    .username      = "user@example.com",
    .password      = "secret",
    .client_id     = "first-party-client-id",
    .client_secret = "first-party-client-secret",
    .scope         = "read:profile",
});

// token.access_token, token.refresh_token, token.expires_in
```

> **C++ Note:** The password grant is disabled by default in many OAuth2 security guidelines. In Passport it must be explicitly enabled in `config/passport.hpp` via `cfg.enable_password_grant = true`.

---

### Personal Access Tokens

Personal access tokens are tokens issued directly to a user, not tied to a specific client application. They are ideal for developer API tokens.

```cpp
using namespace caramel::passport;

// In a controller, issue a token for the authenticated user
auto token = req.user()->create_token("My CLI Token", {"read:repos", "write:repos"});

// token.plain_text_token is shown once — store it securely
res.json({
    {"token", token.plain_text_token},
    {"name",  token.token->name},
});
```

Retrieve and revoke personal access tokens:

```cpp
// List all tokens for the current user
auto tokens = req.user()->tokens()->where("revoked", false)->get();

// Revoke a specific token
auto tok = PersonalAccessToken::find(token_id);
tok->revoke();
```

---

### Refresh Token Grant

```cpp
using namespace caramel::passport;

auto new_token = OAuthServer::instance().grant_refresh({
    .refresh_token = req.input("refresh_token"),
    .client_id     = req.input("client_id"),
    .client_secret = req.input("client_secret"),
    .scope         = "",  // empty = same scopes as original token
});
```

---

## Scopes

Scopes limit what an access token can do. Define scopes in your service provider or bootstrap:

```cpp
#include <caramel/passport/passport.hpp>
using namespace caramel::passport;

// In bootstrap/providers.cpp or AppServiceProvider::boot()
Passport::scopes({
    {"read:users",  "Read user profiles"},
    {"write:users", "Create and update users"},
    {"read:posts",  "Read posts"},
    {"write:posts", "Create, update, and delete posts"},
    {"admin",       "Full administrative access"},
});
```

Retrieve all defined scopes:

```cpp
auto all_scopes = Passport::all_scopes();
// Returns vector<Scope> with .id and .description
```

---

## Middleware

Passport ships three middleware aliases registered automatically:

| Alias | Class | Purpose |
|-------|-------|---------|
| `auth:api` | `TokenGuard` | Requires a valid bearer token |
| `scopes` | `CheckScopes` | Requires ALL listed scopes |
| `scope` | `CheckForAnyScope` | Requires ANY of the listed scopes |

### Protecting Routes

```cpp
using namespace caramel::passport;

// Requires any valid token
Router::middleware("auth:api", [](auto& route) {
    route.get("/api/user", [](Request& req, Response& res) {
        res.json(req.user());
    });
});
```

### Requiring All Scopes

```cpp
// Token must have BOTH read:users AND write:users
Router::middleware({"auth:api", "scopes:read:users,write:users"}, [](auto& route) {
    route.post("/api/users", [](Request& req, Response& res) {
        // ...
    });
});
```

### Requiring Any Scope

```cpp
// Token must have read:posts OR admin
Router::middleware({"auth:api", "scope:read:posts,admin"}, [](auto& route) {
    route.get("/api/posts", [](Request& req, Response& res) {
        // ...
    });
});
```

### Checking Scopes Inline

```cpp
Router::middleware("auth:api", [](auto& route) {
    route.delete_("/api/posts/{id}", [](Request& req, Response& res) {
        if (!req.user()->token_can("write:posts") &&
            !req.user()->token_can("admin")) {
            abort(403, "Insufficient scope");
        }
        Post::find(req.param("id"))->delete_();
        res.no_content();
    });
});
```

---

## Token Repository

The `TokenRepository` handles all storage operations for access tokens, refresh tokens, and auth codes. It operates against the published migrations.

```cpp
using namespace caramel::passport;

// Find a token by its ID
auto token = TokenRepository::instance().find(token_id);

// Revoke a token
TokenRepository::instance().revoke(token_id);

// Revoke all tokens for a user
TokenRepository::instance().revoke_all_for_user(user_id);

// Prune expired tokens (run from scheduler)
TokenRepository::instance().delete_expired();
```

---

## OAuth Client Management

```cpp
using namespace caramel::passport;

// Create a new OAuth client
auto client = Client::create({
    .user_id      = current_user_id,
    .name         = "My Mobile App",
    .redirect_uri = "myapp://oauth/callback",
});

// client.id and client.secret — store the secret securely
// The secret is hashed in the database; plain text is returned once

// Regenerate a client secret
client.regenerate_secret();

// Revoke a client (invalidates all associated tokens)
client.revoke();
```

---

## Database Schema

The following tables are created by published migrations:

| Table | Purpose |
|-------|---------|
| `oauth_clients` | Registered OAuth applications |
| `oauth_access_tokens` | Issued access tokens (hashed) |
| `oauth_refresh_tokens` | Refresh tokens linked to access tokens |
| `oauth_auth_codes` | Short-lived authorization codes |
| `oauth_personal_access_clients` | The first-party client for personal tokens |

---

## Implementation Status

| Feature | Status |
|---------|--------|
| Package specification (SPEC.md) | Implemented |
| Header files (`include/caramel/passport/`) | Planned |
| OAuthServer, grant types | Planned |
| TokenRepository | Planned |
| Client model | Planned |
| Scope definitions | Planned |
| Middleware (CheckScopes, CheckForAnyScope) | Planned |
| OAuth routes | Planned |
| RSA JWT signing | Planned |
| Database migrations | Planned |
| Tests | Planned |

---

## Security Notes

- Access tokens are stored hashed in the database. The plain-text token is returned to the client exactly once at issuance.
- Client secrets are hashed with PBKDF2 (the same hasher as user passwords).
- JWT tokens are signed with RSA-256 using keys in `storage/`. Rotate keys periodically and revoke all tokens after rotation.
- The password grant should only be enabled for first-party clients you fully control.
- Authorization codes expire after 10 minutes by default and are single-use.
