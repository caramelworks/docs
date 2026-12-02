# Socialite

- [Introduction](#introduction)
- [Installation](#installation)
- [Configuration](#configuration)
  - [config/socialite.hpp](#configsocialitehpp)
  - [Service Provider](#service-provider)
- [Supported Providers](#supported-providers)
- [Routing](#routing)
- [Authentication](#authentication)
  - [Redirecting to the Provider](#redirecting-to-the-provider)
  - [Handling the Callback](#handling-the-callback)
- [The Socialite User](#the-socialite-user)
  - [Retrieving User Details](#retrieving-user-details)
  - [Linking to Your Database](#linking-to-your-database)
- [Optional Parameters](#optional-parameters)
  - [Requesting Additional Scopes](#requesting-additional-scopes)
  - [Stateless Authentication](#stateless-authentication)
  - [Custom State Parameter](#custom-state-parameter)
- [Custom Providers](#custom-providers)
- [Resetting a Cached Driver](#resetting-a-cached-driver)

---

## Introduction

Caramel Socialite provides a simple, fluent interface to OAuth2 authentication with **GitHub** and **Google**. It handles the redirect, the authorization-code exchange, the token request, and the user-profile fetch — leaving you with a plain `SocialiteUser` struct ready to use in your routes.

The design mirrors [Laravel Socialite](https://laravel.com/docs/socialite) closely: install a package, drop credentials into a config file, add two routes, and you have social login working.

> **C++ Note:** Because Caramel is statically compiled, the driver registry lives in a `caramel::socialite::Manager` object bound to the application container rather than in a PHP class-map. The service provider handles that binding automatically on boot.

---

## Installation

Install Socialite with the Caramel CLI:

```bash
caramel install socialite
```

The command:

1. Adds `"caramel/socialite"` to `caramel.json`.
2. Fetches the package source via CMake `FetchContent`.
3. Registers `SocialiteServiceProvider` in `bootstrap/providers.cpp`.
4. Publishes the default config header to `config/socialite.hpp`.
5. Re-runs CMake so the package is linked into your application binary.

No manual `CMakeLists.txt` edits are needed. After the command completes, add your OAuth credentials to `config/socialite.hpp` and define two routes — that is the complete setup.

---

## Configuration

### config/socialite.hpp

`caramel install socialite` publishes a configuration header to `config/socialite.hpp`. Open the file and fill in your OAuth application credentials:

```cpp
// config/socialite.hpp  — edit this file; do not commit to source control
#pragma once
#include <caramel/config.hpp>

inline void configure_socialite(caramel::Config& config) {
    // -------------------------------------------------------------------------
    // GitHub — https://github.com/settings/developers
    // -------------------------------------------------------------------------
    config.set("socialite.github.client_id",     "your-github-client-id");
    config.set("socialite.github.client_secret", "your-github-client-secret");
    config.set("socialite.github.redirect",      "https://example.com/auth/github/callback");

    // -------------------------------------------------------------------------
    // Google — https://console.cloud.google.com/apis/credentials
    // -------------------------------------------------------------------------
    config.set("socialite.google.client_id",     "your-google-client-id");
    config.set("socialite.google.client_secret", "your-google-client-secret");
    config.set("socialite.google.redirect",      "https://example.com/auth/google/callback");
}
```

Call `configure_socialite` from `bootstrap/app.cpp` before the application boots:

```cpp
#include <caramel/config.hpp>
#include "config/socialite.hpp"

int main(int argc, char** argv) {
    caramel::Application app;
    app.config().load_env(".env");
    app.config().load_file("config/app.json");

    configure_socialite(app.config()); // <-- add this line

    register_providers(app);
    register_commands(app);
    web_routes(app);
    return app.run(argc, argv);
}
```

> **C++ Note:** In Laravel, Socialite reads credentials from `config/services.php` via the `config()` helper at runtime. In Caramel the values are written directly into the `Config` object at bootstrap time. Using environment variables is straightforward: call `config.set("socialite.github.client_id", std::getenv("GITHUB_CLIENT_ID") ?: "")` inside `configure_socialite`, or load them from your `.env` file first with `app.config().load_env(".env")` and read them back with `config.string("GITHUB_CLIENT_ID")`.

A typical `.env` pattern:

```bash
# .env
GITHUB_CLIENT_ID=your-github-client-id
GITHUB_CLIENT_SECRET=your-github-client-secret
GITHUB_REDIRECT_URI=https://example.com/auth/github/callback

GOOGLE_CLIENT_ID=your-google-client-id
GOOGLE_CLIENT_SECRET=your-google-client-secret
GOOGLE_REDIRECT_URI=https://example.com/auth/google/callback
```

```cpp
// config/socialite.hpp — environment-variable driven version
#pragma once
#include <caramel/config.hpp>
#include <cstdlib>
#include <string>

inline void configure_socialite(caramel::Config& config) {
    auto env = [&](const char* key, std::string fallback = "") -> std::string {
        const char* val = std::getenv(key);
        return val ? std::string(val) : fallback;
    };

    config.set("socialite.github.client_id",     env("GITHUB_CLIENT_ID"));
    config.set("socialite.github.client_secret", env("GITHUB_CLIENT_SECRET"));
    config.set("socialite.github.redirect",      env("GITHUB_REDIRECT_URI",
                                                     "/auth/github/callback"));

    config.set("socialite.google.client_id",     env("GOOGLE_CLIENT_ID"));
    config.set("socialite.google.client_secret", env("GOOGLE_CLIENT_SECRET"));
    config.set("socialite.google.redirect",      env("GOOGLE_REDIRECT_URI",
                                                     "/auth/google/callback"));
}
```

### Service Provider

`caramel install socialite` automatically appends to `bootstrap/providers.cpp`:

```cpp
#include <caramel/socialite/service_provider.hpp>

// inside register_providers(caramel::Application& app):
app.provider<caramel::socialite::SocialiteServiceProvider>();
```

The service provider reads credentials from the app `Config` object and registers a singleton `caramel::socialite::Manager` in the container. After boot, resolve the manager from the container anywhere you need it:

```cpp
#include <caramel/socialite/socialite.hpp>

auto& socialite = app.make<caramel::socialite::Manager>();
```

---

## Supported Providers

| Driver name | Class | Auth URL | Default scopes |
|---|---|---|---|
| `"github"` | `GitHubProvider` | `github.com/login/oauth/authorize` | `user:email` |
| `"google"` | `GoogleProvider` | `accounts.google.com/o/oauth2/v2/auth` | `openid profile email` |

Additional providers can be registered at runtime via `Manager::extend()`. See [Custom Providers](#custom-providers).

---

## Routing

Add a redirect route and a callback route for each provider you support. The pattern is the same regardless of which provider you use:

```cpp
// routes/web.cpp
#include <caramel/socialite/socialite.hpp>
#include <caramel/http.hpp>

void web_routes(caramel::Application& app) {
    using namespace caramel;
    using namespace caramel::socialite;

    auto& socialite = app.make<Manager>();

    // --- GitHub ---
    app.get("/auth/github", [&socialite](const Request&) {
        auto url = socialite.driver("github").redirect_url();
        return Response::redirect(url);
    });

    app.get("/auth/github/callback", [&socialite](const Request& req) {
        std::string code  = req.query("code");
        std::string state = req.query("state");

        SocialiteUser user = socialite.driver("github").user(code, state);
        // ... find or create local user, then log in
        return Response::redirect("/dashboard");
    });

    // --- Google ---
    app.get("/auth/google", [&socialite](const Request&) {
        auto url = socialite.driver("google").redirect_url();
        return Response::redirect(url);
    });

    app.get("/auth/google/callback", [&socialite](const Request& req) {
        std::string code  = req.query("code");
        std::string state = req.query("state");

        SocialiteUser user = socialite.driver("google").user(code, state);
        // ... find or create local user, then log in
        return Response::redirect("/dashboard");
    });
}
```

> **C++ Note:** Unlike Laravel's `Socialite::driver("github")->redirect()` which returns an `Illuminate\Http\RedirectResponse`, `redirect_url()` returns a plain `std::string`. Pass it to `caramel::Response::redirect()` to build the HTTP 302 response. This keeps the provider free of HTTP-layer knowledge.

---

## Authentication

### Redirecting to the Provider

Call `driver(name).redirect_url()` to get the authorization URL and redirect the user:

```cpp
#include <caramel/socialite/socialite.hpp>
#include <caramel/http.hpp>

// Explicit namespace for first example
caramel::socialite::Manager& socialite = app.make<caramel::socialite::Manager>();

caramel::socialite::RedirectOptions opts;  // default: use built-in scopes, generate state
std::string auth_url = socialite.driver("github").redirect_url(opts);

return caramel::Response::redirect(auth_url);
```

Using `using` declarations for brevity in subsequent examples:

```cpp
using namespace caramel;
using namespace caramel::socialite;

auto& mgr = app.make<Manager>();

app.get("/auth/github", [&mgr](const Request&) {
    return Response::redirect(mgr.driver("github").redirect_url());
});
```

Under the hood `redirect_url()` builds a URL containing:

- `client_id` — your app's client ID
- `redirect_uri` — the callback URL from config
- `scope` — space-separated OAuth scopes
- `response_type=code`
- `state` — a 32-character random hex token (stored internally for CSRF verification)

### Handling the Callback

After the user authorizes your app, the provider redirects back to your callback URL with `?code=...&state=...` query parameters. Call `driver(name).user(code, state)` to exchange the code for a token and fetch the user profile:

```cpp
using namespace caramel;
using namespace caramel::socialite;

app.get("/auth/github/callback", [&mgr](const Request& req) {
    std::string code  = req.query("code");
    std::string state = req.query("state");

    SocialiteUser social_user = mgr.driver("github").user(code, state);

    // Find or create a user in your database
    // auto user = User::where("github_id", social_user.id).first_or_create({...});

    return Response::json({
        {"id",    social_user.id},
        {"name",  social_user.name},
        {"email", social_user.email},
    });
});
```

The `user()` method performs three network requests internally:

1. `POST` to the token endpoint — exchanges `code` for an `access_token`.
2. `GET` to the user-info endpoint — fetches the profile JSON.
3. Parses the JSON and populates a `SocialiteUser` struct.

If the state parameter does not match the value stored when `redirect_url()` was called (and the driver is not stateless), `user()` throws `std::runtime_error("Socialite: state mismatch — possible CSRF attack")`.

> **C++ Note:** In Laravel the state is stored in the HTTP session transparently by the Socialite middleware. In Caramel the state is stored inside the `ProviderInterface` object itself (`OAuth2Provider::last_state()`). Because the `Manager` caches driver instances between calls within a single request, the state generated during the redirect call is still present when the callback handler runs — as long as both handlers share the same `Manager` reference. If you re-create the `Manager` between requests (unusual), use [stateless mode](#stateless-authentication) instead.

---

## The Socialite User

### Retrieving User Details

After a successful `user()` call you receive a `SocialiteUser` struct:

```cpp
using caramel::socialite::SocialiteUser;

SocialiteUser u = mgr.driver("google").user(code, state);

std::string id            = u.id;            // provider-specific user ID
std::string name          = u.name;          // display name
std::string email         = u.email;         // primary email address
std::string avatar        = u.avatar;        // profile picture URL
std::string nickname      = u.nickname;      // username / handle
std::string access_token  = u.token;         // OAuth2 access token
std::string refresh_token = u.refresh_token; // may be empty
int         expires_in    = u.expires_in;    // seconds; 0 if not provided

// Convenience predicates
bool has_avatar = u.has_avatar(); // !avatar.empty()
bool has_email  = u.has_email();  // !email.empty()
```

Provider-specific field mappings:

| Field | GitHub source | Google source |
|---|---|---|
| `id` | `id` (numeric, as string) | `sub` |
| `name` | `name` | `name` |
| `email` | `email` | `email` |
| `nickname` | `login` (GitHub username) | `given_name` |
| `avatar` | `avatar_url` | `picture` |

> **C++ Note:** Unlike Laravel's `$user->getRaw()` which returns an array of all provider fields, Caramel maps only the standard fields above. If you need a provider-specific field not in `SocialiteUser`, subclass the driver and override `map_user()`. See [Custom Providers](#custom-providers).

### Linking to Your Database

The recommended pattern is "find or create" — look up the user by their social ID and upsert a local record:

```cpp
using namespace caramel;
using namespace caramel::socialite;

app.get("/auth/github/callback", [&mgr, &conn](const Request& req) {
    SocialiteUser social = mgr.driver("github").user(
        req.query("code"), req.query("state")
    );

    // 1. Try to find an existing user linked to this GitHub account
    auto existing = User::query(conn)
        .where("github_id", social.id)
        .first();

    if (existing) {
        // 2a. User exists — update the access token and log in
        existing->github_token = social.token;
        existing->save(conn);
        // guard.login(*existing);
        return Response::redirect("/dashboard");
    }

    // 2b. New user — create a local account
    User user;
    user.name         = social.name;
    user.email        = social.email;
    user.github_id    = social.id;
    user.github_token = social.token;
    user.avatar       = social.avatar;
    user.save(conn);

    // guard.login(user);
    return Response::redirect("/dashboard");
});
```

---

## Optional Parameters

### Requesting Additional Scopes

Pass extra scopes via `RedirectOptions::scopes`. The list you provide **replaces** the driver's default scopes entirely:

```cpp
using namespace caramel::socialite;

RedirectOptions opts;
opts.scopes = {"user:email", "read:org", "repo"};  // GitHub example

std::string url = mgr.driver("github").redirect_url(opts);
return caramel::Response::redirect(url);
```

For Google, request calendar access in addition to the defaults:

```cpp
RedirectOptions opts;
opts.scopes = {
    "openid",
    "profile",
    "email",
    "https://www.googleapis.com/auth/calendar.readonly",
};

std::string url = mgr.driver("google").redirect_url(opts);
return caramel::Response::redirect(url);
```

> **C++ Note:** Unlike Laravel's `->scopes([...])` fluent builder (which merges with defaults), Caramel's `RedirectOptions::scopes` is a **full replacement**. Always include the default scopes you still need when specifying custom ones. The defaults are `{"user:email"}` for GitHub and `{"openid", "profile", "email"}` for Google.

### Stateless Authentication

For APIs and SPAs that do not maintain a server-side session, use stateless mode. When `stateless` is `true`, the `state` parameter is **omitted** from the redirect URL and the state-mismatch check in `user()` is skipped:

```cpp
using namespace caramel::socialite;

// Redirect — no state appended to URL
RedirectOptions opts;
opts.stateless = true;

std::string url = mgr.driver("github").redirect_url(opts);
return caramel::Response::redirect(url);
```

```cpp
// Callback — pass empty string for state; check is skipped
SocialiteUser u = mgr.driver("github").user(req.query("code"), "");
```

> **C++ Note:** Stateless mode disables CSRF protection for the OAuth flow. Only use it when your client enforces its own PKCE or nonce verification, or when the provider's callback URL is already protected (e.g. behind API authentication). For standard web applications, leave `stateless` at its default (`false`) to retain the automatic state-mismatch guard.

### Custom State Parameter

Supply your own `state` value instead of letting the driver generate one. This is useful for embedding extra context (e.g. a base64-encoded return URL) in the OAuth round-trip:

```cpp
using namespace caramel::socialite;

RedirectOptions opts;
opts.state = "my-custom-state-" + some_nonce;

std::string url = mgr.driver("github").redirect_url(opts);
// URL will contain &state=my-custom-state-<nonce>
```

In the callback, pass the same state value back to `user()` for verification:

```cpp
SocialiteUser u = mgr.driver("github").user(
    req.query("code"),
    req.query("state")  // driver checks this against opts.state
);
```

---

## Custom Providers

Register a custom OAuth2 provider by calling `Manager::extend()` with a factory lambda. Your class must extend `caramel::socialite::OAuth2Provider` and implement the five pure-virtual methods:

```cpp
// app/Http/OAuth/TwitterProvider.hpp
#pragma once
#include <caramel/socialite/oauth2_provider.hpp>

class TwitterProvider : public caramel::socialite::OAuth2Provider {
  public:
    using OAuth2Provider::OAuth2Provider;

  protected:
    std::string auth_url() const override {
        return "https://twitter.com/i/oauth2/authorize";
    }
    std::string token_url() const override {
        return "https://api.twitter.com/2/oauth2/token";
    }
    std::string user_info_url() const override {
        return "https://api.twitter.com/2/users/me";
    }
    std::vector<std::string> default_scopes() const override {
        return {"tweet.read", "users.read"};
    }
    caramel::socialite::SocialiteUser map_user(const std::string& json) const override {
        caramel::socialite::SocialiteUser u;
        u.id       = caramel::socialite::json_string(json, "id");
        u.name     = caramel::socialite::json_string(json, "name");
        u.nickname = caramel::socialite::json_string(json, "username");
        return u;
    }
};
```

Register the driver in a service provider or directly in your route file:

```cpp
#include "app/Http/OAuth/TwitterProvider.hpp"
#include <caramel/socialite/socialite.hpp>

using namespace caramel::socialite;

auto& mgr = app.make<Manager>();

mgr.extend("twitter", [](OAuth2Provider::Credentials creds) {
    return std::make_unique<TwitterProvider>(std::move(creds));
});

// Supply credentials manually (or add them to config/socialite.hpp)
mgr.with("twitter", OAuth2Provider::Credentials{
    .client_id     = "your-twitter-client-id",
    .client_secret = "your-twitter-client-secret",
    .redirect_uri  = "https://example.com/auth/twitter/callback",
});
```

After `extend()` and `with()`, the new driver is available through the same `manager.driver("twitter")` interface:

```cpp
app.get("/auth/twitter", [&mgr](const caramel::Request&) {
    return caramel::Response::redirect(mgr.driver("twitter").redirect_url());
});

app.get("/auth/twitter/callback", [&mgr](const caramel::Request& req) {
    SocialiteUser user = mgr.driver("twitter").user(
        req.query("code"), req.query("state")
    );
    return caramel::Response::json({{"name", user.name}});
});
```

> **C++ Note:** The `Manager` resolves built-in drivers (`"github"`, `"google"`) automatically from their class names. Any other driver string is looked up in the factory map registered via `extend()`. If neither a factory nor a built-in matches, `driver()` throws `std::runtime_error("Socialite: unknown driver 'name'")`.

---

## Resetting a Cached Driver

The `Manager` caches driver instances after the first call to `driver()`. If you need to force a fresh instance — for example after changing credentials mid-request in a test — call `forget()`:

```cpp
using caramel::socialite::Manager;

Manager& mgr = app.make<Manager>();

// Use the driver normally
auto& github = mgr.driver("github");

// Drop the cached instance
mgr.forget("github");

// Next call re-creates it from the registered credentials
auto& github2 = mgr.driver("github");
```

> **C++ Note:** This is equivalent to calling `Socialite::forgetDrivers()` in Laravel tests. In production code you will not normally need `forget()` because a fresh `Manager` singleton is instantiated per process and driver instances are lightweight.
