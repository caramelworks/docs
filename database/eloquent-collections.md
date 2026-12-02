# Eloquent Collections

When a Caramel query returns multiple records, the result is a `std::vector<M>`. For general-purpose in-memory data processing, Caramel provides two collection types:

- **`Collection<T>`** — an eager, in-memory collection backed by `std::vector<T>` with a rich functional API.
- **`LazyCollection<T>`** — a generator-based lazy sequence; elements are computed on demand, making it suitable for large or infinite data sources.

Both types live in `caramel/support/`.

---

## Collection\<T\>

`Collection<T>` wraps a `std::vector<T>` and provides chainable functional methods.

### Creating a Collection from Model Results

The result of `Model::all()` or `ModelBuilder::get()` is a `std::vector<M>`. Wrap it in a `Collection<M>` to use the collection API:

```cpp
#include <caramel/support/collection.hpp>
using namespace caramel;

std::vector<User> users_vec = User::all(conn);
Collection<User> users{users_vec};
```

Or use the initializer-list constructor for literal data:

```cpp
Collection<int> numbers{{1, 2, 3, 4, 5}};
```

---

## Iterating: `each()`

`each()` calls a callback for every element. It does not transform the collection.

```cpp
users.each([](const User &u) {
    std::cout << u.name() << "\n";
});
```

---

## Filtering: `filter()`

Returns a new `Collection<T>` containing only elements that satisfy the predicate:

```cpp
auto admins = users.filter([](const User &u) {
    return u.boolean("is_admin");
});
```

### Negated Filter: `reject()`

```cpp
auto non_admins = users.reject([](const User &u) {
    return u.boolean("is_admin");
});
```

---

## Transformation: `map()`

Transforms each element to a new type `U`, returning `Collection<U>`:

```cpp
// Extract names
Collection<std::string> names = users.map<std::string>([](const User &u) {
    return u.name();
});
```

> **C++ Note:** Because C++ cannot deduce template type arguments from lambda return types in all cases, you must specify the output type explicitly as a template parameter: `map<U>(fn)`.

---

## Extracting a Single Field: `pluck()`

`pluck()` extracts a named attribute from each model and returns a `Collection<Value>`:

```cpp
Collection<Value> ids = users.pluck("id");
```

Alternatively, extract a typed field using `map()`:

```cpp
Collection<std::string> emails = users.map<std::string>([](const User &u) {
    return u.string("email");
});
```

---

## Reduction: `reduce()`

Folds the collection into a single value:

```cpp
int64_t total_age = users.reduce<int64_t>(0, [](int64_t acc, const User &u) {
    return acc + u.integer("age");
});
```

---

## Checking Elements

### `every()` / `all_match()`

Returns `true` if **all** elements satisfy the predicate:

```cpp
bool all_verified = users.every([](const User &u) {
    return u.boolean("email_verified");
});
```

### `some()` / `any()`

Returns `true` if **at least one** element satisfies the predicate:

```cpp
bool has_admin = users.some([](const User &u) {
    return u.boolean("is_admin");
});
```

### `contains()`

Checks for value equality:

```cpp
Collection<int> numbers{{1, 2, 3}};
bool has_two = numbers.contains(2);  // true
```

---

## Accessing Elements

### `first()` and `last()`

```cpp
std::optional<User> first_user = users.first();
std::optional<User> last_user  = users.last();

if (first_user) {
    std::cout << first_user->name() << "\n";
}
```

### `first()` with Predicate

```cpp
auto alice = users.first([](const User &u) {
    return u.name() == "Alice";
});
```

### `find()` by Primary Key Value

Use `filter()` to locate a model by ID:

```cpp
int64_t target_id = 5;
auto found = users.filter([target_id](const User &u) {
    return u.id() == target_id;
}).first();
```

---

## Count, Size, Empty

```cpp
int64_t total = users.count();  // number of elements
bool is_empty = users.is_empty();
```

---

## Sorting: `sort_by()`

Returns a new sorted `Collection<T>` without modifying the original:

```cpp
auto sorted = users.sort_by([](const User &a, const User &b) {
    return a.name() < b.name();
});
```

---

## Grouping: `group_by()`

Groups elements by a key extracted from each element. Returns `std::unordered_map<Key, std::vector<T>>`:

```cpp
auto by_role = users.group_by<std::string>([](const User &u) {
    return u.string("role");
});

for (const auto &[role, group] : by_role) {
    std::cout << role << ": " << group.size() << " users\n";
}
```

---

## Taking and Skipping

```cpp
Collection<User> first_five  = users.take(5);
Collection<User> after_three = users.skip(3);
```

---

## Chunking

Splits the collection into chunks of a fixed size, returning `Collection<Collection<T>>`:

```cpp
auto pages = users.chunk(10);  // 10 users per page

pages.each([](const Collection<User> &page) {
    page.each([](const User &u) {
        std::cout << u.name() << "\n";
    });
});
```

---

## Unique Values: `unique()`

Removes duplicate elements (uses equality comparison):

```cpp
Collection<int> nums{{1, 2, 2, 3, 1}};
auto unique_nums = nums.unique();  // {1, 2, 3}
```

---

## Flat Map: `flat_map()`

Maps each element to a `std::vector<U>` and flattens the result into a single `Collection<U>`:

```cpp
// Expand each user into their email addresses (hypothetical)
auto emails = users.flat_map<std::string>([](const User &u) -> std::vector<std::string> {
    return {u.string("email"), u.string("backup_email")};
});
```

---

## Converting to JSON / Array

Since model collections are `std::vector<M>`, serialization is done by iterating:

```cpp
// Build a JSON array of users
std::string json = "[";
bool first = true;
for (const auto &u : users_vec) {
    if (!first) json += ",";
    json += u.to_json();
    first = false;
}
json += "]";
```

Or use a `Collection` to build the array:

```cpp
auto json_parts = Collection<User>{users_vec}.map<std::string>([](const User &u) {
    return u.to_json();
});

std::string json = "[";
bool first = true;
json_parts.each([&](const std::string &s) {
    if (!first) json += ",";
    json += s;
    first = false;
});
json += "]";
```

### Extracting an Array of Attributes

```cpp
// Get a vector of all user IDs
auto ids = Collection<User>{users_vec}
    .map<int64_t>([](const User &u) { return u.id(); })
    .to_vector();
```

---

## Converting to Vector: `to_vector()`

Convert back to a `std::vector<T>` when needed:

```cpp
std::vector<User> vec = collection.to_vector();
```

---

## Lazy Collections with `LazyCollection<T>`

`LazyCollection<T>` is a generator-based collection that produces elements on demand. It is useful when:
- Working with large datasets that do not fit in memory.
- Implementing cursor-based pagination.
- Building infinite or dynamically-generated sequences.

```cpp
#include <caramel/support/lazy_collection.hpp>
using namespace caramel;
using LC = LazyCollection<User>;
```

### Creating a Lazy Collection from a Vector

```cpp
std::vector<User> users_vec = User::all(conn);
auto lazy = LazyCollection<User>::from(users_vec);
```

### Creating from a Generator (Cursor Pattern)

Simulate cursor-based iteration over a large table using a generator lambda:

```cpp
int64_t offset = 0;
const int64_t page_size = 100;

auto cursor = LazyCollection<User>::from_generator(
    [&conn, &offset, page_size]() mutable -> std::optional<User> {
        static std::vector<User> page;
        static size_t page_idx = 0;

        if (page_idx >= page.size()) {
            page = User::query(conn)
                .order_by("id")
                .limit(page_size)
                .offset(offset)
                .get();
            offset += page_size;
            page_idx = 0;
        }
        if (page.empty()) return std::nullopt;
        return page[page_idx++];
    }
);
```

> **C++ Note:** `from_generator` takes a callable `() -> std::optional<T>`. When the callable returns `std::nullopt`, the sequence ends. This maps directly to database cursor semantics.

### Filtering a Lazy Collection

```cpp
auto active_users = cursor
    .filter([](const User &u) { return u.boolean("active"); });
```

### Mapping a Lazy Collection

```cpp
auto names = LazyCollection<User>::from(users_vec)
    .map<std::string>([](const User &u) { return u.name(); });
```

### Taking the First N Elements

```cpp
auto first_ten = LazyCollection<User>::from(users_vec)
    .take(10)
    .all();
```

### `take_while()` and `skip_while()`

```cpp
auto until_inactive = LazyCollection<User>::from(users_vec)
    .take_while([](const User &u) { return u.boolean("active"); })
    .all();

auto after_header = LazyCollection<User>::from(users_vec)
    .skip_while([](const User &u) { return u.integer("id") < 100; })
    .all();
```

### Chaining Lazy Operations

Operations are composed without materialising intermediate results:

```cpp
auto result = LazyCollection<User>::from(users_vec)
    .filter([](const User &u) { return u.integer("age") >= 18; })
    .map<std::string>([](const User &u) { return u.name(); })
    .take(5)
    .all();
```

### `first()` and `last()`

```cpp
auto first = LazyCollection<User>::from(users_vec).first();
auto last  = LazyCollection<User>::from(users_vec).last();

auto young_first = LazyCollection<User>::from(users_vec)
    .first([](const User &u) { return u.integer("age") < 25; });
```

### `count()`

Consumes the lazy collection and counts elements:

```cpp
int64_t total = LazyCollection<User>::from(users_vec).count();
```

### `reduce()`

```cpp
int64_t total_age = LazyCollection<User>::from(users_vec)
    .reduce<int64_t>(0, [](int64_t acc, const User &u) {
        return acc + u.integer("age");
    });
```

### `any()` and `all_match()`

```cpp
bool has_admin = LazyCollection<User>::from(users_vec)
    .any([](const User &u) { return u.boolean("is_admin"); });

bool all_active = LazyCollection<User>::from(users_vec)
    .all_match([](const User &u) { return u.boolean("active"); });
```

### `contains()`

```cpp
LazyCollection<int> nums = LazyCollection<int>::from({1, 2, 3, 4, 5});
bool found = nums.contains(3);  // true
```

### `unique()`

Removes duplicates lazily (uses internal `std::unordered_set` during materialisation):

```cpp
auto unique_names = LazyCollection<std::string>::from({"a", "b", "a", "c"})
    .unique()
    .all();  // {"a", "b", "c"}
```

### `chunk()`

Splits the lazy collection into chunks of a given size:

```cpp
auto chunks = LazyCollection<User>::from(users_vec)
    .chunk(50)
    .all();  // vector of LazyCollection<User>, each with up to 50 elements

for (const auto &chunk : chunks) {
    auto page = chunk.all();
    // process page of up to 50 users
}
```

### `flat_map()`

```cpp
auto all_emails = LazyCollection<User>::from(users_vec)
    .flat_map<std::string>([](const User &u) -> std::vector<std::string> {
        return {u.string("email")};
    })
    .all();
```

### Collecting to an Eager Collection

Convert a lazy collection into a `Collection<T>`:

```cpp
Collection<User> col = LazyCollection<User>::from(users_vec).collect();
```

### Building an Integer Range

```cpp
// [1, 2, 3, 4, 5]
auto range = LazyCollection<int>::range(1, 6).all();

// [0, 2, 4, 6, 8] with step
auto evens = LazyCollection<int>::range(0, 10, 2).all();

// [1, 2, 3, 4, 5] inclusive
auto inclusive = LazyCollection<int>::range_inclusive(1, 5).all();
```

---

## fresh() and load() on Collections

Caramel does not have a built-in `fresh()` or `load()` method on collections directly. Use standard iteration to reload models:

```cpp
// Reload all models from the database (fresh copy of each)
std::vector<User> refreshed;
for (const auto &u : users_vec) {
    auto f = u.fresh(conn);
    if (f) refreshed.push_back(*f);
}
```

To lazy-load a relationship into every model in a collection (batch eager loading), use the eager load helpers:

```cpp
// Equivalent of "load" for relationships
auto posts = Post::all(conn);
auto comment_map = rel::eager_load_has_many<Comment>(conn, posts, "post_id");
// comment_map[post.id()] gives all comments for that post
```

---

## Summary of Collection Methods

| Method                     | Eager `Collection<T>`  | Lazy `LazyCollection<T>` | Description                               |
|----------------------------|------------------------|--------------------------|-------------------------------------------|
| `each(fn)`                 | Yes                    | No (use `all()` + loop)  | Iterate without transform                 |
| `filter(fn)`               | Yes                    | Yes                      | Keep elements matching predicate          |
| `reject(fn)`               | Yes                    | No                       | Exclude elements matching predicate       |
| `map<U>(fn)`               | Yes                    | Yes                      | Transform each element to type U          |
| `flat_map<U>(fn)`          | Yes                    | Yes                      | Map to vector<U> and flatten              |
| `reduce<U>(init, fn)`      | Yes                    | Yes                      | Fold to single value                      |
| `every(fn)` / `all_match`  | Yes                    | Yes                      | True if all elements match                |
| `some(fn)` / `any(fn)`     | Yes                    | Yes                      | True if any element matches               |
| `contains(val)`            | Yes                    | Yes                      | True if element equals val                |
| `first([fn])`              | Yes                    | Yes                      | First element, optionally matching        |
| `last()`                   | Yes                    | Yes                      | Last element                              |
| `count()`                  | Yes                    | Yes (consumes)           | Number of elements                        |
| `take(n)`                  | Yes                    | Yes                      | First n elements                          |
| `skip(n)`                  | Yes                    | Yes                      | Skip first n elements                     |
| `take_while(fn)`           | No                     | Yes                      | Take while predicate holds                |
| `skip_while(fn)`           | No                     | Yes                      | Skip while predicate holds                |
| `chunk(n)`                 | Yes                    | Yes                      | Split into groups of n                    |
| `unique()`                 | Yes                    | Yes                      | Remove duplicates                         |
| `sort_by(cmp)`             | Yes                    | No                       | Sort by comparator                        |
| `group_by<K>(fn)`          | Yes                    | No                       | Group into map by key                     |
| `pluck(attr)`              | Yes                    | No                       | Extract attribute values                  |
| `to_vector()`              | Yes                    | No (`all()` instead)     | Convert to std::vector<T>                 |
| `all()`                    | No                     | Yes                      | Materialise lazy sequence to vector       |
| `collect()`                | No                     | Yes                      | Materialise to eager Collection<T>        |
| `is_empty()`               | Yes                    | Yes                      | True if no elements                       |
| `range(from, to, step)`    | No                     | Yes (static factory)     | Integer range generator                   |
| `from_generator(fn)`       | No                     | Yes (static factory)     | Lazy sequence from callable               |
