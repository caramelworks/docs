# Collections

Caramel provides two collection types that wrap sequences of values with a fluent, chainable API:

- `caramel::Collection<T>` — an eager collection backed by `std::vector<T>`
- `caramel::LazyCollection<T>` — a lazy, generator-based collection that evaluates elements on demand

Both are header-only and located in `include/caramel/support/`.

```cpp
#include <caramel/support/collection.hpp>       // Collection<T>, collect()
#include <caramel/support/lazy_collection.hpp>  // LazyCollection<T>, Lazy<T>
```

---

## Creating Collections

### From an Initializer List

```cpp
using caramel::collect;

auto nums = collect({1, 2, 3, 4, 5});
// Collection<int>

auto words = collect({"hello", "world", "caramel"});
// Collection<const char *> — use std::string for string operations
```

### From a Vector

```cpp
std::vector<int> raw = {10, 20, 30};
auto c = caramel::collect(std::move(raw));
```

### From Any Iterable Range

```cpp
std::set<int> s = {5, 3, 1, 4, 2};
auto c = caramel::Collection<int>::from(s);
// Elements in set iteration order
```

### Factory: `times`

Generate a fixed number of elements by index:

```cpp
// Collection of squares: {0, 1, 4, 9, 16}
auto squares = caramel::Collection<int>::times(5, [](std::size_t i) {
    return static_cast<int>(i * i);
});
```

---

## Transformation

### `map`

Transform each element; return type is deduced from the lambda:

```cpp
auto doubled = collect({1, 2, 3}).map([](const int &n) { return n * 2; });
// Collection<int>{2, 4, 6}

auto lengths = collect<std::string>({"hello", "hi", "hey"})
    .map([](const std::string &s) { return s.size(); });
// Collection<std::size_t>{5, 2, 3}
```

### `filter`

Keep elements for which the predicate returns `true`:

```cpp
auto evens = collect({1, 2, 3, 4, 5}).filter([](int n) { return n % 2 == 0; });
// Collection<int>{2, 4}
```

### `reject`

The inverse of `filter` — keep elements for which the predicate returns `false`:

```cpp
auto odds = collect({1, 2, 3, 4}).reject([](int n) { return n % 2 == 0; });
// Collection<int>{1, 3}
```

### `flatMap`

Apply a function that returns a `Collection` for each element and concatenate the results:

```cpp
auto words = collect<std::string>({"hello world", "foo bar"})
    .flat_map([](const std::string &s) {
        // Split on space
        caramel::Collection<std::string> parts;
        std::istringstream ss(s);
        std::string w;
        while (ss >> w) parts.push(w);
        return parts;
    });
// Collection<std::string>{"hello", "world", "foo", "bar"}
```

### `each`

Apply a callback to every element for side-effects; returns `*this` for chaining:

```cpp
collect({1, 2, 3}).each([](const int &n) {
    std::cout << n << '\n';
});
```

### `pluck`

Equivalent to `map` — extract a field from each element:

```cpp
struct User { int id; std::string name; };

auto users = caramel::Collection<User>::from(db_users);
auto ids   = users.pluck([](const User &u) { return u.id; });
// Collection<int>
```

### `unique`

Remove duplicate elements, preserving first-occurrence order:

```cpp
auto u = collect({3, 1, 4, 1, 5, 9, 2, 6, 5}).unique();
// Collection<int>{3, 1, 4, 5, 9, 2, 6}
```

### `chunk`

Split into sub-collections of a fixed size:

```cpp
auto chunks = collect({1, 2, 3, 4, 5}).chunk(2);
// Collection<Collection<int>>{{1,2}, {3,4}, {5}}
```

---

## Aggregation

### `count`

```cpp
auto c = collect({10, 20, 30});
std::size_t n = c.count();  // 3
```

### `sum`

Requires `T` to support `operator+`. Returns `T{}` for an empty collection.

```cpp
int total = collect({1, 2, 3, 4}).sum();  // 10
```

### `avg`

Requires a numeric `T`. Throws `std::runtime_error` on an empty collection.

```cpp
double mean = collect({2, 4, 6}).avg();  // 4.0
```

### `max` and `min`

Require `operator<`. Throw on empty collections.

```cpp
int biggest  = collect({3, 1, 4, 1, 5}).max();  // 5
int smallest = collect({3, 1, 4, 1, 5}).min();  // 1
```

### `reduce`

Fold the collection to a single value:

```cpp
int product = collect({1, 2, 3, 4}).reduce(1, [](int acc, const int &n) {
    return acc * n;
});
// 24
```

---

## Searching and Checking

### `contains`

```cpp
bool has = collect({1, 2, 3}).contains(2);  // true
```

### `first`

Returns the first element (throws `std::out_of_range` on empty):

```cpp
int f = collect({10, 20, 30}).first();  // 10
```

Returns the first element matching a predicate as `std::optional<T>`:

```cpp
auto even = collect({1, 3, 4, 7}).first([](int n) { return n % 2 == 0; });
// std::optional<int>{4}
```

### `last`

```cpp
int l = collect({10, 20, 30}).last();   // 30

auto big = collect({1, 2, 10, 3}).last([](int n) { return n > 5; });
// std::optional<int>{10}
```

### `sole`

Returns the single element; throws if there is not exactly one:

```cpp
int only = collect({42}).sole();  // 42

// With predicate
int match = collect({1, 2, 3}).sole([](int n) { return n == 2; });  // 2
```

### `all`, `any`, `none`

```cpp
bool all_pos = collect({1, 2, 3}).all([](int n) { return n > 0; });  // true
bool has_neg = collect({1, -2, 3}).any([](int n) { return n < 0; });  // true
bool no_neg  = collect({1, 2, 3}).none([](int n) { return n < 0; });  // true
```

---

## Reordering

### `sort`

Ascending sort using `operator<`:

```cpp
auto s = collect({3, 1, 4, 1, 5}).sort();
// Collection<int>{1, 1, 3, 4, 5}
```

Custom comparator:

```cpp
auto desc = collect({3, 1, 4, 1, 5}).sort([](int a, int b) { return a > b; });
// Collection<int>{5, 4, 3, 1, 1}
```

### `reverse`

```cpp
auto r = collect({1, 2, 3}).reverse();
// Collection<int>{3, 2, 1}
```

### `take` and `skip`

```cpp
auto first3 = collect({1, 2, 3, 4, 5}).take(3);  // {1, 2, 3}
auto rest2  = collect({1, 2, 3, 4, 5}).skip(2);  // {3, 4, 5}
```

---

## Grouping and Indexing

### `group_by`

Returns `std::unordered_map<K, Collection<T>>`:

```cpp
struct Order { std::string status; double amount; };

auto by_status = caramel::Collection<Order>::from(orders)
    .group_by([](const Order &o) { return o.status; });

// by_status["pending"] → Collection<Order>
// by_status["shipped"] → Collection<Order>
```

### `key_by`

Returns `std::unordered_map<K, T>` indexed by a key function; last value wins on duplicates:

```cpp
auto by_id = users.key_by([](const User &u) { return u.id; });
// by_id[42] → User
```

### `count_by`

Returns `std::unordered_map<K, std::size_t>`:

```cpp
auto freq = collect<std::string>({"a", "b", "a", "c", "b", "a"})
    .count_by([](const std::string &s) { return s; });
// freq["a"] == 3, freq["b"] == 2, freq["c"] == 1
```

---

## Set Operations

### `diff`

Elements in this collection not present in the other:

```cpp
auto d = collect({1, 2, 3, 4}).diff(collect({2, 4}));
// Collection<int>{1, 3}
```

### `intersect`

Elements present in both collections:

```cpp
auto i = collect({1, 2, 3, 4}).intersect(collect({2, 4, 6}));
// Collection<int>{2, 4}
```

### `zip`

Pair elements from two collections; stops at the shorter length:

```cpp
auto pairs = collect({1, 2, 3}).zip(collect<std::string>({"a", "b", "c"}));
// Collection<std::pair<int,std::string>>{{1,"a"},{2,"b"},{3,"c"}}
```

---

## Mutation

```cpp
auto c = collect<int>({});
c.push(1);        // append
c.prepend(0);     // prepend
c.merge(collect({2, 3}));   // mutating concat

auto merged = collect({1, 2}).concat(collect({3, 4}));  // non-mutating
```

---

## Conditional Fluent Helpers

```cpp
bool is_admin = true;

auto result = collect({1, 2, 3, 4, 5})
    .when(is_admin, [](auto &c) {
        // only executed when is_admin == true
        c.push(99);
    })
    .unless(is_admin, [](auto &c) {
        c.push(-1);
    });
```

### `tap` and `pipe`

```cpp
auto total = collect({1, 2, 3, 4})
    .tap([](const auto &c) {
        // side-effect: log count without breaking chain
        std::cout << "count=" << c.count() << '\n';
    })
    .pipe([](const auto &c) {
        return c.sum();  // terminates the chain with a non-Collection value
    });
// total == 10
```

---

## Conversion

### `to_vector` / `to_array`

```cpp
std::vector<int> v = collect({1, 2, 3}).to_vector();
```

### `flatten`

Flatten a `Collection<Collection<T>>` into a `Collection<T>`:

```cpp
auto nested = caramel::Collection<caramel::Collection<int>>{};
nested.push(collect({1, 2}));
nested.push(collect({3, 4}));

auto flat = caramel::flatten(nested);
// Collection<int>{1, 2, 3, 4}
```

---

## Lazy Collections

`LazyCollection<T>` (aliased as `Lazy<T>`) uses a generator callable that yields `std::optional<T>` values. Elements are produced only as needed, enabling infinite sequences and large data pipelines with minimal memory.

```cpp
#include <caramel/support/lazy_collection.hpp>
using caramel::LazyCollection;
using caramel::Lazy;
```

### Creating Lazy Collections

```cpp
// Half-open integer range [1, 1000000)
auto big = Lazy<int>::range(1, 1000000);

// Inclusive range [1, 100]
auto hundred = Lazy<int>::range_inclusive(1, 100);

// Range with step
auto evens = Lazy<int>::range(0, 100, 2);  // 0, 2, 4, ..., 98

// From a vector (wraps in a generator)
auto lc = Lazy<int>::from({10, 20, 30});

// From an initializer list
auto li = Lazy<int>::of({1, 2, 3});

// Custom generator — infinite sequence
auto nats = Lazy<int>::from_generator([n = 0]() mutable -> std::optional<int> {
    return n++;
});

// times — indexed generator
auto fibs = Lazy<int64_t>::times([a = int64_t{0}, b = int64_t{1}](int64_t) mutable
    -> int64_t {
    int64_t val = a;
    std::tie(a, b) = std::make_pair(b, a + b);
    return val;
});
```

### Lazy Transformations

All transforms return a new `LazyCollection` — no elements are consumed until a terminal operation is called.

```cpp
// First 5 even squares
auto result = Lazy<int>::from_generator([n = 0]() mutable -> std::optional<int> {
                  return n++;
              })
              .map<int>([](const int &x) { return x * x; })
              .filter([](int sq) { return sq % 2 == 0; })
              .take(5)
              .all();
// {4, 16, 36, 64, 100}
```

Available lazy transforms:

| Method | Description |
|---|---|
| `filter(pred)` | Skip elements that do not satisfy the predicate |
| `map<U>(fn)` | Transform each element to type `U` |
| `map_self(fn)` | Transform each element to the same type `T` |
| `take(n)` | Emit at most `n` elements |
| `skip(n)` | Skip the first `n` elements |
| `take_while(pred)` | Emit while predicate is true |
| `skip_while(pred)` | Skip while predicate is true |
| `flat_map<U>(fn)` | `fn` returns `std::vector<U>`; elements are concatenated |
| `chunk(n)` | Produce `Collection<T>` chunks of size `n` |
| `unique()` | Emit each distinct value at most once |

### Terminal Operations

Terminal methods consume the generator and produce a final value:

```cpp
auto lc = Lazy<int>::range(1, 101);  // 1 to 100

std::vector<int> all    = lc.all();     // materialise everything
caramel::Collection<int> c = lc.collect(); // as Collection<int>
int64_t cnt             = lc.count();   // 100

std::optional<int> f = lc.first();     // {1}
std::optional<int> l = lc.last();      // {100}

bool found = lc.any([](int n) { return n > 90; });   // true
bool every = lc.all_match([](int n) { return n > 0; }); // true
bool has50 = lc.contains(50);  // true

int sum = lc.reduce(0, [](int acc, const int &n) { return acc + n; });
// 5050

lc.each([](const int &n) { process(n); });
```

### Lazy Pipeline Example

Compute the sum of the first 20 prime numbers without storing the full prime list in memory:

```cpp
auto is_prime = [](int n) -> bool {
    if (n < 2) return false;
    for (int i = 2; i * i <= n; ++i)
        if (n % i == 0) return false;
    return true;
};

int prime_sum = Lazy<int>::range(2, 1000000)
    .filter(is_prime)
    .take(20)
    .reduce(0, [](int acc, const int &n) { return acc + n; });
```

---

## Higher-Order Messages

Both `Collection` and `LazyCollection` support higher-order composition via `tap` and `pipe` (on `Collection`):

```cpp
// Log intermediate state without breaking the chain
auto result = collect({3, 1, 4, 1, 5, 9, 2, 6})
    .unique()
    .sort()
    .tap([](const auto &c) {
        std::cout << "Sorted unique count: " << c.count() << '\n';
    })
    .filter([](int n) { return n > 3; })
    .map([](int n) { return n * 10; })
    .to_vector();
// {40, 50, 60, 90}
```

Pass a collection through an external function using `pipe`:

```cpp
auto top3 = collect({5, 3, 8, 1, 9, 2})
    .pipe([](const auto &c) {
        return c.sort([](int a, int b) { return a > b; }).take(3);
    });
// Collection<int>{9, 8, 5}
```
