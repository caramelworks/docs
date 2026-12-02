# Service Container

The `caramel::Container` is the heart of a Caramel application. It manages how
services are created and how their dependencies are wired together. All
framework components, and your own application services, are resolved through
the container.

Include the header:

```cpp
#include <caramel/container.hpp>
```

---

## Core Concepts

| Concept | Description |
|---------|-------------|
| **Abstract** | The type callers depend on (usually an interface/base class). |
| **Concrete** | The type the container actually constructs. |
| **Binding** | Maps an abstract to a concrete factory. |
| **Lifetime** | Transient (new instance each time), Singleton (one per container), Scoped (one per request scope). |

---

## Binding Types

### bind() — Transient

A transient binding creates a **new instance every time** the type is
resolved. Use this for stateless or cheap-to-construct services.

```cpp
caramel::Container container;

// Bind an abstract to a concrete class (requires default constructor).
container.bind<caramel::contracts::CacheStore, MemoryCache>();

// Every call returns a distinct instance.
auto a = container.make<caramel::contracts::CacheStore>();
auto b = container.make<caramel::contracts::CacheStore>();
// a != b
```

Provide a factory lambda for dependencies that require constructor arguments:

```cpp
container.bind<DatabaseConnection>(
    [](caramel::Container &c) {
        auto config = c.make<DatabaseConfig>();
        return std::make_shared<DatabaseConnection>(config->dsn());
    }
);
```

### singleton() — Singleton

A singleton binding creates the instance **once** and returns the same
`shared_ptr` on every subsequent resolution.

```cpp
container.singleton<AppConfig>(
    [](caramel::Container &) {
        return std::make_shared<AppConfig>("config/app.json");
    }
);

auto first  = container.make<AppConfig>();
auto second = container.make<AppConfig>();
// first == second (same pointer)
```

Singletons are **thread-safe**: the first resolution is serialised; subsequent
resolutions return the cached pointer lock-free.

> **C++ Note:** Laravel's `singleton()` stores a resolved instance in the
> container's shared array. Caramel does the same but the shared pointer
> semantics mean the singleton is destroyed when the `Container` itself is
> destroyed, giving predictable lifetime management.

### instance() — Pre-built Instance

Inject an already-constructed object so the container returns it verbatim:

```cpp
auto logger = std::make_shared<FileLogger>("app.log");
container.instance(logger);

// Every resolution returns exactly `logger`.
auto resolved = container.make<FileLogger>();
// resolved == logger
```

`instance()` does not accept `nullptr`; it throws `caramel::ContainerError`.

### scoped() — Scoped (per request)

Scoped bindings behave like singletons **within a container scope** but create
a fresh instance across different scopes. This is the right lifetime for
per-request objects such as sessions and database transactions.

```cpp
// Parent container: declare the scoped binding.
container.scoped<RequestContext>();

// Create a scope (e.g. one per incoming HTTP request).
caramel::Container request_scope = container.scope();
auto ctx1 = request_scope.make<RequestContext>();
auto ctx2 = request_scope.make<RequestContext>();
// ctx1 == ctx2 within the same scope

// A second request gets its own scope and therefore its own instance.
caramel::Container another_scope = container.scope();
auto ctx3 = another_scope.make<RequestContext>();
// ctx3 != ctx1
```

---

## Resolving Services

### make\<T\>()

The primary resolution method. Returns a `std::shared_ptr<T>`:

```cpp
auto config = container.make<AppConfig>();
// config is std::shared_ptr<AppConfig>
```

If `T` has not been registered and is `std::default_initializable`, the
container constructs it directly (transient). Otherwise it throws
`caramel::ContainerError`.

### bound\<T\>()

Check whether a type has been explicitly registered:

```cpp
if (!container.bound<DatabaseConnection>()) {
    // No binding — use a default or skip.
}
```

---

## Auto-wiring with inject\<T, Deps...\>()

`Container::inject<T, Dep1, Dep2, ...>()` generates a factory that resolves
each dependency from the container and passes them to `T`'s constructor. The
resolution order is left-to-right, matching declaration order.

```cpp
struct UserRepository {
    explicit UserRepository(
        std::shared_ptr<DatabaseConnection> db,
        std::shared_ptr<CacheStore>         cache)
        : db_(std::move(db)), cache_(std::move(cache)) {}

    std::shared_ptr<DatabaseConnection> db_;
    std::shared_ptr<CacheStore>         cache_;
};

// Register dependencies first.
container.singleton<DatabaseConnection>(...);
container.singleton<CacheStore, MemoryCache>();

// inject<> wires the constructor automatically.
container.singleton<UserRepository>(
    caramel::Container::inject<UserRepository, DatabaseConnection, CacheStore>()
);

auto repo = container.make<UserRepository>();
// repo->db_ and repo->cache_ are populated by the container.
```

> **C++ Note:** Laravel's container uses reflection (via PHP's `ReflectionClass`)
> to auto-wire constructors at runtime without any explicit declaration. C++ has
> no runtime reflection, so Caramel requires you to list dependencies explicitly
> in `inject<T, Dep1, Dep2, ...>()`. A static_assert fires at compile time if
> the constructor signature does not match.

---

## Alias

An alias delegates resolution of one abstract to another already-registered
concrete. The concrete must be convertible to the abstract:

```cpp
// ConcretLogger implements AbstractLogger.
container.singleton<ConcreteLogger>();

// Make ConcreteLogger accessible via AbstractLogger too.
container.alias<AbstractLogger, ConcreteLogger>();

auto logger = container.make<AbstractLogger>();
// Returns the same ConcreteLogger singleton.
```

---

## Contextual Binding

Contextual binding lets you specify a **different concrete** for a dependency
depending on which class is consuming it. The API uses a fluent builder:

```cpp
container.singleton<CacheStore, MemoryCache>();  // global default
container.singleton<RedisCacheStore>();

// When OrderController asks for CacheStore, give it a Redis cache.
container.when<OrderController>()
         .needs<CacheStore>()
         .give<RedisCacheStore>();

// When ReportController asks for CacheStore, use a factory.
container.when<ReportController>()
         .needs<CacheStore>()
         .give([](caramel::Container &c) {
             return c.make<MemoryCache>();
         });
```

The context is determined by the **immediate consumer**, not an outer caller on
the resolution stack. If `OrderController` depends on `InvoiceService` which
also depends on `CacheStore`, `InvoiceService` receives the global default, not
`OrderController`'s override.

```cpp
// Inject the entire wired graph.
container.bind<OrderController>(
    caramel::Container::inject<OrderController, CacheStore>()
);

auto ctrl = container.make<OrderController>();
// ctrl's CacheStore is a RedisCacheStore.
```

> **C++ Note:** Laravel resolves contextual bindings by inspecting the
> build-stack at runtime. Caramel tracks the in-progress resolution type stack
> in the same way and applies the override exactly when the immediate consumer
> matches the `when<C>()` clause.

---

## Tagging

Tag multiple service types under a string label, then resolve all of them at
once as an untyped vector. Useful for plugin systems or grouped processors.

```cpp
struct Listener { virtual void handle() = 0; };
struct EmailListener : Listener { void handle() override { /* ... */ } };
struct SlackListener : Listener { void handle() override { /* ... */ } };

container.singleton<EmailListener>();
container.singleton<SlackListener>();

// Group them under a tag.
container.tag<EmailListener, SlackListener>("event.listeners");

// Resolve all tagged services.
auto listeners = container.tagged("event.listeners");
// listeners is std::vector<std::shared_ptr<void>>

for (auto &erased : listeners) {
    // Cast back to the common interface.
    auto l = std::static_pointer_cast<Listener>(erased);
    l->handle();
}
```

> **C++ Note:** Because C++ has no base `object` type, `tagged()` returns
> `std::vector<std::shared_ptr<void>>`. You must static_pointer_cast to your
> interface. The cast is safe as long as all tagged types implement the same
> base class (which you should enforce by design).

---

## Container Events (Resolving Callbacks)

Register a callback that is invoked **after** each instance of a type is
constructed. This is useful for post-construction configuration or logging.

### Per-type resolving callback

```cpp
container.resolving<DatabaseConnection>(
    [](DatabaseConnection &conn, caramel::Container &c) {
        // Called once per new DatabaseConnection instance.
        auto logger = c.make<caramel::contracts::Logger>();
        logger->debug("DatabaseConnection resolved.");
        conn.set_timeout(std::chrono::seconds(30));
    }
);
```

### Global resolving callback

```cpp
container.resolving(
    [](std::shared_ptr<void> &instance, caramel::Container &c) {
        // Called for every resolved type.
        // Cannot safely cast without knowing the type.
        (void)instance; // log, count, etc.
    }
);
```

### Rebinding callback

A rebinding callback fires when an **already-registered abstract is rebound**
(e.g. the singleton factory is replaced). This lets dependent code refresh
stale references:

```cpp
container.singleton<ConfigRepository>();

container.rebinding<ConfigRepository>(
    [](std::shared_ptr<ConfigRepository> fresh, caramel::Container &) {
        // A new singleton was registered for ConfigRepository.
        // Refresh any cached references here.
    }
);

// Rebinding the singleton triggers the callback.
container.singleton<ConfigRepository>([](caramel::Container &) {
    return std::make_shared<ConfigRepository>("config/v2.json");
});
```

---

## Scopes and Request Isolation

The container supports creating child scopes via `container.scope()`. Scoped
bindings in the parent become request-local singletons in the child; unscoped
bindings are inherited by reference.

```cpp
caramel::Container parent;
parent.singleton<AppConfig>();          // global singleton
parent.scoped<DatabaseTransaction>();   // one per scope

parent.freeze();  // parent is immutable after boot

// Per-request scope.
caramel::Container request = parent.scope();
auto tx1 = request.make<DatabaseTransaction>(); // new instance for this scope
auto tx2 = request.make<DatabaseTransaction>(); // same instance
// tx1 == tx2

// A new scope for the next request.
caramel::Container request2 = parent.scope();
auto tx3 = request2.make<DatabaseTransaction>(); // different instance
// tx3 != tx1
```

---

## Error Handling

All container errors are `caramel::ContainerError` (derived from
`std::runtime_error`):

| Situation | Error message contains |
|-----------|------------------------|
| Type not registered and not default-constructible | Type name |
| Circular dependency detected | " -> " chain description |
| Registration attempted after freeze | "registration during resolution" or "frozen" |
| Factory returns `nullptr` | "null" |
| Null `instance()` call | "null" |

```cpp
try {
    auto svc = container.make<SomeService>();
} catch (const caramel::ContainerError &e) {
    // e.what() describes the resolution failure.
}
```
