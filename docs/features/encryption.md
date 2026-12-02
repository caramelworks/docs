# Encryption

Caramel provides authenticated symmetric encryption through `caramel::Encrypter`, backed by AES-256-GCM via OpenSSL. Every ciphertext is unique (random 12-byte IV per call), authenticated (16-byte GCM tag), and self-contained in a single base64-encoded string.

## Includes

```cpp
#include <caramel/encryption/encrypter.hpp>
```

The namespace is `caramel`. No `using namespace` is required; examples below use `caramel::Encrypter` to be explicit.

## Wire Format

The ciphertext returned by `encrypt()` is a base64 encoding of the binary structure:

```
[ IV (12 bytes) ][ GCM Tag (16 bytes) ][ Ciphertext (N bytes) ]
```

This format is self-contained: the IV and authentication tag travel with the ciphertext. `decrypt()` extracts all three parts from the base64 string.

> **C++ Note:** AES-256-GCM is an Authenticated Encryption with Associated Data (AEAD) cipher. It simultaneously encrypts and authenticates the ciphertext. Any tampering with the ciphertext, IV, or tag is detected and `decrypt()` throws `EncryptionException`.

## Key Management

### Generating a Key

Keys must be exactly 32 bytes (256 bits). Use `generate_key()` to create a cryptographically random key with OpenSSL `RAND_bytes`:

```cpp
std::string key = caramel::Encrypter::generate_key();
// key.size() == 32
```

Each call returns a unique key — never reuse keys across environments.

### Storing Keys as Base64

Raw 32-byte keys are not human-readable and may contain null bytes, making them unsuitable for config files. Convert to and from base64 for storage:

```cpp
std::string raw_key = caramel::Encrypter::generate_key();

// Encode for storage in config (e.g., environment variable APP_KEY)
std::string b64_key = caramel::Encrypter::key_to_base64(raw_key);
// b64_key is a 44-character base64 string

// Decode at startup
std::string restored = caramel::Encrypter::key_from_base64(b64_key);
assert(restored == raw_key);
```

### Key Configuration Pattern

```cpp
// At application startup — read APP_KEY from environment
const char *env_key = std::getenv("APP_KEY");
if (!env_key) throw std::runtime_error("APP_KEY not set");

std::string key = caramel::Encrypter::key_from_base64(env_key);
caramel::Encrypter enc(key);
```

Constructing `Encrypter` with a key that is not exactly 32 bytes throws `EncryptionException`:

```cpp
try {
    caramel::Encrypter enc("too-short"); // throws
} catch (const caramel::EncryptionException &e) {
    // "Encrypter: key must be exactly 32 bytes"
}
```

## Encrypting and Decrypting

### encrypt()

Returns a base64-encoded ciphertext string. Each call produces a different output even for identical plaintext, because a fresh random IV is generated per call:

```cpp
caramel::Encrypter enc(caramel::Encrypter::generate_key());

std::string cipher1 = enc.encrypt("Hello, Caramel!");
std::string cipher2 = enc.encrypt("Hello, Caramel!");

assert(cipher1 != cipher2); // Different IVs → different ciphertexts
```

### decrypt()

Decodes the base64 string, extracts the IV and tag, decrypts, and verifies the GCM tag. Throws `EncryptionException` if authentication fails:

```cpp
std::string plaintext = enc.decrypt(cipher1);
assert(plaintext == "Hello, Caramel!");
```

### try_decrypt() — Non-throwing variant

Returns `false` without throwing if decryption or authentication fails:

```cpp
std::string out;
if (enc.try_decrypt(cipher, out)) {
    // out contains the plaintext
} else {
    // Decryption failed (tampered, wrong key, etc.)
}
```

> **C++ Note:** Use `try_decrypt()` in paths where decryption failure is an expected condition (e.g., validating untrusted input). Use `decrypt()` where failure is a programming error that should propagate.

## Encrypting Different Data Types

`encrypt()` and `decrypt()` operate on `std::string`. Serialize other types to string before encrypting:

### Integers

```cpp
int64_t user_id = 42;
std::string cipher = enc.encrypt(std::to_string(user_id));

std::string plain = enc.decrypt(cipher);
int64_t restored  = std::stoll(plain);
assert(restored == user_id);
```

### JSON Payloads

```cpp
#include <caramel/support/json.hpp>

caramel::json::Value payload = {
    {"user_id", 42},
    {"expires", 1735689600},
};
std::string cipher = enc.encrypt(payload.dump());

// Decrypt and parse
caramel::json::Value restored = caramel::json::parse(enc.decrypt(cipher));
```

### Binary Data

`std::string` can hold arbitrary byte sequences including null bytes. Binary data round-trips without modification:

```cpp
std::string binary(256, '\0');
for (int i = 0; i < 256; ++i) binary[i] = static_cast<char>(i);

std::string cipher = enc.encrypt(binary);
std::string back   = enc.decrypt(cipher);
assert(back == binary);
```

### Unicode Strings

UTF-8 strings are stored as raw bytes and round-trip correctly:

```cpp
std::string utf8 = "\xe6\x97\xa5\xe6\x9c\xac\xe8\xaa\x9e"; // 日本語
std::string cipher = enc.encrypt(utf8);
assert(enc.decrypt(cipher) == utf8);
```

## Security Properties

| Property | Value |
|---|---|
| Algorithm | AES-256-GCM |
| Key size | 32 bytes (256 bits) |
| IV size | 12 bytes (randomly generated per call) |
| Authentication tag | 16 bytes (GCM) |
| Tamper detection | Yes — `EncryptionException` on failure |
| Output encoding | Base64 (standard alphabet with padding) |

Trying to decrypt with the wrong key throws:

```cpp
caramel::Encrypter enc1(caramel::Encrypter::generate_key());
caramel::Encrypter enc2(caramel::Encrypter::generate_key());

std::string cipher = enc1.encrypt("secret");

try {
    enc2.decrypt(cipher); // throws — wrong key
} catch (const caramel::EncryptionException &e) {
    // "Encrypter::decrypt: authentication failed"
}
```

Tampered ciphertext also throws:

```cpp
std::string tampered = cipher;
tampered.back() ^= 0x01; // flip one bit

try {
    enc1.decrypt(tampered); // throws — GCM tag mismatch
} catch (const caramel::EncryptionException &) { }
```

## Key Rotation

`rotate()` decrypts a ciphertext with the current key and re-encrypts it under a new key. Use this during key rotation without exposing the plaintext in application code:

```cpp
caramel::Encrypter old_enc(old_key);
caramel::Encrypter new_enc(new_key);

// Re-encrypt under the new key
std::string cipher_old = old_enc.encrypt("sensitive data");
std::string cipher_new = old_enc.rotate(cipher_old, new_enc);

// Verify
assert(new_enc.decrypt(cipher_new) == "sensitive data");

// Old key can no longer decrypt the new ciphertext
bool old_fails = false;
try { old_enc.decrypt(cipher_new); } catch (...) { old_fails = true; }
assert(old_fails);
```

## Encryption in Models (Encrypted Cast Pattern)

Store sensitive model attributes as encrypted ciphertext in the database using getter/setter pairs that transparently encrypt and decrypt:

```cpp
class User : public caramel::Model<User> {
public:
    static constexpr std::string_view table_name = "users";

    // Encrypted attribute: stored as ciphertext in `ssn` column
    std::string get_ssn() const {
        return encrypter().decrypt(attrs_.at("ssn").get<std::string>());
    }

    void set_ssn(const std::string &value) {
        attrs_["ssn"] = encrypter().encrypt(value);
    }

private:
    static const caramel::Encrypter &encrypter() {
        static caramel::Encrypter enc(
            caramel::Encrypter::key_from_base64(std::getenv("APP_KEY")));
        return enc;
    }
};

// Usage:
user.set_ssn("123-45-6789");
user.save(conn); // "ssn" column stores base64 ciphertext

User loaded = User::find(conn, user_id).value();
std::string ssn = loaded.get_ssn(); // "123-45-6789"
```

> **C++ Note:** The static `Encrypter` instance is constructed once per process. The key is read from the environment at first use. This avoids constructing the encrypter on every model access while keeping the key out of the model header.

## Generating a Key for Development

Run this snippet once to generate a base64-encoded key and add it to your `.env`:

```cpp
#include <caramel/encryption/encrypter.hpp>
#include <iostream>

int main() {
    auto key = caramel::Encrypter::generate_key();
    std::cout << "APP_KEY=" << caramel::Encrypter::key_to_base64(key) << "\n";
}
```

## Error Reference

| Exception | Condition |
|---|---|
| `EncryptionException("Encrypter: key must be exactly 32 bytes")` | Key length != 32 |
| `EncryptionException("Encrypter: RAND_bytes failed")` | OpenSSL RNG failure |
| `EncryptionException("Encrypter::decrypt: payload too short")` | Ciphertext < IV + Tag length |
| `EncryptionException("Encrypter::decrypt: authentication failed")` | Wrong key or tampered ciphertext |
