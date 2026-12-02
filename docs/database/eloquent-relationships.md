# Eloquent Relationships

Caramel provides free-function helpers in the `caramel::db::relations` namespace for all standard relationship types. Relationships are defined as methods on your model classes that call the appropriate helper. This design keeps the `Model<Derived>` base class lean: no virtual methods, no intrusive macros.

---

## Setup

Include the relations header:

```cpp
#include <caramel/database/relations.hpp>

namespace rel = caramel::db::relations;
```

---

## Domain Models Used in Examples

The examples throughout this document use the following models and schema:

```cpp
struct User : Model<User> {
    static std::string table() { return "users"; }
    std::string name()  const { return string("name"); }
    void set_name(const std::string &v) { fill("name", Value{v}); }
};

struct Post : Model<Post> {
    static std::string table() { return "posts"; }
    std::string title()   const { return string("title"); }
    int64_t     user_id() const { return integer("user_id"); }
    void set_title(const std::string &v) { fill("title",   Value{v}); }
    void set_user_id(int64_t id)         { fill("user_id", Value{id}); }
};

struct Comment : Model<Comment> {
    static std::string table() { return "comments"; }
    std::string body()    const { return string("body"); }
    int64_t     post_id() const { return integer("post_id"); }
    void set_body(const std::string &v) { fill("body",    Value{v}); }
    void set_post_id(int64_t id)        { fill("post_id", Value{id}); }
};

struct Tag : Model<Tag> {
    static std::string table() { return "tags"; }
    std::string name() const { return string("name"); }
    void set_name(const std::string &v) { fill("name", Value{v}); }
};

struct Profile : Model<Profile> {
    static std::string table() { return "profiles"; }
    std::string bio()     const { return string("bio"); }
    int64_t     user_id() const { return integer("user_id"); }
    void set_bio(const std::string &v) { fill("bio",     Value{v}); }
    void set_user_id(int64_t id)       { fill("user_id", Value{id}); }
};

struct Country : Model<Country> {
    static std::string table() { return "countries"; }
    std::string name() const { return string("name"); }
    void set_name(const std::string &v) { fill("name", Value{v}); }
};
```

---

## Has One

A "has one" relationship links two models where one record in the parent table is associated with exactly one record in the child table via a foreign key on the child.

**Convention:** Foreign key defaults to `parent.table_name() + "_id"`.

```cpp
// rel::has_one<Related>(conn, owner, foreign_key)
// Returns: std::optional<Related>

struct User : Model<User> {
    // ...
    std::optional<Profile> profile(Connection &conn) const {
        return rel::has_one<Profile>(conn, *this, "user_id");
    }
};
```

### Usage

```cpp
auto user = User::find(conn, 1);
auto profile = user->profile(conn);

if (profile) {
    std::cout << profile->bio() << "\n";
}
```

### Explicit Foreign Key

If the foreign key column does not follow the default convention, pass it explicitly:

```cpp
auto profile = rel::has_one<Profile>(conn, user, "owner_id");
```

---

## Has Many

A "has many" relationship links one parent record to multiple child records.

**Convention:** Foreign key defaults to `parent.table_name() + "_id"`.

```cpp
// rel::has_many<Related>(conn, owner, foreign_key)
// Returns: std::vector<Related>

struct Post : Model<Post> {
    // ...
    std::vector<Comment> comments(Connection &conn) const {
        return rel::has_many<Comment>(conn, *this, "post_id");
    }
};
```

### Usage

```cpp
auto post = Post::find(conn, 1);
auto comments = post->comments(conn);

for (const auto &c : comments) {
    std::cout << c.body() << "\n";
}
```

---

## Belongs To

A "belongs to" relationship is the inverse of has one or has many. The foreign key lives on the model that "belongs to" the other.

**Convention:** Foreign key defaults to `Owner::table() + "_id"`.

```cpp
// rel::belongs_to<Owner>(conn, owned, foreign_key)
// Returns: std::optional<Owner>

struct Comment : Model<Comment> {
    // ...
    std::optional<Post> post(Connection &conn) const {
        return rel::belongs_to<Post>(conn, *this, "post_id");
    }
};
```

### Usage

```cpp
auto comment = Comment::find(conn, 5);
auto parent_post = comment->post(conn);

if (parent_post) {
    std::cout << parent_post->title() << "\n";
}
```

> **C++ Note:** Unlike Laravel, there is no magic `$this->post` property. You call a method that returns `std::optional<Post>`. Calling `.value()` on a `std::nullopt` will throw `std::bad_optional_access`. Always check with `has_value()` or the boolean conversion before dereferencing.

---

## Belongs To Many (Many-to-Many)

A "belongs to many" relationship is backed by an intermediate pivot table. You must provide the pivot table name, the local key (points from pivot to the owner), and the foreign key (points from pivot to the related model).

```cpp
// rel::belongs_to_many<Related>(conn, owner, pivot, local_key, foreign_key)
// Returns: std::vector<Related>

struct Post : Model<Post> {
    // ...
    std::vector<Tag> tags(Connection &conn) const {
        return rel::belongs_to_many<Tag>(
            conn, *this,
            "post_tag",   // pivot table
            "post_id",    // column in pivot pointing to Post
            "tag_id"      // column in pivot pointing to Tag
        );
    }
};
```

### Schema for Many-to-Many

```cpp
Schema::create(conn, "post_tag", [](Blueprint &t) {
    t.integer("post_id");
    t.integer("tag_id");
});
```

### Attaching Records via Pivot

Caramel does not provide automatic `attach()` / `detach()` helpers. Insert pivot rows directly:

```cpp
// Attach tag to post
conn.execute(
    "INSERT INTO post_tag (post_id, tag_id) VALUES (?, ?)",
    {Value{post.id()}, Value{tag.id()}}
);

// Detach
conn.execute(
    "DELETE FROM post_tag WHERE post_id = ? AND tag_id = ?",
    {Value{post.id()}, Value{tag.id()}}
);
```

### Syncing Tags

```cpp
// Remove all existing tags for a post, then attach new ones
conn.execute("DELETE FROM post_tag WHERE post_id = ?", {Value{post.id()}});
for (int64_t tag_id : new_tag_ids) {
    conn.execute(
        "INSERT INTO post_tag (post_id, tag_id) VALUES (?, ?)",
        {Value{post.id()}, Value{tag_id}}
    );
}
```

### Usage

```cpp
Post post = Post::find(conn, 1).value();
std::vector<Tag> tags = post.tags(conn);

for (const auto &tag : tags) {
    std::cout << tag.name() << "\n";
}
```

---

## Has One Through

A "has one through" relationship accesses a distant related model through an intermediate model. The function takes three template parameters: `Final`, `Through`, and the implicit `Source` (inferred from `source`).

```cpp
// rel::has_one_through<Final, Through>(conn, source, through_fk, final_fk)
// Returns: std::optional<Final>
//
// Example: User has one Passport through Country
//   users -> countries (via country_id on users) -> passports (via country_id on passports)
```

### Usage

```cpp
// Get a user's passport via their country
auto passport = rel::has_one_through<Passport, Country>(
    conn, user,
    "user_id",   // column on Country pointing back to User
    "country_id" // column on Passport pointing to Country
);
```

---

## Has Many Through

A "has many through" relationship accesses many distant related records through an intermediate model. Classic example: a Country has many Posts through its Users.

```cpp
// rel::has_many_through<Final, Through>(conn, source, through_fk, final_fk)
// Returns: std::vector<Final>

struct Country : Model<Country> {
    // ...
    std::vector<Post> posts(Connection &conn) const {
        // Country → User (through_fk = "country_id" on users table)
        // User    → Post (final_fk   = "user_id"    on posts table)
        return rel::has_many_through<Post, User>(
            conn, *this,
            "country_id",  // FK on Through (User) pointing to Source (Country)
            "user_id"      // FK on Final (Post) pointing to Through (User)
        );
    }
};
```

### Usage

```cpp
auto country = Country::find(conn, 1).value();
auto posts   = country.posts(conn);

for (const auto &post : posts) {
    std::cout << post.title() << "\n";
}
```

> **C++ Note:** `has_many_through` issues two SQL queries: one to load intermediate IDs, and one to load final records with an `IN` clause. This is N+1-safe for a single source model but is not a single-query JOIN. For high-performance bulk loading, use `eager_load_has_many` on each intermediate step.

---

## Polymorphic Relationships

Caramel supports polymorphic relationships where a model can belong to more than one type of model using a shared `morph_name_type` / `morph_name_id` column pair.

### Morph One

```cpp
// rel::morph_one<Related>(conn, owner, morph_name)
// Returns: std::optional<Related>
// Looks for Related rows where Related.morph_name_type = owner.table_name()
//                              AND Related.morph_name_id   = owner.id()

struct Image : Model<Image> {
    static std::string table() { return "images"; }
    std::string url() const { return string("url"); }
};

struct Post : Model<Post> {
    // ...
    std::optional<Image> cover_image(Connection &conn) const {
        return rel::morph_one<Image>(conn, *this, "imageable");
        // looks for images.imageable_type = "posts" AND images.imageable_id = id()
    }
};
```

### Morph Many

```cpp
// rel::morph_many<Related>(conn, owner, morph_name)
// Returns: std::vector<Related>

struct Post : Model<Post> {
    std::vector<Comment> comments(Connection &conn) const {
        return rel::morph_many<Comment>(conn, *this, "commentable");
    }
};
```

### Morph To (Inverse)

```cpp
// rel::morph_to<Owner>(conn, owned, morph_name)
// Returns: std::optional<Owner>
// Only resolves if owned.morph_name_type == Owner::table()

struct Comment : Model<Comment> {
    std::optional<Post> post(Connection &conn) const {
        return rel::morph_to<Post>(conn, *this, "commentable");
    }
};
```

### Morph To Many (Polymorphic Many-to-Many)

```cpp
// rel::morph_to_many<Related>(conn, owner, pivot, morph_name, related_key)

struct Post : Model<Post> {
    std::vector<Tag> tags(Connection &conn) const {
        return rel::morph_to_many<Tag>(
            conn, *this,
            "taggables",     // pivot table
            "taggable",      // morph_name (taggable_type, taggable_id)
            "tag_id"         // column in pivot pointing to Tag
        );
    }
};
```

---

## Eager Loading

Eager loading prevents the N+1 query problem. Instead of issuing one query per model, Caramel loads all related records in a single query and groups them in-memory.

### Eager Load Has Many

```cpp
// rel::eager_load_has_many<Related>(conn, owners, foreign_key)
// Returns: std::unordered_map<int64_t, std::vector<Related>>
//          key = owner.id()

std::vector<Post> posts = Post::all(conn);

auto comments_map = rel::eager_load_has_many<Comment>(conn, posts, "post_id");

for (const auto &post : posts) {
    const auto &comments = comments_map[post.id()];
    std::cout << post.title() << " has " << comments.size() << " comments\n";
    for (const auto &c : comments) {
        std::cout << "  - " << c.body() << "\n";
    }
}
```

### Eager Load Belongs To

```cpp
// rel::eager_load_belongs_to<Owner>(conn, owned_list, foreign_key)
// Returns: std::unordered_map<int64_t, Owner>
//          key = owner.id()

std::vector<Comment> comments = Comment::all(conn);

auto posts_map = rel::eager_load_belongs_to<Post>(conn, comments, "post_id");

for (const auto &c : comments) {
    int64_t pid = c.post_id();
    if (posts_map.count(pid)) {
        std::cout << c.body() << " belongs to: " << posts_map.at(pid).title() << "\n";
    }
}
```

> **C++ Note:** The eager_load helpers deduplicate owner IDs before issuing the `IN` clause query, so even if many child records share the same parent, the parent is only fetched once.

### Eager Load Morph Many

```cpp
// rel::eager_load_morph_many<Related>(conn, owners, morph_name)
// Returns: std::unordered_map<int64_t, std::vector<Related>>

std::vector<Post> posts = Post::all(conn);
auto images_map = rel::eager_load_morph_many<Image>(conn, posts, "imageable");

for (const auto &post : posts) {
    for (const auto &img : images_map[post.id()]) {
        std::cout << img.string("url") << "\n";
    }
}
```

---

## Counting Related Models

The `with_count<Related>` method on `ModelBuilder` injects a `<alias>_count` integer attribute into each loaded model, using a single batch query.

```cpp
// ModelBuilder<M>::with_count<Related>(alias, foreign_key)

auto posts = Post::query(conn)
    .with_count<Comment>("comments", "post_id")
    .get();

for (const auto &post : posts) {
    int64_t count = post.integer("comments_count");
    std::cout << post.title() << ": " << count << " comments\n";
}
```

The `with_count` method runs one additional SQL query after the main `get()` call:
```sql
SELECT post_id, COUNT(*) AS cnt FROM comments WHERE post_id IN (1, 2, 3, ...) GROUP BY post_id
```

It then injects the count as an in-memory attribute on each model.

For more control, use `rel::count_related` directly:

```cpp
// rel::count_related<Related>(conn, owners, foreign_key)
// Returns: std::unordered_map<int64_t, int64_t>

auto posts = Post::all(conn);
auto counts = rel::count_related<Comment>(conn, posts, "post_id");

for (const auto &post : posts) {
    int64_t n = counts.count(post.id()) ? counts.at(post.id()) : 0;
    std::cout << post.title() << ": " << n << " comments\n";
}
```

---

## Constraining Eager Loads

Caramel's eager loaders do not currently accept inline query constraints. To filter related records during batch loading, perform the batch load and then filter the result map in-memory:

```cpp
auto posts = Post::all(conn);
auto all_comments = rel::eager_load_has_many<Comment>(conn, posts, "post_id");

// Keep only approved comments
for (auto &[post_id, comments] : all_comments) {
    comments.erase(
        std::remove_if(comments.begin(), comments.end(), [](const Comment &c) {
            return c.integer("approved") == 0;
        }),
        comments.end()
    );
}
```

Alternatively, use `has_many` with a custom query instead of the eager loader:

```cpp
// Fetch related records with extra constraints (N queries, one per post)
for (const auto &post : posts) {
    auto approved = Comment::query(conn)
        .where("post_id",  Value{post.id()})
        .where("approved", Value{int64_t{1}})
        .get();
}
```

---

## Lazy Loading

Caramel relationships are lazy by default: related records are not loaded until you call the relationship method. There is no automatic lazy-loading proxy; you simply call the method with a `Connection` reference when you need the related data.

```cpp
auto post = Post::find(conn, 1).value();

// Comments are NOT loaded yet
// ...

// Load comments on demand
auto comments = post.comments(conn);
```

---

## Full Example: Blog with Posts, Comments, and Tags

```cpp
#include <caramel/database/model.hpp>
#include <caramel/database/relations.hpp>
#include <caramel/database/schema.hpp>

using namespace caramel::db;
namespace rel = caramel::db::relations;

struct Tag     : Model<Tag>     { static std::string table() { return "tags"; } };
struct Post    : Model<Post>    { static std::string table() { return "posts"; } };
struct Comment : Model<Comment> { static std::string table() { return "comments"; } };

void setup(Connection &conn) {
    Schema::create(conn, "tags",     [](Blueprint &t) { t.id(); t.string("name"); });
    Schema::create(conn, "posts",    [](Blueprint &t) { t.id(); t.string("title"); t.integer("user_id"); });
    Schema::create(conn, "comments", [](Blueprint &t) { t.id(); t.string("body"); t.integer("post_id"); });
    Schema::create(conn, "post_tag", [](Blueprint &t) { t.integer("post_id"); t.integer("tag_id"); });
}

void example(Connection &conn) {
    // Create a post
    Post post;
    post.fill("title",   Value{"Hello Caramel"});
    post.fill("user_id", Value{int64_t{1}});
    post.save(conn);

    // Add tags via pivot
    Tag cpp; cpp.fill("name", Value{"cpp"}); cpp.save(conn);
    Tag web; web.fill("name", Value{"web"}); web.save(conn);
    conn.execute("INSERT INTO post_tag VALUES (?,?)", {Value{post.id()}, Value{cpp.id()}});
    conn.execute("INSERT INTO post_tag VALUES (?,?)", {Value{post.id()}, Value{web.id()}});

    // Add comments
    for (int i = 1; i <= 3; ++i) {
        Comment c;
        c.fill("body",    Value{"Comment " + std::to_string(i)});
        c.fill("post_id", Value{post.id()});
        c.save(conn);
    }

    // Load all posts and eager-load their comments
    auto posts       = Post::all(conn);
    auto comment_map = rel::eager_load_has_many<Comment>(conn, posts, "post_id");

    for (const auto &p : posts) {
        auto tags = rel::belongs_to_many<Tag>(conn, p, "post_tag", "post_id", "tag_id");
        std::cout << p.string("title") << " [";
        for (const auto &t : tags) std::cout << t.string("name") << " ";
        std::cout << "] — " << comment_map[p.id()].size() << " comments\n";
    }
}
```
