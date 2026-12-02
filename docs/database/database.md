# Database

Caramel provides a clean, driver-agnostic database layer inspired by Laravel's database component.
The core abstraction is `caramel::db::AbstractConnection`, which is implemented by three concrete
drivers: SQLite, MySQL, and PostgreSQL. All drivers share the same query interface, so you can swap
the underlying engine without changing application code.

## Supported Databases

| Driver    | Class                              | Default port |
|-----------|------------------------------------|--------------|
| SQLite    | `caramel::db::Connection`          | n/a (file)   |
| MySQL     | `caramel::db::MySQLConnection`     | 3306         |
| PostgreSQL| `caramel::db::PgConnection`        | 5432         |

SQLite is bundled with the framework and requires no external server. MySQL and PostgreSQL drivers
implement the respective wire protocols; a live server must be reachable at connection time.

## Configuration

Database connections are described by `caramel::db::ConnectionConfig` structs and registered with
a `caramel::db::DatabaseManager`. The recommended place for this is `config/database.hpp` in your
application.

```cpp
// config/database.hpp
#pragma once
#include <caramel/database/database_manager.hpp>

inline caramel::db::DatabaseManager make_database_manager() {
    caramel::db::DatabaseManager mgr;

    // Default SQLite connection (development / testing)
    mgr.add_connection("default", {
        .driver   = "sqlite",
        .database = "storage/app.db",
    });

    // MySQL connection
    mgr.add_connection("mysql", {
        .driver   = "mysql",
        .host     = "127.0.0.1",
        .port     = 3306,
        .username = "app_user",
        .password = "secret",
        .database = "my_app",
    });

    // PostgreSQL connection
    mgr.add_connection("pgsql", {
        .driver   = "pgsql",
        .host     = "db.example.com",
        .port     = 5432,
        .username = "app_user",
        .password = "secret",
        .database = "my_app",
    });

    return mgr;
}
```

> **C++ Note:** `ConnectionConfig` uses designated initializers (C++20). Fields not listed use
> their zero-initialized defaults (`port = 0` means use the driver default: 3306 for MySQL,
> 5432 for PostgreSQL).

## Obtaining a Connection

### Single Default Connection

```cpp
#include <caramel/database/database_manager.hpp>

caramel::db::DatabaseManager mgr;
mgr.add_connection("default", {.driver = "sqlite", .database = ":memory:"});

// Get the default connection (lazy-constructed on first call)
caramel::db::AbstractConnection &conn = mgr.connection();
```

### Named Connections

```cpp
caramel::db::AbstractConnection &mysql = mgr.connection("mysql");
caramel::db::AbstractConnection &pgsql = mgr.connection("pgsql");
```

Connections are cached: calling `mgr.connection("mysql")` twice returns the same object.

### Changing the Default

```cpp
mgr.add_connection("primary", {.driver = "sqlite", .database = "primary.db"});
mgr.set_default("primary");

// mgr.connection() now returns the "primary" connection
auto &conn = mgr.connection();
```

### Direct Construction (SQLite)

For scripts, tests, or simple applications you can open a SQLite connection directly without
going through `DatabaseManager`.

```cpp
#include <caramel/database/connection.hpp>

// Persistent file
caramel::db::Connection conn("storage/app.db");

// In-memory (useful for unit tests)
caramel::db::Connection mem(":memory:");
```

> **C++ Note:** `caramel::db::Connection` is RAII: it opens the database in the constructor and
> closes it in the destructor. It is move-only (no copy constructor).

## Running Raw Queries

The `AbstractConnection` interface exposes five primitive operations that map directly onto SQL
semantics. All accept a SQL string plus an optional vector of `caramel::db::Value` bindings.
Bindings prevent SQL injection and are adapted to the driver's placeholder syntax (`?` for SQLite
and MySQL, `$1/$2/...` for PostgreSQL).

### Selecting Rows

```cpp
// Return all matching rows
std::vector<caramel::db::Row> rows =
    conn.select("SELECT * FROM users WHERE active = ?", {caramel::db::Value{int64_t{1}}});

for (const auto &row : rows) {
    std::string name  = row.text("name");
    int64_t     age   = row.integer("age");
    double      score = row.real("score");
    bool        active = row.boolean("active");
}
```

### Selecting a Single Row

```cpp
std::optional<caramel::db::Row> row =
    conn.select_one("SELECT * FROM users WHERE email = ?",
                    {caramel::db::Value{std::string{"alice@example.com"}}});

if (row) {
    std::cout << row->text("name") << "\n";
}
```

### Inserting Rows

`insert()` returns the last-inserted row ID as `int64_t`.

```cpp
int64_t new_id = conn.insert(
    "INSERT INTO posts (title, body) VALUES (?, ?)",
    {caramel::db::Value{std::string{"Hello World"}},
     caramel::db::Value{std::string{"Post body here."}}}
);
```

### Executing Statements

`execute()` is used for DDL, UPDATE, and DELETE where no return value is needed.

```cpp
// CREATE TABLE
conn.execute(R"(
    CREATE TABLE sessions (
        id      TEXT PRIMARY KEY,
        payload TEXT NOT NULL,
        last_activity INTEGER
    )
)");

// UPDATE
conn.execute("UPDATE users SET last_login = ? WHERE id = ?",
             {caramel::db::Value{std::string{"2026-12-02"}},
              caramel::db::Value{int64_t{42}}});

// DELETE
conn.execute("DELETE FROM tokens WHERE expires_at < ?",
             {caramel::db::Value{std::string{"2026-01-01"}}});
```

### Checking Existence

```cpp
bool found = conn.exists("SELECT 1 FROM users WHERE email = ?",
                          {caramel::db::Value{std::string{"alice@example.com"}}});

if (!found) {
    // handle not found
}
```

## Transactions

Wrapping multiple statements in a transaction ensures that all succeed or all are rolled back
atomically.

### Automatic Transaction (Recommended)

Pass a callable to `transaction()`. If the callable throws, the transaction is rolled back
automatically; otherwise it commits.

```cpp
conn.transaction([&] {
    conn.execute("INSERT INTO orders (user_id, total) VALUES (?, ?)",
                 {caramel::db::Value{int64_t{1}},
                  caramel::db::Value{int64_t{9900}}});

    conn.execute("UPDATE inventory SET quantity = quantity - 1 WHERE product_id = ?",
                 {caramel::db::Value{int64_t{7}}});
    // If this throws, the INSERT above is also rolled back
});
```

### Manual Transaction Control

For more control you can begin, commit, and rollback explicitly.

```cpp
conn.begin_transaction();
try {
    conn.execute("INSERT INTO audit_log (action) VALUES (?)",
                 {caramel::db::Value{std::string{"login"}}});
    conn.execute("UPDATE users SET login_count = login_count + 1 WHERE id = ?",
                 {caramel::db::Value{int64_t{5}}});
    conn.commit_transaction();
} catch (...) {
    conn.rollback_transaction();
    throw;
}
```

### Savepoints (Nested Transactions)

Savepoints allow partial rollbacks within a larger transaction.

```cpp
conn.begin_transaction();

conn.execute("INSERT INTO orders (user_id) VALUES (?)", {caramel::db::Value{int64_t{1}}});

conn.savepoint("before_items");
try {
    conn.execute("INSERT INTO order_items (order_id, product_id) VALUES (?, ?)",
                 {caramel::db::Value{int64_t{1}}, caramel::db::Value{int64_t{99}}});
    conn.release_savepoint("before_items");
} catch (...) {
    conn.rollback_to_savepoint("before_items");
}

conn.commit_transaction();
```

## Multiple Database Connections

Using `DatabaseManager` you can maintain connections to multiple databases simultaneously and
switch between them on a per-query basis.

```cpp
caramel::db::DatabaseManager mgr;
mgr.add_connection("app",     {.driver = "sqlite", .database = "app.db"});
mgr.add_connection("reports", {.driver = "pgsql",
                               .host = "reporting.example.com",
                               .username = "reporter", .password = "secret",
                               .database = "reports_db"});

// Write to the application database
auto &app = mgr.connection("app");
app.execute("INSERT INTO events (name) VALUES (?)",
            {caramel::db::Value{std::string{"signup"}}});

// Read from the reporting database
auto &rpt = mgr.connection("reports");
auto rows = rpt.select("SELECT * FROM daily_summary WHERE date = ?",
                        {caramel::db::Value{std::string{"2026-12-02"}}});
```

### Disconnecting

```cpp
// Disconnect the default connection (next call to connection() will reconnect)
mgr.disconnect();

// Disconnect a specific named connection
mgr.disconnect("reports");
```

## Connection Pooling

The `DatabaseManager` maintains one live connection per named entry. It does not currently
implement a multi-connection pool; each named connection is opened lazily on the first request
and kept alive until `disconnect()` is called or the manager is destroyed.

For high-throughput applications requiring true pooling, instantiate multiple `DatabaseManager`
instances or manage a pool of `AbstractConnection` pointers manually.

> **C++ Note:** `AbstractConnection` is non-copyable. Store references or `std::unique_ptr` values
> rather than copies. `DatabaseManager` owns its connections via `std::unique_ptr<AbstractConnection>`.

## Database Error Handling

All driver errors throw `caramel::db::DatabaseError`, which derives from `std::runtime_error`.

```cpp
#include <caramel/database/abstract_connection.hpp>

try {
    conn.execute("INVALID SQL");
} catch (const caramel::db::DatabaseError &e) {
    std::cerr << "Database error: " << e.what() << "\n";
}
```

## Database CLI Commands

Caramel provides Artisan-style CLI commands for common database operations.

### Seeding

```bash
# Run the default DatabaseSeeder
./caramel db:seed

# Run a specific seeder class
./caramel db:seed --class=UserSeeder
```

### Wiping

```bash
# Drop all tables and re-run all migrations
./caramel db:wipe
```

See the [Migrations](migrations.md) and [Seeding](seeding.md) documentation for the full set of
migration and seeding commands.
