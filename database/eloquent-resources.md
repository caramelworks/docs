# Eloquent API Resources

API Resources provide a transformation layer between your Eloquent models and the JSON
responses returned to API clients. They let you precisely control which fields are exposed,
rename attributes, embed conditional data, and enforce a consistent `{"data": ...}` envelope
across your application.

## Creating a Resource

Use the `make:resource` Artisan command to generate a resource class:

```bash
./caramel make:resource UserResource
```

This creates a file in `app/Http/Resources/UserResource.hpp`. Alternatively, define the
struct inline for small projects.

## Resource Structure

Every resource inherits from `JsonResource<Derived>` using CRTP and must implement a
`to_array()` method that returns a `json::JsonValue`:

```cpp
#include <caramel/http/resource.hpp>
#include <caramel/support/json.hpp>
#include "app/Models/User.hpp"

struct UserResource : caramel::JsonResource<UserResource> {
    // Constructor: accept the model by value.
    explicit UserResource(User m) : model(std::move(m)) {}

    // Transform the model into a JSON representation.
    caramel::json::JsonValue to_array() const {
        return caramel::json::JsonObject{
            {"id",         caramel::json::JsonValue{model.id()}},
            {"name",       caramel::json::JsonValue{model.string("name")}},
            {"email",      caramel::json::JsonValue{model.string("email")}},
            {"created_at", caramel::json::JsonValue{model.string("created_at")}},
        };
    }

    // Public model member — available inside to_array() and to callers.
    User model;
};
```

> **C++ Note:** The CRTP pattern (`JsonResource<UserResource>`) lets the base class call
> your `to_array()` without virtual dispatch. The `explicit` constructor prevents accidental
> implicit conversions from raw model objects.

## Returning a Single Resource

Call `to_response()` to convert the resource into an HTTP response. The response body is
JSON with the resource data wrapped in a `"data"` key:

```cpp
// In a route handler or controller:
auto user = User::find(conn, request.route_int("id"));
if (!user) return Response::not_found();

// Returns: {"data": {"id": 1, "name": "Alice", ...}}
return UserResource{*user}.to_response();
```

The default status code is `200 OK`. The `Content-Type` header is set to `application/json`
automatically.

## Wrapping Resources

Single resources are always wrapped under a `"data"` key. This is Caramel's default and
matches the JSON:API convention. The `to_json()` method returns the bare object (no wrapper),
useful when embedding a resource inside a larger structure:

```cpp
UserResource res{user};

// Bare object — no "data" wrapper:
caramel::json::JsonValue bare = res.to_json();

// Full response with "data" wrapper:
Response resp = res.to_response();
// body: {"data": {"id": 1, "name": "Alice", ...}}
```

## Resource Collections

Use the static `collection()` factory method to transform a vector of models into a
collection response. The response body wraps the array under a `"data"` key:

```cpp
auto users = User::query(conn).order_by("name").get();

// Build collection: UserResource::collection accepts any range.
auto collection = UserResource::collection(users);

// Returns: {"data": [{"id":1,...}, {"id":2,...}]}
return collection.to_response();
```

You can also create a `ResourceCollection` directly when you need fine-grained control:

```cpp
#include <caramel/http/resource.hpp>

std::vector<UserResource> resources;
for (auto &u : users)
    resources.emplace_back(u);

caramel::ResourceCollection<UserResource> coll{std::move(resources)};
return coll.to_response();
```

> **C++ Note:** `collection()` is a static template method that works with any container
> that supports range-based iteration and `std::size()`. It returns a
> `ResourceCollection<Derived>` by value.

## Pagination with Resources

Combine pagination with resources by iterating the paginator's items:

```cpp
#include <caramel/pagination/paginator.hpp>
#include <caramel/support/json.hpp>

// Fetch page 2, 15 items per page.
int64_t page     = std::stoll(request.query("page", "1"));
int64_t per_page = 15;

auto rows  = User::query(conn).order_by("id").limit(per_page + 1).offset((page - 1) * per_page).get();
// Use LengthAwarePaginator for total count awareness.
int64_t total = User::query(conn).count();

caramel::LengthAwarePaginator paginator(
    /* items */ rows, total, per_page, page
);

// Transform each Row into a resource.
auto resource_items = UserResource::collection(
    User::query(conn).order_by("id").limit(per_page).offset((page - 1) * per_page).get()
);

// Build a composite JSON response.
caramel::json::JsonObject envelope;
envelope["data"] = resource_items.to_json()["data"];
envelope["meta"] = caramel::json::parse(paginator.to_json());
return Response::json(caramel::json::serialize(caramel::json::JsonValue{std::move(envelope)}));
```

The `meta` section will include `current_page`, `per_page`, `total`, `last_page`, and
navigation hints.

## Conditional Attributes

Include an attribute only when a condition is true. Use a helper lambda or simple
`if`-expression inside `to_array()`:

```cpp
struct UserResource : caramel::JsonResource<UserResource> {
    explicit UserResource(User m, bool include_email = false)
        : model(std::move(m)), include_email_(include_email) {}

    caramel::json::JsonValue to_array() const {
        caramel::json::JsonObject obj{
            {"id",   caramel::json::JsonValue{model.id()}},
            {"name", caramel::json::JsonValue{model.string("name")}},
        };

        // Conditionally include the email field.
        if (include_email_)
            obj["email"] = caramel::json::JsonValue{model.string("email")};

        return caramel::json::JsonValue{std::move(obj)};
    }

    User model;
    bool include_email_;
};
```

A helper `when()` utility can be written as a free function:

```cpp
// Helper: return value if condition is true, else skip the key entirely.
// Use std::optional to signal "do not include":
std::optional<caramel::json::JsonValue> when(
    bool condition,
    caramel::json::JsonValue value)
{
    if (condition) return value;
    return std::nullopt;
}

// Inside to_array():
caramel::json::JsonObject obj{
    {"id",   caramel::json::JsonValue{model.id()}},
    {"name", caramel::json::JsonValue{model.string("name")}},
};
if (auto v = when(model.boolean("is_admin"), caramel::json::JsonValue{true}))
    obj["is_admin"] = *v;

return caramel::json::JsonValue{std::move(obj)};
```

## Conditional Relationships

If a relationship has been eagerly loaded, include it; otherwise omit the key to avoid
triggering a lazy-load query. Use `std::optional` members to represent optionally-loaded
related data:

```cpp
struct PostResource : caramel::JsonResource<PostResource> {
    explicit PostResource(Post m, std::optional<User> author = std::nullopt)
        : model(std::move(m)), author_(std::move(author)) {}

    caramel::json::JsonValue to_array() const {
        caramel::json::JsonObject obj{
            {"id",    caramel::json::JsonValue{model.id()}},
            {"title", caramel::json::JsonValue{model.string("title")}},
            {"body",  caramel::json::JsonValue{model.string("body")}},
        };

        // Only include author when it was pre-loaded.
        if (author_) {
            obj["author"] = caramel::json::JsonObject{
                {"id",   caramel::json::JsonValue{author_->id()}},
                {"name", caramel::json::JsonValue{author_->string("name")}},
            };
        }

        return caramel::json::JsonValue{std::move(obj)};
    }

    Post model;
    std::optional<User> author_;
};

// Usage — load user and pass it in:
auto post = Post::find(conn, 1).value();
auto user = User::find(conn, post.integer("user_id"));
return PostResource{post, user}.to_response();
```

> **C++ Note:** Unlike PHP's Eloquent where `whenLoaded()` checks a loaded state flag,
> Caramel uses explicit `std::optional` parameters. This makes the relationship state
> visible in the type system and avoids accidental N+1 queries.

## Resource Response Status Codes

Pass a custom HTTP status code to `to_response()`:

```cpp
// 201 Created — after storing a new resource:
auto user = User::create(conn, {{"name", Value{"Alice"}}, {"email", Value{"alice@ex.com"}}});
return UserResource{user}.to_response(201);

// 200 OK — default:
return UserResource{user}.to_response();

// Collections also accept a status code:
return UserResource::collection(users).to_response(200);
```

Common status codes for resource responses:

| Scenario             | Status |
|----------------------|--------|
| Retrieve single item | 200    |
| List collection      | 200    |
| Create new resource  | 201    |
| Accepted (async)     | 202    |
| No content (delete)  | 204    |

## Nested Resources

Resources can embed other resources to build rich nested JSON structures:

```cpp
struct CommentResource : caramel::JsonResource<CommentResource> {
    explicit CommentResource(Comment m) : model(std::move(m)) {}

    caramel::json::JsonValue to_array() const {
        return caramel::json::JsonObject{
            {"id",   caramel::json::JsonValue{model.id()}},
            {"body", caramel::json::JsonValue{model.string("body")}},
        };
    }
    Comment model;
};

struct PostResource : caramel::JsonResource<PostResource> {
    explicit PostResource(Post m, std::vector<Comment> comments = {})
        : model(std::move(m)), comments_(std::move(comments)) {}

    caramel::json::JsonValue to_array() const {
        caramel::json::JsonObject obj{
            {"id",    caramel::json::JsonValue{model.id()}},
            {"title", caramel::json::JsonValue{model.string("title")}},
        };

        if (!comments_.empty()) {
            // Embed collection as bare array (no extra "data" wrapper).
            caramel::json::JsonArray arr;
            for (const auto &c : comments_)
                arr.push_back(CommentResource{c}.to_json());
            obj["comments"] = caramel::json::JsonValue{std::move(arr)};
        }

        return caramel::json::JsonValue{std::move(obj)};
    }

    Post model;
    std::vector<Comment> comments_;
};
```

Notice the use of `to_json()` (not `to_response()`) when embedding a resource inside a
parent structure. `to_json()` returns the bare object without an extra `"data"` wrapper.

## Full Controller Example

```cpp
#include <caramel/http/resource.hpp>
#include "app/Http/Resources/UserResource.hpp"
#include "app/Models/User.hpp"

struct UserController {
    static Response index(Request &req, caramel::db::Connection &conn) {
        auto users = User::query(conn).order_by("name").get();
        return UserResource::collection(users).to_response();
    }

    static Response show(Request &req, caramel::db::Connection &conn) {
        int64_t id = std::stoll(req.route_params.at("id"));
        auto user  = User::find(conn, id);
        if (!user) return Response::not_found();
        return UserResource{*user}.to_response();
    }

    static Response store(Request &req, caramel::db::Connection &conn) {
        auto data = req.validate({
            {"name",  "required|string"},
            {"email", "required|email"},
        });
        auto user = User::create(conn, {
            {"name",  caramel::db::Value{data.at("name")}},
            {"email", caramel::db::Value{data.at("email")}},
        });
        return UserResource{user}.to_response(201);
    }
};
```
