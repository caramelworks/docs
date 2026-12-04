# Caramel Fortify

- [Introduction](#introduction)
- [Installation](#installation)
- [The Service Provider](#the-service-provider)
- [Configuration](#configuration)
  - [config/fortify.hpp](#configfortifyhpp)
  - [Guard and Redirects](#guard-and-redirects)
  - [Username Field](#username-field)
  - [Rate Limiting](#rate-limiting)
  - [Password Confirmation Timeout](#password-confirmation-timeout)
- [Feature Toggles](#feature-toggles)
  - [Enabling Features](#enabling-features)
  - [Disabling Features at Runtime](#disabling-features-at-runtime)
- [Authentication Views](#authentication-views)
  - [Rendering Login and Registration Forms](#rendering-login-and-registration-forms)
- [Authentication](#authentication)
  - [Customizing Authentication](#customizing-authentication)
- [Registration](#registration)
  - [Customizing Registration](#customizing-registration)
- [Password Reset](#password-reset)
  - [Requesting a Password Reset Link](#requesting-a-password-reset-link)
  - [Resetting the Password](#resetting-the-password)
  - [Customizing Password Resets](#customizing-password-resets)
- [Email Verification](#email-verification)
  - [Generating a Signed Verification URL](#generating-a-signed-verification-url)
  - [Verifying and Marking Users](#verifying-and-marking-users)
- [Password Confirmation](#password-confirmation)
- [Two Factor Authentication](#two-factor-authentication)
  - [Enabling Two Factor Authentication](#enabling-two-factor-authentication)
  - [Verifying TOTP Codes](#verifying-totp-codes)
  - [Recovery Codes](#recovery-codes)
  - [Encrypting the TOTP Secret](#encrypting-the-totp-secret)
  - [Disabling Two Factor Authentication](#disabling-two-factor-authentication)
- [Updating Profile Information](#updating-profile-information)
- [Customizing Actions](#customizing-actions)
  - [The Action Registry](#the-action-registry)
  - [Available Actions](#available-actions)
- [Data Type Reference](#data-type-reference)

---

## Introduction

Caramel Fortify is a headless authentication back-end for Caramel applications. It provides the route handling logic and business-rule actions for login, registration, password reset, email verification, password confirmation, two-factor authentication (TOTP, RFC 6238), and profile updates — without imposing any particular view or front-end technology.

Fortify registers controllers that sit behind your routes. You supply the forms; Fortify handles validation, token generation, rate limiting, and TOTP verification. You can override every action with a custom callable using the type-erased action registry.

> **C++ Note:** Unlike Laravel Fortify, there is no Eloquent model coupling or Livewire integration. Fortify operates on `std::unordered_map<std::string, std::string>` payloads (aliased as `caramel::fortify::Data`). You are responsible for persisting users and tokens to your database using the Caramel ORM or query builder. Fortify focuses on the protocol and validation logic, not on the storage layer.

---

## Installation

Install Fortify via the Caramel package manager:

```bash
caramel install fortify
```

This command:

1. Adds `caramelworks/fortify` to your `caramel.json` manifest.
2. Appends a `FetchContent_Declare` block to your `CMakeLists.txt`.
3. Copies a default `config/fortify.hpp` configuration file into your project.
4. Registers `caramel::fortify::FortifyServiceProvider` in `bootstrap/providers.cpp`.

After installation, rebuild your application:

```bash
cmake --build . -j$(nproc)
```

> **C++ Note:** Unlike `composer require`, the `caramel install` command uses CMake's `FetchContent` to vendor the package headers into your build tree. No shared libraries are linked; Fortify is header-only. Its only external dependency is OpenSSL, which Caramel already requires for encryption and hashing.

---

## The Service Provider

`caramel install fortify` registers `FortifyServiceProvider` in `bootstrap/providers.cpp`:

```cpp
// bootstrap/providers.cpp
#include <caramel/fortify/service_provider.hpp>

void register_providers(caramel::Application& app) {
    app.provider<caramel::fortify::FortifyServiceProvider>();
    // ... other providers
}
```

The provider:

- Calls `caramel::fortify::default_config()` during `register_services()`, which enables all features in the global `Features` singleton and stores the `FortifyConfig` struct.
- Exposes the service names `"fortify.config"`, `"fortify.login"`, `"fortify.register"`, and `"fortify.two-factor"` via `provides()`.

You can retrieve the registered configuration from the provider directly:

```cpp
#include <caramel/fortify/service_provider.hpp>

auto& provider = app.resolve<caramel::fortify::FortifyServiceProvider>();
const caramel::fortify::FortifyConfig& cfg = provider.config();
```

---

## Configuration

### config/fortify.hpp

After running `caramel install fortify`, a configuration file is published to `config/fortify.hpp`. The full default is reproduced below with annotations:

```cpp
// config/fortify.hpp
#include <caramel/fortify/config.hpp>
#include <caramel/fortify/features.hpp>

namespace app::config {

caramel::fortify::FortifyConfig fortify_config() {
    using namespace caramel::fortify;

    FortifyConfig cfg;

    // The authentication guard used by Fortify
    cfg.guard = "web";

    // Where to redirect after a successful login
    cfg.home = "/dashboard";

    // The login route name / path
    cfg.login = "/login";

    // Password reset landing page
    cfg.password_reset = "/reset-password";

    // Email verification page
    cfg.email_verification = "/email/verify";

    // Maximum failed login attempts before rate limiting kicks in
    cfg.max_attempts = 5;

    // How long (minutes) the rate limit window lasts
    cfg.decay_minutes = 1;

    // How long (seconds) a password confirmation remains valid (default: 3 hours)
    cfg.password_timeout = 10800;

    // The database column used to look up users by credential
    cfg.username = "email";

    // Enabled features — remove any you do not need
    cfg.features = {
        Features::Registration,
        Features::ResetPasswords,
        Features::EmailVerification,
        Features::UpdatePasswords,
        Features::UpdateProfileInfo,
        Features::TwoFactor,
        Features::ConfirmPassword,
    };

    // Apply features to the global singleton
    for (const auto& f : cfg.features)
        Features::instance().enable(f);

    return cfg;
}

} // namespace app::config
```

> **C++ Note:** Unlike Laravel's PHP array config, Fortify configuration is a plain C++ struct (`FortifyConfig`). There are no magic strings resolved at runtime. The struct is populated at bootstrap time and stored by value. Changes require recompiling and restarting the binary.

### Guard and Redirects

```cpp
#include <caramel/fortify/config.hpp>

using namespace caramel::fortify;

FortifyConfig cfg = default_config();
cfg.guard             = "web";
cfg.home              = "/dashboard";
cfg.login             = "/login";
cfg.password_reset    = "/reset-password";
cfg.email_verification = "/email/verify";
```

### Username Field

By default, Fortify looks up users by `"email"`. To use a different column (e.g. `"username"`):

```cpp
cfg.username = "username";
```

### Rate Limiting

Fortify enforces rate limiting on login attempts. The `AuthenticatedSessionController` tracks failed attempts in memory and returns a `"Too many login attempts"` error when the threshold is exceeded:

```cpp
#include <caramel/fortify/controllers.hpp>

using namespace caramel::fortify;

AuthenticatedSessionController session_ctrl;
session_ctrl.set_rate_limit(5);   // lock out after 5 failures

auto result = session_ctrl.store({{"email", "x@x.com"}, {"password", "wrong"}});
if (!result.success && result.error.find("Too many") != std::string::npos) {
    // Rate limited — respond with 429
}

// Reset the counter after a successful login or manual unlock
session_ctrl.reset_attempts();
```

> **C++ Note:** The in-process counter resets when the binary is restarted. For production rate limiting that survives restarts, replace the `AuthenticateUser` action with one that queries a Redis or database-backed counter. See [Customizing Actions](#customizing-actions).

### Password Confirmation Timeout

The `ConfirmablePasswordController` uses the timeout from your config to decide whether a previous confirmation is still valid:

```cpp
#include <caramel/fortify/controllers.hpp>

using namespace caramel::fortify;

ConfirmablePasswordController confirm_ctrl;
bool still_valid = confirm_ctrl.is_confirmed("user-id-42", cfg.password_timeout);
```

---

## Feature Toggles

Fortify uses a singleton `Features` registry to enable and disable authentication features at bootstrap time. Each feature is a `const char*` constant on the `Features` class.

### Enabling Features

```cpp
#include <caramel/fortify/features.hpp>
#include <caramel/fortify/fortify.hpp>

// Enable all features (called automatically by default_config())
caramel::fortify::Features::instance().enable_all();

// Or enable selectively using the Fortify facade
caramel::fortify::Fortify::features()
    .enable(caramel::fortify::Features::Registration)
    .enable... // chaining not supported; call enable() per feature
```

The full list of feature constants:

| Constant | String value | Description |
|---|---|---|
| `Features::Registration` | `"registration"` | User registration |
| `Features::ResetPasswords` | `"reset-passwords"` | Password reset via email token |
| `Features::EmailVerification` | `"email-verification"` | Signed email verification URL |
| `Features::UpdatePasswords` | `"update-passwords"` | Authenticated password change |
| `Features::UpdateProfileInfo` | `"update-profile-information"` | Name/email profile update |
| `Features::TwoFactor` | `"two-factor-authentication"` | TOTP two-factor authentication |
| `Features::ConfirmPassword` | `"password-confirmation"` | Re-authentication for sensitive actions |

### Disabling Features at Runtime

```cpp
using namespace caramel::fortify;

// Disable two-factor and email verification for a minimal auth flow
Features::instance().disable(Features::TwoFactor);
Features::instance().disable(Features::EmailVerification);

// Check whether a feature is active
if (Features::instance().enabled(Features::Registration)) {
    // show register link
}
```

> **C++ Note:** Because `Features::instance()` is a Meyers singleton, feature state is global to the process. In tests, call `Features::instance().reset()` between test cases to avoid state bleed.

---

## Authentication Views

Fortify is headless. It does not render HTML. You define routes for your login/register forms using Caramel's Blade engine and wire the form submissions to the Fortify controllers.

### Rendering Login and Registration Forms

```cpp
// routes/web.cpp
#include <caramel/http.hpp>
#include <caramel/fortify/features.hpp>

void web_routes(caramel::Application& app) {
    using namespace caramel::fortify;

    // Show login form
    app.get("/login", [](const caramel::Request&) {
        return caramel::Response::view("auth.login");
    });

    // Show registration form (only if feature is enabled)
    app.get("/register", [](const caramel::Request&) {
        if (!Features::instance().enabled(Features::Registration)) {
            return caramel::Response::make(404).body("Not Found");
        }
        return caramel::Response::view("auth.register");
    });

    // Show password reset request form
    app.get("/forgot-password", [](const caramel::Request&) {
        if (!Features::instance().enabled(Features::ResetPasswords)) {
            return caramel::Response::make(404).body("Not Found");
        }
        return caramel::Response::view("auth.forgot-password");
    });
}
```

Your Blade template at `resources/views/auth/login.blade.html` might look like:

```
<form method="POST" action="/login">
    @csrf
    <input type="email"    name="email"    placeholder="Email" />
    <input type="password" name="password" placeholder="Password" />
    <button type="submit">Log In</button>
</form>
```

---

## Authentication

The `AuthenticatedSessionController` handles login and logout. It delegates credential validation to the `AuthenticateUser` action.

```cpp
#include <caramel/fortify/fortify.hpp>
#include <caramel/fortify/controllers.hpp>

using namespace caramel::fortify;

// Instantiate the controller (action is default-constructed)
AuthenticatedSessionController session_ctrl;

// POST /login
auto result = session_ctrl.store({
    {"email",    "alice@example.com"},
    {"password", "secret123"}
});

if (result.success) {
    // Write the session, redirect to home
} else if (result.requires_2fa) {
    // Redirect to the two-factor challenge page
} else {
    // result.error contains the reason ("These credentials do not match our records.")
}

// POST /logout
session_ctrl.destroy();   // clears session state
```

Integrating with Caramel routing:

```cpp
// routes/web.cpp
#include <caramel/http.hpp>
#include <caramel/fortify/controllers.hpp>

using namespace caramel::fortify;

void web_routes(caramel::Application& app) {
    app.post("/login", [](caramel::Request& req) {
        AuthenticatedSessionController ctrl;

        auto result = ctrl.store({
            {"email",    req.input("email")},
            {"password", req.input("password")},
        });

        if (result.success) {
            return caramel::Response::redirect("/dashboard");
        }
        return caramel::Response::make(422).body(result.error);
    });

    app.post("/logout", [](caramel::Request& req) {
        AuthenticatedSessionController ctrl;
        ctrl.destroy();
        return caramel::Response::redirect("/");
    });
}
```

The `LoginResult` struct:

```cpp
struct LoginResult {
    bool        success      = false;
    std::string error;         // set on failure
    bool        requires_2fa = false;  // set when 2FA challenge is needed
};
```

### Customizing Authentication

Override the credential-validation logic by replacing the `AuthenticateUser` action. See [Customizing Actions](#customizing-actions) for the full mechanism.

---

## Registration

The `RegisteredUserController` validates incoming registration data and delegates user creation to the `CreateNewUser` action. It enforces the `Features::Registration` feature flag — if registration is disabled, it returns an error without calling the action.

```cpp
#include <caramel/fortify/fortify.hpp>
#include <caramel/fortify/controllers.hpp>

using namespace caramel::fortify;

RegisteredUserController reg_ctrl;

auto result = reg_ctrl.store({
    {"name",                  "Alice"},
    {"email",                 "alice@example.com"},
    {"password",              "secret123"},
    {"password_confirmation", "secret123"},
});

if (result.success) {
    // User created — redirect or return token
} else {
    // result.error: "The given data was invalid." or "Registration is disabled."
}
```

The `RegisterResult` struct:

```cpp
struct RegisterResult {
    bool        success = false;
    std::string error;
};
```

### Customizing Registration

The default `CreateNewUser` action validates that `name`, `email`, `password`, and `password_confirmation` are non-empty and that the two password fields match. It does not persist anything to a database — that is intentional. Replace it with your own callable to add hashing, DB insertion, event dispatch, and so on:

```cpp
#include <caramel/fortify/fortify.hpp>
#include <caramel/hashing/hash.hpp>

using namespace caramel::fortify;

Fortify::use_action<CreateNewUser>([](const Data& data) -> bool {
    // 1. Validate fields
    if (data.at("password") != data.at("password_confirmation"))
        return false;

    // 2. Hash the password
    std::string hashed = caramel::Hash::make(data.at("password"));

    // 3. Persist the user via your ORM
    User user;
    user.name          = data.at("name");
    user.email         = data.at("email");
    user.password_hash = hashed;
    user.save(db_connection);

    return true;
});
```

---

## Password Reset

Fortify provides a two-step password reset flow:

1. **Request a reset link** — `PasswordResetLinkController::store()` generates a 64-character hex token and would email a signed URL to the user.
2. **Apply the reset** — `NewPasswordController::store()` validates the token and delegates to `ResetUserPassword`.

Both steps require `Features::ResetPasswords` to be enabled.

### Requesting a Password Reset Link

```cpp
#include <caramel/fortify/fortify.hpp>
#include <caramel/fortify/controllers.hpp>

using namespace caramel::fortify;

PasswordResetLinkController link_ctrl;

auto result = link_ctrl.store("alice@example.com");

if (result.success) {
    std::string token = result.token;   // 64-char hex token
    // Send the token to the user via email:
    //   "/reset-password?token=" + token + "&email=alice@example.com"
} else {
    // result.error: "Password reset is disabled." or "Email is required."
}
```

The `PasswordResetResult` struct:

```cpp
struct PasswordResetResult {
    bool        success = false;
    std::string error;
    std::string token;   // populated after a successful sendResetLink call
};
```

Integrating with routing:

```cpp
// routes/web.cpp
app.post("/forgot-password", [](caramel::Request& req) {
    PasswordResetLinkController ctrl;
    auto result = ctrl.store(req.input("email"));

    if (result.success) {
        // Queue a mail job with result.token
        return caramel::Response::json({{"message", "Reset link sent."}});
    }
    return caramel::Response::make(422).body(result.error);
});
```

> **C++ Note:** The token is stored in-process (`std::unordered_map`) by the controller instance. In production, the same `PasswordResetLinkController` instance must handle both the generation and the validation steps, or you must store tokens in your database and supply a custom `ResetUserPassword` action that validates against the DB. The simplest approach is to bind the controller as a singleton in the service container.

### Resetting the Password

Pass a pointer to the same `PasswordResetLinkController` so that `NewPasswordController` can verify the token before applying the reset:

```cpp
#include <caramel/fortify/controllers.hpp>

using namespace caramel::fortify;

PasswordResetLinkController link_ctrl;
NewPasswordController       new_ctrl({}, &link_ctrl);

// Step 1 — generate token
auto link_result = link_ctrl.store("alice@example.com");

// Step 2 — user submits the reset form
auto reset_result = new_ctrl.store({
    {"email",                 "alice@example.com"},
    {"token",                 link_result.token},
    {"password",              "newSecret123"},
    {"password_confirmation", "newSecret123"},
});

if (reset_result.success) {
    // Token was consumed; password should now be persisted by your action
}
```

The token is consumed (erased from the in-process map) on successful reset. A second attempt with the same token returns `"This password reset token is invalid."`.

### Customizing Password Resets

```cpp
using namespace caramel::fortify;

Fortify::use_action<ResetUserPassword>([](const Data& data) -> bool {
    // Look up user in DB by email
    auto user = User::where("email", data.at("email")).first(db);
    if (!user) return false;

    // Verify token against your password_resets table
    if (!PasswordResetTable::check(data.at("email"), data.at("token")))
        return false;

    // Hash and persist the new password
    user->password_hash = caramel::Hash::make(data.at("password"));
    user->save(db);

    // Delete the token row so it cannot be reused
    PasswordResetTable::delete_token(data.at("email"));
    return true;
});
```

---

## Email Verification

`EmailVerificationController` creates and validates signed verification URLs for user email addresses. It enforces `Features::EmailVerification`.

### Generating a Signed Verification URL

```cpp
#include <caramel/fortify/fortify.hpp>
#include <caramel/fortify/controllers.hpp>

using namespace caramel::fortify;

EmailVerificationController verify_ctrl;

// Create a signed URL for user ID 42
std::string url = verify_ctrl.create_signed_url("42", "alice@example.com");
// url = "verify?id=42&hash=<fnv-hex>"

// Send url to the user via email
```

> **C++ Note:** The hash is computed using a 64-bit FNV-1a hash of the `user_id + "|" + email` payload. This is intentionally simple for the default implementation. In production, replace it with HMAC-SHA256 keyed on your application's `APP_KEY` and include an expiry timestamp in the payload to produce time-limited signed URLs.

### Verifying and Marking Users

```cpp
// routes/web.cpp
app.get("/email/verify/{id}", [](caramel::Request& req) {
    EmailVerificationController ctrl;

    std::string user_id = req.route_param("id");
    std::string hash    = req.input("hash");

    if (!ctrl.verify(user_id, hash)) {
        return caramel::Response::make(403).body("Invalid verification link.");
    }

    ctrl.mark_verified(user_id);

    // Persist the verified_at timestamp on the user model
    auto user = User::find(db, user_id);
    if (user) {
        user->email_verified_at = now_utc();
        user->save(db);
    }

    return caramel::Response::redirect("/dashboard");
});
```

---

## Password Confirmation

Before exposing sensitive actions (deleting an account, changing billing details), you can require the authenticated user to re-confirm their password. `ConfirmablePasswordController` records confirmation timestamps and checks their validity against a configurable timeout.

```cpp
#include <caramel/fortify/fortify.hpp>
#include <caramel/fortify/controllers.hpp>

using namespace caramel::fortify;

ConfirmablePasswordController confirm_ctrl;

// When the user submits the confirmation form:
confirm_ctrl.confirm("user-id-42");

// Before every sensitive action, check that the confirmation is still fresh:
bool ok = confirm_ctrl.is_confirmed("user-id-42", 10800 /* seconds = 3 hours */);
if (!ok) {
    // Redirect back to the confirmation prompt
}

// Invalidate a confirmation explicitly:
confirm_ctrl.clear("user-id-42");
```

When `Features::ConfirmPassword` is disabled, `is_confirmed()` always returns `true` — the check becomes a no-op.

Wire the confirmation form into your routes:

```cpp
// routes/web.cpp
app.get("/user/confirm-password", [](caramel::Request& req) {
    return caramel::Response::view("auth.confirm-password");
});

app.post("/user/confirm-password", [&confirm_ctrl, &guard](caramel::Request& req) {
    // Validate the submitted password against the authenticated user
    auto user = guard.user();
    if (!user) return caramel::Response::make(401).body("Unauthenticated.");

    if (!caramel::Hash::check(req.input("password"), user->password_hash)) {
        return caramel::Response::make(422).body("Wrong password.");
    }

    confirm_ctrl.confirm(user->auth_id());
    return caramel::Response::redirect("/user/settings");
});
```

---

## Two Factor Authentication

Fortify ships a complete RFC 6238 TOTP implementation in `caramel::fortify::TwoFactor`. It generates base32-encoded secrets, produces `otpauth://` QR URIs compatible with any authenticator app (Google Authenticator, Authy, 1Password), and verifies 6-digit codes with a ±1 time-step window to tolerate clock skew.

Enabling 2FA requires `Features::TwoFactor` to be active.

### Enabling Two Factor Authentication

```cpp
#include <caramel/fortify/fortify.hpp>
#include <caramel/fortify/controllers.hpp>

using namespace caramel::fortify;

TwoFactorAuthController tf_ctrl;

// Enable 2FA for a user
TwoFactorResult result = tf_ctrl.enable("user-id-42", "alice@example.com");

if (result.success) {
    std::string secret   = result.secret;   // base32-encoded, 32+ chars
    std::string qr_uri   = result.qr_uri;   // otpauth://totp/...
    auto recovery_codes  = result.recovery_codes;  // 8 single-use codes

    // Persist the encrypted secret and recovery codes to your database
    user->two_factor_secret         = TwoFactor::encrypt_secret(secret, app_key);
    user->two_factor_recovery_codes = join(recovery_codes, ",");
    user->save(db);

    // Return the QR URI to the front-end for rendering
    return caramel::Response::json({{"qr_uri", qr_uri}});
}
```

The `TwoFactorResult` struct:

```cpp
struct TwoFactorResult {
    bool                     success = false;
    std::string              error;
    std::string              secret;          // raw base32 secret
    std::string              qr_uri;          // otpauth:// URI
    std::vector<std::string> recovery_codes;  // 8 single-use codes
};
```

The QR URI follows the `otpauth://` standard:

```
otpauth://totp/Caramel:alice%40example.com
  ?secret=JBSWY3DPEHPK3PXP
  &issuer=Caramel
  &algorithm=SHA1
  &digits=6
  &period=30
```

You can also generate a QR URI directly from `TwoFactor`:

```cpp
#include <caramel/fortify/two_factor.hpp>

using namespace caramel::fortify;

std::string secret = TwoFactor::generate_secret();
std::string uri    = TwoFactor::totp_uri(secret, "alice@example.com", "MyApp");
// Pass uri to a QR code library for rendering
```

> **C++ Note:** Caramel does not ship a QR code renderer. Pass the `otpauth://` URI to a QR encoding library of your choice (e.g. `qrcodegen`, `nayuki-qr-code-generator`) or return it as a JSON string to a JavaScript front-end that renders it client-side.

### Verifying TOTP Codes

After enabling 2FA, the login flow must prompt for a 6-digit OTP when the user's account has a secret stored:

```cpp
using namespace caramel::fortify;

TwoFactorAuthController tf_ctrl;

// Load the user's decrypted secret from DB
std::string secret = TwoFactor::decrypt_secret(user->two_factor_secret, app_key);

// Seed the controller's in-memory store (or verify directly)
bool valid = TwoFactor::verify(secret, req.input("code"));  // ±1 window

if (!valid) {
    return caramel::Response::make(422).body("Invalid two-factor code.");
}
// Proceed with login
```

You can also verify through the controller, which manages per-user secret storage in memory:

```cpp
bool valid = tf_ctrl.verify_code("user-id-42", req.input("code"));
```

> **C++ Note:** `TwoFactor::verify()` accepts codes from the previous, current, and next 30-second window (`kWindow = 1`). This tolerates up to ±30 seconds of clock skew between the user's device and the server. The constants `kDigits` (6), `kPeriod` (30 seconds), and `kWindow` (1) are `static constexpr` members of `TwoFactor` and cannot be changed at runtime.

### Recovery Codes

Recovery codes are generated alongside the TOTP secret. Each code is a 10-character string split by a hyphen (e.g. `ab3kp-mxr7q`). They are single-use: once a code is consumed it is removed from the list.

```cpp
using namespace caramel::fortify;

TwoFactorAuthController tf_ctrl;

// Using a recovery code at login time:
bool used = tf_ctrl.use_recovery_code("user-id-42", req.input("recovery_code"));
if (!used) {
    return caramel::Response::make(422).body("Invalid recovery code.");
}
// Log in the user and prompt them to generate new codes

// Generate a fresh set of recovery codes (e.g. after all codes are exhausted):
auto new_codes = TwoFactor::generate_recovery_codes();  // returns 8 codes
```

### Encrypting the TOTP Secret

Always encrypt the TOTP secret before storing it. Fortify delegates to `caramel::Encrypter` (AES-256-GCM):

```cpp
#include <caramel/fortify/two_factor.hpp>

using namespace caramel::fortify;

std::string app_key = "your-32-byte-aes-256-key-here!!!";  // from APP_KEY

// Encrypt before storing
std::string cipher = TwoFactor::encrypt_secret(raw_secret, app_key);
user->two_factor_secret = cipher;
user->save(db);

// Decrypt when verifying
std::string raw = TwoFactor::decrypt_secret(user->two_factor_secret, app_key);
bool ok = TwoFactor::verify(raw, submitted_code);
```

> **C++ Note:** `TwoFactor::encrypt_secret` and `decrypt_secret` wrap `caramel::Encrypter`, which uses AES-256-GCM with a random 96-bit nonce prepended to the ciphertext. The `app_key` must be exactly 32 bytes. Load it from your environment via `app.config().string("app.key")`.

### Disabling Two Factor Authentication

```cpp
using namespace caramel::fortify;

TwoFactorAuthController tf_ctrl;

tf_ctrl.disable("user-id-42");  // clears secret and recovery codes from in-memory store

// Also clear the persisted columns in your database:
user->two_factor_secret         = "";
user->two_factor_recovery_codes = "";
user->save(db);
```

---

## Updating Profile Information

`ProfileInformationController` wraps two independent actions: `UpdateUserProfileInformation` (name and email) and `UpdateUserPassword` (current password, new password, confirmation). Each respects its own feature flag.

```cpp
#include <caramel/fortify/fortify.hpp>
#include <caramel/fortify/controllers.hpp>

using namespace caramel::fortify;

ProfileInformationController profile_ctrl;

// Update name and email
bool ok = profile_ctrl.update_profile({
    {"name",  "Alice Wonderland"},
    {"email", "alice@new.example.com"},
});

// Change password
bool pw_ok = profile_ctrl.update_password({
    {"current_password",      "oldSecret"},
    {"password",              "newSecret123"},
    {"password_confirmation", "newSecret123"},
});
```

Both methods return `false` immediately if the corresponding feature is disabled or if validation fails.

Integrate with routes:

```cpp
// routes/web.cpp
app.put("/user/profile-information", [&guard](caramel::Request& req) {
    if (!guard.check()) return caramel::Response::make(401).body("Unauthenticated.");

    ProfileInformationController ctrl;
    bool ok = ctrl.update_profile({
        {"name",  req.input("name")},
        {"email", req.input("email")},
    });

    if (!ok) return caramel::Response::make(422).body("Validation failed.");

    // Persist changes to your database here
    return caramel::Response::json({{"message", "Profile updated."}});
});

app.put("/user/password", [&guard](caramel::Request& req) {
    if (!guard.check()) return caramel::Response::make(401).body("Unauthenticated.");

    ProfileInformationController ctrl;
    bool ok = ctrl.update_password({
        {"current_password",      req.input("current_password")},
        {"password",              req.input("password")},
        {"password_confirmation", req.input("password_confirmation")},
    });

    if (!ok) return caramel::Response::make(422).body("Validation failed.");
    return caramel::Response::json({{"message", "Password updated."}});
});
```

> **C++ Note:** The default `UpdateUserPassword` action validates that `current_password`, `password`, and `password_confirmation` are present and that the two new password values match. It does not check the current password against a hash — that responsibility belongs to your custom action. Use `caramel::Hash::check(current_plaintext, user->password_hash)` in a replacement action.

---

## Customizing Actions

Every authentication action in Fortify is a callable wrapper struct that can be replaced globally via `Fortify::use_action<ActionType>(callable)`. The `Fortify` facade maintains a type-erased registry keyed on `typeid(Action).name()`.

### The Action Registry

```cpp
#include <caramel/fortify/fortify.hpp>

using namespace caramel::fortify;

// Register a custom action (call this during application bootstrap)
Fortify::use_action<CreateNewUser>([](const Data& data) -> bool {
    // ... your custom logic
    return true;
});

// Apply the registered action to a concrete action object
CreateNewUser action;
Fortify::apply_action(action);  // sets the custom callable on `action`

// Now calling `action(data)` dispatches to your lambda
bool result = action({{"name","Alice"}, {"email","a@b.com"},
                      {"password","s"}, {"password_confirmation","s"}});
```

Alternatively, construct an action with its `Fn` callable set directly:

```cpp
AuthenticateUser auth_action;
auth_action.set([](const Data& creds) -> bool {
    // Look up user by email, verify password hash
    auto user = User::where("email", creds.at("email")).first(db);
    if (!user) return false;
    return caramel::Hash::check(creds.at("password"), user->password_hash);
});

AuthenticatedSessionController ctrl(std::move(auth_action));
```

Call `Fortify::reset()` in test teardown to clear all registered actions and feature flags:

```cpp
Fortify::reset();  // clears action registry + Features::instance()
```

### Available Actions

| Action struct | `Fn` signature | Default behavior |
|---|---|---|
| `AuthenticateUser` | `bool(const Data&)` | Checks `email` and `password` are non-empty |
| `CreateNewUser` | `bool(const Data&)` | Validates required fields and password match |
| `ResetUserPassword` | `bool(const Data&)` | Validates token, email, and password match |
| `UpdateUserPassword` | `bool(const Data&)` | Validates current, new password, and confirmation |
| `UpdateUserProfileInformation` | `bool(const Data&)` | Validates name and email are non-empty |

All actions share the same interface:

```cpp
// set() replaces the internal callable
void set(Fn f);

// operator() dispatches to the custom callable if one is set,
// otherwise runs the default implementation
bool operator()(const Data& data) const;
```

#### Full Customization Example

This example shows all five actions replaced for a database-backed application:

```cpp
// bootstrap/providers.cpp (or AppServiceProvider::boot)
#include <caramel/fortify/fortify.hpp>
#include <caramel/hashing/hash.hpp>

using namespace caramel::fortify;

void configure_fortify(caramel::db::Connection& db) {

    // 1. Authenticate against the database
    Fortify::use_action<AuthenticateUser>([&db](const Data& creds) -> bool {
        auto user = User::where("email", creds.at("email")).first(db);
        if (!user) return false;
        return caramel::Hash::check(creds.at("password"), user->password_hash);
    });

    // 2. Register a new user, dispatching a welcome email event
    Fortify::use_action<CreateNewUser>([&db](const Data& data) -> bool {
        if (data.at("password") != data.at("password_confirmation")) return false;
        User user;
        user.name          = data.at("name");
        user.email         = data.at("email");
        user.password_hash = caramel::Hash::make(data.at("password"));
        user.save(db);
        caramel::Event::dispatch(UserRegistered{user.id});
        return true;
    });

    // 3. Reset password via a database token table
    Fortify::use_action<ResetUserPassword>([&db](const Data& data) -> bool {
        if (data.at("password") != data.at("password_confirmation")) return false;
        bool token_ok = db.table("password_reset_tokens")
            .where("email", data.at("email"))
            .where("token", data.at("token"))
            .exists();
        if (!token_ok) return false;
        User::where("email", data.at("email"))
            .update(db, {{"password", caramel::Hash::make(data.at("password"))}});
        db.table("password_reset_tokens").where("email", data.at("email")).delete_records();
        return true;
    });

    // 4. Update password (with current password verification)
    Fortify::use_action<UpdateUserPassword>([&db](const Data& data) -> bool {
        if (data.at("password") != data.at("password_confirmation")) return false;
        auto user = User::find(db, data.at("user_id"));
        if (!user) return false;
        if (!caramel::Hash::check(data.at("current_password"), user->password_hash))
            return false;
        user->password_hash = caramel::Hash::make(data.at("password"));
        user->save(db);
        return true;
    });

    // 5. Update profile information
    Fortify::use_action<UpdateUserProfileInformation>([&db](const Data& data) -> bool {
        if (data.at("name").empty() || data.at("email").empty()) return false;
        User::where("id", data.at("user_id"))
            .update(db, {{"name", data.at("name")}, {"email", data.at("email")}});
        return true;
    });
}
```

---

## Data Type Reference

All Fortify controllers and actions communicate through `caramel::fortify::Data`, a simple string-to-string map:

```cpp
using Data = std::unordered_map<std::string, std::string>;
```

| Controller | Method | Required keys in `Data` |
|---|---|---|
| `AuthenticatedSessionController` | `store(data)` | `email`, `password` |
| `RegisteredUserController` | `store(data)` | `name`, `email`, `password`, `password_confirmation` |
| `PasswordResetLinkController` | `store(email)` | _(takes a plain string, not `Data`)_ |
| `NewPasswordController` | `store(data)` | `email`, `token`, `password`, `password_confirmation` |
| `ProfileInformationController` | `update_profile(data)` | `name`, `email` |
| `ProfileInformationController` | `update_password(data)` | `current_password`, `password`, `password_confirmation` |

| Controller | Method | Parameters |
|---|---|---|
| `EmailVerificationController` | `create_signed_url(user_id, email)` | `std::string`, `std::string` |
| `EmailVerificationController` | `verify(user_id, hash)` | `std::string`, `std::string` |
| `EmailVerificationController` | `mark_verified(user_id)` | `std::string` |
| `ConfirmablePasswordController` | `confirm(user_id)` | `std::string` |
| `ConfirmablePasswordController` | `is_confirmed(user_id, timeout_seconds)` | `std::string`, `int` |
| `TwoFactorAuthController` | `enable(user_id, account)` | `std::string`, `std::string` |
| `TwoFactorAuthController` | `verify_code(user_id, code)` | `std::string`, `std::string` |
| `TwoFactorAuthController` | `use_recovery_code(user_id, code)` | `std::string`, `std::string` |
| `TwoFactorAuthController` | `disable(user_id)` | `std::string` |
