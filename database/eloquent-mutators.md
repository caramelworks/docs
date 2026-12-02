# Eloquent Mutators & Attribute Casting

Caramel models store all column values as a typed `Value` variant:

```cpp
using Value = std::variant<
    std::nullptr_t,            // NULL
    int64_t,                   // INTEGER
    double,                    // REAL
    std::string,               // TEXT
    std::vector<uint8_t>       // BLOB
>;
```

Accessors and mutators are ordinary C++ methods that you write yourself. There is no magic method naming convention or macro — you are simply reading from and writing to the internal `attrs_` attribute map through the `fill()` and `string()` / `integer()` / `real()` / `boolean()` helpers.

---

## Attribute Accessors

An accessor reads and optionally transforms a raw attribute value before returning it to the caller. By convention, accessors are `const` methods named after the concept they represent.

### Basic Accessor Pattern

```cpp
struct User : Model<User> {
    static std::string table() { return "users"; }

    // Raw string attribute, no transformation
    std::string name() const {
        return string("name");
    }

    // Accessor that transforms: returns full name from two columns
    std::string full_name() const {
        return string("first_name") + " " + string("last_name");
    }

    // Accessor that returns a boolean from an integer column
    bool is_admin() const {
        return boolean("is_admin");
    }

    // Accessor returning an integer
    int64_t age() const {
        return integer("age");
    }

    // Accessor returning a double
    double score() const {
        return real("score");
    }
};
```

### Accessor with Default Value

```cpp
std::string role() const {
    std::string r = string("role", "");
    return r.empty() ? "member" : r;
}
```

### Computed Accessor (Derived Value)

Accessors can compute values from multiple attributes:

```cpp
struct Order : Model<Order> {
    static std::string table() { return "orders"; }

    int64_t quantity()   const { return integer("quantity"); }
    double  unit_price() const { return real("unit_price"); }

    // Computed: total = quantity * unit_price (not stored in DB)
    double total() const {
        return static_cast<double>(quantity()) * unit_price();
    }
};
```

> **C++ Note:** Computed accessors work over in-memory values only. They are never persisted to the database. If you call `fill()` on a computed field name, it would create a new attribute with that name. Be careful not to shadow database column names with computed fields that have the same name.

---

## Attribute Mutators

A mutator intercepts assignment and may transform the value before storing it in the attribute map. By convention, mutators are `void` methods prefixed with `set_`.

### Basic Mutator Pattern

```cpp
struct User : Model<User> {
    static std::string table() { return "users"; }

    void set_name(const std::string &v) {
        fill("name", Value{v});
    }

    void set_email(const std::string &v) {
        // Transform before storing: lowercase
        std::string lower = v;
        for (char &c : lower) c = static_cast<char>(std::tolower(c));
        fill("email", Value{lower});
    }

    void set_age(int64_t v) {
        fill("age", Value{v});
    }
};
```

### Mutator with Validation

```cpp
void set_score(double v) {
    if (v < 0.0 || v > 100.0)
        throw std::out_of_range("Score must be between 0 and 100");
    fill("score", Value{v});
}
```

### Mutator that Derives Multiple Columns

```cpp
// Setting full_name stores first_name and last_name separately
void set_full_name(const std::string &full) {
    auto pos = full.find(' ');
    if (pos == std::string::npos) {
        fill("first_name", Value{full});
        fill("last_name",  Value{std::string{}});
    } else {
        fill("first_name", Value{full.substr(0, pos)});
        fill("last_name",  Value{full.substr(pos + 1)});
    }
}
```

---

## Attribute Casting

Caramel does not have a built-in `$casts` array. Instead, casting is implemented through accessors and mutators.

### Integer Cast

```cpp
struct Product : Model<Product> {
    static std::string table() { return "products"; }

    // Casts DB value to int64_t
    int64_t quantity() const { return integer("quantity"); }

    void set_quantity(int64_t v) { fill("quantity", Value{v}); }
};
```

> **C++ Note:** `Model::integer(key)` calls `std::get<int64_t>()` on the underlying variant. If the variant holds a `double` or `std::string`, it falls back gracefully (string is parsed with `std::stoll`, null returns the default). Using typed accessors rather than the raw `Value` variant avoids manual `std::visit` or `std::get` at every call site.

### Boolean Cast

SQLite and most databases store booleans as integers (0/1). The `boolean()` helper handles this:

```cpp
struct User : Model<User> {
    bool is_verified() const { return boolean("email_verified"); }
    void set_verified(bool v) { fill("email_verified", Value{int64_t{v ? 1 : 0}}); }
};
```

### Float / Double Cast

```cpp
struct Product : Model<Product> {
    double price()          const { return real("price"); }
    void set_price(double v)      { fill("price", Value{v}); }
};
```

### String Cast

```cpp
struct Article : Model<Article> {
    std::string slug() const { return string("slug"); }
    void set_slug(const std::string &v) { fill("slug", Value{v}); }
};
```

### JSON Cast

Caramel stores JSON as a TEXT column. Encode to string on write, decode on read using the `caramel::json` helpers:

```cpp
#include <caramel/support/json.hpp>
using namespace caramel::json;

struct Config : Model<Config> {
    static std::string table() { return "configs"; }

    // Accessor: deserialize JSON string → JsonValue
    JsonValue settings() const {
        std::string raw = string("settings_json", "{}");
        return parse(raw);
    }

    // Mutator: serialize JsonValue → store as JSON string
    void set_settings(const JsonValue &v) {
        fill("settings_json", Value{stringify(v)});
    }
};
```

### Usage

```cpp
Config cfg;
JsonObject obj;
obj["theme"]    = JsonValue{std::string{"dark"}};
obj["language"] = JsonValue{std::string{"en"}};
cfg.set_settings(JsonValue{obj});
cfg.save(conn);

// Later:
auto loaded = Config::find(conn, cfg.id()).value();
auto settings = loaded.settings();
// settings is a JsonValue object with "theme" and "language" keys
```

### Datetime Cast

Caramel stores datetimes as ISO 8601 TEXT strings. Use `CarbonTime` to parse and format:

```cpp
#include <caramel/support/time.hpp>

struct Event : Model<Event> {
    static std::string table() { return "events"; }

    // Accessor: return parsed CarbonTime
    CarbonTime starts_at() const {
        return CarbonTime::from_iso8601(string("starts_at"));
    }

    // Mutator: store as ISO 8601 string
    void set_starts_at(const CarbonTime &t) {
        fill("starts_at", Value{t.to_iso8601()});
    }
};
```

### Usage

```cpp
Event event;
event.fill("title", Value{"Conference"});
event.set_starts_at(CarbonTime::now());
event.save(conn);

auto loaded = Event::find(conn, event.id()).value();
CarbonTime t = loaded.starts_at();
std::cout << t.to_iso8601() << "\n";
```

---

## Custom Casts

Custom casts are implemented by writing a matching accessor/mutator pair that handles serialisation and deserialisation to/from a database-native type.

### Example: Point (Stored as "x,y" String)

```cpp
struct Point {
    double x = 0.0;
    double y = 0.0;
};

struct Location : Model<Location> {
    static std::string table() { return "locations"; }

    // Accessor: deserialise "x,y" string → Point
    Point coordinates() const {
        std::string raw = string("coordinates", "0,0");
        auto comma = raw.find(',');
        if (comma == std::string::npos) return {};
        return {
            std::stod(raw.substr(0, comma)),
            std::stod(raw.substr(comma + 1))
        };
    }

    // Mutator: serialise Point → "x,y" string
    void set_coordinates(const Point &p) {
        fill("coordinates", Value{std::to_string(p.x) + "," + std::to_string(p.y)});
    }
};
```

### Example: Status Enum

```cpp
enum class OrderStatus { Pending, Shipped, Delivered, Cancelled };

struct Order : Model<Order> {
    static std::string table() { return "orders"; }

    OrderStatus status() const {
        int64_t v = integer("status_code");
        switch (v) {
            case 1: return OrderStatus::Shipped;
            case 2: return OrderStatus::Delivered;
            case 3: return OrderStatus::Cancelled;
            default: return OrderStatus::Pending;
        }
    }

    void set_status(OrderStatus s) {
        int64_t code = 0;
        switch (s) {
            case OrderStatus::Shipped:   code = 1; break;
            case OrderStatus::Delivered: code = 2; break;
            case OrderStatus::Cancelled: code = 3; break;
            default: code = 0;
        }
        fill("status_code", Value{code});
    }
};
```

---

## Date Mutators

Storing and retrieving dates using `CarbonTime`:

```cpp
#include <caramel/support/time.hpp>

struct Post : Model<Post> {
    static std::string table() { return "posts"; }

    // Stored as ISO 8601 string in TEXT column
    std::string published_at_raw() const {
        return string("published_at", "");
    }

    bool is_published() const {
        return !published_at_raw().empty();
    }

    // Returns the parsed CarbonTime (or now if the field is empty)
    CarbonTime published_at() const {
        auto raw = published_at_raw();
        if (raw.empty()) return CarbonTime::now();
        return CarbonTime::from_iso8601(raw);
    }

    void publish(Connection &conn) {
        fill("published_at", Value{CarbonTime::now().to_iso8601()});
        save(conn);
    }

    void unpublish(Connection &conn) {
        fill("published_at", Value{});  // set to null
        save(conn);
    }
};
```

### Setting Timestamps in an Observer

Rather than calling `set_updated_at()` manually everywhere, register a `saving` hook:

```cpp
ObserverBus<Post>::on_saving([](Post &p) {
    p.fill("updated_at", Value{CarbonTime::now().to_iso8601()});
});

ObserverBus<Post>::on_creating([](Post &p) {
    if (p.string("created_at", "").empty())
        p.fill("created_at", Value{CarbonTime::now().to_iso8601()});
});
```

---

## Encrypted Attributes

Caramel's AES-256-GCM encryption (`caramel::auth::Encrypter`) can be applied in accessors and mutators to store sensitive data encrypted at rest.

```cpp
#include <caramel/auth/encryption.hpp>
using namespace caramel::auth;

static const std::string ENCRYPTION_KEY = "your-32-byte-secret-key-here!!!";

struct User : Model<User> {
    static std::string table() { return "users"; }

    // Accessor: decrypt on read
    std::string phone_number() const {
        std::string raw = string("phone_encrypted", "");
        if (raw.empty()) return "";
        Encrypter enc{ENCRYPTION_KEY};
        return enc.decrypt(raw);
    }

    // Mutator: encrypt on write
    void set_phone_number(const std::string &phone) {
        Encrypter enc{ENCRYPTION_KEY};
        fill("phone_encrypted", Value{enc.encrypt(phone)});
    }
};
```

> **C++ Note:** The encryption key should come from your application's configuration, not be hardcoded. Retrieve it via `Config::get<std::string>("app.key")` or an environment variable.

### Usage

```cpp
User user;
user.set_phone_number("+1-555-0100");
user.save(conn);

auto loaded = User::find(conn, user.id()).value();
std::cout << loaded.phone_number() << "\n";  // "+1-555-0100" (decrypted)

// Raw value in DB is AES-256-GCM ciphertext
std::cout << loaded.string("phone_encrypted") << "\n";  // base64/hex blob
```

---

## Raw Attribute Access

Sometimes you need to read the raw `Value` variant directly, bypassing any accessor logic:

```cpp
// Access the raw Value (useful for null checks or variant inspection)
const Value &raw = user.attribute("name");
// or equivalently:
const Value &raw2 = user["name"];

// Check if null
if (std::holds_alternative<std::nullptr_t>(raw)) {
    std::cout << "name is null\n";
}

// Inspect the type
std::visit([](const auto &v) {
    using T = std::decay_t<decltype(v)>;
    if constexpr (std::is_same_v<T, std::string>)
        std::cout << "string: " << v << "\n";
    else if constexpr (std::is_same_v<T, int64_t>)
        std::cout << "int: " << v << "\n";
    else if constexpr (std::is_same_v<T, double>)
        std::cout << "double: " << v << "\n";
    else if constexpr (std::is_same_v<T, std::nullptr_t>)
        std::cout << "null\n";
}, raw);
```

### Setting Raw Values via `fill()`

`fill()` accepts any `Value` and marks the attribute as dirty:

```cpp
user.fill("name",     Value{std::string{"Alice"}});
user.fill("age",      Value{int64_t{30}});
user.fill("score",    Value{9.5});
user.fill("deleted_at", Value{});   // null
```

---

## Dirty Tracking with Accessors and Mutators

Caramel's dirty tracking operates at the raw attribute level. Using a mutator via `fill()` marks the underlying column dirty:

```cpp
User user = User::find(conn, 1).value();

user.set_email("newemail@example.com");   // calls fill("email", ...)

bool email_dirty = user.is_dirty("email");  // true
bool name_dirty  = user.is_dirty("name");   // false

user.save(conn);  // only "email" column is UPDATE'd

bool all_clean = user.is_clean();  // true after save
```

> **C++ Note:** Only columns that have been explicitly set via `fill()` are written during `save()`. If you compute a derived value in an accessor but never store it in `attrs_` via `fill()`, it is never persisted. This is intentional — computed properties are always recalculated on the fly.

---

## Putting It All Together

A complete model demonstrating accessors, mutators, casting, and encryption:

```cpp
#include <caramel/database/model.hpp>
#include <caramel/auth/encryption.hpp>
#include <caramel/support/json.hpp>
#include <caramel/support/time.hpp>

using namespace caramel::db;
using namespace caramel::json;

struct Employee : Model<Employee> {
    static std::string table() { return "employees"; }

    // --- Basic accessors ---
    std::string first_name() const { return string("first_name"); }
    std::string last_name()  const { return string("last_name");  }
    int64_t     age()        const { return integer("age"); }
    double      salary()     const { return real("salary"); }
    bool        is_active()  const { return boolean("active"); }

    // --- Computed accessor ---
    std::string full_name() const {
        return first_name() + " " + last_name();
    }

    // --- Basic mutators ---
    void set_first_name(const std::string &v) { fill("first_name", Value{v}); }
    void set_last_name(const std::string &v)  { fill("last_name",  Value{v}); }
    void set_age(int64_t v)                   { fill("age",        Value{v}); }
    void set_active(bool v)                   { fill("active",     Value{int64_t{v ? 1 : 0}}); }

    // --- Salary mutator with validation ---
    void set_salary(double v) {
        if (v < 0.0) throw std::invalid_argument("Salary cannot be negative");
        fill("salary", Value{v});
    }

    // --- JSON cast: metadata column ---
    JsonValue metadata() const {
        std::string raw = string("metadata_json", "{}");
        return parse(raw);
    }
    void set_metadata(const JsonValue &v) {
        fill("metadata_json", Value{stringify(v)});
    }

    // --- Datetime cast: hire_date column ---
    CarbonTime hire_date() const {
        return CarbonTime::from_iso8601(string("hire_date"));
    }
    void set_hire_date(const CarbonTime &t) {
        fill("hire_date", Value{t.to_iso8601()});
    }

    // --- Encrypted attribute: SSN ---
    std::string ssn() const {
        std::string raw = string("ssn_encrypted", "");
        if (raw.empty()) return "";
        caramel::auth::Encrypter enc{"32-byte-secret-key-replace-me!!"};
        return enc.decrypt(raw);
    }
    void set_ssn(const std::string &v) {
        caramel::auth::Encrypter enc{"32-byte-secret-key-replace-me!!"};
        fill("ssn_encrypted", Value{enc.encrypt(v)});
    }
};
```

### Schema

```cpp
Schema::create(conn, "employees", [](Blueprint &t) {
    t.id();
    t.string("first_name");
    t.string("last_name");
    t.integer("age");
    t.real("salary");
    t.integer("active").default_value(1);
    t.string("metadata_json").nullable();
    t.string("hire_date").nullable();
    t.string("ssn_encrypted").nullable();
});
```

### Usage

```cpp
Employee emp;
emp.set_first_name("Jane");
emp.set_last_name("Doe");
emp.set_age(32);
emp.set_salary(85000.0);
emp.set_active(true);
emp.set_hire_date(CarbonTime::now());
emp.set_ssn("123-45-6789");

JsonObject meta;
meta["department"] = JsonValue{std::string{"Engineering"}};
emp.set_metadata(JsonValue{meta});

emp.save(conn);

// Reload and use
auto loaded = Employee::find(conn, emp.id()).value();
std::cout << loaded.full_name() << "\n";     // "Jane Doe"
std::cout << loaded.salary()    << "\n";     // 85000.0
std::cout << loaded.ssn()       << "\n";     // "123-45-6789" (decrypted)
auto meta_loaded = loaded.metadata();
```
