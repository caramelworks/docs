# Seeding

Database seeders allow you to populate your database with test or initial data. Caramel provides
two cooperating abstractions: `caramel::db::Factory<M>` for generating model instances with
randomized attributes, and `caramel::db::Seeder` as the base class for seeder classes. Both are
defined in `<caramel/database/factory.hpp>`.

## Overview

The seeding workflow:

1. Define a `Factory` subclass for each model, specifying its default attributes.
2. Define `Seeder` subclasses that call factories (or insert rows directly) to populate tables.
3. Run seeders from the CLI or programmatically.

## Creating a Seeder

Use the CLI to generate a seeder stub:

```bash
./caramel make:seeder UserSeeder
./caramel make:seeder PostSeeder
./caramel make:seeder DatabaseSeeder
```

This creates a file in `database/seeders/` with the class scaffold.

## Seeder Structure

A seeder inherits from `caramel::db::Seeder` and overrides the `run()` method, which receives a
reference to the active `Connection`.

```cpp
// database/seeders/UserSeeder.hpp
#pragma once
#include <caramel/database/factory.hpp>
#include "app/Models/User.hpp"
#include "database/factories/UserFactory.hpp"

class UserSeeder : public caramel::db::Seeder {
  public:
    void run(caramel::db::Connection &conn) override {
        UserFactory{}.count(10).create_many(conn);
    }
};
```

## Creating a Model Factory

Factories inherit from `caramel::db::Factory<M>` where `M` is the model type. Override
`definition()` to return a map of default attribute values. Use the built-in `faker` member
to generate realistic random data.

```cpp
// database/factories/UserFactory.hpp
#pragma once
#include <caramel/database/factory.hpp>
#include "app/Models/User.hpp"

class UserFactory : public caramel::db::Factory<User> {
  public:
    Attrs definition() override {
        return {
            {"name",     caramel::db::Value{faker.name()}},
            {"email",    caramel::db::Value{faker.email()}},
            {"password", caramel::db::Value{std::string{"hashed_secret"}}},
            {"role",     caramel::db::Value{std::string{"user"}}},
        };
    }
};
```

> **C++ Note:** `Attrs` is a type alias for
> `std::unordered_map<std::string, caramel::db::Value>`, declared inside `Factory<M>`.
> `faker` is a `protected` member of type `caramel::db::Faker` with its own `std::mt19937_64`
> RNG seeded from `std::random_device`.

### Faker Reference

The `Faker` helper provides methods for generating realistic data:

```cpp
faker.name()                // "Alice Smith"
faker.first_name()          // "Alice"
faker.last_name()           // "Smith"
faker.email()               // "alice.4291@example.com"
faker.username()            // "alice42"
faker.uuid()                // "550e8400-e29b-41d4-a716-446655440000"
faker.word()                // "mango"
faker.sentence()            // "Orange banana cherry."
faker.paragraph()           // Three sentences
faker.number_between(1, 100)       // random int64_t in [1, 100]
faker.real_between(0.0, 1.0)       // random double in [0.0, 1.0]
faker.boolean()                    // true or false
faker.date_this_year()             // "2026-07-14"
```

## Using Factories in Seeders

### make() — Unsaved Instance

Creates a model instance with factory attributes but does not persist it to the database.
Useful for in-memory testing without a database round-trip.

```cpp
User user = UserFactory{}.make();
// user.exists() == false; not in database
```

### create() — Persisted Instance

Creates and saves a single model, returning the saved instance with its auto-assigned `id`.

```cpp
caramel::db::Connection conn("storage/app.db");

User admin = UserFactory{}
    .state({{"role", caramel::db::Value{std::string{"admin"}}}})
    .create(conn);
// admin.id() > 0; admin.role() == "admin"
```

### make_many() — Multiple Unsaved Instances

```cpp
std::vector<User> users = UserFactory{}.make_many(5);
// 5 User objects, none persisted
```

### create_many() — Multiple Persisted Instances

Use `.count(n)` before `create_many()` or pass `n` directly:

```cpp
// Using count()
std::vector<User> users = UserFactory{}.count(20).create_many(conn);

// Passing n explicitly (overrides count())
std::vector<User> users = UserFactory{}.create_many(conn, 20);
```

## State Overrides

`state()` merges attribute overrides on top of `definition()`. It has the highest priority:
overrides applied via `state()` beat anything from `definition()` or `sequence()`.

```cpp
// Create an admin user
User admin = UserFactory{}
    .state({{"role", caramel::db::Value{std::string{"admin"}}}})
    .create(conn);

// Create a suspended user with a known email
User suspended = UserFactory{}
    .state({
        {"email",  caramel::db::Value{std::string{"banned@example.com"}}},
        {"active", caramel::db::Value{int64_t{0}}},
    })
    .create(conn);
```

## Sequences

`sequence()` registers a callback that receives a 1-based counter and returns an `Attrs` map
merged into each successive `make()` or `create()` call. This is ideal for ensuring unique values.

```cpp
UserFactory f;
f.sequence([](int64_t i) -> caramel::db::Factory<User>::Attrs {
    return {{"name", caramel::db::Value{"User " + std::to_string(i)}}};
});

User u1 = f.make();  // u1.name() == "User 1"
User u2 = f.make();  // u2.name() == "User 2"
User u3 = f.make();  // u3.name() == "User 3"
```

Sequences are especially useful when seeding tables with unique-indexed columns:

```cpp
UserFactory f;
f.count(50).sequence([](int64_t i) -> caramel::db::Factory<User>::Attrs {
    return {{"email", caramel::db::Value{"user" + std::to_string(i) + "@example.com"}}};
});
auto users = f.create_many(conn);
```

> **C++ Note:** Priority order (highest wins): `state()` overrides > `sequence()` output >
> `definition()` defaults. This matches Laravel's factory override semantics.

## Factories with Constructor Arguments

When a factory requires context (such as a foreign key), use a constructor parameter:

```cpp
// database/factories/PostFactory.hpp
#pragma once
#include <caramel/database/factory.hpp>
#include "app/Models/Post.hpp"

class PostFactory : public caramel::db::Factory<Post> {
  public:
    explicit PostFactory(int64_t user_id) : user_id_(user_id) {}

    Attrs definition() override {
        return {
            {"title",      caramel::db::Value{faker.sentence()}},
            {"body",       caramel::db::Value{faker.paragraph()}},
            {"user_id",    caramel::db::Value{user_id_}},
            {"published",  caramel::db::Value{int64_t{1}}},
        };
    }

  private:
    int64_t user_id_;
};
```

Usage in a seeder:

```cpp
class PostSeeder : public caramel::db::Seeder {
  public:
    void run(caramel::db::Connection &conn) override {
        // Create a user, then create posts owned by that user
        User author = UserFactory{}.create(conn);
        PostFactory{author.id()}.count(5).create_many(conn);
    }
};
```

## Calling Other Seeders

The `Seeder` base class provides a `call<S>()` template method that instantiates and runs
another seeder. Use this in a root `DatabaseSeeder` to orchestrate the full seeding pipeline.

```cpp
// database/seeders/DatabaseSeeder.hpp
#pragma once
#include <caramel/database/factory.hpp>
#include "database/seeders/UserSeeder.hpp"
#include "database/seeders/PostSeeder.hpp"
#include "database/seeders/CategorySeeder.hpp"

class DatabaseSeeder : public caramel::db::Seeder {
  public:
    void run(caramel::db::Connection &conn) override {
        call<UserSeeder>(conn);
        call<CategorySeeder>(conn);
        call<PostSeeder>(conn);
    }
};
```

> **C++ Note:** `call<S>(conn)` requires that `S` is default-constructible and derives from
> `caramel::db::Seeder`. The `static_assert` inside `call<S>()` enforces the base class
> requirement at compile time.

## Inserting Rows Directly in Seeders

For simple seed data that does not need a full model factory, use `caramel::db::table()` or
the connection directly inside `run()`.

```cpp
class RoleSeeder : public caramel::db::Seeder {
  public:
    void run(caramel::db::Connection &conn) override {
        // Using QueryBuilder
        caramel::db::table(conn, "roles").insert({
            {"name", caramel::db::Value{std::string{"admin"}}},
            {"label", caramel::db::Value{std::string{"Administrator"}}},
        });
        caramel::db::table(conn, "roles").insert({
            {"name",  caramel::db::Value{std::string{"editor"}}},
            {"label", caramel::db::Value{std::string{"Editor"}}},
        });
        caramel::db::table(conn, "roles").insert({
            {"name",  caramel::db::Value{std::string{"viewer"}}},
            {"label", caramel::db::Value{std::string{"Viewer"}}},
        });
    }
};
```

For bulk inserts, use the connection's `execute()` directly:

```cpp
class SettingsSeeder : public caramel::db::Seeder {
  public:
    void run(caramel::db::Connection &conn) override {
        conn.execute("DELETE FROM settings"); // clear before seeding
        conn.execute(R"(
            INSERT INTO settings (key, value) VALUES
                ('app_name',    'My Application'),
                ('maintenance', '0'),
                ('version',     '1.0.0')
        )");
    }
};
```

## A Complete Seeding Example

```cpp
// database/factories/UserFactory.hpp
#pragma once
#include <caramel/database/factory.hpp>
#include "app/Models/User.hpp"

class UserFactory : public caramel::db::Factory<User> {
  public:
    Attrs definition() override {
        return {
            {"name",       caramel::db::Value{faker.name()}},
            {"email",      caramel::db::Value{faker.email()}},
            {"password",   caramel::db::Value{std::string{"password"}}},
            {"role",       caramel::db::Value{std::string{"user"}}},
            {"created_at", caramel::db::Value{faker.date_this_year()}},
        };
    }
};

// database/seeders/UserSeeder.hpp
#pragma once
#include <caramel/database/factory.hpp>
#include "database/factories/UserFactory.hpp"

class UserSeeder : public caramel::db::Seeder {
  public:
    void run(caramel::db::Connection &conn) override {
        // Create one admin
        UserFactory{}
            .state({{"role", caramel::db::Value{std::string{"admin"}}}})
            .create(conn);

        // Create 50 regular users with unique emails via sequence
        UserFactory f;
        f.count(50).sequence([](int64_t i) -> caramel::db::Factory<User>::Attrs {
            return {{"email", caramel::db::Value{
                "user" + std::to_string(i) + "@example.com"}}};
        });
        f.create_many(conn);
    }
};

// database/seeders/PostSeeder.hpp
#pragma once
#include <caramel/database/factory.hpp>
#include "database/factories/PostFactory.hpp"
#include "app/Models/User.hpp"

class PostSeeder : public caramel::db::Seeder {
  public:
    void run(caramel::db::Connection &conn) override {
        // Give every user 3 posts
        auto users = User::all(conn);
        for (const auto &user : users) {
            PostFactory{user.id()}.count(3).create_many(conn);
        }
    }
};

// database/seeders/DatabaseSeeder.hpp
#pragma once
#include <caramel/database/factory.hpp>
#include "database/seeders/UserSeeder.hpp"
#include "database/seeders/PostSeeder.hpp"

class DatabaseSeeder : public caramel::db::Seeder {
  public:
    void run(caramel::db::Connection &conn) override {
        call<UserSeeder>(conn);
        call<PostSeeder>(conn);
    }
};
```

## Running Seeders

### Via CLI

```bash
# Run the default DatabaseSeeder
./caramel db:seed

# Run a specific seeder by class name
./caramel db:seed --class=UserSeeder

# Fresh migrate then seed
./caramel migrate:fresh --seed
```

### Programmatically

```cpp
#include "database/seeders/DatabaseSeeder.hpp"

caramel::db::Connection conn("storage/app.db");

DatabaseSeeder seeder;
seeder.run(conn);
```

Run a specific seeder without going through `DatabaseSeeder`:

```cpp
UserSeeder{}.run(conn);
PostSeeder{}.run(conn);
```

## Idempotent Seeders

For seeders that may be run multiple times (e.g. in a CI pipeline), guard inserts with an
existence check:

```cpp
class RoleSeeder : public caramel::db::Seeder {
  public:
    void run(caramel::db::Connection &conn) override {
        const std::vector<std::string> roles = {"admin", "editor", "viewer"};

        for (const auto &role : roles) {
            bool exists = conn.exists(
                "SELECT 1 FROM roles WHERE name = ?",
                {caramel::db::Value{role}});

            if (!exists) {
                caramel::db::table(conn, "roles").insert({
                    {"name", caramel::db::Value{role}},
                });
            }
        }
    }
};
```

> **C++ Note:** Unlike migrations (which track state in `caramel_migrations`), seeders have no
> built-in idempotency mechanism. Calling `run()` a second time will insert duplicate rows unless
> you guard against it, as shown above, or truncate the table before seeding.
