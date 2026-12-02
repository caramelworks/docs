# Eloquent Serialization

Caramel models expose built-in serialization helpers for converting model state to arrays,
JSON strings, and structured `JsonValue` trees. This is useful for API responses, logging,
debugging, and interoperability with other systems.

## Serializing Models to Arrays

`to_array()` converts every stored attribute into a `std::unordered_map<std::string, std::string>`
where values are JSON-encoded strings. Integer and real values are encoded as plain numbers;
strings are encoded with proper JSON escaping; null values appear as `"null"`.

```cpp
#include <caramel/database/model.hpp>
#include <caramel/database/connection.hpp>
#include <caramel/database/schema.hpp>

struct User : caramel::db::Model<User> {
    static std::string table() { return "users"; }

    std::string name()  const { return string("name"); }
    std::string email() const { return string("email"); }
    int64_t     age()   const { return integer("age"); }

    void set_name(const std::string &v)  { fill("name",  caramel::db::Value{v}); }
    void set_email(const std::string &v) { fill("email", caramel::db::Value{v}); }
    void set_age(int64_t v)              { fill("age",   caramel::db::Value{v}); }
};

// Serialize to a string map:
caramel::db::Connection conn(":memory:");
// ... (schema creation omitted)

User u;
u.set_name("Alice");
u.set_email("alice@example.com");
u.set_age(30);
u.save(conn);

auto arr = u.to_array();
// arr["id"]    == "1"
// arr["name"]  == "\"Alice\""
// arr["email"] == "\"alice@example.com\""
// arr["age"]   == "30"

for (const auto &[key, val] : arr)
    std::cout << key << ": " << val << "\n";
```

> **C++ Note:** `to_array()` is defined on `ModelBase` (the non-template base class) so it
> does not require knowing the full derived type. Attribute values are stored as
> `caramel::db::Value` (a `std::variant`) and are serialized via `std::visit`.

## Serializing to JSON String

`to_json()` serializes all attributes directly into a JSON object string. This is equivalent
to `JSON.stringify(model)` in JavaScript and is suitable for direct use in HTTP response
bodies or log messages:

```cpp
std::string json_str = u.to_json();
// {"id":1,"name":"Alice","email":"alice@example.com","age":30}

// Use in an HTTP response:
return Response{json_str, 200, "application/json"};
```

The attribute ordering in the output is not guaranteed because attributes are stored in an
`std::unordered_map`. If consistent ordering matters, use a `JsonResource` (see
`eloquent-resources.md`) or sort the keys manually.

> **C++ Note:** `to_json()` builds the JSON string by hand without allocating a full parse
> tree, making it very fast for simple attribute-only serialization. If you need a structured
> `JsonValue` tree (e.g., to nest inside a larger object), use `to_json_value()` instead.

## Serializing to a JsonValue Tree

`to_json_value()` returns a `caramel::json::JsonValue` object containing all attributes.
This is the preferred method when you need to merge model data into a larger JSON structure:

```cpp
#include <caramel/support/json.hpp>

caramel::json::JsonValue user_json = u.to_json_value();

// Build a composite response:
caramel::json::JsonObject envelope;
envelope["user"]    = user_json;
envelope["version"] = caramel::json::JsonValue{std::string{"v1"}};

std::string body = caramel::json::serialize(caramel::json::JsonValue{std::move(envelope)});
return Response::json(body);
```

Type mapping in `to_json_value()`:

| Caramel db::Value type   | JSON type   |
|--------------------------|-------------|
| `nullptr_t`              | null        |
| `int64_t`                | number      |
| `double`                 | number      |
| `std::string`            | string      |
| `std::vector<uint8_t>`   | (skipped)   |

Binary blob attributes are silently skipped by `to_json_value()`. Use `to_array()` for
inspection only — both `to_array()` and `to_json()` also skip blobs (they emit `"null"`).

## Hiding Attributes

Caramel does not apply an automatic hidden list at the ORM layer. Instead, exclude sensitive
fields explicitly when building your `JsonResource` or when calling serialization:

```cpp
// Using only() to build a filtered map:
auto public_attrs = u.only({"id", "name", "created_at"});

// Using except() to exclude sensitive fields:
auto safe_attrs = u.except({"password", "remember_token"});
```

For API responses, the preferred pattern is to define a `JsonResource` that explicitly lists
the fields to expose. This is clearer and prevents accidental attribute leakage:

```cpp
struct UserResource : caramel::JsonResource<UserResource> {
    explicit UserResource(User m) : model(std::move(m)) {}

    caramel::json::JsonValue to_array() const {
        // Only expose id, name, and email — password is never included.
        return caramel::json::JsonObject{
            {"id",    caramel::json::JsonValue{model.id()}},
            {"name",  caramel::json::JsonValue{model.string("name")}},
            {"email", caramel::json::JsonValue{model.string("email")}},
        };
    }
    User model;
};
```

> **C++ Note:** `only()` and `except()` both return
> `std::unordered_map<std::string, caramel::db::Value>`, not JSON strings. Use them for
> programmatic attribute inspection or when constructing new models from a subset of fields.

## Appending Computed Values

Add computed attributes to serialization by building them directly in your resource or
by writing accessor methods on the model and including them in `to_json_value()` manually:

```cpp
struct User : caramel::db::Model<User> {
    static std::string table() { return "users"; }

    // Computed accessor — not stored in the DB.
    std::string full_name() const {
        return string("first_name") + " " + string("last_name");
    }

    std::string initials() const {
        auto fn = string("first_name");
        auto ln = string("last_name");
        if (fn.empty() || ln.empty()) return "";
        return std::string{fn[0], ln[0]};
    }
};

struct UserResource : caramel::JsonResource<UserResource> {
    explicit UserResource(User m) : model(std::move(m)) {}

    caramel::json::JsonValue to_array() const {
        return caramel::json::JsonObject{
            {"id",         caramel::json::JsonValue{model.id()}},
            {"first_name", caramel::json::JsonValue{model.string("first_name")}},
            {"last_name",  caramel::json::JsonValue{model.string("last_name")}},
            // Append computed attributes explicitly:
            {"full_name",  caramel::json::JsonValue{model.full_name()}},
            {"initials",   caramel::json::JsonValue{model.initials()}},
        };
    }
    User model;
};
```

## Serializing Relationships

Include related models in serialization by loading them before serialization and passing
them into the resource:

```cpp
struct Post : caramel::db::Model<Post> {
    static std::string table() { return "posts"; }

    std::string title()   const { return string("title"); }
    int64_t     user_id() const { return integer("user_id"); }
};

struct PostResource : caramel::JsonResource<PostResource> {
    explicit PostResource(Post m, std::optional<User> author = std::nullopt,
                          std::vector<Comment> comments = {})
        : model(std::move(m)), author_(std::move(author)),
          comments_(std::move(comments)) {}

    caramel::json::JsonValue to_array() const {
        caramel::json::JsonObject obj{
            {"id",    caramel::json::JsonValue{model.id()}},
            {"title", caramel::json::JsonValue{model.string("title")}},
            {"body",  caramel::json::JsonValue{model.string("body")}},
        };

        if (author_) {
            obj["author"] = caramel::json::JsonObject{
                {"id",   caramel::json::JsonValue{author_->id()}},
                {"name", caramel::json::JsonValue{author_->string("name")}},
            };
        }

        if (!comments_.empty()) {
            caramel::json::JsonArray arr;
            for (const auto &c : comments_) {
                arr.push_back(caramel::json::JsonObject{
                    {"id",   caramel::json::JsonValue{c.id()}},
                    {"body", caramel::json::JsonValue{c.string("body")}},
                });
            }
            obj["comments"] = caramel::json::JsonValue{std::move(arr)};
        }

        return caramel::json::JsonValue{std::move(obj)};
    }

    Post model;
    std::optional<User> author_;
    std::vector<Comment> comments_;
};

// Load and pass relationships explicitly:
auto post     = Post::find(conn, 1).value();
auto author   = User::find(conn, post.user_id());
auto comments = Comment::query(conn).where("post_id", caramel::db::Value{post.id()}).get();

return PostResource{post, author, comments}.to_response();
```

> **C++ Note:** Caramel does not perform lazy loading. All relationships must be explicitly
> loaded using `Model::query()` or relationship helpers before passing to resources. This
> eliminates the N+1 query problem by design.

## Customizing Serialization

### Using only() in Serialization

Obtain a subset of attributes as `db::Value` objects and convert them manually:

```cpp
auto attrs = u.only({"id", "name", "role"});

caramel::json::JsonObject obj;
for (const auto &[k, v] : attrs) {
    if (auto *s = std::get_if<std::string>(&v))
        obj[k] = caramel::json::JsonValue{*s};
    else if (auto *i = std::get_if<int64_t>(&v))
        obj[k] = caramel::json::JsonValue{*i};
}
```

### Serializing a Collection of Models

Serialize a vector of models directly to a JSON array string:

```cpp
std::vector<User> users = User::all(conn);

std::string json = "[";
for (std::size_t i = 0; i < users.size(); ++i) {
    if (i) json += ",";
    json += users[i].to_json();
}
json += "]";
```

For more control over the output shape, use `UserResource::collection(users).to_response()`
which wraps everything in `{"data": [...]}`.

### Model Replication

Create an unsaved copy of a model without its primary key using `replicate()`. The
replicated model's `to_json()` will not include an `id` field if the primary key was not
set before replication:

```cpp
User original = User::find(conn, 1).value();

// replicate() returns an unsaved copy without the primary key.
User copy = original.replicate();
copy.set_email("copy@example.com");
copy.save(conn);  // Inserts a new row.

std::cout << copy.to_json() << "\n";
// {"name":"Alice","email":"copy@example.com","age":30,"id":2}
```

### Direct Attribute Inspection

Access raw attribute values via the index operator or typed getters, then serialize
selectively:

```cpp
// Raw value access:
const caramel::db::Value &raw = u["name"];

// Typed getters with optional defaults:
std::string name  = u.string("name", "unknown");
int64_t     age   = u.integer("age", 0);
double      score = u.real("score", 0.0);
bool        admin = u.boolean("is_admin", false);

// Check if an attribute has been modified since last save:
if (u.is_dirty("email"))
    std::cout << "Email was changed\n";

// is_clean() is the inverse:
if (u.is_clean())
    std::cout << "No unsaved changes\n";
```

## Serialization in Tests

Compare serialized output in unit tests to verify resource shapes:

```cpp
#include <caramel/support/json.hpp>

auto user = User::create(conn, {
    {"name",  caramel::db::Value{std::string{"Alice"}}},
    {"email", caramel::db::Value{std::string{"alice@example.com"}}},
});

// Test to_json() output:
std::string json = user.to_json();
auto parsed = caramel::json::parse(json);
assert(parsed["name"].as_string() == "Alice");
assert(parsed["email"].as_string() == "alice@example.com");

// Test resource output:
auto resp   = UserResource{user}.to_response();
auto body   = caramel::json::parse(resp.body);
assert(body.has("data"));
assert(body["data"]["name"].as_string() == "Alice");
```
