# Query Builder

Caramel's query builder provides a fluent, driver-agnostic interface for constructing and executing
SQL queries. It lives in `caramel::db::QueryBuilder` and is backed by any
`caramel::db::AbstractConnection`, so it works identically against SQLite, MySQL, and PostgreSQL.

## Creating a Query Builder

Use the `caramel::db::table()` free function to create a `QueryBuilder` for a given table.

```cpp
#include <caramel/database/query_builder.hpp>
#include <caramel/database/connection.hpp>

caramel::db::Connection conn("storage/app.db");

// Create a builder for the "users" table
auto qb = caramel::db::table(conn, "users");
```

You can also construct `QueryBuilder` directly when you have an `AbstractConnection` reference:

```cpp
caramel::db::AbstractConnection &conn = mgr.connection();
caramel::db::QueryBuilder qb(conn, "products");
```

> **C++ Note:** `QueryBuilder` is a lightweight value type. Each call to `caramel::db::table()`
> returns a fresh builder with no clauses set. Chaining mutates the builder in-place and returns
> a reference to `*this`, enabling fluent style.

## Retrieving Results

### get() — All Rows

Returns a `std::vector<caramel::db::Row>` with all rows matching the current query.

```cpp
auto users = caramel::db::table(conn, "users").get();

for (const auto &user : users) {
    std::cout << user.text("name") << " (" << user.integer("age") << ")\n";
}
```

### first() — First Row

Returns `std::optional<caramel::db::Row>`. Appends `LIMIT 1` to the generated SQL.

```cpp
auto user = caramel::db::table(conn, "users")
                .order_by("created_at", false)
                .first();

if (user.has_value()) {
    std::cout << "Latest user: " << user->text("name") << "\n";
}
```

### exists() — Check for Matching Row

Returns `bool`. Efficient because it generates `SELECT 1 FROM ... WHERE ...` with no data transfer.

```cpp
bool has_admin = caramel::db::table(conn, "users")
                     .where("role", caramel::db::Value{std::string{"admin"}})
                     .exists();
```

### count() — Row Count

Returns `int64_t`. Generates `SELECT COUNT(*) AS n FROM ...`.

```cpp
int64_t total = caramel::db::table(conn, "users").count();

int64_t active = caramel::db::table(conn, "users")
                     .where("active", caramel::db::Value{int64_t{1}})
                     .count();
```

## Selecting Columns

By default, `SELECT *` is generated. Use `select()` to restrict which columns are returned.

```cpp
// Select specific columns
auto rows = caramel::db::table(conn, "users")
                .select({"id", "name", "email"})
                .get();

// All returned rows have only "id", "name", and "email" columns
for (const auto &row : rows) {
    std::cout << row.text("email") << "\n";
}
```

```cpp
// Add computed or aliased columns with raw expressions
auto rows = caramel::db::table(conn, "orders")
                .select({"id", "user_id", "total", "created_at"})
                .where("status", caramel::db::Value{std::string{"shipped"}})
                .get();
```

> **C++ Note:** Column names in `select()` are passed as `std::vector<std::string>`. They are
> injected directly into the SQL, so you can use expressions like `"COUNT(*) AS cnt"` or
> `"price * quantity AS subtotal"` for simple computed columns.

## Where Clauses

### Basic Where

The two-argument overload generates `column = ?` automatically:

```cpp
// WHERE name = 'Alice'
auto rows = caramel::db::table(conn, "users")
                .where("name", caramel::db::Value{std::string{"Alice"}})
                .get();
```

For custom operators, use the string-condition overload with an explicit bindings vector:

```cpp
using V = caramel::db::Value;

// WHERE score > 7.5
auto rows = caramel::db::table(conn, "users")
                .where("score > ?", std::vector<V>{V{7.5}})
                .get();

// WHERE created_at >= '2026-01-01'
auto recent = caramel::db::table(conn, "events")
                  .where("created_at >= ?", std::vector<V>{V{std::string{"2026-01-01"}}})
                  .get();
```

### Chaining Multiple Where Clauses

Multiple `where()` calls are combined with `AND`.

```cpp
auto rows = caramel::db::table(conn, "products")
                .where("active",   caramel::db::Value{int64_t{1}})
                .where("price < ?", std::vector<caramel::db::Value>{caramel::db::Value{int64_t{1000}}})
                .get();
// => WHERE (active = ?) AND (price < ?)
```

### orWhere

Use `or_where()` to add an `OR` condition.

```cpp
using V = caramel::db::Value;

// WHERE name = 'Alice' OR name = 'Bob'
auto rows = caramel::db::table(conn, "users")
                .where("name",    V{std::string{"Alice"}})
                .or_where("name", V{std::string{"Bob"}})
                .get();

// WHERE price < 100 OR price > 900
auto extremes = caramel::db::table(conn, "products")
                    .where("price < ?",  std::vector<V>{V{int64_t{100}}})
                    .or_where("price > ?", std::vector<V>{V{int64_t{900}}})
                    .get();
```

### whereBetween / whereNotBetween

```cpp
using V = caramel::db::Value;

// WHERE price BETWEEN 100 AND 500
auto mid_range = caramel::db::table(conn, "products")
                     .where_between("price", V{int64_t{100}}, V{int64_t{500}})
                     .get();

// WHERE age NOT BETWEEN 18 AND 65
auto out_of_range = caramel::db::table(conn, "users")
                        .where_not_between("age", V{int64_t{18}}, V{int64_t{65}})
                        .get();
```

### whereIn / whereNotIn

```cpp
using V = caramel::db::Value;

// WHERE status IN ('pending', 'processing')
auto active_orders = caramel::db::table(conn, "orders")
                         .where_in("status", {V{std::string{"pending"}},
                                              V{std::string{"processing"}}})
                         .get();

// WHERE id NOT IN (1, 2, 3)
auto others = caramel::db::table(conn, "users")
                  .where_not_in("id", {V{int64_t{1}}, V{int64_t{2}}, V{int64_t{3}}})
                  .get();
```

> **C++ Note:** An empty `where_in()` vector generates `WHERE 0 = 1` (always returns zero rows).
> An empty `where_not_in()` vector adds no constraint (all rows are returned). Both behaviours
> are consistent with Laravel's QueryBuilder semantics.

### whereNull / whereNotNull

```cpp
// WHERE deleted_at IS NULL
auto active = caramel::db::table(conn, "users")
                  .where_null("deleted_at")
                  .get();

// WHERE verified_at IS NOT NULL
auto verified = caramel::db::table(conn, "users")
                    .where_not_null("verified_at")
                    .get();
```

## Ordering, Limiting, and Offsetting

### orderBy

The second argument controls direction: `true` for `ASC` (default), `false` for `DESC`.

```cpp
// ORDER BY name ASC
auto asc = caramel::db::table(conn, "users")
               .order_by("name")
               .get();

// ORDER BY score DESC
auto top = caramel::db::table(conn, "users")
               .order_by("score", false)
               .get();

// Multiple ORDER BY columns
auto sorted = caramel::db::table(conn, "users")
                  .order_by("last_name")
                  .order_by("first_name")
                  .get();
```

### latest() / oldest()

For timestamp-ordered results, combine `order_by` with a timestamp column:

```cpp
// Newest first (equivalent to latest())
auto newest = caramel::db::table(conn, "posts")
                  .order_by("created_at", false)
                  .first();

// Oldest first (equivalent to oldest())
auto oldest = caramel::db::table(conn, "posts")
                  .order_by("created_at", true)
                  .first();
```

### limit() and offset()

```cpp
// LIMIT 10
auto page1 = caramel::db::table(conn, "products")
                 .order_by("id")
                 .limit(10)
                 .get();

// LIMIT 10 OFFSET 20 (page 3)
auto page3 = caramel::db::table(conn, "products")
                 .order_by("id")
                 .limit(10)
                 .offset(20)
                 .get();
```

## Aggregates

### count()

```cpp
int64_t user_count = caramel::db::table(conn, "users").count();

int64_t active_count = caramel::db::table(conn, "users")
                           .where("active", caramel::db::Value{int64_t{1}})
                           .count();
```

For `max()`, `min()`, `avg()`, and `sum()` use a raw `select_one()` call on the underlying
connection with an aggregate expression:

```cpp
// MAX / MIN / AVG / SUM via raw query
auto row = conn.select_one("SELECT MAX(price) AS max_price FROM products");
int64_t max_price = row ? row->integer("max_price") : 0;

auto agg = conn.select_one(
    "SELECT MIN(price) AS mn, MAX(price) AS mx, AVG(price) AS avg FROM products");
if (agg) {
    double avg_price = agg->real("avg");
    int64_t min_price = agg->integer("mn");
}
```

## Inserting Rows

```cpp
// Insert and get the new row's ID
int64_t new_id = caramel::db::table(conn, "users")
    .insert({
        {"name",  caramel::db::Value{std::string{"Alice"}}},
        {"email", caramel::db::Value{std::string{"alice@example.com"}}},
        {"age",   caramel::db::Value{int64_t{30}}},
    });
```

The `insert()` method generates `INSERT INTO table (col1, col2, ...) VALUES (?, ?, ...)` and
returns the last-inserted row ID.

> **C++ Note:** Column-value pairs are passed as `std::vector<std::pair<std::string, Value>>`.
> The insertion order of the pairs determines the column order in the SQL statement.

## Updating Rows

Always pair `update()` with a `where()` clause to avoid updating every row in the table.

```cpp
// UPDATE users SET score = ? WHERE name = ?
caramel::db::table(conn, "users")
    .where("name", caramel::db::Value{std::string{"Bob"}})
    .update({{"score", caramel::db::Value{10.0}}});
```

```cpp
// Update multiple columns
caramel::db::table(conn, "products")
    .where("id", caramel::db::Value{int64_t{42}})
    .update({
        {"price",      caramel::db::Value{int64_t{999}}},
        {"updated_at", caramel::db::Value{std::string{"2026-12-02"}}},
    });
```

For increment/decrement patterns, use a raw `execute()` call with a SQL expression:

```cpp
// Equivalent to increment("login_count") / decrement("stock")
conn.execute("UPDATE users SET login_count = login_count + 1 WHERE id = ?",
             {caramel::db::Value{int64_t{5}}});

conn.execute("UPDATE inventory SET stock = stock - ? WHERE product_id = ?",
             {caramel::db::Value{int64_t{1}}, caramel::db::Value{int64_t{7}}});
```

## Deleting Rows

```cpp
// DELETE FROM users WHERE id = ?
caramel::db::table(conn, "users")
    .where("id", caramel::db::Value{int64_t{42}})
    .delete_();

// DELETE inactive users
caramel::db::table(conn, "users")
    .where("active", caramel::db::Value{int64_t{0}})
    .delete_();
```

> **C++ Note:** The method is named `delete_()` with a trailing underscore because `delete` is a
> reserved keyword in C++.

To truncate (delete all rows), use a raw `execute()` call:

```cpp
// Truncate — removes all rows without logging individual deletes
conn.execute("DELETE FROM sessions");
```

## Pagination

Manual pagination using `limit()` and `offset()`:

```cpp
int64_t page     = 2;    // 1-based
int64_t per_page = 15;

auto rows = caramel::db::table(conn, "articles")
                .order_by("published_at", false)
                .limit(per_page)
                .offset((page - 1) * per_page)
                .get();

int64_t total = caramel::db::table(conn, "articles").count();
int64_t last_page = (total + per_page - 1) / per_page;
```

> **C++ Note:** Caramel's ORM layer (`Model<T>`) exposes a `paginate()` helper that wraps this
> pattern. See the ORM documentation for details.

## Chunking Results

For processing large tables without loading all rows into memory at once, fetch rows in chunks
using `limit()` and `offset()` in a loop:

```cpp
const int64_t chunk_size = 200;
int64_t offset = 0;

while (true) {
    auto rows = caramel::db::table(conn, "users")
                    .order_by("id")
                    .limit(chunk_size)
                    .offset(offset)
                    .get();

    if (rows.empty()) break;

    for (const auto &row : rows) {
        // process each row
        process_user(row.integer("id"), row.text("email"));
    }

    offset += chunk_size;
}
```

## Conditional Clauses (when / unless)

When using `QueryBuilder` through the ORM's `ModelBuilder`, the `when()` and `unless()` helpers
allow conditional clause application without breaking the fluent chain:

```cpp
// From an ORM query builder (ModelBuilder)
bool filter_active = true;

auto results = Product::query(conn)
    .when(filter_active, [](auto &q) {
        q.where("active", caramel::db::Value{int64_t{1}});
    })
    .get();
// When filter_active is false, the where clause is not added
```

```cpp
bool include_deleted = false;

auto results = Post::query(conn)
    .unless(include_deleted, [](auto &q) {
        q.where_null("deleted_at");
    })
    .get();
// unless(false, ...) applies the clause; unless(true, ...) skips it
```

## Joins

For joins, compose raw SQL with `conn.select()`. The query builder handles straightforward single-
table queries; multi-table joins use the connection's `select()` directly:

```cpp
// INNER JOIN
auto rows = conn.select(R"(
    SELECT u.id, u.name, p.title
    FROM users u
    INNER JOIN posts p ON p.user_id = u.id
    WHERE u.active = ?
)", {caramel::db::Value{int64_t{1}}});

// LEFT JOIN
auto with_counts = conn.select(R"(
    SELECT u.id, u.name, COUNT(p.id) AS post_count
    FROM users u
    LEFT JOIN posts p ON p.user_id = u.id
    GROUP BY u.id, u.name
    ORDER BY post_count DESC
)");
```

## Grouping

Grouping and `HAVING` are also expressed in raw SQL via `conn.select()`:

```cpp
// GROUP BY with HAVING
auto popular = conn.select(R"(
    SELECT category, COUNT(*) AS cnt
    FROM products
    WHERE active = ?
    GROUP BY category
    HAVING COUNT(*) > ?
)", {caramel::db::Value{int64_t{1}}, caramel::db::Value{int64_t{5}}});

for (const auto &row : popular) {
    std::cout << row.text("category") << ": " << row.integer("cnt") << "\n";
}
```

## Accessing Row Data

`caramel::db::Row` provides typed accessors for each column:

```cpp
caramel::db::Row row = /* ... */;

std::string name  = row.text("name");        // TEXT column
int64_t     id    = row.integer("id");       // INTEGER column
double      score = row.real("score");       // REAL column
bool        flag  = row.boolean("active");   // INTEGER stored as bool
bool        nil   = row.is_null("deleted_at"); // null check

// Check if a column is present in this row
if (row.has("metadata")) { /* ... */ }

// Column access via operator[] returns Value variant
caramel::db::Value v = row["name"];
```

> **C++ Note:** `caramel::db::Value` is a `std::variant<std::nullptr_t, int64_t, double,
> std::string, std::vector<uint8_t>>`. Use the `as_text()`, `as_int()`, and `is_null()` free
> functions from `abstract_connection.hpp` to convert values when working with rows returned by
> raw `select()` calls.
