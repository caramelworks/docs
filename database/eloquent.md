# Eloquent ORM

Caramel's ORM layer provides an expressive, ActiveRecord-style interface for interacting with your database. Each database table has a corresponding model class that is used to interact with that table. Models allow you to query for data and insert, update, and delete records.

---

## Defining a Model

Every model inherits from `caramel::db::Model<Derived>` using CRTP. The only required method is a static `table()` function that returns the table name as a string.

```cpp
#include <caramel/database/model.hpp>

using namespace caramel::db;

struct User : Model<User> {
    static std::string table() { return "users"; }

    // Typed accessors (optional but recommended)
    std::string name()  const { return string("name"); }
    std::string email() const { return string("email"); }
    int64_t     age()   const { return integer("age"); }

    // Mutators
    void set_name(const std::string &v)  { fill("name",  Value{v}); }
    void set_email(const std::string &v) { fill("email", Value{v}); }
    void set_age(int64_t v)              { fill("age",   Value{v}); }
};
```

> **C++ Note:** The CRTP pattern (`Model<Derived>`) gives the base class access to `Derived::table()` and `Derived::pk()` at compile time, without virtual dispatch. The `Model<Derived>` base class is a header-only template; there is no separate `.cpp` file to compile per model.

---

## Table Name Convention

By default, Caramel uses the string returned from `static std::string table()` as-is. Unlike Laravel, there is no automatic pluralisation — you choose the name explicitly.

```cpp
struct BlogPost : Model<BlogPost> {
    static std::string table() { return "blog_posts"; }
};
```

---

## Primary Key

The default primary key is `"id"`. To customise it, define a static `pk()` method:

```cpp
struct Product : Model<Product> {
    static std::string table() { return "products"; }
    static std::string pk()    { return "product_id"; }

    int64_t product_id() const { return integer("product_id"); }
};
```

> **C++ Note:** The base class detects `Derived::pk()` at compile time using a C++20 `requires` expression. If the method is absent, `"id"` is used automatically — no runtime cost incurred.

---

## Timestamps

Caramel does not automatically manage `created_at` / `updated_at` columns. To use timestamps, add the columns to your schema and set them in model observers or manually before saving.

```cpp
// Schema definition
Schema::create(conn, "posts", [](Blueprint &t) {
    t.id();
    t.string("title");
    t.string("created_at").nullable();
    t.string("updated_at").nullable();
});

// Set timestamps manually
post.fill("created_at", Value{CarbonTime::now().to_iso8601()});
post.fill("updated_at", Value{CarbonTime::now().to_iso8601()});
post.save(conn);
```

Alternatively, use an `on_saving` observer to apply timestamps automatically to every save:

```cpp
ObserverBus<Post>::on_saving([](Post &p) {
    p.fill("updated_at", Value{CarbonTime::now().to_iso8601()});
});
```

---

## Retrieving Models

### Retrieve All Records

```cpp
std::vector<User> users = User::all(conn);
```

### Find by Primary Key

`find()` returns `std::optional<M>`, which is `std::nullopt` when no row matches.

```cpp
auto user = User::find(conn, 1);
if (user) {
    std::cout << user->name() << "\n";
}
```

### Find Without Global Scopes

```cpp
// bypass all registered global scopes (e.g. soft-delete filters)
auto user = User::find_unscoped(conn, 42);
```

### Retrieve First Matching Record

```cpp
auto user = User::query(conn)
                .where("email", Value{"alice@example.com"})
                .first();
```

### Fluent Query Builder

`query()` returns a `ModelBuilder<M>` that supports all standard filtering, ordering, and pagination methods:

```cpp
auto active_users = User::query(conn)
    .where("active", Value{int64_t{1}})
    .order_by("name")
    .limit(10)
    .offset(20)
    .get();
```

### Conditional Chaining with `when()`

```cpp
bool filter_active = true;
auto users = User::query(conn)
    .when(filter_active, [](auto &q) {
        q.where("active", Value{int64_t{1}});
    })
    .get();
```

### Inverse Conditional with `unless()`

```cpp
auto users = User::query(conn)
    .unless(show_all, [](auto &q) {
        q.where("verified", Value{int64_t{1}});
    })
    .get();
```

---

## Creating Models

### `create()` — Insert and Return

```cpp
User user = User::create(conn, {
    {"name",  Value{"Alice"}},
    {"email", Value{"alice@example.com"}},
    {"age",   Value{int64_t{30}}},
});
// user.id() is now set to the new row's auto-increment id
```

### `save()` on a New Instance

```cpp
User user;
user.set_name("Bob");
user.set_email("bob@example.com");
user.save(conn);  // fires: saving → creating → INSERT → created → saved
```

### `first_or_create()`

Find the first record matching the given attributes, or create it if it doesn't exist:

```cpp
auto user = User::first_or_create(conn,
    {{"email", Value{"carol@example.com"}}},  // search
    {{"name",  Value{"Carol"}}}               // extra (merged on create)
);
```

### `update_or_create()`

Update the first matching record or create a new one:

```cpp
auto user = User::update_or_create(conn,
    {{"email", Value{"dave@example.com"}}},   // search
    {{"name",  Value{"Dave"}}, {"age", Value{int64_t{25}}}} // values
);
```

### `first_or_new()`

Like `first_or_create()` but does not persist the new instance:

```cpp
auto user = User::first_or_new(conn,
    {{"email", Value{"erin@example.com"}}},
    {{"name",  Value{"Erin"}}}
);
if (!user.exists()) {
    // modify before saving
    user.save(conn);
}
```

---

## Updating Models

### `save()` on an Existing Record

Only dirty (changed) attributes are written to the database:

```cpp
auto user = User::find(conn, 1);
user->set_name("Alice Updated");
user->save(conn);  // fires: saving → updating → UPDATE → updated → saved
```

### `fill()` and `save()`

```cpp
user->fill("age", Value{int64_t{31}});
user->fill("name", Value{"Alice Revised"});
user->save(conn);
```

### Dirty Tracking

```cpp
user->fill("name", Value{"New Name"});
bool dirty     = user->is_dirty();         // true
bool name_dirt = user->is_dirty("name");   // true
bool age_clean = user->is_clean("age");    // true (if age not changed)
user->save(conn);
bool now_clean = user->is_clean();         // true after save
```

### Atomic Increment / Decrement

These methods update the column in-place in the database without loading the entire model, and also update the in-memory value without marking it dirty:

```cpp
user->increment(conn, "login_count");        // += 1
user->increment(conn, "score", 5);           // += 5
user->decrement(conn, "credits", 10);        // -= 10
```

---

## Deleting Models

### `delete_()`

```cpp
auto user = User::find(conn, 1);
if (user) {
    user->delete_(conn);  // fires: deleting → DELETE → deleted
}
```

### Bulk Delete via Query Builder

```cpp
User::query(conn)
    .where("active", Value{int64_t{0}})
    .delete_all();
```

---

## Soft Deletes

The `SoftDeletes<Derived>` CRTP mixin adds soft-delete behaviour. The model's table must have a nullable `deleted_at` TEXT column.

```cpp
#include <caramel/database/scopes.hpp>

struct Article : Model<Article>, SoftDeletes<Article> {
    static std::string table() { return "articles"; }

    std::string title() const { return string("title"); }
    void set_title(const std::string &v) { fill("title", Value{v}); }
};
```

### Schema for Soft Deletes

```cpp
Schema::create(conn, "articles", [](Blueprint &t) {
    t.id();
    t.string("title");
    t.string("deleted_at").nullable();
});
```

### Using Soft Delete Methods

```cpp
// Soft-delete (sets deleted_at to now)
article.soft_delete(conn);

// Check if trashed
if (article.is_trashed()) { /* ... */ }

// Restore a soft-deleted record (clears deleted_at)
article.restore(conn);

// Query excluding soft-deleted rows (the typical default query)
auto live = SoftDeletes<Article>::scoped_query(conn).get();

// Query including soft-deleted rows
auto all = SoftDeletes<Article>::query_with_trashed(conn).get();

// Query only soft-deleted rows
auto trashed = SoftDeletes<Article>::query_only_trashed(conn).get();
```

> **C++ Note:** Unlike Laravel, `Article::query()` does not automatically exclude soft-deleted rows. You must call `SoftDeletes<Article>::scoped_query(conn)` explicitly, or register a global scope (see below) to replicate the automatic filtering.

---

## Global Scopes

A global scope is a callback applied to every `query()` call for a model type. Register scopes early in your application startup.

```cpp
// Register a global scope that filters only active users
User::add_global_scope("active", [](ModelBuilder<User> &q) {
    q.where("active", Value{int64_t{1}});
});

// All subsequent queries apply the scope automatically
auto users = User::all(conn);  // includes WHERE active = 1
```

### Bypassing Global Scopes

```cpp
// Bypass all global scopes
auto all = User::without_global_scopes(conn).get();

// Bypass one specific scope by name
auto inactive = User::without_global_scope("active", conn).get();
```

### Removing a Scope Permanently

```cpp
User::remove_global_scope("active");
User::clear_global_scopes();  // remove all
```

### Automatic Soft-Delete Scope via Global Scope

```cpp
Article::add_global_scope("not_deleted", [](ModelBuilder<Article> &q) {
    q.where("deleted_at IS NULL", std::vector<Value>{});
});
```

---

## Local Scopes

Local scopes are plain functions that accept a `ModelBuilder<M> &` and apply query constraints. There is no special registration — they are called inline:

```cpp
// Define a reusable scope as a free function
void scope_verified(ModelBuilder<User> &q) {
    q.where("email_verified", Value{int64_t{1}});
}

void scope_recent(ModelBuilder<User> &q) {
    q.order_by("created_at", false).limit(10);
}

// Apply scopes via ScopedModelBuilder
auto builder = ScopedModelBuilder<User>{User::query(conn)};
builder.apply(scope_verified)
       .apply(scope_recent);
auto users = builder.get();
```

You can also use lambdas directly:

```cpp
auto builder = ScopedModelBuilder<User>{User::query(conn)};
builder.apply([](ModelBuilder<User> &q) {
    q.where("role", Value{"admin"});
});
auto admins = builder.get();
```

---

## Model Events

Caramel fires lifecycle events through `ObserverBus<M>`. Hooks are registered statically per model type and persist for the lifetime of the process.

### Available Events

| Event       | Fired When                                |
|-------------|-------------------------------------------|
| `saving`    | Before any save (insert or update)        |
| `creating`  | Before an INSERT                          |
| `created`   | After a successful INSERT                 |
| `updating`  | Before an UPDATE                          |
| `updated`   | After a successful UPDATE                 |
| `saved`     | After any save (insert or update)         |
| `deleting`  | Before a DELETE                           |
| `deleted`   | After a successful DELETE                 |

### Registering Hooks

```cpp
#include <caramel/database/model.hpp>

ObserverBus<User>::on_creating([](User &u) {
    // Set a default role before insert
    if (!u.string("role").size())
        u.fill("role", Value{"member"});
});

ObserverBus<User>::on_saving([](User &u) {
    u.fill("updated_at", Value{CarbonTime::now().to_iso8601()});
});

ObserverBus<User>::on_deleted([](User &u) {
    // Audit log
    std::cout << "User " << u.id() << " deleted\n";
});
```

### Multiple Hooks per Event

Multiple hooks can be registered for the same event; all are called in registration order:

```cpp
ObserverBus<User>::on_saving([](User &u) { /* hook 1 */ });
ObserverBus<User>::on_saving([](User &u) { /* hook 2 */ });
```

### Clearing Hooks

```cpp
ObserverBus<User>::clear_all();  // useful in tests
```

> **C++ Note:** Hooks are stored as `std::vector<std::function<void(M&)>>` inside a Meyers singleton per type. They are process-global and not thread-safe by default. Register hooks once at startup and do not add or remove them from multiple threads.

---

## Mass Assignment

Caramel does not enforce a `$fillable` whitelist automatically. All attribute keys are writeable via `fill()`. It is your responsibility to validate input before passing it to `fill()` or `create()`. Use the Validation layer to sanitise user data before it reaches your models.

```cpp
// Good: explicitly pick validated fields
auto data = request.validate({
    {"name",  "required|string"},
    {"email", "required|email"},
});
auto user = User::create(conn, {
    {"name",  Value{data["name"]}},
    {"email", Value{data["email"]}},
});
```

---

## Attribute Access

Attributes are stored in a typed `Value` variant (`int64_t`, `double`, `std::string`, `std::nullptr_t`, or `std::vector<uint8_t>` for blobs).

### Typed Getters

```cpp
std::string name  = user.string("name");
int64_t     age   = user.integer("age");
double      score = user.real("score");
bool        admin = user.boolean("is_admin");
```

### Raw Value Access

```cpp
const Value &v = user["name"];
const Value &v2 = user.attribute("name");
```

---

## Serialization

### To Array (string-keyed map of JSON-encoded strings)

```cpp
auto arr = user.to_array();
// arr["name"] == "\"Alice\""
// arr["age"]  == "30"
```

### To JSON String

```cpp
std::string json = user.to_json();
// {"id":1,"name":"Alice","age":30}
```

### To JSON Value (caramel::json::JsonValue)

```cpp
auto jv = user.to_json_value();
```

---

## Utility Methods

### `replicate()` — Unsaved Copy Without Primary Key

```cpp
User copy = user.replicate();
copy.set_email("copy@example.com");
copy.save(conn);  // inserts a new row
```

### `only()` and `except()`

```cpp
auto subset  = user.only({"name", "email"});  // {col -> Value} map
auto without = user.except({"id", "password"});
```

### `fresh()` — Reload From Database

```cpp
auto fresh_user = user.fresh(conn);  // returns std::optional<User>
```

### `exists()`

```cpp
if (user.exists()) {
    // the model has been persisted (exists in DB)
}
```

---

## Querying with Query Builder Directly

For raw SQL queries, use `caramel::db::table()`:

```cpp
#include <caramel/database/query_builder.hpp>

auto rows = caramel::db::table(conn, "users")
    .where("score > ?", std::vector<Value>{7.0})
    .order_by("score", false)
    .limit(5)
    .get();

for (const auto &row : rows) {
    std::cout << row.text("name") << ": " << row.real("score") << "\n";
}
```

Available `QueryBuilder` methods:

| Method                                       | Description                           |
|----------------------------------------------|---------------------------------------|
| `where(col, val)`                            | Equality condition                    |
| `where(condition, bindings)`                 | Raw condition with bindings           |
| `or_where(col, val)`                         | OR equality condition                 |
| `where_in(col, values)`                      | WHERE col IN (...)                    |
| `where_not_in(col, values)`                  | WHERE col NOT IN (...)                |
| `where_null(col)`                            | WHERE col IS NULL                     |
| `where_not_null(col)`                        | WHERE col IS NOT NULL                 |
| `where_between(col, min, max)`               | WHERE col BETWEEN min AND max         |
| `where_not_between(col, min, max)`           | WHERE col NOT BETWEEN min AND max     |
| `order_by(col, asc)`                         | ORDER BY col ASC/DESC                 |
| `limit(n)`                                   | LIMIT n                               |
| `offset(n)`                                  | OFFSET n                              |
| `get()`                                      | Execute and return all rows           |
| `first()`                                    | Execute and return first row          |
| `count()`                                    | Execute COUNT(*)                      |
| `exists()`                                   | Execute SELECT 1 existence check      |
| `insert(data)`                               | INSERT row, returns last insert id    |
| `update(data)`                               | UPDATE matching rows                  |
| `delete_()`                                  | DELETE matching rows                  |
