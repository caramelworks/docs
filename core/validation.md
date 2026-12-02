# Validation

Caramel provides a fluent, declarative validation system modelled after Laravel's
validator. All input values are treated as strings (as they arrive from HTTP form
bodies or JSON), and rules are expressed as `std::vector<std::string>` per field.

---

## Request Validation with `req.validate()`

The simplest way to validate an HTTP request is to call `validate()` directly on the
`Request` object. It reads all top-level input (from JSON body or form-encoded body),
runs the rules, and returns the validated input map. If validation fails, a
`ValidationException` is thrown, which the framework catches and converts to a 422
Unprocessable Entity response.

```cpp
#include <caramel/http.hpp>

using namespace caramel;

app.post("/users", [](Request req) -> Response {
    // validate() throws ValidationException on failure
    auto data = req.validate({
        {"name",  {"required", "string", "max:100"}},
        {"email", {"required", "email"}},
        {"age",   {"required", "integer", "min:18", "max:120"}},
    });

    // data is an unordered_map<string,string> containing only validated keys
    std::string name  = data["name"];
    std::string email = data["email"];
    std::string age   = data["age"];

    // ... create user ...
    return Response::created("/users/42");
});
```

> **C++ Note:** `req.validate()` delegates to `Validator::make(input, rules).validated()`.
> Only keys declared in the rules map are returned; any extra request input is stripped.
> The `Validator::Input` type is `std::unordered_map<std::string, std::string>`.

---

## Using `Validator::make()` Directly

For non-HTTP contexts (CLI commands, background jobs, etc.), construct a validator
directly with `Validator::make()`:

```cpp
#include <caramel/validation/validator.hpp>

using namespace caramel;

Validator::Input input = {
    {"username", "alice"},
    {"email",    "alice@example.com"},
    {"age",      "25"},
};

Validator::Rules rules = {
    {"username", {"required", "alpha_num", "min:3", "max:30"}},
    {"email",    {"required", "email"}},
    {"age",      {"required", "integer", "between:18,99"}},
};

auto [passes, errors] = Validator::make(input, rules).validate();

if (!passes) {
    // errors is a ValidationErrors object
    for (const auto &[field, messages] : errors.all()) {
        for (const auto &msg : messages) {
            std::cerr << field << ": " << msg << "\n";
        }
    }
}
```

### `validate()` vs `validated()`

| Method | Behaviour on failure |
|---|---|
| `validate()` | Returns `{bool passes, ValidationErrors errors}` — never throws |
| `validated()` | Returns the validated input map — throws `ValidationException` on failure |
| `passes()` | Returns `bool` — convenience, never throws |
| `fails()` | Returns `bool` — convenience, never throws |

```cpp
// Throw on failure, return only declared fields
Validator::Input safe = Validator::make(input, rules).validated();

// Check without throwing
if (Validator::make(input, rules).fails()) {
    // handle failure
}
```

---

## Available Validation Rules

### Presence Rules

| Rule | Description |
|---|---|
| `required` | Field must be present and non-empty |
| `nullable` | Allow empty/absent; skip subsequent value rules when empty |
| `present` | Key must exist (value may be empty) |
| `filled` | If the key is present, its value must be non-empty |
| `missing` | Key must not be present at all |

```cpp
{"bio",   {"nullable", "max:500"}}, // optional field, but limited when present
{"terms", {"required"}},            // must be present and non-empty
{"token", {"present"}},             // key must exist, value may be blank
```

### Conditional Presence Rules

| Rule | Description |
|---|---|
| `required_if:field,value` | Required when another field equals value |
| `required_unless:field,value` | Required unless another field equals value |
| `required_with:f1,f2,...` | Required when any listed field is present and non-empty |
| `required_without:f1,f2,...` | Required when any listed field is absent or empty |
| `required_with_all:f1,...` | Required when all listed fields are present |
| `required_without_all:f1,...` | Required when all listed fields are absent |
| `missing_if:field,value` | Must be absent when another field equals value |
| `missing_unless:field,value` | Must be absent unless another field equals value |
| `prohibited` | Must not be present, or must be empty |
| `prohibited_if:field,value` | Prohibited when another field equals value |
| `prohibited_unless:field,value` | Prohibited unless another field equals value |

```cpp
// Delivery address required only for physical products
{"delivery_address", {"required_if:product_type,physical"}},

// Draft ID must not appear on published posts
{"draft_id", {"missing_if:status,published"}},

// Token is prohibited in debug mode
{"api_token", {"prohibited_if:mode,debug"}},
```

### Type Rules

| Rule | Description |
|---|---|
| `string` | No-op (all HTTP input arrives as strings); documents intent |
| `numeric` | Parseable as a floating-point number (e.g., `"3.14"`, `"-7"`) |
| `integer` | Parseable as a whole number (e.g., `"0"`, `"-5"`, `"42"`) |
| `boolean` | One of: `"true"`, `"false"`, `"1"`, `"0"`, `"yes"`, `"no"` |

```cpp
{"price",    {"required", "numeric"}},
{"quantity", {"required", "integer", "min:1"}},
{"active",   {"required", "boolean"}},
```

> **C++ Note:** `numeric` uses `std::stod(s, &pos)` and checks that `pos == s.size()`
> to reject inputs like `"1a"`. `integer` uses a character-by-character check for an
> optional leading sign followed by all digits.

### Format Rules

| Rule | Description |
|---|---|
| `email` | Must contain exactly one `@`, with a dotted domain part |
| `url` | Must start with `http://` or `https://` |
| `ip` | Valid IPv4 or IPv6 address |
| `ipv4` | Valid IPv4 address (four 0–255 octets) |
| `ipv6` | Valid IPv6 address (compressed forms accepted) |
| `uuid` | Standard 8-4-4-4-12 hex UUID format |
| `hex_color` | CSS hex color: `#RGB`, `#RGBA`, `#RRGGBB`, or `#RRGGBBAA` |
| `mac_address` | MAC address in colon (`AA:BB:...`) or dash (`AA-BB-...`) format |
| `json` | Syntactically valid JSON value (object, array, string, number, literal) |
| `date` | Date in `YYYY-MM-DD` format |

```cpp
{"email",       {"required", "email"}},
{"website",     {"nullable", "url"}},
{"client_ip",   {"required", "ip"}},
{"device_mac",  {"required", "mac_address"}},
{"birth_date",  {"required", "date"}},
{"config_json", {"required", "json"}},
```

### Character-Class Rules

| Rule | Description |
|---|---|
| `alpha` | Only `[a-zA-Z]` |
| `alpha_num` | Only `[a-zA-Z0-9]` |
| `alpha_dash` | Only `[a-zA-Z0-9_-]` |
| `ascii` | Only printable ASCII characters (0x20–0x7E) |
| `lowercase` | All alpha characters must be lowercase |
| `uppercase` | All alpha characters must be uppercase |

```cpp
{"username", {"required", "alpha_dash", "min:3", "max:30"}},
{"country_code", {"required", "uppercase", "size:2"}},
```

### Size and Range Rules

Rules apply to **numeric values** (by parsed number) or **string values** (by character length) depending on whether the value is parseable as a number.

| Rule | Description |
|---|---|
| `min:N` | Numeric >= N; string length >= N |
| `max:N` | Numeric <= N; string length <= N |
| `between:N,M` | Numeric or string length within [N, M] |
| `size:N` | Numeric == N or string length == N |
| `gt:field_or_N` | Greater than another field's value or a literal number |
| `gte:field_or_N` | Greater than or equal |
| `lt:field_or_N` | Less than |
| `lte:field_or_N` | Less than or equal |
| `multiple_of:N` | Must be a multiple of N |
| `min_digits:N` | Integer must have at least N digits |
| `max_digits:N` | Integer must have at most N digits |
| `digits:N` | Must be exactly N digits (all numeric characters) |
| `digits_between:N,M` | Digit count between N and M inclusive |

```cpp
{"price",    {"required", "numeric", "min:0.01", "max:9999.99"}},
{"pin",      {"required", "digits:4"}},
{"password", {"required", "min:8", "max:72"}},
{"quantity", {"required", "integer", "between:1,100"}},
// Cross-field: end_date must be greater than start_date
{"end_date", {"required", "date", "gt:start_date"}},
```

### String Content Rules

| Rule | Description |
|---|---|
| `in:a,b,c` | Value must be one of the listed options |
| `not_in:a,b,c` | Value must not be any of the listed options |
| `starts_with:X` | Must start with X (or any of a comma-separated list) |
| `ends_with:X` | Must end with X (or any of a comma-separated list) |
| `doesnt_start_with:X` | Must not start with any listed prefix |
| `doesnt_end_with:X` | Must not end with any listed suffix |
| `regex:pattern` | Must match the ECMAScript regular expression |

```cpp
{"status",   {"required", "in:draft,published,archived"}},
{"plan",     {"required", "not_in:free"}},          // paid plans only
{"slug",     {"required", "doesnt_start_with:-,_"}},
{"filename", {"required", "doesnt_end_with:.exe,.bat,.sh"}},
{"phone",    {"required", "regex:^\\+?[0-9]{7,15}$"}},
```

> **C++ Note:** `regex` uses `std::regex` with `std::regex::ECMAScript` semantics and
> `regex_search`, not `regex_match`. To anchor the pattern, include `^` and `$` in
> your regex string.

### Confirmation and Comparison Rules

| Rule | Description |
|---|---|
| `confirmed` | A field named `{field}_confirmation` must equal this field's value |
| `same:other` | Value must equal the value of field `other` |
| `different:other` | Value must differ from the value of field `other` |

```cpp
// Password with confirmation field
{"password",              {"required", "min:8", "confirmed"}},
{"password_confirmation", {"required"}},

// Two emails must differ
{"primary_email",   {"required", "email"}},
{"secondary_email", {"required", "email", "different:primary_email"}},
```

### Acceptance Rules

| Rule | Description |
|---|---|
| `accepted` | Must be `"yes"`, `"on"`, `"true"`, or `"1"` |
| `accepted_if:field,value` | Must be accepted when another field equals value |
| `declined` | Must be `"no"`, `"off"`, `"false"`, or `"0"` |
| `declined_if:field,value` | Must be declined when another field equals value |
| `password` | Minimum 8 characters (use `min:N` for stricter length requirements) |

```cpp
{"terms_of_service", {"required", "accepted"}},
{"newsletter",       {"declined"}}, // must be explicitly opted out
```

### Control Rules

| Rule | Description |
|---|---|
| `bail` | Stop validating this field after the first failure |

```cpp
// Don't pile up errors: stop at the first failure for this field
{"age", {"bail", "required", "integer", "min:0", "max:150"}},
```

---

## Working with Validation Errors

The `ValidationErrors` object returned from `validate()` provides structured access
to all error messages.

```cpp
auto [passes, errors] = Validator::make(input, rules).validate();

if (!passes) {
    // Check if a field has any errors
    if (errors.has("email")) {
        // Get the first error message for a field
        std::string first = errors.first("email");
        // "The email must be a valid email address."

        // Get all error messages for a field
        const auto &msgs = errors.get("email");
        for (const auto &m : msgs) {
            std::cerr << m << "\n";
        }
    }

    // Total number of fields that failed
    std::size_t count = errors.count();

    // Check if there are any errors at all
    if (errors.any()) { /* ... */ }

    // Iterate over all failing fields
    for (const auto &[field, messages] : errors.all()) {
        for (const auto &msg : messages) {
            std::cerr << field << ": " << msg << "\n";
        }
    }
}
```

---

## Custom Error Messages

Override the default error message for any `field.rule` combination by passing a
messages map as the third argument to `Validator::make()`:

```cpp
Validator::Messages messages = {
    {"email.required",    "We need your email address to continue."},
    {"email.email",       "That doesn't look like a real email address."},
    {"password.min",      "Your password must be at least 8 characters long."},
    {"password.confirmed","The passwords you entered do not match."},
};

auto v = Validator::make(input, rules, messages);
auto [passes, errors] = v.validate();
```

The key format is always `"field.rule"` — the field name, a dot, then the rule name
(without its parameters).

---

## Form Request Objects

For controllers with complex validation logic, encapsulate validation in a `FormRequest`
subclass. This keeps your controller methods clean and allows reuse across endpoints.

```cpp
#include <caramel/validation/form_request.hpp>

class StoreUserRequest : public caramel::FormRequest {
public:
    using FormRequest::FormRequest;

    // Authorization check — return false to throw AuthorizationException (403)
    bool authorize() const override {
        return true; // or check the current user's permissions
    }

    // Validation rules
    Rules rules() const override {
        return {
            {"name",     {"required", "string", "max:100"}},
            {"email",    {"required", "email"}},
            {"age",      {"required", "integer", "min:18"}},
            {"password", {"required", "min:8", "confirmed"}},
        };
    }

    // Optional: custom error messages
    Messages messages() const override {
        return {
            {"email.email",       "Please supply a valid email."},
            {"password.confirmed","Password confirmation does not match."},
        };
    }
};
```

Using it in a controller:

```cpp
app.post("/users", [](Request req) -> Response {
    StoreUserRequest form(req.all_input());

    // Throws AuthorizationException or ValidationException on failure
    auto data = form.validate();

    std::string name  = data["name"];
    std::string email = data["email"];

    // ... create user ...
    return Response::created("/users/" + new_user_id);
});
```

### Safe Validation (no throw)

```cpp
StoreUserRequest form(req.all_input());

// Returns {bool passes, ValidationErrors errors} — never throws
auto result = form.safe_validate();
if (!result.passes) {
    for (const auto &[field, msgs] : result.errors.all()) {
        // report errors
    }
}
```

### Input Helpers on FormRequest

```cpp
StoreUserRequest form(input_map);

// Check presence
bool has_name = form.has("name");

// Read a single field (with optional default)
std::string email = form.input("email", "");

// Retrieve only specific fields
auto subset = form.only({"name", "email"});

// Retrieve all except specific fields
auto filtered = form.except({"password", "password_confirmation"});

// Merge additional values into the form data
form.merge({{"source", "api"}});
```

> **C++ Note:** `FormRequest` does not inherit from `caramel::Request`. It operates
> on a plain `Validator::Input` map (`unordered_map<string, string>`). Construct it
> from `req.all_input()` to get all string-valued body fields.

---

## Custom Validation Rules

The `Validator` class does not currently expose a plugin interface for adding named
rules at runtime; unknown rule names are silently skipped for forward compatibility.
To add custom logic, validate the result and add errors manually, or run your custom
check before calling `Validator::make()`:

```cpp
auto input = req.all_input();

// Custom check: ensure username is not taken
if (db.user_exists(input["username"])) {
    // Throw directly with a 422 to match validation semantics
    caramel::ValidationErrors errors;
    errors.add("username", "This username is already taken.");
    throw caramel::ValidationException(std::move(errors));
}

// Now run standard validation
auto data = req.validate({
    {"username", {"required", "alpha_dash", "min:3", "max:30"}},
    {"email",    {"required", "email"}},
});
```

> **C++ Note:** `ValidationException` carries a `const ValidationErrors &errors()`
> accessor. You can construct and throw it directly with any populated `ValidationErrors`
> object to integrate custom checks with the same exception-based flow the framework
> uses for standard validation failures.
