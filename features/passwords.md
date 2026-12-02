# Password Reset

Caramel's password reset flow is built from composable primitives in `caramel/auth/verification.hpp` and the `Hash` and `Encrypter` classes. This page covers the full reset workflow: generating tokens, sending reset emails, validating tokens, and updating the password.

## Includes

```cpp
#include <caramel/auth/verification.hpp>
#include <caramel/hashing/hash.hpp>
#include <caramel/encryption/encrypter.hpp>
#include <caramel/validation/validator.hpp>
```

## Overview of the Reset Flow

```
1. User submits email → POST /password/forgot
2. App generates a secure token, hashes it, stores the hash, emails a reset link
3. User clicks link → GET /password/reset/{token}
4. User submits new password → POST /password/reset
5. App validates token against stored hash, updates the password, invalidates the token
```

## Token Storage

`VerificationStore` holds hashed tokens keyed by user ID. It enforces expiry at read time and does not persist across process restarts (use a database-backed equivalent in production):

```cpp
caramel::auth::VerificationStore store;

// Store a hashed token with a 1-hour TTL
store.store(user_id, hashed_token, std::chrono::hours{1});

// Read the stored hash (returns nullopt if missing or expired)
auto hash_opt = store.get_hash(user_id);

// Check existence (non-expired)
bool exists = store.has(user_id);

// Remove after successful reset
store.remove(user_id);
```

> **C++ Note:** `VerificationStore` is not thread-safe by default. In a multi-threaded server, protect it with a mutex or replace it with a database-backed store.

## Generating and Sending Reset Tokens

Use `EmailVerifier<User>` as the orchestration layer. Despite the name it works for both email verification and password reset because the token lifecycle is identical.

Configure it with a hasher function, a checker function, and a mail sender:

```cpp
caramel::auth::VerificationStore reset_store;

auto hasher  = [](const std::string &plain) { return caramel::Hash::make(plain, 100'000); };
auto checker = [](const std::string &plain, const std::string &stored) {
    return caramel::Hash::check(plain, stored);
};
auto mailer  = [&mailer_service](const std::string &email, const std::string &url) {
    mailer_service.send(email, "Reset your password", "Click here: " + url);
};

caramel::auth::EmailVerifier<AppUser> password_reset(hasher, checker, mailer, reset_store);
```

### POST /password/forgot — Request a Reset Link

```cpp
router.post("/password/forgot", [&password_reset, &conn](caramel::Request &req) {
    std::string email = req.input("email");

    auto user_opt = User::query(conn).where("email", email).first();

    // Always return 200 — do not reveal whether the email is registered
    if (!user_opt) {
        return caramel::Response::json({{"status", "If that email exists, a reset link was sent."}});
    }

    // Build the reset URL including user ID and plaintext token
    auto url_builder = [](const std::string &uid, const std::string &token) {
        return "https://myapp.com/password/reset?uid=" + uid + "&token=" + token;
    };

    password_reset.send_verification(*user_opt, url_builder);

    return caramel::Response::json({{"status", "Reset link sent."}});
});
```

Internally, `send_verification()`:
1. Generates a hex token from a time-seeded hash of the user ID
2. Stores `hasher(token)` in the `VerificationStore` with a 24-hour TTL (default)
3. Calls the mailer with `url_builder(user_id, plaintext_token)`

> **C++ Note:** The plaintext token is passed to the URL builder and embedded in the link. Only the hash is stored server-side. This means intercepting the email is the only way to obtain the plaintext token — there is no server-side lookup of the plaintext.

### POST /password/reset — Apply the Reset

```cpp
router.post("/password/reset", [&password_reset, &conn, &guard](caramel::Request &req) {
    // Validate input
    auto input = req.validate({
        {"uid",                  {"required"}},
        {"token",                {"required"}},
        {"password",             {"required", "min:8"}},
        {"password_confirmation",{"required"}},
    });

    if (input.at("password") != input.at("password_confirmation")) {
        return caramel::Response::make(422).body("Passwords do not match");
    }

    // Load the user
    auto user_opt = User::find(conn, std::stoll(input.at("uid")));
    if (!user_opt) {
        return caramel::Response::make(422).body("Invalid reset link");
    }

    // Verify the token (checks hash and expiry)
    bool ok = password_reset.verify(*user_opt, input.at("token"));
    if (!ok) {
        return caramel::Response::make(422).body("Invalid or expired reset token");
    }

    // Update the password
    user_opt->password_hash = caramel::Hash::make(input.at("password"));
    user_opt->save(conn);

    // Optionally log the user in after a successful reset
    guard.login(*user_opt);

    return caramel::Response::redirect("/dashboard");
});
```

`verify()` returns `true` if:
- A non-expired token hash exists for the user ID
- `checker(plaintext_token, stored_hash)` returns `true`

On success, `verify()` calls `store.remove(user_id)` to invalidate the token — reset links are single-use.

## Password Validation Rules

Apply Caramel's built-in validation rules to enforce password complexity before hashing:

```cpp
auto result = caramel::Validator::make(input, {
    {"password", {"required", "min:8", "max:128"}},
}).validate();

if (!result.passes) {
    return caramel::Response::make(422).json(result.errors.messages());
}
```

Common password rules:

| Rule | Example | Description |
|---|---|---|
| `required` | `"required"` | Field must be present and non-empty |
| `min:N` | `"min:8"` | Minimum string length (characters) |
| `max:N` | `"max:128"` | Maximum string length |
| `confirmed` | `"confirmed"` | Must match `password_confirmation` field |
| `alpha_dash` | `"alpha_dash"` | Letters, digits, hyphens, underscores only |

### Minimum Password Length Helper

Encapsulate your app's password policy in a function to enforce it consistently:

```cpp
namespace Password {
    // Minimum length in characters
    static inline int min_length = 8;

    // Returns the standard validation rules for new passwords
    static std::vector<std::string> defaults() {
        return {
            "required",
            "min:" + std::to_string(min_length),
            "max:128",
        };
    }

    // Increase the global minimum
    static void set_min(int n) { min_length = n; }
}

// Usage in a registration handler:
auto result = caramel::Validator::make(input, {
    {"password", Password::defaults()},
}).validate();
```

## Resending the Reset Email

If a user requests a new link before the first expires, call `send_verification()` again. The store overwrites the previous token hash:

```cpp
router.post("/password/resend", [&password_reset, &conn](caramel::Request &req) {
    auto user_opt = User::query(conn).where("email", req.input("email")).first();
    if (!user_opt) {
        return caramel::Response::make(200).body("OK"); // silent
    }
    // resend() throws if already verified; for password reset, use send_verification() directly
    password_reset.send_verification(*user_opt, url_builder);
    return caramel::Response::make(200).body("Reset link resent.");
});
```

## Fake Verifier for Testing

`FakeEmailVerifier<User>` provides an in-memory test double. No real emails are sent; tokens are stored in memory and can be retrieved directly:

```cpp
#include <caramel/auth/verification.hpp>

caramel::auth::FakeEmailVerifier<AppUser> fake;

AppUser user{"1", "alice@example.com"};

// Send does not email — just stores the token
fake.send_verification(user);
fake.assert_sent_to("alice@example.com"); // passes
assert(fake.sent_count() == 1);

// Retrieve the fake token without opening an inbox
auto token = fake.pending_token("1");
assert(token.has_value());

// Verify using the fake token
bool ok = fake.verify(user, *token);
assert(ok);
assert(user.has_verified_email());

// Token is consumed after successful verify
assert(!fake.pending_token("1").has_value());

// Assert nothing was sent (useful in test setUp)
fake.reset();
fake.assert_nothing_sent();
```

> **C++ Note:** Use `FakeEmailVerifier` in unit tests to avoid real SMTP calls and to get deterministic token values. The `assert_sent_to()` method throws `std::logic_error` if no email was sent to the given address, making test failures descriptive.

## Full Password Reset Example (Minimal App)

```cpp
#include <caramel/auth/verification.hpp>
#include <caramel/hashing/hash.hpp>
#include <caramel/validation/validator.hpp>

struct AppUser : caramel::auth::MustVerifyEmail {
    std::string id;
    std::string email;
    std::string password_hash;

    std::string auth_id()    const { return id; }
    std::string auth_email() const { return email; }
};

caramel::auth::VerificationStore reset_store;

auto hasher  = [](const std::string &p) { return caramel::Hash::make(p, 200'000); };
auto checker = [](const std::string &p, const std::string &s) { return caramel::Hash::check(p, s); };
auto mailer  = [](const std::string &email, const std::string &url) {
    // Send email here...
    (void)email; (void)url;
};

caramel::auth::EmailVerifier<AppUser> resetter(hasher, checker, mailer, reset_store);

// Step 1: Send reset link
AppUser alice{"1", "alice@example.com", ""};
resetter.send_verification(alice, [](const std::string &uid, const std::string &tok) {
    return "/reset?uid=" + uid + "&token=" + tok;
});

// Step 2: User clicks link; app extracts uid and token from query string
// (Normally received from the HTTP request)
// step 3: validate token and update password
bool ok = resetter.verify(alice, token_from_link);
if (ok) {
    alice.password_hash = caramel::Hash::make(new_password_from_form);
    // alice.save(conn);
}
```

## Security Checklist

- Always return a neutral HTTP 200 response from `/password/forgot` regardless of whether the email is registered.
- Use a time-limited token TTL (24 hours or less).
- Invalidate the token after a successful reset (`verify()` does this automatically).
- Validate `min` length before hashing to avoid trivial passwords.
- Hash the new password with `Hash::make()` — never store plaintext.
- Regenerate the session ID after the password change to prevent session fixation.
- Optionally invalidate all other sessions belonging to the user (requires a session table with a `user_id` column).
