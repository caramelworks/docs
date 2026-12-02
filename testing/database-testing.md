# Database Testing

## Overview

Caramel database tests use SQLite `:memory:` databases — an in-process database engine that creates a fresh, isolated database per connection with zero disk I/O. This approach is fast (sub-millisecond setup), inherently isolated (each test owns its own database), and requires no server or configuration file.

The core types for database testing are in:

```cpp
#include <caramel/database/connection.hpp>  // Connection, table()
#include <caramel/database/schema.hpp>      // Schema, Blueprint
#include <caramel/database/model.hpp>       // Model<T>
#include <caramel/database/factory.hpp>     // Factory<T>, Faker, Seeder
#include <caramel/database/migration.hpp>   // Migration, Migrator
```

---

## RefreshDatabase — In-Memory SQLite Pattern

The equivalent of Laravel's `RefreshDatabase` trait is a factory function that creates a fresh `:memory:` connection and runs your schema setup:

```cpp
using namespace caramel::db;

static Connection make_test_db() {
    Connection conn(":memory:");

    Schema::create(conn, "users", [](Blueprint &t) {
        t.id();
        t.string("name").not_null();
        t.string("email").unique().not_null();
        t.integer("age").nullable();
        t.boolean("active").default_value(1L);
        t.timestamps();
    });

    Schema::create(conn, "posts", [](Blueprint &t) {
        t.id();
        t.foreign_id("user_id").not_null();
        t.string("title").not_null();
        t.long_text("body");
        t.timestamps();
    });

    return conn;
}
```

Call this at the top of each test function:

```cpp
static void test_something() {
    Connection conn = make_test_db();   // fresh DB every time
    // ... test logic ...
}   // conn destroyed → database destroyed
```

> **C++ Note:** Because `Connection` follows RAII, the database is destroyed when `conn` goes out of scope. There is no `RefreshDatabase::setUp()` / `tearDown()` lifecycle — the destructor handles cleanup. Each test function gets an independent, fully isolated database.

---

## DatabaseTransactions Pattern

For tests that need to roll back changes (useful when sharing a single connection across multiple helpers), use `Connection::transaction()` with a deliberate rollback:

```cpp
static void test_with_rollback() {
    Connection conn = make_test_db();

    // Commit transaction
    conn.transaction([&] {
        conn.execute("INSERT INTO users (name, email) VALUES (?,?)",
                     {std::string("Alice"), std::string("alice@example.com")});
    });
    require(conn.exists("SELECT 1 FROM users WHERE name='Alice'"),
            "Alice committed");

    // Rollback on exception
    try {
        conn.transaction([&] {
            conn.execute("INSERT INTO users (name, email) VALUES (?,?)",
                         {std::string("Rollback"), std::string("rb@example.com")});
            throw std::runtime_error("simulated failure");
        });
    } catch (...) {}

    require(!conn.exists("SELECT 1 FROM users WHERE name='Rollback'"),
            "Rollback user not committed");
}
```

---

## assertDatabaseHas()

Caramel does not ship a global `assertDatabaseHas()` free function (there is no global app context), but the pattern is straightforward with `Connection::exists()`:

```cpp
// Equivalent to assertDatabaseHas("users", {"name": "Alice"})
auto db_has = [&conn](const std::string &table,
                      const std::string &col,
                      const std::string &val) -> bool {
    return conn.exists("SELECT 1 FROM " + table +
                       " WHERE " + col + " = ?", {val});
};

// Equivalent to assertDatabaseMissing(...)
auto db_missing = [&conn](const std::string &table,
                           const std::string &col,
                           const std::string &val) -> bool {
    return !conn.exists("SELECT 1 FROM " + table +
                        " WHERE " + col + " = ?", {val});
};

static void test_user_stored() {
    Connection conn = make_test_db();

    conn.execute("INSERT INTO users (name, email) VALUES (?,?)",
                 {std::string("Bob"), std::string("bob@example.com")});

    require(conn.exists("SELECT 1 FROM users WHERE name=?", {std::string("Bob")}),
            "assertDatabaseHas: Bob is in users");
    require(!conn.exists("SELECT 1 FROM users WHERE name=?", {std::string("Alice")}),
            "assertDatabaseMissing: Alice is not in users");
}
```

---

## assertDatabaseCount()

Use `QueryBuilder::count()` for row-count assertions:

```cpp
static void test_bulk_insert() {
    Connection conn = make_test_db();

    // Insert 3 users
    conn.execute("INSERT INTO users (name,email) VALUES (?,?)",
                 {std::string("A"), std::string("a@x.com")});
    conn.execute("INSERT INTO users (name,email) VALUES (?,?)",
                 {std::string("B"), std::string("b@x.com")});
    conn.execute("INSERT INTO users (name,email) VALUES (?,?)",
                 {std::string("C"), std::string("c@x.com")});

    // assertDatabaseCount("users", 3)
    int64_t cnt = table(conn, "users").count();
    require(cnt == 3, "assertDatabaseCount: 3 users");

    // With a WHERE clause
    int64_t active = table(conn, "users").where("active", 1L).count();
    require(active == 3, "assertDatabaseCount: 3 active");
}
```

---

## Model-Based Assertions

When using the ORM, assert via model query methods:

```cpp
struct User : Model<User> {
    static std::string table() { return "users"; }
    std::string name()  const { return string("name"); }
    std::string email() const { return string("email"); }
    int64_t     age()   const { return integer("age"); }
};

static void test_model_persistence() {
    Connection conn = make_test_db();

    // Insert and retrieve
    User u;
    u.fill("name",  Value{std::string{"Alice"}});
    u.fill("email", Value{std::string{"alice@example.com"}});
    u.save(conn);

    require(u.exists(), "model persisted");
    require(u.id() > 0, "model has auto-increment id");

    // Find by id
    auto found = User::find(conn, u.id());
    require(found.has_value(), "model found by id");
    require(found->name() == "Alice", "name persisted");

    // find_or_fail — throws if missing
    bool threw = false;
    try { User::find_or_fail(conn, 9999); }
    catch (const std::exception &) { threw = true; }
    require(threw, "find_or_fail throws for missing id");

    // Count via ORM
    int64_t cnt = User::query(conn).count();
    require(cnt == 1, "one user in DB");
}
```

---

## Factories

Factories generate model instances using realistic fake data. Define a factory by extending `Factory<ModelType>` and implementing `definition()`:

```cpp
#include <caramel/database/factory.hpp>

class UserFactory : public Factory<User> {
public:
    Attrs definition() override {
        return {
            {"name",  Value{faker.name()}},
            {"email", Value{faker.email()}},
            {"age",   Value{faker.number_between(18, 80)}},
        };
    }
};

class PostFactory : public Factory<Post> {
public:
    explicit PostFactory(int64_t owner_id) : owner_id_(owner_id) {}

    Attrs definition() override {
        return {
            {"title",   Value{faker.sentence()}},
            {"user_id", Value{owner_id_}},
        };
    }
private:
    int64_t owner_id_;
};
```

> **C++ Note:** `Factory<T>` owns a `Faker` member called `faker`. `Faker` provides deterministic-enough data generation for tests: `faker.name()`, `faker.email()`, `faker.sentence()`, `faker.number_between(min, max)`, `faker.uuid()`, etc.

### make() — Unsaved Instance

`make()` builds a model with factory attributes but does NOT insert it into the database. Use this for unit tests that do not need persistence:

```cpp
User u = UserFactory{}.make();
require(!u.exists(), "make: not persisted");
require(!u.name().empty(), "make: name generated");
require(u.age() >= 18 && u.age() <= 80, "make: age in valid range");
```

### create() — Persisted Instance

`create()` inserts the model and returns it with `exists() == true` and an auto-assigned `id()`:

```cpp
Connection conn = make_test_db();
User u = UserFactory{}.create(conn);

require(u.exists(), "create: persisted");
require(u.id() > 0, "create: has id");

// Verify via raw query
require(conn.exists("SELECT 1 FROM users WHERE id=?", {u.id()}),
        "create: found in DB");
```

### count() / make_many() / create_many()

```cpp
Connection conn = make_test_db();

// Create multiple
auto users = UserFactory{}.count(5).create_many(conn);
require(users.size() == 5, "5 users created");

// Or use the two-argument form
auto more = UserFactory{}.create_many(conn, 3);
require(more.size() == 3, "3 more users created");

// Make without saving
auto unsaved = UserFactory{}.make_many(4);
require(unsaved.size() == 4, "4 unsaved");
for (const auto &u : unsaved)
    require(!u.exists(), "none persisted");

// assertDatabaseCount
require(table(conn, "users").count() == 8, "8 total in DB");
```

### state() — Attribute Overrides

Override specific attributes while keeping the rest from `definition()`:

```cpp
Connection conn = make_test_db();

// Admin user
User admin = UserFactory{}
    .state({{"role", Value{std::string{"admin"}}}})
    .create(conn);
require(admin.role() == "admin", "state: role overridden");
require(!admin.name().empty(), "state: other attrs from definition");

// Specific email
User known = UserFactory{}
    .state({
        {"name",  Value{std::string{"Test User"}}},
        {"email", Value{std::string{"test@example.com"}}},
    })
    .create(conn);
require(known.email() == "test@example.com", "known email set");
```

### sequence() — Incrementing Attributes

`sequence()` accepts a callback that receives a 1-based index and returns attribute overrides. Useful for generating numbered test data:

```cpp
UserFactory f;
f.sequence([](int64_t i) -> Factory<User>::Attrs {
    return {{"name", Value{"User " + std::to_string(i)}}};
});

auto u1 = f.make();  // name == "User 1"
auto u2 = f.make();  // name == "User 2"
auto u3 = f.make();  // name == "User 3"

require(u1.name() == "User 1", "sequence 1");
require(u2.name() == "User 2", "sequence 2");
require(u3.name() == "User 3", "sequence 3");
```

> **C++ Note:** `state()` overrides take priority over `sequence()` overrides, which in turn take priority over `definition()` attributes. Apply them in this order: definition → sequence → state → result.

---

## Database Seeding in Tests

Seeders are classes that extend `Seeder` and implement `run(Connection &)`. They orchestrate factory usage for populating a known dataset:

```cpp
class UsersTableSeeder : public Seeder {
public:
    void run(Connection &conn) override {
        UserFactory{}.count(10).create_many(conn);
    }
};

class PostsTableSeeder : public Seeder {
public:
    void run(Connection &conn) override {
        // Create posts for each existing user
        auto users = User::query(conn).get();
        for (const auto &u : users)
            PostFactory{u.id()}.count(2).create_many(conn);
    }
};

class DatabaseSeeder : public Seeder {
public:
    void run(Connection &conn) override {
        call<UsersTableSeeder>(conn);
        call<PostsTableSeeder>(conn);
    }
};

static void test_with_seeded_data() {
    Connection conn = make_test_db();

    DatabaseSeeder{}.run(conn);

    int64_t users = User::query(conn).count();
    int64_t posts = Post::query(conn).count();

    require(users == 10, "10 users seeded");
    require(posts == 20, "20 posts seeded (2 per user)");
}
```

Using seeders in a test that needs a specific baseline:

```cpp
static void test_top_users_query() {
    Connection conn = make_test_db();

    // Seed controlled data
    UserFactory{}
        .state({{"score", Value{100LL}}})
        .count(3)
        .create_many(conn);

    UserFactory{}
        .state({{"score", Value{50LL}}})
        .count(7)
        .create_many(conn);

    // Test the query
    auto top = table(conn, "users").where("score > ?",
                     std::vector<Value>{75LL}).get();
    require(top.size() == 3, "3 top-scoring users returned");
}
```

---

## Migrations in Tests

You can run actual migration classes against an `:memory:` connection to test your schema evolution:

```cpp
#include <caramel/database/migration.hpp>

struct CreateUsers : Migration {
    std::string name() const override { return "2024_01_create_users"; }

    void up(Connection &conn) override {
        Schema::create(conn, "users", [](Blueprint &t) {
            t.id();
            t.string("name").not_null();
            t.string("email").unique().not_null();
            t.timestamps();
            t.soft_deletes();
        });
    }

    void down(Connection &conn) override {
        Schema::drop_if_exists(conn, "users");
    }
};

struct AddRoleToUsers : Migration {
    std::string name() const override { return "2024_02_add_role_to_users"; }

    void up(Connection &conn) override {
        Schema::table(conn, "users", [](Blueprint &t) {
            t.string("role").default_value("user");
        });
    }

    void down(Connection &conn) override {
        // drop column not supported by all SQLite versions
    }
};

static void test_migration_sequence() {
    Connection conn(":memory:");
    Migrator migrator(conn);

    migrator.run<CreateUsers>();
    migrator.run<AddRoleToUsers>();

    // Schema is applied — insert data
    conn.execute("INSERT INTO users (name,email,role) VALUES (?,?,?)",
                 {std::string("Alice"), std::string("a@x.com"), std::string("admin")});

    auto row = conn.select_one("SELECT role FROM users WHERE name='Alice'");
    require(row.has_value() && row->text("role") == "admin", "role column exists after migration");

    // Test rollback
    migrator.rollback<AddRoleToUsers>();
}
```

---

## Faker Reference

The `Faker` instance inside every factory provides these methods:

```cpp
Faker faker;

faker.name();                     // "John Smith"
faker.first_name();               // "Jane"
faker.last_name();                // "Doe"
faker.email();                    // "john.doe123@example.com"
faker.username();                 // "user_7843"
faker.password();                 // random 12-char string
faker.sentence();                 // "The quick brown fox..."
faker.paragraph();                // multi-sentence text
faker.word();                     // "example"
faker.number_between(1, 100);    // int64_t in [1, 100]
faker.uuid();                     // "550e8400-e29b-41d4-a716-446655440000"
faker.bool_();                    // true or false
faker.element({"a","b","c"});    // random element from list
```

---

## Full Test Example

```cpp
#include <caramel/database/connection.hpp>
#include <caramel/database/schema.hpp>
#include <caramel/database/model.hpp>
#include <caramel/database/factory.hpp>
#include <iostream>

using namespace caramel::db;

static int passed = 0, failed = 0;
static void require(bool cond, const char *msg) {
    if (cond) { ++passed; std::cout << "  PASS: " << msg << "\n"; }
    else       { ++failed; std::cerr << "  FAIL: " << msg << "\n"; }
}

struct Product : Model<Product> {
    static std::string table() { return "products"; }
    std::string name()  const { return string("name"); }
    double      price() const { return real("price"); }
};

class ProductFactory : public Factory<Product> {
public:
    Attrs definition() override {
        return {
            {"name",  Value{faker.word()}},
            {"price", Value{static_cast<double>(faker.number_between(1, 1000))}},
        };
    }
};

static Connection make_db() {
    Connection conn(":memory:");
    Schema::create(conn, "products", [](Blueprint &t) {
        t.id();
        t.string("name");
        t.real("price");
    });
    return conn;
}

static void test_create_product() {
    Connection conn = make_db();
    Product p = ProductFactory{}.create(conn);
    require(p.exists(), "product persisted");
    require(!p.name().empty(), "name generated");
    require(table(conn, "products").count() == 1, "1 product in DB");
}

static void test_expensive_products() {
    Connection conn = make_db();

    ProductFactory{}.state({{"price", Value{999.0}}}).count(3).create_many(conn);
    ProductFactory{}.state({{"price", Value{5.0}}}).count(7).create_many(conn);

    using V = Value;
    int64_t cnt = table(conn, "products")
                      .where("price > ?", std::vector<V>{500.0})
                      .count();
    require(cnt == 3, "3 expensive products");
}

int main() {
    test_create_product();
    test_expensive_products();
    std::cout << "\nResult: " << passed << " passed, " << failed << " failed\n";
    return failed == 0 ? 0 : 1;
}
```

---

## Quick Reference

```cpp
// Fresh database
Connection conn(":memory:");
Schema::create(conn, "table_name", [](Blueprint &t) {
    t.id(); t.string("col"); t.timestamps();
});

// assertDatabaseHas
conn.exists("SELECT 1 FROM users WHERE email=?", {std::string("a@b.com")});

// assertDatabaseMissing
!conn.exists("SELECT 1 FROM users WHERE email=?", {std::string("x@y.com")});

// assertDatabaseCount
table(conn, "users").count();                    // total
table(conn, "users").where("active", 1L).count(); // conditional

// Factory: unsaved
User u = UserFactory{}.make();
std::vector<User> us = UserFactory{}.make_many(5);

// Factory: saved
User u2 = UserFactory{}.create(conn);
auto users = UserFactory{}.count(10).create_many(conn);
auto users2 = UserFactory{}.create_many(conn, 10);  // equivalent

// Factory: overrides
UserFactory{}.state({{"role", Value{std::string{"admin"}}}}).create(conn);

// Seeder
DatabaseSeeder{}.run(conn);

// Transactions
conn.transaction([&] { /* committed if no throw */ });
```
