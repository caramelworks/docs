# Helpers

Caramel provides two sets of helper utilities:

- **`caramel::str`** — String manipulation functions in `<caramel/support/str.hpp>`
- **`caramel::Arr`** — Array and map helpers in `<caramel/support/arr.hpp>`
- **`caramel::CarbonTime`** — Date/time helpers in `<caramel/support/time.hpp>`

There is no global function injection. All helpers are accessed via their namespaced class or
namespace directly.

---

## String Helpers (`caramel::str`)

All string helpers live in the `caramel::str` namespace. They are free functions that accept and
return `std::string` or `std::string_view` values. None modify their arguments in-place; they
return new strings.

```cpp
#include <caramel/support/str.hpp>
namespace s = caramel::str;
```

### Case Conversion

```cpp
s::upper("hello world");   // "HELLO WORLD"
s::lower("Hello World");   // "hello world"
```

### Whitespace Trimming

```cpp
s::trim("  hello  ");   // "hello"
s::ltrim("  hello  ");  // "hello  "
s::rtrim("  hello  ");  // "  hello"
```

### Predicates

```cpp
s::starts_with("caramel", "cara");  // true
s::ends_with("caramel", "mel");     // true
s::contains("caramel framework", "frame");  // true
```

### Case-Style Conversion

```cpp
s::snake_case("CamelCase");         // "camel_case"
s::snake_case("camelCase");         // "camel_case"
s::camel_case("snake_case");        // "SnakeCase"       (PascalCase)
s::lower_camel_case("snake_case");  // "snakeCase"       (lowerCamelCase)
s::kebab("snake_case");             // "snake-case"
s::slug("Hello, World!");           // "hello-world"
s::slug("Hello, World!", "_");      // "hello_world"
s::title("hello world");            // "Hello World"
s::headline("user_profile_page");   // "User Profile Page"
```

### Splitting and Joining

```cpp
auto parts = s::split("a,b,c", ",");
// {"a", "b", "c"}

std::string joined = s::join({"x", "y", "z"}, "-");
// "x-y-z"
```

### Search and Replace

```cpp
s::replace_all("aababc", "ab", "X");  // "aXXc"
s::replace_first("ab", "X", "aababc");  // "aXabc"  (first only)
s::replace_last("ab", "X", "aababc");   // "aaXc"   (last only)
s::remove("ab", "aababc");              // "aac"     (all occurrences removed)
```

### Substring Extraction

```cpp
s::before("user@example.com", "@");        // "user"
s::after("user@example.com", "@");         // "example.com"
s::before_last("path/to/file.txt", "/");   // "path/to"
s::after_last("path/to/file.txt", "/");    // "file.txt"
s::between("<b>text</b>", "<b>", "</b>");  // "text"
s::substr("hello world", 6);               // "world"
s::substr("hello world", 0, 5);            // "hello"
s::substr("hello world", -5);              // "world"  (negative = from end)
```

### Padding and Wrapping

```cpp
s::pad_left("42", 5, '0');           // "00042"
s::pad_right("hi", 5, '-');          // "hi---"
s::pad_both("hi", 6, '-');           // "--hi--"
s::start("/path", "/");              // "/path"    (adds prefix only if absent)
s::finish("path/", "/");             // "path/"    (adds suffix only if absent)
s::wrap("value", "'");               // "'value'"
s::unwrap("'value'", "'");           // "value"
```

### Truncation and Word Limits

```cpp
s::limit("Hello, World!", 7);               // "Hello,..."
s::limit("Hello, World!", 7, " [more]");    // "Hello, [more]"
s::words("one two three four", 2);          // "one two..."
s::word_count("hello world foo");           // 3
s::word_wrap("a long sentence here", 10);   // wraps at word boundaries
```

### Miscellaneous

```cpp
s::repeat("ab", 3);       // "ababab"
s::reverse("hello");      // "olleh"
s::squish("  a   b  c  ");// "a b c"  (collapses interior whitespace, trims)
s::swap_case("Hello");    // "hELLO"
s::count("aababc", "ab"); // 2  (non-overlapping occurrences)

// Mask sensitive data
s::mask("4111111111111111", '*', 0, 12);  // "************1111"
```

### UUID Generation

```cpp
std::string id = s::uuid4();
// e.g. "550e8400-e29b-41d4-a716-446655440000"

bool valid = s::is_uuid("550e8400-e29b-41d4-a716-446655440000"); // true
```

---

## Array Helpers (`caramel::Arr`)

The `Arr` class provides static methods for working with `std::vector<T>` and
`std::unordered_map<std::string, std::string>` (aliased as `Arr::StrMap` and `Arr::StrVec`).

```cpp
#include <caramel/support/arr.hpp>
using caramel::Arr;
using StrMap = Arr::StrMap;
using StrVec = Arr::StrVec;
```

### Get, Set, Has, Forget

```cpp
StrMap config;
Arr::set(config, "app.name", "My App");
Arr::set(config, "app.debug", "true");

bool exists = Arr::has(config, "app.name");     // true
std::string name = Arr::get(config, "app.name");  // "My App"
std::string missing = Arr::get(config, "x", "default"); // "default"

Arr::forget(config, "app.debug");
// Arr::has(config, "app.debug") == false
```

### Subset Operations

```cpp
StrMap user{{"id","1"},{"name","Alice"},{"password","secret"},{"email","a@b.com"}};

// Keep only the specified keys
StrMap safe = Arr::only(user, {"id", "name", "email"});
// safe has 3 keys; "password" is excluded

// Remove specified keys
StrMap hidden = Arr::except(user, {"password"});
// hidden has all keys except "password"
```

### Sequence Helpers

```cpp
std::vector<int> numbers{1, 2, 3, 4, 5};

// First element (no predicate)
auto first = Arr::first(numbers);
// first == std::optional{1}

// First element matching a predicate
auto first_even = Arr::first(numbers, [](int n){ return n % 2 == 0; });
// first_even == std::optional{2}

// Last element matching a predicate
auto last_odd = Arr::last(numbers, [](int n){ return n % 2 != 0; });
// last_odd == std::optional{5}

// Wrap a single value in a vector
auto wrapped = Arr::wrap(std::string{"hello"});
// wrapped == std::vector<std::string>{"hello"}
```

### Flatten and Chunk

```cpp
// Flatten one level of nesting
std::vector<std::vector<int>> nested{{1,2},{3},{4,5}};
auto flat = Arr::flatten(nested);
// flat == {1, 2, 3, 4, 5}

// Split into chunks of size n
std::vector<int> items{1,2,3,4,5,6,7};
auto chunks = Arr::chunk(items, 3);
// chunks == {{1,2,3}, {4,5,6}, {7}}
```

### Pluck, Where, and Sort

These operate on a `std::vector<StrMap>` (a table of rows).

```cpp
std::vector<StrMap> users{
    {{"id","1"},{"name","Alice"},{"role","admin"}},
    {{"id","2"},{"name","Bob"},  {"role","user"}},
    {{"id","3"},{"name","Carol"},{"role","admin"}},
};

// Extract one column
StrVec names = Arr::pluck(users, "name");
// names == {"Alice", "Bob", "Carol"}

// Filter rows where role == "admin"
auto admins = Arr::where(users, "role", "admin");
// admins has 2 rows (Alice and Carol)

// Sort by a key function
auto sorted = Arr::sort_by(users, [](const StrMap &row) {
    return row.at("name");
});
// sorted: Alice, Bob, Carol (alphabetical)
```

### Unique, Shuffle, Cross-Join

```cpp
// Deduplicate preserving insertion order
std::vector<std::string> tags{"cpp", "web", "cpp", "framework"};
auto unique_tags = Arr::unique(tags);
// {"cpp", "web", "framework"}

// Shuffle randomly
auto shuffled = Arr::shuffle(tags);

// All combinations (cross-product)
std::vector<std::vector<std::string>> groups{{"S","M","L"}, {"red","blue"}};
auto combos = Arr::cross_join(groups);
// {{"S","red"},{"S","blue"},{"M","red"},{"M","blue"},{"L","red"},{"L","blue"}}
```

### Dot-notation Map

```cpp
// Dot-flatten a nested flat map (append prefix to all keys)
StrMap flat{{"name","Alice"},{"email","a@b.com"}};
auto prefixed = Arr::dot(flat, "user");
// {"user.name":"Alice", "user.email":"a@b.com"}

// Build from key-value pairs
auto m = Arr::from_pairs({{"x","1"},{"y","2"}});
```

---

## Date and Time Helpers (`caramel::CarbonTime`)

`CarbonTime` is an immutable value type wrapping a UTC epoch timestamp. It mirrors the Carbon
library used in PHP/Laravel.

```cpp
#include <caramel/support/time.hpp>
using caramel::CarbonTime;
using caramel::TestClock;
```

### Construction

```cpp
auto now     = CarbonTime::now();
auto from_ts = CarbonTime::from_timestamp(1700000000);
auto created = CarbonTime::create(2026, 12, 2, 10, 30, 0); // UTC
auto parsed  = CarbonTime::parse("2026-12-02T10:30:00");
auto parsed2 = CarbonTime::parse("2026-12-02 10:30:00");
auto parsed3 = CarbonTime::parse("2026-12-02");
```

### Accessors and Formatting

```cpp
CarbonTime ct = CarbonTime::create(2026, 6, 15, 14, 30, 59);

ct.year();    // 2026
ct.month();   // 6
ct.day();     // 15
ct.hour();    // 14
ct.minute();  // 30
ct.second();  // 59
ct.timestamp(); // Unix epoch int64_t

ct.to_iso8601();     // "2026-06-15T14:30:59Z"
ct.to_date_string(); // "2026-06-15"
ct.to_time_string(); // "14:30:59"
ct.format("%d/%m/%Y"); // "15/06/2026"
```

### Arithmetic

All arithmetic methods return a new `CarbonTime`; the original is unmodified.

```cpp
auto ct = CarbonTime::now();

ct.add_seconds(30);
ct.add_minutes(5);
ct.add_hours(2);
ct.add_days(7);
ct.add_weeks(2);
ct.add_months(1);
ct.add_years(1);

ct.sub_days(3);
ct.sub_months(6);
```

### Comparisons and Predicates

```cpp
auto a = CarbonTime::create(2026, 1, 1);
auto b = CarbonTime::create(2026, 6, 1);

a.is_before(b);  // true
b.is_after(a);   // true
a.is_equal(a);   // true

a < b;   // true
a <= b;  // true
a == a;  // true

a.is_past();    // true (if current date > 2026-01-01)
b.is_future();  // depends on current date
a.is_today();   // true only if today is 2026-01-01
```

### Differences

```cpp
auto start = CarbonTime::create(2026, 1, 1);
auto end   = CarbonTime::create(2026, 1, 8);

end.diff_in_seconds(start); // 604800
end.diff_in_minutes(start); // 10080
end.diff_in_hours(start);   // 168
end.diff_in_days(start);    // 7
```

### Start and End of Day

```cpp
auto ct = CarbonTime::create(2026, 6, 15, 14, 30, 0);
ct.start_of_day(); // 2026-06-15 00:00:00 UTC
ct.end_of_day();   // 2026-06-15 23:59:59 UTC
```

### Testing: Freezing the Clock

`TestClock` freezes `CarbonTime::now()` to a fixed value for deterministic testing.

```cpp
// Freeze at a specific instant
caramel::TestClock::freeze(CarbonTime::create(2026, 1, 1, 12, 0, 0));

CarbonTime::now().to_date_string(); // "2026-01-01" always

// Advance the frozen clock
caramel::TestClock::advance(3600); // forward 1 hour

CarbonTime::now().hour(); // 13

// Restore real clock
caramel::TestClock::reset();
```

---

## abort(), abort_if(), abort_unless()

These functions raise an `HttpException` with the given status code, which Caramel's dispatcher
catches and converts to an HTTP error response.

```cpp
#include <caramel/http.hpp>

// Always abort with 404
abort(404);

// Abort with a custom message
abort(422, "Validation failed");

// Abort if condition is true
abort_if(user.is_banned, 403, "Account suspended");

// Abort unless condition is true
abort_unless(user.is_admin, 403, "Forbidden");
```

---

## UUID Generation

```cpp
#include <caramel/support/str.hpp>

std::string id = caramel::str::uuid4();
// e.g. "f47ac10b-58cc-4372-a567-0e02b2c3d479"

bool valid = caramel::str::is_uuid(id); // true
```

---

## Number Helpers (`caramel::Number`)

The `Number` class (in `<caramel/support/number.hpp>`) provides formatting utilities:

```cpp
#include <caramel/support/number.hpp>

caramel::Number::format(1234567.89);         // "1,234,567.89"
caramel::Number::format(1234567.89, 0);      // "1,234,568"
caramel::Number::currency(49.99, "USD");     // "$49.99"
caramel::Number::percentage(0.4567, 1);      // "45.7%"
caramel::Number::file_size(1536);            // "1.5 KB"
caramel::Number::abbreviate(1500000);        // "1.5M"
caramel::Number::ordinal(21);                // "21st"
caramel::Number::spell(5);                   // "five"
caramel::Number::clamp(150, 0, 100);         // 100
```
