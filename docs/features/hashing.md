# Hashing

Caramel provides one-way cryptographic hashing through `caramel::Hash`, backed by PBKDF2-SHA256 via OpenSSL. The API covers the full password lifecycle: hashing, verification, and rehash detection.

## Includes

```cpp
#include <caramel/hashing/hash.hpp>
```

The `Hash` class lives in the `caramel` namespace. All methods are static.

## Hash Format

Stored hashes use a portable string format inspired by PHC string format:

```
$pbkdf2-sha256$<iterations>$<base64_salt>$<base64_key>
```

Example:

```
$pbkdf2-sha256$600000$Rk1hb0lFY09rZXFhVFBPaQ==$VYB7G4...
```

This format is self-describing: the algorithm, iteration count, salt, and derived key are all embedded in the stored string. `Hash::check()` extracts these components without any external configuration.

> **C++ Note:** The hash is stored as a `std::string` and is safe to store in any `TEXT`/`VARCHAR` column. The base64 encoding uses the standard alphabet with padding; no special characters outside the base64 set appear except the `$` separator.

## Hashing a Password

```cpp
std::string hash = caramel::Hash::make("my-secret-password");
```

`make()` generates a 16-byte cryptographically random salt using `RAND_bytes`, derives a 32-byte key with PBKDF2-SHA256, and returns the encoded string. Each call produces a **unique** hash even for identical passwords:

```cpp
std::string h1 = caramel::Hash::make("password");
std::string h2 = caramel::Hash::make("password");
assert(h1 != h2); // Different salts → different hashes
```

Both `h1` and `h2` will pass `Hash::check("password", h)` correctly.

### Configuring Iteration Count

The default iteration count matches the OWASP 2023 minimum recommendation of 600,000:

```cpp
static inline int Hash::default_iterations = 600'000;
```

You may override the default for the entire process:

```cpp
// Increase for more security (at the cost of CPU time)
caramel::Hash::default_iterations = 720'000;

// Use the new default
std::string hash = caramel::Hash::make("password");
```

Or pass the iteration count per-call without changing the global:

```cpp
// Lower iterations for tests (fast but insecure — test only)
std::string test_hash = caramel::Hash::make("password", 1'000);

// High iterations for production
std::string prod_hash = caramel::Hash::make("password", 600'000);
```

> **C++ Note:** `default_iterations` is a `static inline int` and is therefore accessible and mutable at runtime. Set it once at application startup, before any `Hash::make()` calls, to avoid inconsistency across threads.

## Verifying a Password

`Hash::check()` takes the plaintext candidate and the stored hash string. It derives the key using the iteration count and salt extracted from the stored hash and compares with a constant-time comparison via `CRYPTO_memcmp` to prevent timing attacks:

```cpp
std::string stored = caramel::Hash::make("correct-horse");

bool ok  = caramel::Hash::check("correct-horse", stored); // true
bool bad = caramel::Hash::check("wrong",          stored); // false
```

`check()` throws `HashException` only for malformed or unsupported hash formats. It never throws for a simple password mismatch — it returns `false`.

### Checking in a Login Flow

```cpp
// Retrieve user from DB (password_hash stored in users.password column)
auto user_opt = User::query(conn)
    .where("email", value)
    .first();

if (!user_opt) {
    return caramel::Response::make(422).body("Invalid credentials");
}

if (!caramel::Hash::check(plaintext_password, user_opt->auth_password())) {
    return caramel::Response::make(422).body("Invalid credentials");
}

// Password verified — log in
guard.login(*user_opt);
```

## Detecting When a Hash Needs Rehashing

When you increase the iteration count over time, existing hashes stored at lower iterations should be upgraded. `needs_rehash()` detects this:

```cpp
std::string stored = caramel::Hash::make("pw", 1'000); // old hash

bool rehash_needed = caramel::Hash::needs_rehash(stored);
// true — stored hash uses 1000 iterations but default is 600000

bool no_rehash = caramel::Hash::needs_rehash(stored, 1'000);
// false — stored hash matches the target iteration count
```

The second argument overrides the target iteration count. Omitting it uses `Hash::default_iterations`.

### Rehash on Login Pattern

Upgrade stored hashes transparently at login time:

```cpp
if (caramel::Hash::check(plaintext, user.password_hash)) {
    // Password is correct — check if the hash needs upgrading
    if (caramel::Hash::needs_rehash(user.password_hash)) {
        user.password_hash = caramel::Hash::make(plaintext);
        user.save(conn); // persist the upgraded hash
    }
    guard.login(user);
}
```

`needs_rehash()` returns `true` for malformed or unrecognized hash strings, so old legacy hashes (e.g. plain MD5 strings) will always trigger a re-hash after migration.

## Inspecting a Hash

`Hash::info()` returns metadata about a stored hash without needing the plaintext:

```cpp
auto info = caramel::Hash::info(stored_hash);
// info.algorithm  == "pbkdf2-sha256"
// info.iterations == 600000
```

This is useful for administrative tools, audit logs, or migration scripts.

## Special Cases

### Empty passwords

Empty strings are valid inputs:

```cpp
std::string h = caramel::Hash::make("");
assert(caramel::Hash::check("", h));      // true
assert(!caramel::Hash::check("x", h));    // false
```

### UTF-8 / Unicode passwords

Passwords are treated as raw byte sequences. Full UTF-8 support is handled transparently:

```cpp
std::string pw = "\xC3\xA9l\xC3\xA8ve"; // "élève" in UTF-8
std::string h  = caramel::Hash::make(pw);
assert(caramel::Hash::check(pw, h));
assert(!caramel::Hash::check("eleve", h)); // ASCII variant rejected
```

> **C++ Note:** Because `Hash::check()` uses `CRYPTO_memcmp` (constant-time comparison), the execution time is independent of how many characters match. This prevents timing-based attacks where an attacker probes for partial matches.

## Full Registration and Login Example

```cpp
#include <caramel/hashing/hash.hpp>
#include <caramel/auth/guard.hpp>

// Registration: hash and store the password
router.post("/register", [&conn](caramel::Request &req) {
    std::string email    = req.input("email");
    std::string password = req.input("password");

    User user;
    user.email         = email;
    user.password_hash = caramel::Hash::make(password);
    user.save(conn);

    return caramel::Response::redirect("/login");
});

// Login: verify and optionally rehash
router.post("/login", [&conn, &guard](caramel::Request &req) {
    std::string email    = req.input("email");
    std::string password = req.input("password");

    auto user_opt = User::query(conn).where("email", email).first();
    if (!user_opt) {
        return caramel::Response::make(422).body("Invalid credentials");
    }

    if (!caramel::Hash::check(password, user_opt->password_hash)) {
        return caramel::Response::make(422).body("Invalid credentials");
    }

    // Rehash on login if iteration count has changed
    if (caramel::Hash::needs_rehash(user_opt->password_hash)) {
        user_opt->password_hash = caramel::Hash::make(password);
        user_opt->save(conn);
    }

    guard.login(*user_opt);
    return caramel::Response::redirect("/dashboard");
});
```

## Configuration Reference

| Setting | Type | Default | Description |
|---|---|---|---|
| `Hash::default_iterations` | `int` (static) | `600'000` | PBKDF2 iteration count for `make()` |
| `Hash::salt_bytes` | `int` (constexpr) | `16` | Random salt length in bytes |
| `Hash::key_bytes` | `int` (constexpr) | `32` | Derived key length in bytes |

## Error Reference

| Exception | Condition |
|---|---|
| `HashException("RAND_bytes failed")` | OpenSSL RNG failure during `make()` |
| `HashException("PKCS5_PBKDF2_HMAC failed")` | OpenSSL PBKDF2 failure |
| `HashException("unsupported hash format")` | Hash string does not start with `$pbkdf2-sha256$` |
| `HashException("malformed hash: ...")` | Missing `$` segments in stored hash |
| `HashException("invalid base64 character")` | Corrupted base64 in salt or key segment |

## Algorithm Notes

Caramel uses PBKDF2-SHA256 exclusively. This is a well-established, FIPS-compliant algorithm supported by OpenSSL on all platforms. The 600,000 iteration default aligns with OWASP's 2023 Password Storage Cheat Sheet recommendation for PBKDF2-HMAC-SHA256.

If your threat model requires memory-hard hashing (Argon2, bcrypt, scrypt), integrate the OpenSSL or libsodium Argon2 API separately and store hashes in the same `password_hash` column — `Hash::check()` will reject them as `unsupported hash format`, triggering `needs_rehash()` to rehash on next login.
