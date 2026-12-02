# Eloquent Factories

Model factories provide a convenient, expressive way to generate test data. They let you
define realistic default attribute sets for your models and then customise them on a
per-test basis. Caramel factories are built on a small, header-only library that includes a
`Faker` data generator for producing realistic random values.

## Creating a Model Factory

Use the `make:factory` Artisan command to generate a factory class:

```bash
./caramel make:factory UserFactory
```

This generates a file in `database/factories/UserFactory.hpp`. Alternatively, define the
factory inline in a test file. Every factory extends `caramel::db::Factory<M>` where `M` is
the model type.

## Factory Structure and definition()

Subclass `Factory<M>` and override `definition()` to return the default attribute map. The
`Faker` member variable (accessible as `faker`) provides random data generation:

```cpp
#include <caramel/database/factory.hpp>
#include "app/Models/User.hpp"

class UserFactory : public caramel::db::Factory<User> {
public:
    // definition() is called once per model instance creation.
    Attrs definition() override {
        return {
            {"name",       caramel::db::Value{faker.name()}},
            {"email",      caramel::db::Value{faker.email()}},
            {"age",        caramel::db::Value{faker.number_between(18, 80)}},
            {"role",       caramel::db::Value{std::string{"user"}}},
            {"created_at", caramel::db::Value{faker.date_this_year()}},
        };
    }
};
```

The `Attrs` type alias is `std::unordered_map<std::string, caramel::db::Value>`. Every
attribute key corresponds to a database column name. `caramel::db::Value` is a
`std::variant<std::nullptr_t, int64_t, double, std::string, std::vector<uint8_t>>`.

> **C++ Note:** `definition()` is called fresh for each model instance, so each call to
> `faker.name()` or `faker.email()` produces a new random value. The `Faker` instance is
> seeded from `std::random_device` once per factory object.

## Available Faker Methods

The `Faker` class provides the following generators:

```cpp
faker.first_name()          // "Alice", "Bob", ...
faker.last_name()           // "Smith", "Jones", ...
faker.name()                // "Alice Smith"
faker.email()               // "alice.1234@example.com"
faker.username()            // "alice42"
faker.uuid()                // "550e8400-e29b-41d4-a716-446655440000"
faker.word()                // "apple", "banana", ...
faker.sentence()            // "Apple banana cherry."
faker.paragraph()           // Three sentences joined.
faker.number_between(1, 100) // int64_t in [1, 100]
faker.real_between(0.0, 1.0) // double in [0.0, 1.0]
faker.boolean()              // true or false
faker.date_this_year()       // "2026-07-14"
```

## Creating Models: make() and create()

`make()` builds an unsaved in-memory model instance. `create()` builds the model and
persists it to the database, returning the saved model with its auto-increment `id` set:

```cpp
#include <caramel/database/connection.hpp>

caramel::db::Connection conn(":memory:");
// ... (schema setup omitted for brevity)

// make() — in-memory only, NOT persisted:
User u = UserFactory{}.make();
assert(!u.exists());
assert(!u.name().empty());

// create() — persisted to the database:
User saved = UserFactory{}.create(conn);
assert(saved.exists());
assert(saved.id() > 0);

// Reload from database to verify:
auto fresh = User::find(conn, saved.id());
assert(fresh.has_value());
assert(fresh->name() == saved.name());
```

## Creating Multiple Models: count() and create_many() / make_many()

Use `count(n)` before `create_many()` or `make_many()` to produce multiple instances.
You can also pass the count directly to `create_many(conn, n)` or `make_many(n)`:

```cpp
// Create 5 users using count():
auto users = UserFactory{}.count(5).create_many(conn);
assert(users.size() == 5);
for (const auto &u : users)
    assert(u.exists());

// Equivalent: pass n directly:
auto three = UserFactory{}.create_many(conn, 3);
assert(three.size() == 3);

// In-memory only (no DB):
auto ghosts = UserFactory{}.make_many(4);
for (const auto &u : ghosts)
    assert(!u.exists());

// count(0) is valid and returns an empty vector:
auto empty = UserFactory{}.make_many(0);
assert(empty.empty());
```

> **C++ Note:** `create_many()` and `make_many()` return `std::vector<M>` by value.
> Models are stored by value inside the vector, not via pointers, so copy semantics apply.
> For large batches, consider reserving space with `std::vector::reserve()` before passing
> the results to downstream code.

## Factory States

A "state" is a set of attribute overrides that customise the factory's defaults for a
specific scenario. Use `state()` to apply overrides on top of `definition()`. State
overrides take the highest priority — they always win over `definition()` and `sequence()`:

```cpp
// Create an admin user:
User admin = UserFactory{}
    .state({{"role", caramel::db::Value{std::string{"admin"}}}})
    .create(conn);
assert(admin.role() == "admin");
assert(!admin.name().empty()); // other attrs still come from definition()

// Create a suspended user:
User suspended = UserFactory{}
    .state({
        {"role",   caramel::db::Value{std::string{"user"}}},
        {"active", caramel::db::Value{int64_t{0}}},
    })
    .create(conn);

// Chain multiple state calls (each merge on top of the previous):
User superadmin = UserFactory{}
    .state({{"role", caramel::db::Value{std::string{"admin"}}}})
    .state({{"age",  caramel::db::Value{int64_t{45}}}})
    .create(conn);
```

You can also bake named states into a subclass for reuse across tests:

```cpp
class AdminUserFactory : public UserFactory {
public:
    Attrs definition() override {
        Attrs attrs = UserFactory::definition();
        attrs["role"] = caramel::db::Value{std::string{"admin"}};
        return attrs;
    }
};

User admin = AdminUserFactory{}.create(conn);
```

## Relationships in Factories

When a model has a foreign key to another model, create the related model first and pass its
id via the factory constructor or `state()`:

```cpp
class PostFactory : public caramel::db::Factory<Post> {
public:
    // Accept the owner's user_id at construction time.
    explicit PostFactory(int64_t user_id) : user_id_(user_id) {}

    Attrs definition() override {
        return {
            {"title",   caramel::db::Value{faker.sentence()}},
            {"body",    caramel::db::Value{faker.paragraph()}},
            {"user_id", caramel::db::Value{user_id_}},
        };
    }

private:
    int64_t user_id_;
};

// Create the owner first, then create posts for that owner:
User owner = UserFactory{}.create(conn);
auto posts = PostFactory{owner.id()}.count(3).create_many(conn);

for (const auto &p : posts)
    assert(p.integer("user_id") == owner.id());
```

Alternatively, create the related model inside `definition()` when the relationship is
always required:

```cpp
class CommentFactory : public caramel::db::Factory<Comment> {
public:
    explicit CommentFactory(caramel::db::Connection &conn, int64_t post_id)
        : conn_(conn), post_id_(post_id) {}

    Attrs definition() override {
        // Create a user for every comment.
        User author = UserFactory{}.create(conn_);
        return {
            {"body",    caramel::db::Value{faker.sentence()}},
            {"post_id", caramel::db::Value{post_id_}},
            {"user_id", caramel::db::Value{author.id()}},
        };
    }

private:
    caramel::db::Connection &conn_;
    int64_t post_id_;
};
```

> **C++ Note:** Unlike PHP Eloquent factories that resolve relationships lazily through a
> registry, Caramel factories are plain C++ objects. Pass the connection and foreign keys
> explicitly through the constructor. This keeps dependencies visible and avoids hidden
> global state.

## Using Factories in Tests

Factories are most commonly used inside test functions to set up database state. Use an
in-memory SQLite connection for fast, isolated tests:

```cpp
#include <caramel/database/connection.hpp>
#include <caramel/database/schema.hpp>
#include <caramel/database/factory.hpp>
#include "database/factories/UserFactory.hpp"

static caramel::db::Connection make_conn() {
    caramel::db::Connection conn(":memory:");
    caramel::db::Schema::create(conn, "users", [](caramel::db::Blueprint &t) {
        t.id();
        t.string("name");
        t.string("email");
        t.integer("age").nullable();
        t.string("role").nullable();
    });
    return conn;
}

static void test_user_creation() {
    auto conn = make_conn();

    // Create a single verified user:
    User user = UserFactory{}.create(conn);

    // Verify it exists in the DB:
    auto found = User::find(conn, user.id());
    assert(found.has_value());
    assert(found->name() == user.name());
}

static void test_admin_access() {
    auto conn = make_conn();

    User admin = UserFactory{}
        .state({{"role", caramel::db::Value{std::string{"admin"}}}})
        .create(conn);

    assert(admin.role() == "admin");
    // ... exercise admin-only code paths
}

int main() {
    test_user_creation();
    test_admin_access();
    std::cout << "All tests passed.\n";
}
```

## Sequences

A sequence applies incrementing per-model overrides across a batch. Use `sequence()` to
register a callback that receives a 1-based counter and returns an `Attrs` map:

```cpp
UserFactory f;
f.sequence([](int64_t i) -> caramel::db::Factory<User>::Attrs {
    return {{"name", caramel::db::Value{std::string{"User " + std::to_string(i)}}}};
});

User u1 = f.make();  // name == "User 1"
User u2 = f.make();  // name == "User 2"
User u3 = f.make();  // name == "User 3"

// Useful for generating unique values in create_many():
UserFactory g;
g.sequence([](int64_t i) -> caramel::db::Factory<User>::Attrs {
    return {{"email", caramel::db::Value{
        std::string{"user"} + std::to_string(i) + "@example.com"}}};
});
auto users = g.create_many(conn, 10);
// each user has a unique email: user1@example.com, user2@example.com, ...
```

**Priority order** (highest to lowest):
1. `state()` overrides — always win.
2. `sequence()` callback result — applied after definition, before state.
3. `definition()` defaults — base values.

```cpp
// state() wins over sequence():
UserFactory f2;
f2.sequence([](int64_t i) -> caramel::db::Factory<User>::Attrs {
    return {{"name", caramel::db::Value{std::string{"Seq " + std::to_string(i)}}}};
});
f2.state({{"name", caramel::db::Value{std::string{"Explicit"}}}});
User u = f2.make();
assert(u.name() == "Explicit");  // state wins
```

## Database Seeders

Seeders populate the database with initial or development data. Extend
`caramel::db::Seeder` and implement `run()`. Use `call<OtherSeeder>(conn)` to invoke
child seeders in order:

```cpp
#include <caramel/database/factory.hpp>

class UsersTableSeeder : public caramel::db::Seeder {
public:
    void run(caramel::db::Connection &conn) override {
        UserFactory{}.count(50).create_many(conn);
    }
};

class PostsTableSeeder : public caramel::db::Seeder {
public:
    void run(caramel::db::Connection &conn) override {
        // Create posts for each user:
        for (const auto &user : User::all(conn))
            PostFactory{user.id()}.count(3).create_many(conn);
    }
};

class DatabaseSeeder : public caramel::db::Seeder {
public:
    void run(caramel::db::Connection &conn) override {
        call<UsersTableSeeder>(conn);
        call<PostsTableSeeder>(conn);
    }
};

// Run via Artisan:
//   ./caramel db:seed
// Or programmatically:
// DatabaseSeeder{}.run(conn);
```

Run seeders with Artisan:

```bash
./caramel db:seed
```

> **C++ Note:** `call<S>(conn)` is a template method that instantiates `S` on the stack and
> calls `S::run(conn)`. It uses `static_assert` to verify that `S` derives from `Seeder` at
> compile time, catching misuse early.
