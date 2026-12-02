# Caramel Scout

Caramel Scout provides a simple, driver-based solution for adding full-text search to your Caramel ORM models. Using the `Searchable<Derived>` CRTP mixin, Scout keeps a search index automatically synchronized with your database records. The default engine uses **SQLite FTS5**, which requires no external services and works out-of-the-box. Additional engines (Meilisearch, Algolia) follow the same `Engine` interface and can be dropped in as drivers.

---

## Installation

Install Scout using the Caramel CLI:

```bash
caramel install scout
```

This single command:

1. Adds `caramel/scout` to `caramel.json`
2. Fetches the package source via CMake FetchContent
3. Auto-registers `ScoutServiceProvider` in `bootstrap/providers.cpp`
4. Publishes the default config to `config/scout.hpp`
5. Re-configures the CMake build to link `Caramel::scout`

After installation, include the umbrella header:

```cpp
#include <caramel/scout/scout.hpp>
```

### Removing Scout

```bash
caramel remove scout
```

This unlinks the package from the build. Any published config files remain in your project.

---

## Configuration

Scout's configuration is published to `config/scout.hpp` during installation. Open that file to customize the search driver and index settings:

```cpp
// config/scout.hpp — customize as needed
#pragma once
#include <caramel/scout/config.hpp>

inline void configure_scout(caramel::scout::ScoutConfig& config) {
    // The search engine driver: "sqlite" (default). Future: "meilisearch", "algolia".
    config.driver = "sqlite";

    // Optional prefix applied to all index names (useful for multi-tenant setups).
    config.prefix = "";

    // Index models synchronously on save (true) or via a queue (false, default).
    config.queue = false;

    // SQLite-specific: path to the database file used for search indexes.
    // Defaults to ":memory:" — set to a file path for persistence.
    config.sqlite.database = "storage/search.sqlite";
}
```

> **C++ Note:** Unlike Laravel's PHP arrays, Scout config is a typed `ScoutConfig` struct. The compiler will catch typos in field names at compile time. The `configure_scout` function is called during application bootstrap.

---

## Making Models Searchable

### The `Searchable<Derived>` Mixin

Add the `caramel::scout::Searchable<Derived>` CRTP mixin to any ORM model to make it searchable. The mixin requires that the model also inherits from `caramel::db::Model<Derived>`.

```cpp
#include <caramel/scout/scout.hpp>
#include <caramel/database/model.hpp>

struct Post : caramel::db::Model<Post>,
              caramel::scout::Searchable<Post> {

    static std::string table() { return "posts"; }

    // Typed accessors
    std::string title()   const { return string("title"); }
    std::string body()    const { return string("body"); }
    std::string status()  const { return string("status"); }

    // Mutators
    void set_title(const std::string& v)  { fill("title",  caramel::db::Value{v}); }
    void set_body(const std::string& v)   { fill("body",   caramel::db::Value{v}); }
    void set_status(const std::string& v) { fill("status", caramel::db::Value{v}); }

    // Declare which columns the FTS index will contain.
    // Used by Post::create_search_index() to set up the FTS table schema.
    static std::vector<std::string> searchable_columns() {
        return {"title", "body"};
    }

    // Control which fields are stored in the search index.
    // Default (without override): indexes all model attributes.
    std::unordered_map<std::string, std::string> to_searchable_array() const {
        return {
            {"title", title()},
            {"body",  body()},
        };
    }
};
```

> **C++ Note:** In Laravel, `Searchable` is a PHP trait mixed in with `use Searchable`. In Caramel, it is a C++ CRTP class template — `Searchable<Post>` — listed as a base class alongside `Model<Post>`. The same method names apply (`to_searchable_array`, `searchable_as`, `searchable_columns`), but they are real C++ virtual-free member functions.

### Customizing the Index Name

By default, Scout uses the model's table name as the index name. Override `searchable_as()` to use a custom name:

```cpp
using namespace caramel::scout;

struct Post : caramel::db::Model<Post>, Searchable<Post> {
    static std::string table() { return "posts"; }

    // Use a custom FTS index name instead of "posts"
    std::string searchable_as() const { return "posts_fts"; }
};
```

### Configuring Searchable Data

Override `to_searchable_array()` to control exactly which fields are stored in the index. Only the fields you include here are searchable:

```cpp
struct Order : caramel::db::Model<Order>, Searchable<Order> {
    static std::string table() { return "orders"; }

    std::string reference()      const { return string("reference"); }
    std::string customer_name()  const { return string("customer_name"); }
    std::string notes()          const { return string("notes"); }

    static std::vector<std::string> searchable_columns() {
        return {"reference", "customer_name", "notes"};
    }

    // Only index reference and customer_name; exclude internal notes
    std::unordered_map<std::string, std::string> to_searchable_array() const {
        return {
            {"reference",     reference()},
            {"customer_name", customer_name()},
        };
    }
};
```

---

## Search Engines

### SQLite Engine (Default)

`SqliteEngine` uses SQLite's built-in **FTS5** extension. It stores each model type in its own virtual FTS5 table and supports full-text queries including phrases, prefix search, and boolean operators.

```cpp
#include <caramel/scout/scout.hpp>
#include <caramel/database/connection.hpp>

using namespace caramel::scout;
using namespace caramel::db;

Connection conn("storage/app.sqlite");
SqliteEngine engine(conn);
```

The engine holds a reference to the `Connection` and executes all FTS operations against it. You may use the same connection as your main application database, or a separate dedicated database file (configured via `config.sqlite.database`).

> **C++ Note:** `SqliteEngine` is backed by SQLite's FTS5 virtual table mechanism (`CREATE VIRTUAL TABLE ... USING fts5(...)`). Queries use FTS5 `MATCH` syntax and results are ordered by FTS5's built-in BM25 `rank`. No external search service is required.

### Custom Engine

Implement the abstract `Engine` interface to integrate a third-party search service:

```cpp
#include <caramel/scout/engine.hpp>

class MeilisearchEngine : public caramel::scout::Engine {
public:
    explicit MeilisearchEngine(const std::string& host, const std::string& api_key)
        : host_(host), api_key_(api_key) {}

    void create_index(const std::string& index_name,
                      const std::vector<std::string>& columns) override {
        // POST /indexes to Meilisearch HTTP API
    }

    void delete_index(const std::string& index_name) override {
        // DELETE /indexes/{index_name}
    }

    void update(const std::string& index_name,
                int64_t id,
                const std::unordered_map<std::string, std::string>& fields) override {
        // PUT /indexes/{index_name}/documents
    }

    void delete_(const std::string& index_name, int64_t id) override {
        // DELETE /indexes/{index_name}/documents/{id}
    }

    void flush(const std::string& index_name) override {
        // DELETE /indexes/{index_name}/documents
    }

    std::vector<int64_t> search(const std::string& index_name,
                                const std::string& query,
                                int limit = -1,
                                int offset = 0) override {
        // POST /indexes/{index_name}/search, return matching IDs
        return {};
    }

    int64_t count(const std::string& index_name, const std::string& query) override {
        // POST /indexes/{index_name}/search with estimatedTotalHits
        return 0;
    }

private:
    std::string host_;
    std::string api_key_;
};
```

---

## Indexing

### Setting Up the Index

Before you can search, you must create the FTS index table in the database. Call `create_search_index()` once — typically in a migration or at application boot:

```cpp
#include <caramel/scout/scout.hpp>
#include <caramel/database/connection.hpp>

using namespace caramel::scout;
using namespace caramel::db;

Connection conn("storage/app.sqlite");
SqliteEngine engine(conn);

// Uses Post::searchable_columns() to determine the FTS table schema
Post::create_search_index(engine, conn);
```

If `searchable_columns()` is not overridden on the model, pass the column list explicitly:

```cpp
// Explicit column list — overrides searchable_columns()
Post::create_search_index(engine, conn, {"title", "body", "excerpt"});
```

`create_search_index` is idempotent — it uses `CREATE VIRTUAL TABLE IF NOT EXISTS` internally and is safe to call more than once.

### Indexing Existing Records

After creating the index, populate it with all existing database records using `make_all_searchable()`:

```cpp
// Fetches all Post records and indexes each one
Post::make_all_searchable(engine, conn);
```

This calls `to_searchable_array()` on each model instance and adds the document to the FTS index.

> **C++ Note:** `make_all_searchable()` loads all records into memory via `Model::all()`. For large tables, consider batching records manually using `Model::query(conn).skip(n).take(m).get()` and calling `search_index_model(engine)` on each batch.

### Indexing a Single Record

To index one model instance — for example, after a create or update — call `search_index_model()`:

```cpp
Post post;
post.fill("title", Value{std::string("Hello, World")});
post.fill("body",  Value{std::string("My first post about greetings")});
post.save(conn);

post.search_index_model(engine);  // adds/updates this document in the index
```

### Removing from the Index

Remove a specific record from the index:

```cpp
post.remove_from_search(engine);
```

Remove all records from the index (clears all documents, keeps the FTS table):

```cpp
Post::remove_all_from_search(engine);
```

Drop the FTS index table entirely:

```cpp
Post::delete_search_index(engine);
```

---

## Keeping the Index in Sync

### Automatic Indexing via `observe<Model>()`

Scout provides a free function `caramel::scout::observe<Model>()` that hooks into the model's `ObserverBus` to automatically index on save and de-index on delete. Call it once during application boot:

```cpp
#include <caramel/scout/scout.hpp>

using namespace caramel::scout;

// In bootstrap or service provider boot():
observe<Post>(engine);
observe<Order>(engine);
```

After this call, every `Model::save()` will trigger `search_index_model(engine)` and every model delete will trigger `remove_from_search(engine)` — no manual calls needed.

> **C++ Note:** In Laravel, `Searchable` hooks into Eloquent's model observer system automatically. In Caramel, you wire this up explicitly with `caramel::scout::observe<Post>(engine)`. This keeps the coupling visible and testable. The `ObserverBus<Model>` is a static registry of callbacks keyed by model type.

### Manual Indexing

If you prefer full control, skip `observe()` and call indexing methods directly after mutations:

```cpp
// After creating a record
auto post = /* ... */;
post.save(conn);
post.search_index_model(engine);

// After deleting a record
post.remove_from_search(engine);
```

---

## Searching

### Basic Search

Use `Model::search()` to build a search query. The method returns a fluent `SearchBuilder<Model>` that you can chain before executing with `.get()`:

```cpp
#include <caramel/scout/scout.hpp>
#include <caramel/database/connection.hpp>

using namespace caramel::scout;
using namespace caramel::db;

Connection conn("storage/app.sqlite");
SqliteEngine engine(conn);

// Search for posts matching "hello world"
std::vector<Post> posts = Post::search("hello world", engine).get(conn);
```

`get()` returns fully hydrated `Post` model instances, re-ordered to match the FTS relevance ranking.

### Retrieving the First Result

```cpp
using namespace caramel::scout;

std::optional<Post> post = Post::search("caramel framework", engine).first(conn);

if (post) {
    std::cout << post->title() << "\n";
}
```

### Limiting Results

```cpp
// Return at most 10 results
auto posts = Post::search("tutorial", engine).take(10).get(conn);
```

### Pagination

Use `.take()` and `.skip()` together to implement pagination:

```cpp
int page      = 2;
int per_page  = 15;

auto posts = Post::search("design patterns", engine)
    .take(per_page)
    .skip((page - 1) * per_page)
    .get(conn);
```

> **C++ Note:** Unlike Laravel Scout's `paginate()` method (which integrates with the HTTP request and renders pagination links), Caramel Scout provides raw `take()`/`skip()` controls. Wrap them in your controller to build paginated responses using Caramel's `Paginator`.

### Counting Results

Get the total number of matching documents without loading model instances:

```cpp
int64_t total = Post::search("machine learning", engine).count();
```

### Raw IDs

Retrieve only the matching primary key values ordered by relevance:

```cpp
std::vector<int64_t> ids = Post::search("open source", engine).take(50).raw_ids();
```

### In-Memory Filtering

Apply additional predicates to the results after the FTS query. These filters run in-memory on the hydrated model instances:

```cpp
auto posts = Post::search("tutorial", engine)
    .where([](const Post& p) { return p.status() == "published"; })
    .take(20)
    .get(conn);
```

You can chain multiple `.where()` predicates — all must pass for a result to be included:

```cpp
auto posts = Post::search("cpp", engine)
    .where([](const Post& p) { return p.status() == "published"; })
    .where([](const Post& p) { return p.integer("view_count") > 100; })
    .get(conn);
```

> **C++ Note:** In Laravel Scout, `.where()` pushes constraints down to the search engine where possible. In Caramel Scout, `.where()` predicates are always evaluated in-memory after the FTS results are fetched and hydrated. Keep filters lightweight — use the FTS query itself to narrow the candidate set before filtering.

---

## FTS5 Query Syntax

The SQLite engine uses FTS5 `MATCH` syntax. You can pass structured queries directly in the search string:

```cpp
// Exact phrase
auto posts = Post::search("\"full text search\"", engine).get(conn);

// Prefix search (matches "caramel", "caramelized", etc.)
auto posts2 = Post::search("caramel*", engine).get(conn);

// Boolean AND (implicit): both terms must appear
auto posts3 = Post::search("design patterns", engine).get(conn);

// Column-scoped query: match "tutorial" only in the title column
auto posts4 = Post::search("title : tutorial", engine).get(conn);
```

> **C++ Note:** The FTS5 query string is passed directly to SQLite's `MATCH` operator. No query escaping is performed by Scout — sanitize user input before passing it to `search()` in production. Refer to the [SQLite FTS5 documentation](https://www.sqlite.org/fts5.html) for the full query syntax.

---

## Index Management

### Creating an Index

```cpp
// Via searchable_columns() (recommended)
Post::create_search_index(engine, conn);

// Via explicit column list
Post::create_search_index(engine, conn, {"title", "body", "tags"});
```

### Flushing an Index

Remove all documents from the index without dropping the FTS table:

```cpp
Post::remove_all_from_search(engine);
```

### Dropping an Index

Drop the FTS virtual table from the database entirely:

```cpp
Post::delete_search_index(engine);
```

### Re-indexing

A common re-index pattern — flush, then rebuild:

```cpp
Post::remove_all_from_search(engine);
Post::make_all_searchable(engine, conn);
```

---

## Working with the Engine Directly

The `Engine` interface is accessible for advanced operations — for example, managing indexes for multiple models from a single location, or performing raw FTS operations:

```cpp
#include <caramel/scout/engine.hpp>
#include <caramel/scout/engines/sqlite.hpp>
#include <caramel/database/connection.hpp>

using namespace caramel::scout;
using namespace caramel::db;

Connection conn("storage/search.sqlite");
SqliteEngine engine(conn);

// Create an index with explicit columns
engine.create_index("products_fts", {"name", "description", "sku"});

// Add or update a document
engine.update("products_fts", 42, {
    {"name",        "Caramel Widget Pro"},
    {"description", "A high-quality widget for all your needs"},
    {"sku",         "CWP-001"},
});

// Search — returns IDs ordered by FTS5 rank (BM25)
std::vector<int64_t> ids = engine.search("products_fts", "widget", /*limit=*/10);

// Count matches
int64_t total = engine.count("products_fts", "widget");

// Remove a document
engine.delete_("products_fts", 42);

// Flush all documents
engine.flush("products_fts");

// Drop the index
engine.delete_index("products_fts");
```

---

## Full Example

A complete example showing model definition, index setup, observer wiring, and search:

```cpp
#include <caramel/scout/scout.hpp>
#include <caramel/database/connection.hpp>
#include <caramel/database/schema.hpp>
#include <iostream>
#include <optional>

using namespace caramel::db;
using namespace caramel::scout;

// 1. Define a searchable model
struct Article : Model<Article>, Searchable<Article> {
    static std::string table() { return "articles"; }

    std::string title()  const { return string("title"); }
    std::string body()   const { return string("body"); }
    std::string author() const { return string("author"); }

    void set_title(const std::string& v)  { fill("title",  Value{v}); }
    void set_body(const std::string& v)   { fill("body",   Value{v}); }
    void set_author(const std::string& v) { fill("author", Value{v}); }

    std::string searchable_as() const { return "articles_fts"; }

    static std::vector<std::string> searchable_columns() {
        return {"title", "body"};
    }

    std::unordered_map<std::string, std::string> to_searchable_array() const {
        return {{"title", title()}, {"body", body()}};
    }
};

int main() {
    // 2. Open database and create engine
    Connection conn("storage/app.sqlite");
    SqliteEngine engine(conn);

    // 3. Create the articles table
    Schema::create(conn, "articles", [](Blueprint& t) {
        t.id();
        t.string("title");
        t.text("body");
        t.string("author");
    });

    // 4. Create the FTS index
    Article::create_search_index(engine, conn);

    // 5. Register auto-index observer
    observe<Article>(engine);

    // 6. Create and save records — indexing happens automatically
    Article a1;
    a1.set_title("Introduction to C++23");
    a1.set_body("C++23 brings many improvements to the language.");
    a1.set_author("Alice");
    a1.save(conn);
    a1.search_index_model(engine);  // or rely on observe<Article>(engine)

    Article a2;
    a2.set_title("Modern C++ Templates");
    a2.set_body("CRTP and template metaprogramming in C++.");
    a2.set_author("Bob");
    a2.save(conn);
    a2.search_index_model(engine);

    // 7. Search
    auto results = Article::search("C++ templates", engine).take(10).get(conn);
    for (const auto& article : results) {
        std::cout << article.title() << " by " << article.author() << "\n";
    }

    // 8. Count results
    int64_t total = Article::search("C++", engine).count();
    std::cout << "Total matches: " << total << "\n";

    // 9. Pagination (page 1, 5 per page)
    auto page1 = Article::search("C++", engine).take(5).skip(0).get(conn);

    // 10. First result
    std::optional<Article> first = Article::search("CRTP", engine).first(conn);
    if (first) {
        std::cout << "Top result: " << first->title() << "\n";
    }

    return 0;
}
```

---

## Service Provider

The `ScoutServiceProvider` is auto-registered by `caramel install scout`. It declares the bindings that Scout provides to the application container. In most applications you do not need to interact with it directly.

If you need to wire up the engine manually (for example, to inject a custom engine implementation), do so in your own service provider's `register_services()`:

```cpp
#include <caramel/scout/service_provider.hpp>
#include <caramel/scout/engines/sqlite.hpp>

class AppServiceProvider : public caramel::ServiceProvider {
public:
    void register_services(caramel::Container& container) override {
        // Bind a SqliteEngine as the default scout engine
        container.singleton<caramel::scout::Engine>([](caramel::Container& c) {
            auto& conn = c.make<caramel::db::Connection>();
            return std::make_shared<caramel::scout::SqliteEngine>(conn);
        });
    }
};
```

---

## API Reference

### `Searchable<Derived>` Methods

| Method | Signature | Description |
|--------|-----------|-------------|
| `searchable_as` | `std::string searchable_as() const` | Returns the FTS index name. Default: table name. |
| `to_searchable_array` | `std::unordered_map<std::string, std::string> to_searchable_array() const` | Returns the fields to index. Default: all attributes. |
| `searchable_columns` | `static std::vector<std::string> searchable_columns()` | Declares FTS column schema. Required for `create_search_index()`. |
| `searchable_pk` | `std::string searchable_pk() const` | Primary key column name used to correlate results. Default: `primary_key()`. |
| `search_index_model` | `void search_index_model(Engine& engine) const` | Adds or updates this record in the index. |
| `remove_from_search` | `void remove_from_search(Engine& engine) const` | Removes this record from the index. |
| `search` | `static SearchBuilder<Derived> search(const std::string& query, Engine& engine)` | Returns a fluent search builder. |
| `create_search_index` | `static void create_search_index(Engine&, Connection&)` | Creates the FTS table using `searchable_columns()`. |
| `create_search_index` | `static void create_search_index(Engine&, Connection&, const std::vector<std::string>&)` | Creates the FTS table with explicit columns. |
| `make_all_searchable` | `static void make_all_searchable(Engine&, Connection&)` | Indexes all existing records. |
| `remove_all_from_search` | `static void remove_all_from_search(Engine&)` | Flushes all documents from the index. |
| `delete_search_index` | `static void delete_search_index(Engine&)` | Drops the FTS table. |

### `SearchBuilder<Model>` Methods

| Method | Signature | Description |
|--------|-----------|-------------|
| `take` | `SearchBuilder& take(int n)` | Limit result count. |
| `skip` | `SearchBuilder& skip(int n)` | Skip first N results (offset). |
| `where` | `SearchBuilder& where(std::function<bool(const Model&)>)` | In-memory filter predicate. |
| `get` | `std::vector<Model> get(Connection&)` | Execute search, return hydrated models. |
| `first` | `std::optional<Model> first(Connection&)` | Execute search, return first match or `nullopt`. |
| `count` | `int64_t count()` | Return total match count without fetching models. |
| `raw_ids` | `std::vector<int64_t> raw_ids()` | Return matching primary key IDs without fetching models. |

### `Engine` Interface

| Method | Description |
|--------|-------------|
| `create_index(name, columns)` | Create FTS index. No-op if already exists. |
| `delete_index(name)` | Drop FTS index. No-op if not found. |
| `update(name, id, fields)` | Add or replace a document in the index. |
| `delete_(name, id)` | Remove a document from the index. |
| `flush(name)` | Remove all documents from the index. |
| `search(name, query, limit, offset)` | Run FTS query, return IDs ordered by relevance. `limit == -1` means no limit. |
| `count(name, query)` | Return total match count. |

### Free Functions

| Function | Description |
|----------|-------------|
| `observe<Model>(engine)` | Register `ObserverBus` hooks to auto-index on save and de-index on delete. |
| `default_scout_config()` | Return a `ScoutConfig` with default values. |
