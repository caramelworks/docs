# Migrations

Migrations are version-controlled schema definitions that allow your team to evolve the database
schema in a structured, reproducible way. Caramel migrations are C++ classes that inherit from
`caramel::db::Migration` and implement two methods: `up()` to apply the change and `down()` to
reverse it. The `caramel::db::Migrator` class tracks which migrations have run using a
`caramel_migrations` table in the database.

## Creating a Migration

Use the Artisan CLI to generate a migration stub:

```bash
# Create a migration for a new table
./caramel make:migration create_users_table

# Create a migration that modifies an existing table
./caramel make:migration add_verified_at_to_users
```

This generates a file in `database/migrations/` with the class scaffold pre-filled.

## Migration Structure

Every migration class must:

1. Inherit from `caramel::db::Migration`
2. Implement `name()` returning a unique identifier string (matches the file name convention)
3. Implement `up(Connection &conn)` to apply the schema change
4. Implement `down(Connection &conn)` to reverse it

```cpp
// database/migrations/2026_01_01_000001_create_users_table.hpp
#pragma once
#include <caramel/database/migration.hpp>
#include <caramel/database/schema.hpp>

class CreateUsersTable : public caramel::db::Migration {
  public:
    std::string name() const override {
        return "2026_01_01_000001_create_users_table";
    }

    void up(caramel::db::Connection &conn) override {
        caramel::db::Schema::create(conn, "users", [](caramel::db::Blueprint &t) {
            t.id();
            t.string("name");
            t.string("email").unique();
            t.string("password");
            t.timestamp("email_verified_at").nullable();
            t.timestamps();
        });
    }

    void down(caramel::db::Connection &conn) override {
        caramel::db::Schema::drop_if_exists(conn, "users");
    }
};
```

> **C++ Note:** The `name()` string must be globally unique across all registered migrations.
> The `Migrator` uses it as the primary key in `caramel_migrations`. A timestamp prefix
> (`YYYY_MM_DD_HHMMSS_`) is the conventional format.

## Schema::create()

Use `Schema::create()` to define a new table. The second argument is a callback receiving a
`Blueprint` reference.

```cpp
caramel::db::Schema::create(conn, "products", [](caramel::db::Blueprint &t) {
    t.id();                          // INTEGER PRIMARY KEY AUTOINCREMENT
    t.string("name");                // TEXT NOT NULL
    t.text("description").nullable();
    t.integer("price");
    t.integer("stock").default_value(int64_t{0});
    t.boolean("active").default_value(int64_t{1});
    t.timestamps();                  // created_at TEXT, updated_at TEXT
});
```

## Schema::table() — Modifying Existing Tables

Add columns to an existing table using `Schema::add_column()`. SQLite supports `ALTER TABLE
ADD COLUMN`; dropped or renamed columns require a table rebuild.

```cpp
// Add a nullable column to an existing table
caramel::db::Schema::add_column(conn, "users", [](caramel::db::Blueprint &t) {
    t.string("profile_photo_path").nullable();
});

// Add a column with a default value
caramel::db::Schema::add_column(conn, "orders", [](caramel::db::Blueprint &t) {
    t.string("status").default_value("pending");
});
```

## Schema::drop() / Schema::drop_if_exists()

```cpp
// Drop a table, errors if it does not exist
caramel::db::Schema::drop(conn, "old_tokens");

// Drop a table only if it exists (safe for down() methods)
caramel::db::Schema::drop_if_exists(conn, "sessions");
```

## Schema::rename()

```cpp
caramel::db::Schema::rename(conn, "user_profiles", "profiles");
```

## Schema::has_table() / Schema::has_column()

Useful for conditional migrations:

```cpp
if (!caramel::db::Schema::has_table(conn, "cache")) {
    caramel::db::Schema::create(conn, "cache", [](caramel::db::Blueprint &t) {
        t.string("key").not_null().unique();
        t.text("value");
        t.integer("expiration");
    });
}

if (!caramel::db::Schema::has_column(conn, "users", "two_factor_secret")) {
    caramel::db::Schema::add_column(conn, "users", [](caramel::db::Blueprint &t) {
        t.text("two_factor_secret").nullable();
    });
}
```

## Column Types

The `Blueprint` class provides methods for each column type. All methods return a `Blueprint &`
for chaining with modifiers.

### Integer Types

```cpp
t.id();                        // INTEGER PRIMARY KEY AUTOINCREMENT (always named "id")
t.id("user_id");               // INTEGER PRIMARY KEY AUTOINCREMENT with custom name
t.integer("view_count");       // INTEGER
t.big_integer("file_size");    // INTEGER (SQLite stores all ints as 64-bit)
t.tiny_integer("rating");      // INTEGER (conventionally 0-255)
t.boolean("is_active");        // INTEGER (0 or 1)
```

### Floating-Point Types

```cpp
t.real("latitude");            // REAL
t.double_("price");            // REAL
t.float_("score");             // REAL
```

### Text Types

```cpp
t.string("name");              // TEXT (optional length hint, ignored by SQLite)
t.string("code", 6);           // TEXT (length hint documented but not enforced)
t.text("body");                // TEXT
t.long_text("content");        // TEXT
t.json("metadata");            // TEXT (store JSON as a string)
```

### Binary

```cpp
t.blob("avatar");              // BLOB
```

### Timestamps and Dates

```cpp
t.timestamp("published_at");   // TEXT (store ISO 8601 strings)
t.timestamps();                // Adds created_at TEXT + updated_at TEXT (both nullable)
t.soft_deletes();              // Adds deleted_at TEXT (nullable)
```

### Foreign Keys

```cpp
t.foreign_id("user_id");       // INTEGER (stores the referenced ID)
t.foreign_id("post_id");       // INTEGER
```

> **C++ Note:** SQLite does not enforce foreign key constraints unless `PRAGMA foreign_keys = ON`
> is set. `foreign_id()` creates an `INTEGER` column only; enforcing referential integrity is the
> application's responsibility or requires enabling the pragma explicitly.

## Column Modifiers

Modifiers are chained after the column definition and always apply to the most recently defined
column.

### nullable()

Marks the column as nullable (the default for most columns). Chain `not_null()` to make it
required.

```cpp
t.string("bio").nullable();        // TEXT (nullable — same as default)
t.string("email").not_null();      // TEXT NOT NULL
```

### default_value()

```cpp
t.integer("score").default_value(int64_t{0});        // DEFAULT 0
t.string("status").default_value("pending");          // DEFAULT pending
t.boolean("active").default_value(int64_t{1});        // DEFAULT 1
```

### unique()

Adds a `UNIQUE` constraint on the column.

```cpp
t.string("email").unique();        // TEXT UNIQUE
t.string("username").unique();
```

## Creating Indexes

Use `index()` and `unique_index()` on the Blueprint to create multi-column or single-column indexes.

```cpp
caramel::db::Schema::create(conn, "sessions", [](caramel::db::Blueprint &t) {
    t.id();
    t.string("token");
    t.integer("user_id");
    t.timestamp("last_activity").nullable();

    // Single-column index (auto-named)
    t.index({"user_id"});

    // Multi-column composite index with explicit name
    t.index({"user_id", "last_activity"}, "sessions_user_activity_idx");

    // Unique index
    t.unique_index({"token"}, "sessions_token_unique");
});
```

## Foreign Keys

Declare foreign key relationships using `foreign_id()` and enforce them with SQL or via PRAGMA:

```cpp
// In up()
caramel::db::Schema::create(conn, "posts", [](caramel::db::Blueprint &t) {
    t.id();
    t.foreign_id("user_id");                   // INTEGER referencing users.id
    t.string("title");
    t.text("body").nullable();
    t.timestamps();

    t.index({"user_id"}, "posts_user_id_idx");
});

// Enable foreign key enforcement for the connection (SQLite)
conn.execute("PRAGMA foreign_keys = ON");
```

## A Complete Migration Example

```cpp
// database/migrations/2026_06_15_000001_create_blog_tables.hpp
#pragma once
#include <caramel/database/migration.hpp>
#include <caramel/database/schema.hpp>

class CreateBlogTables : public caramel::db::Migration {
  public:
    std::string name() const override {
        return "2026_06_15_000001_create_blog_tables";
    }

    void up(caramel::db::Connection &conn) override {
        // Categories table
        caramel::db::Schema::create(conn, "categories", [](caramel::db::Blueprint &t) {
            t.id();
            t.string("name").not_null().unique();
            t.string("slug").not_null().unique();
            t.timestamps();
        });

        // Posts table
        caramel::db::Schema::create(conn, "posts", [](caramel::db::Blueprint &t) {
            t.id();
            t.foreign_id("user_id");
            t.foreign_id("category_id");
            t.string("title");
            t.string("slug").unique();
            t.long_text("body");
            t.timestamp("published_at").nullable();
            t.boolean("featured").default_value(int64_t{0});
            t.timestamps();
            t.soft_deletes();

            t.index({"user_id"}, "posts_user_id_idx");
            t.index({"category_id"}, "posts_category_id_idx");
            t.index({"published_at"}, "posts_published_at_idx");
        });

        // Tags table
        caramel::db::Schema::create(conn, "tags", [](caramel::db::Blueprint &t) {
            t.id();
            t.string("name").unique();
        });

        // Pivot: post_tag
        caramel::db::Schema::create(conn, "post_tag", [](caramel::db::Blueprint &t) {
            t.foreign_id("post_id");
            t.foreign_id("tag_id");
            t.unique_index({"post_id", "tag_id"}, "post_tag_unique");
        });
    }

    void down(caramel::db::Connection &conn) override {
        caramel::db::Schema::drop_if_exists(conn, "post_tag");
        caramel::db::Schema::drop_if_exists(conn, "tags");
        caramel::db::Schema::drop_if_exists(conn, "posts");
        caramel::db::Schema::drop_if_exists(conn, "categories");
    }
};
```

## Registering and Running Migrations

Instantiate a `Migrator`, register migrations in chronological order, then call `run()`.

```cpp
#include <caramel/database/migration.hpp>
#include "database/migrations/2026_01_01_000001_create_users_table.hpp"
#include "database/migrations/2026_06_15_000001_create_blog_tables.hpp"

caramel::db::Connection conn("storage/app.db");
caramel::db::Migrator migrator(conn);

migrator
    .add<CreateUsersTable>()
    .add<CreateBlogTables>();

int executed = migrator.run();
std::cout << executed << " migration(s) ran.\n";
```

`run()` skips migrations that have already been recorded in `caramel_migrations` and returns
the count of newly-executed migrations.

## CLI Commands

### Running Migrations

```bash
# Run all pending migrations
./caramel migrate
```

### Rolling Back

```bash
# Roll back the last migration
./caramel migrate:rollback

# Roll back the last 3 migrations
./caramel migrate:rollback --step=3
```

### Fresh Migrate

Drops all tables and re-runs every migration from scratch.

```bash
./caramel migrate:fresh

# Fresh + seed
./caramel migrate:fresh --seed
```

### Migration Status

Lists each migration and whether it has been run.

```bash
./caramel migrate:status
```

Example output:

```
Migration name                                 | Status
-----------------------------------------------|--------
2026_01_01_000001_create_users_table           | Ran
2026_06_15_000001_create_blog_tables           | Ran
2026_12_01_000001_add_two_factor_to_users      | Pending
```

## Programmatic Rollback and Reset

```cpp
// Roll back the last migration
int rolled = migrator.rollback(1);

// Roll back the last 3 migrations
migrator.rollback(3);

// Roll back all migrations in reverse order
migrator.reset();

// Inspect state programmatically
std::vector<std::string> ran     = migrator.ran_migrations();
std::vector<std::string> pending = migrator.pending_migrations();
```

> **C++ Note:** `Migrator` wraps each `up()` and `down()` call in a transaction automatically.
> If a migration throws, the entire migration is rolled back and the exception propagates.
> This prevents partially-applied schema changes from corrupting the database state.
