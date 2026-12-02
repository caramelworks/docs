# Authorization

Caramel's authorization system is built around `Gate<User>`, a type-safe, template-based gate that checks whether a given user is permitted to perform a named ability, optionally against a model instance. The API mirrors Laravel's Gate facade while being fully resolved at compile time for the user type.

## Includes

```cpp
#include <caramel/auth/gate.hpp>
```

## Core Types

```cpp
namespace caramel::auth {

template<typename User>
class Gate {
public:
    // Define a no-model ability
    Gate &define(std::string name, std::function<bool(const User &)> fn);

    // Define a typed-model ability
    template<typename M>
    Gate &define(std::string name, std::function<bool(const User &, const M &)> fn);

    // No-model checks
    bool allows(std::string_view ability, const User &user) const;
    bool denies(std::string_view ability, const User &user) const;
    void authorize(std::string_view ability, const User &user) const; // throws on denial

    // Typed-model checks
    template<typename M>
    bool allows(std::string_view ability, const User &user, const M &model) const;
    template<typename M>
    bool denies(std::string_view ability, const User &user, const M &model) const;
    template<typename M>
    void authorize(std::string_view ability, const User &user, const M &model) const;

    // Hooks
    Gate &before(BeforeFn fn);
    Gate &after(AfterFn fn);

    // Policy registration
    template<typename P, typename... Args>
    Gate &policy(Args &&...args);

    // Inspection
    bool has(std::string_view ability) const;
    std::vector<std::string> abilities() const;
};

class AuthorizationException : public std::runtime_error { /* ... */ };

} // namespace caramel::auth
```

## Defining Gates

### No-model abilities

Gate abilities that do not involve a specific resource instance take only the user:

```cpp
struct AppUser {
    int64_t id;
    bool is_admin = false;
};

caramel::auth::Gate<AppUser> gate;

gate.define("view-admin-panel", [](const AppUser &u) {
    return u.is_admin;
});

gate.define("publish-post", [](const AppUser &u) {
    return u.role == "editor" || u.is_admin;
});
```

### Typed-model abilities

When an ability depends on both the user and a specific model, provide the model type as a template parameter:

```cpp
struct Post {
    int64_t user_id;
    std::string title;
    bool published = false;
};

gate.define<Post>("view", [](const AppUser &, const Post &) {
    return true; // anyone can view
});

gate.define<Post>("update", [](const AppUser &u, const Post &p) {
    return u.id == p.user_id;
});

gate.define<Post>("delete", [](const AppUser &u, const Post &p) {
    return u.is_admin || u.id == p.user_id;
});
```

> **C++ Note:** The model is passed as a `const M &` to the lambda. Internally the gate stores it as `std::any` for type erasure, but the user-facing API is fully type-safe. Mismatched types at a check site are caught at compile time.

## Checking Gates

### allows() and denies()

```cpp
AppUser alice{1};
AppUser bob{2};
Post    post{1, "Hello World"};

bool can_update = gate.allows("update", alice, post); // true (owner)
bool can_update_bob = gate.allows("update", bob, post); // false
bool denied = gate.denies("update", bob, post);       // true (inverse of allows)

// No-model check
bool is_admin = gate.allows("view-admin-panel", alice);
```

### authorize() — throw on denial

`authorize()` calls `allows()` and throws `AuthorizationException` if the result is `false`. Use this in controller actions to enforce authorization with a single line:

```cpp
try {
    gate.authorize("update", current_user, post);
    // Allowed — continue processing
} catch (const caramel::auth::AuthorizationException &e) {
    // e.what() == "This action is unauthorized: update"
    return caramel::Response::make(403).body(e.what());
}
```

The exception message always contains the ability name:

```cpp
// AuthorizationException message format:
// "This action is unauthorized: <ability>"
```

### Undefined abilities return false

Calling `allows()` for an ability that has not been registered returns `false` without throwing:

```cpp
bool r = gate.allows("fly", user);       // false — not registered
bool d = gate.denies("fly", user, post); // true
```

## Before Hooks

Before hooks run before any ability check. Returning a `bool` from a before hook short-circuits the ability evaluation entirely. Returning `std::nullopt` lets execution continue to the next hook or the ability.

The classic use-case is granting super-admins all permissions:

```cpp
gate.before([](const AppUser &u, std::string_view /*ability*/) -> std::optional<bool> {
    if (u.is_admin) return true;  // admin is always allowed
    return std::nullopt;          // non-admin: proceed to ability check
});
```

Returning `false` from a before hook blocks access even for normally-allowed abilities:

```cpp
gate.before([](const AppUser &u, std::string_view) -> std::optional<bool> {
    if (u.is_banned) return false;
    return std::nullopt;
});
```

> **C++ Note:** Multiple before hooks are chained in registration order. The first hook to return a non-null value short-circuits subsequent hooks and the ability check itself.

## After Hooks

After hooks run after the ability check and can override the final result. They receive the user, ability name, and the current boolean result. Returning `std::nullopt` leaves the result unchanged:

```cpp
gate.after([](const AppUser &u, std::string_view, bool result) -> std::optional<bool> {
    if (u.id == 999) return false; // permanently banned user
    return std::nullopt;
});
```

```cpp
// After hook that grants an override for a specific ability
gate.after([](const AppUser &u, std::string_view ability, bool) -> std::optional<bool> {
    if (ability == "read-public" && !u.is_banned) return true;
    return std::nullopt;
});
```

## Policies

Policies group related abilities for a resource type into a struct with a `register_abilities(Gate<User> &)` method. This keeps authorization logic co-located with the model it governs.

### Defining a Policy

```cpp
struct PostPolicy {
    void register_abilities(caramel::auth::Gate<AppUser> &g) {
        g.define<Post>("view", [](const AppUser &, const Post &) {
            return true;
        });
        g.define<Post>("create", [](const AppUser &, const Post &) {
            return true;
        });
        g.define<Post>("update", [](const AppUser &u, const Post &p) {
            return u.id == p.user_id;
        });
        g.define<Post>("delete", [](const AppUser &u, const Post &p) {
            return u.is_admin || u.id == p.user_id;
        });
    }
};
```

### Registering a Policy

```cpp
gate.policy<PostPolicy>();
```

The gate constructs the policy in-place and calls `register_abilities(*this)`. Policies with constructor arguments are supported:

```cpp
struct ArticlePolicy {
    bool require_published;
    explicit ArticlePolicy(bool rp) : require_published(rp) {}

    void register_abilities(caramel::auth::Gate<AppUser> &g) {
        g.define<Article>("read", [this](const AppUser &, const Article &a) {
            return !require_published || a.published;
        });
        g.define<Article>("edit", [](const AppUser &u, const Article &a) {
            return u.id == a.author_id;
        });
    }
};

// Pass constructor arguments after the policy type
gate.policy<ArticlePolicy>(/*require_published=*/true);
```

### Multiple policies

Multiple policies can be registered on the same gate. Each adds its abilities to the shared ability map:

```cpp
gate.policy<PostPolicy>();
gate.policy<ArticlePolicy>(false);

// Now both "update" (Post) and "edit" (Article) are available
gate.has("update"); // true
gate.has("edit");   // true
```

> **C++ Note:** If two policies register the same ability name, the later registration overwrites the earlier one. Use distinct ability names across policies.

## Using Policies in Controllers

```cpp
router.put("/posts/:id", [&gate, &conn](caramel::Request &req) {
    auto user = /* resolve authenticated user */;
    auto post = Post::find(conn, req.route_int("id")).value();

    // authorize() throws AuthorizationException (HTTP 403) if denied
    try {
        gate.authorize("update", user, post);
    } catch (const caramel::auth::AuthorizationException &e) {
        return caramel::Response::make(403).body("Forbidden");
    }

    // ... update post
    return caramel::Response::json({{"status", "updated"}});
});
```

Or use `allows()` for conditional logic without exceptions:

```cpp
router.get("/posts/:id", [&gate](caramel::Request &req) {
    auto user = /* ... */;
    auto post = /* ... */;

    auto response = caramel::Response::json({{"title", post.title}});

    if (gate.allows("update", user, post)) {
        // Include edit link only for the owner
        response.header("X-Can-Edit", "true");
    }

    return response;
});
```

## Authorization via Middleware

Apply authorization at the routing layer using middleware to avoid repeating checks in every handler:

```cpp
auto require_admin = [&gate](caramel::Request &req, auto next) {
    auto user = /* resolve user from request */;
    if (!user || gate.denies("view-admin-panel", *user)) {
        return caramel::Response::make(403).body("Forbidden");
    }
    return next(req);
};

router.middleware(require_admin).group("/admin", [](auto &r) {
    r.get("/users",    list_users_handler);
    r.delete("/users/:id", delete_user_handler);
});
```

## Inspecting Registered Abilities

```cpp
gate.has("update");     // true if "update" is registered
gate.has("fly");        // false

auto names = gate.abilities(); // std::vector<std::string> of all ability names
for (const auto &name : names) {
    std::cout << name << "\n";
}
```

## Full Example

```cpp
#include <caramel/auth/gate.hpp>

struct AppUser { int64_t id; bool is_admin = false; };
struct Post    { int64_t user_id; std::string title; };

caramel::auth::Gate<AppUser> gate;

// Super-admin bypass
gate.before([](const AppUser &u, std::string_view) -> std::optional<bool> {
    return u.is_admin ? std::optional<bool>{true} : std::nullopt;
});

// Abilities
gate.define<Post>("view",   [](const AppUser &, const Post &) { return true; });
gate.define<Post>("update", [](const AppUser &u, const Post &p) { return u.id == p.user_id; });
gate.define<Post>("delete", [](const AppUser &u, const Post &p) { return u.id == p.user_id; });

AppUser alice{1};
AppUser bob{2};
AppUser admin{3, true};
Post    alices_post{1, "Hello"};

gate.allows("view",   bob,   alices_post); // true
gate.allows("update", bob,   alices_post); // false
gate.allows("update", alice, alices_post); // true
gate.allows("delete", admin, alices_post); // true (bypassed by before hook)

// Throws: "This action is unauthorized: delete"
gate.authorize("delete", bob, alices_post);
```

## Error Reference

| Exception | Thrown by | Message |
|---|---|---|
| `AuthorizationException` | `authorize()` | `"This action is unauthorized: <ability>"` |
