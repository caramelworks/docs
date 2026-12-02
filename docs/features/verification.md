# Email Verification

Caramel provides a complete email verification system through the `caramel::auth` module. The API is modelled closely after Laravel's `MustVerifyEmail` contract and covers token generation, email dispatch, verification logic, and test doubles.

## Overview

The verification system consists of four cooperating types:

- `MustVerifyEmail` — a struct mixin that tracks verification state on your User type
- `Verifiable` — a C++20 concept that your User type must satisfy
- `VerificationStore` — stores hashed tokens server-side with expiry
- `EmailVerifier<User>` — orchestrates send, verify and resend workflows

```cpp
#include <caramel/auth/verification.hpp>
using namespace caramel::auth;
```

---

## Defining a Verifiable User

Your User type must satisfy the `Verifiable` concept. The easiest path is to inherit from `MustVerifyEmail`:

```cpp
struct User : caramel::auth::MustVerifyEmail {
    std::string id;
    std::string email;
    // ... other fields, ORM attrs_, etc.

    std::string auth_id()    const { return id; }
    std::string auth_email() const { return email; }
};

// The compiler validates the concept at the callsite:
static_assert(caramel::auth::Verifiable<User>);
```

The `MustVerifyEmail` mixin contributes:

| Member | Description |
|---|---|
| `email_verified_at` | ISO-8601 timestamp string; empty when unverified |
| `has_verified_email()` | Returns `true` when `email_verified_at` is non-empty |
| `mark_email_as_verified()` | Stamps `email_verified_at` with the current UTC time |
| `email_is_unverified()` | Convenience inverse of `has_verified_email()` |

```cpp
User user;
user.id    = "1";
user.email = "alice@example.com";

user.has_verified_email();    // false — freshly created
user.mark_email_as_verified();
user.has_verified_email();    // true
user.email_verified_at;       // "2026-12-02T10:30:00Z" (or similar)
```

---

## The Verifiable Concept

The `Verifiable` concept requires the following expressions to be valid on a type `T`:

```cpp
template<typename T>
concept Verifiable = requires(T &u, const T &cu) {
    { cu.auth_id() }             -> std::convertible_to<std::string>;
    { cu.auth_email() }          -> std::convertible_to<std::string>;
    { cu.has_verified_email() }  -> std::convertible_to<bool>;
    { u.mark_email_as_verified() };
};
```

If you cannot use `MustVerifyEmail` as a base (e.g. your User type already has a different base), implement the four members directly:

```cpp
struct User {
    std::string id;
    std::string email;
    std::string verified_timestamp; // your own field name

    std::string auth_id()    const { return id; }
    std::string auth_email() const { return email; }
    bool has_verified_email() const { return !verified_timestamp.empty(); }
    void mark_email_as_verified() {
        // set verified_timestamp however you like, then persist to DB
        verified_timestamp = "2026-12-02T00:00:00Z";
        save(); // your ORM save call
    }
};
```

---

## Verification Store

`VerificationStore` holds hashed tokens in memory, keyed by user ID, with an optional TTL (default 24 hours):

```cpp
caramel::auth::VerificationStore store;

// Store a hashed token for user "42" that expires in 1 hour
store.store("42", hashed_token, std::chrono::hours{1});

// Retrieve the stored hash (nullopt when missing or expired)
std::optional<std::string> hash = store.get_hash("42");

// Check existence
bool present = store.has("42");

// Remove after verification
store.remove("42");
```

In a real application you would back this with a database table or Redis rather than in-process memory. Wrap the interface with your own `VerificationStore`-compatible type as needed.

---

## Email Verifier

`EmailVerifier<User>` requires three callables supplied at construction:

| Parameter | Signature | Purpose |
|---|---|---|
| `hasher` | `std::string(const std::string &)` | Hash a plaintext token for storage |
| `checker` | `bool(const std::string &, const std::string &)` | Verify plain token against hash |
| `mail_sender` | `void(const std::string &email, const std::string &url)` | Send the verification email |

```cpp
#include <caramel/auth/verification.hpp>
#include <caramel/auth/hashing.hpp>  // PBKDF2Hasher

using namespace caramel::auth;

VerificationStore store;

// Use Caramel's PBKDF2 hasher, or any callable with matching signature
auto hasher  = [](const std::string &plain) { return pbkdf2_hash(plain); };
auto checker = [](const std::string &plain, const std::string &hash) {
    return pbkdf2_verify(plain, hash);
};
auto mailer  = [](const std::string &email, const std::string &url) {
    // integrate with your Mail facade or SMTP driver
    Mail::to(email).send(VerifyEmailMailable{url});
};

EmailVerifier<User> verifier(hasher, checker, mailer, store);
```

### Sending a Verification Email

```cpp
User user = User::find("42");

// Default URL: /email/verify/<user_id>/<token>
verifier.send_verification(user);

// Custom URL builder (user_id, token) -> std::string
verifier.send_verification(user,
    [](const std::string &uid, const std::string &token) {
        return "https://example.com/verify/" + uid + "/" + token;
    });
```

`send_verification` generates a random token, stores its hash in `VerificationStore`, and calls the mail sender with the resulting URL.

### Verifying a Token

Handle the verification route by extracting the user ID and token from the URL and calling `verify`:

```cpp
// In your route handler:
app.get("/email/verify/{id}/{token}", [&verifier](const Request &req) {
    User user = User::find(req.route_param("id"));
    std::string token = req.route_param("token");

    if (verifier.verify(user, token)) {
        // user.has_verified_email() is now true
        // mark_email_as_verified() was called; persist to DB if needed
        user.save();
        return Response::redirect("/dashboard");
    }
    return Response::make("Invalid or expired token.", 422);
});
```

`verify` returns `true` immediately if the user is already verified (idempotent). It returns `false` on a wrong or expired token without modifying the user.

### Resending Verification Emails

```cpp
app.post("/email/verification-notification", [&verifier](const Request &req) {
    User user = auth_user(req);

    if (user.has_verified_email()) {
        return Response::redirect("/dashboard");
    }

    try {
        verifier.resend(user);
    } catch (const std::logic_error &) {
        // thrown only when user is already verified
    }

    return Response::redirect("/")
        .with("status", "verification-link-sent");
});
```

---

## Verification Middleware

Use the free functions `requires_verified_email` and `assert_email_verified` to guard routes:

```cpp
#include <caramel/auth/verification.hpp>

// Guard predicate — returns bool
auto verified_guard = [](const Request &req, const Application::Next &next) {
    auto user = auth_user(req);  // retrieve from session/guard
    if (!caramel::auth::requires_verified_email(user)) {
        return Response::redirect("/email/verify/notice");
    }
    return next();
};

app.use(verified_guard);

// Or throw-based: throws EmailNotVerifiedException on failure
auto throwing_guard = [](const Request &req, const Application::Next &next) {
    auto user = auth_user(req);
    caramel::auth::assert_email_verified(user);  // throws if not verified
    return next();
};
```

`EmailNotVerifiedException` inherits from `std::runtime_error` with the message `"Your email address is not verified."`.

---

## Verification Routes

A typical registration of verification routes:

```cpp
// Show notice page
app.get("/email/verify/notice", [](const Request &) {
    return Response::view("auth.verify-email");
});

// Handle the signed verification link
app.get("/email/verify/{id}/{token}", [&verifier](const Request &req) {
    User user = User::findOrFail(req.route_param("id"));
    if (verifier.verify(user, req.route_param("token"))) {
        user.save();
        return Response::redirect("/dashboard");
    }
    return Response::make("Link expired.", 410);
});

// Resend
app.post("/email/verification-notification", [&verifier](const Request &req) {
    verifier.resend(auth_user(req));
    return Response::redirect("/email/verify/notice")
        .with("status", "sent");
});
```

---

## Testing with FakeEmailVerifier

In tests, replace `EmailVerifier<User>` with `FakeEmailVerifier<User>`. It stores tokens in memory and provides assertion helpers:

```cpp
#include <caramel/auth/verification.hpp>

caramel::auth::FakeEmailVerifier<User> fake;

User user{"1", "alice@example.com"};
fake.send_verification(user);

// Assertions
fake.assert_sent_to("alice@example.com");
fake.assert_nothing_sent();   // throws if anything was sent
bool was = fake.was_sent_to("alice@example.com");
std::size_t n = fake.sent_count();

// Retrieve the pending token for use in a verify call
auto token = fake.pending_token("1");  // std::optional<std::string>
bool ok = fake.verify(user, *token);   // marks verified in-memory

// Inspect raw sent records
for (auto &r : fake.sent()) {
    // r.user_id, r.email, r.url
}

// Reset between test cases
fake.reset();
```

---

## Customizing Token TTL

Pass a custom `std::chrono::seconds` duration to `VerificationStore::store` from within a subclass or wrapper:

```cpp
// 15-minute expiry
store.store(user_id, hashed_token, std::chrono::minutes{15});
```

The default TTL used by `EmailVerifier::send_verification` is 24 hours (`std::chrono::hours{24}`).
