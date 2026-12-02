# Strings

Caramel provides a rich set of string utilities in the `caramel::str` namespace (header `caramel/support/str.hpp`). All functions are free functions that accept `std::string` or `std::string_view` and return `std::string` — no mutation in place.

## Including

```cpp
#include <caramel/support/str.hpp>
namespace s = caramel::str;
```

## Case Conversion

```cpp
s::lower("Hello World");        // "hello world"
s::upper("Hello World");        // "HELLO WORLD"
s::title("hello world");        // "Hello World"
s::swap_case("Hello World");    // "hELLO wORLD"
```

## Trimming Whitespace

```cpp
s::trim("  hello  ");           // "hello"
s::ltrim("  hello");            // "hello"
s::rtrim("hello  ");            // "hello"
s::squish("  hello   world  "); // "hello world"  (collapses internal spaces)
```

## Searching and Testing

```cpp
s::contains("hello world", "world");    // true
s::contains("hello", "xyz");            // false

s::starts_with("hello", "he");          // true
s::starts_with("hello", "lo");          // false
s::starts_with("hello", "");            // true (empty prefix always matches)

s::ends_with("hello", "lo");            // true
s::ends_with("hello", "he");            // false

s::count("aababc", "ab");               // 2 (non-overlapping occurrences)
s::word_count("the quick brown fox");   // 4
```

## Replacement

```cpp
// Replace all occurrences
s::replace_all("aababc", "ab", "X");    // "aXXc"
s::replace_all("hello", "", "X");       // "hello"  (empty needle: no-op)

// Replace first occurrence only
s::replace_first("ab", "X", "aababc"); // "aXabc"

// Replace last occurrence only
s::replace_last("ab", "X", "aababc");  // "aaXc"

// Remove all occurrences of a substring
s::remove("ab", "aababc");             // "ac"
```

## Splitting and Joining

```cpp
auto parts = s::split("a,b,c", ",");   // {"a", "b", "c"}
auto empty  = s::split("", ",");        // {""} (one empty token)
auto nodelim = s::split("abc", ",");   // {"abc"}

// Empty tokens are preserved
auto gaps = s::split("a,,b", ",");     // {"a", "", "b"}

// Join with separator
s::join({"a", "b", "c"}, "-");         // "a-b-c"
s::join({"single"}, "/");              // "single"
s::join({}, "|");                      // ""
```

## Slug, Camel, Snake, Studly, Kebab

```cpp
// URL-friendly slug: replaces non-alphanumeric with separator
s::slug("Hello World!");               // "hello-world"
s::slug("My Great Post", "_");         // "my_great_post"
s::slug("  spaced out  ");            // "spaced-out"

// snake_case: inserts underscore before uppercase letters
s::snake_case("CamelCase");            // "camel_case"
s::snake_case("camelCaseString");      // "camel_case_string"
s::snake_case("HTTPSRequest");         // "https_request" (not guaranteed for all-caps)

// CamelCase (PascalCase / StudlyCase): capitalize each word separated by underscore
s::camel_case("snake_case_string");    // "SnakeCaseString"
s::camel_case("hello_world");          // "HelloWorld"

// lowerCamelCase: like camel_case but first letter is lowercase
s::lower_camel_case("snake_case");     // "snakeCase"
s::lower_camel_case("hello_world");    // "helloWorld"

// kebab-case: replace underscores with hyphens
s::kebab("snake_case_string");         // "snake-case-string"

// Headline: human-readable title from snake or camel
s::headline("snake_case_string");      // "Snake Case String"
s::headline("camelCaseValue");         // "Camel Case Value"
```

## Limiting and Truncating

```cpp
// Limit to N characters; append "..." if truncated
s::limit("Hello, World!", 5);           // "Hello..."
s::limit("Hello, World!", 5, " [more]"); // "Hello [more]"
s::limit("Hi", 10);                     // "Hi"  (not truncated)

// Limit to N words; append "..." if truncated
s::words("one two three four five", 3);         // "one two three..."
s::words("one two three", 10);                  // "one two three"
s::words("one two three four", 3, " (read more)"); // "one two three (read more)"

// Substring (supports negative index from end)
s::substr("hello world", 6);           // "world"
s::substr("hello world", 6, 3);        // "wor"
s::substr("hello world", -5);          // "world"
s::substr("hello world", -5, 3);       // "wor"
```

## Padding

```cpp
s::pad_left("42", 5);           // "   42"
s::pad_left("42", 5, '0');      // "00042"
s::pad_right("hi", 5);          // "hi   "
s::pad_right("hi", 5, '-');     // "hi---"
s::pad_both("hi", 6);           // "  hi  "  (extra on left if odd)
s::pad_both("hi", 6, '*');      // "**hi**"
```

## Before / After / Between

```cpp
s::before("user@example.com", "@");        // "user"
s::after("user@example.com", "@");         // "example.com"
s::before_last("/path/to/file.txt", "/");  // "/path/to"
s::after_last("/path/to/file.txt", "/");   // "file.txt"

s::between("<p>Hello</p>", "<p>", "</p>"); // "Hello"
s::between("no-tags", "<p>", "</p>");      // ""
```

## Ensuring Prefix / Suffix

```cpp
// Prepend prefix only if not already present
s::start("world", "hello ");             // "hello world"
s::start("hello world", "hello ");       // "hello world"  (unchanged)

// Append suffix only if not already present
s::finish("/path/to/dir", "/");          // "/path/to/dir/"
s::finish("/path/to/dir/", "/");         // "/path/to/dir/"  (unchanged)
```

## Wrapping and Unwrapping

```cpp
s::wrap("hello", "\"");                  // "\"hello\""
s::wrap("hello", "[", "]");             // "[hello]"

s::unwrap("\"hello\"", "\"");           // "hello"
s::unwrap("[hello]", "[", "]");         // "hello"
```

## Repeating and Reversing

```cpp
s::repeat("ab", 3);                     // "ababab"
s::repeat("*", 0);                      // ""

s::reverse("hello");                    // "olleh"
s::reverse("");                         // ""
```

## Masking

Mask part of a string with a fill character (useful for displaying credit card numbers or tokens):

```cpp
// Mask from index 4 to end (default mask char '*')
s::mask("1234567890", '*', 4);          // "1234******"

// Mask 4 characters starting at index 0
s::mask("1234567890", '*', 0, 4);       // "****567890"

// Negative index: count from end
s::mask("1234567890", 'X', -4);        // "123456XXXX"
```

## UUID Generation and Validation

```cpp
// Generate a random UUID v4
std::string id = s::uuid4();            // e.g. "550e8400-e29b-41d4-a716-446655440000"

// Validate UUID format
s::is_uuid("550e8400-e29b-41d4-a716-446655440000");  // true
s::is_uuid("not-a-uuid");                             // false
s::is_uuid("550e8400-e29b-41d4-a716-44665544000");   // false (wrong length)
```

## Word Wrapping

```cpp
std::string long_text = "This is a very long line of text that needs to be wrapped.";
s::word_wrap(long_text, 20);
// "This is a very long\nline of text that\nneeds to be wrapped."

s::word_wrap(long_text, 20, "\r\n");    // Windows line endings
```

## Practical Examples

```cpp
namespace s = caramel::str;

// Generate a URL slug from a blog post title
std::string slug = s::slug("My Great Post: 2024 Edition!");  // "my-great-post-2024-edition"

// Convert a database column name to a human-readable label
std::string label = s::headline("created_at");  // "Created At"
std::string label2 = s::headline("userId");     // "User Id"

// Validate and display a UUID
std::string token = s::uuid4();
if (s::is_uuid(token)) {
    std::cout << "Token: " << s::upper(token) << "\n";
}

// Truncate a preview
std::string preview = s::words(article_body, 50);

// Format a URL-safe identifier
std::string key = s::lower(s::replace_all(username, " ", "_"));

// Mask a card number for display
std::string display = s::mask(card_number, '*', 0, 12);  // "************3456"

// Split CSV and trim each field
auto fields = s::split(csv_line, ",");
for (auto &field : fields) field = s::trim(field);

// Build a greeting from a full name
std::string name  = "alice smith";
std::string title = s::title(name);            // "Alice Smith"
std::string camel = s::camel_case(
    s::replace_all(name, " ", "_"));           // "AliceSmith"
```
