# Service Providers

Service providers are the central organising unit of a Caramel application.
They give your code a well-defined place to register container bindings, attach
middleware, register routes, and perform any other boot-time setup.

The base class lives in:

```cpp
#include <caramel/service_provider.hpp>
```

---

## Anatomy of a Service Provider

```cpp
#include <caramel/service_provider.hpp>
#include <caramel/container.hpp>
#include <caramel/http.hpp>

class MyServiceProvider : public caramel::ServiceProvider {
public:
    // 1. Called once to register bindings into the container.
    void register_services(caramel::Container &c) override;

    // 2. Called after all providers have been registered.
    //    The Application reference gives access to routing, services, etc.
    void boot(caramel::Application &app) override;

    // 3. (Optional) Return true to make this a deferred provider.
    bool is_deferred() const override { return false; }

    // 4. (Optional) Informational: list what this provider registers.
    std::vector<std::string> provides() const override { return {}; }
};
```

A provider that overrides none of these methods is valid — the defaults are
no-ops. Only override what you need.

---

## The Two-Phase Lifecycle

### Phase 1: register_services()

`register_services(Container &c)` is called **immediately** when you attach an
eager provider via `app.provider<T>()`, before `boot()` is called. It is the
only place where you should add bindings to the container.

Do not resolve services from the container in `register_services()`. Other
providers may not have registered their bindings yet. Only call `c.bind()`,
`c.singleton()`, `c.instance()`, etc.

```cpp
void register_services(caramel::Container &c) override {
    // Correct: registering a binding.
    c.singleton<MailTransport>(
        [](caramel::Container &) {
            return std::make_shared<SmtpTransport>("smtp.example.com", 587);
        }
    );

    // Also correct: binding an abstract to a concrete.
    c.bind<caramel::contracts::Mailer, AppMailer>();

    // WRONG: do not call c.make<>() here — dependencies may not be ready.
}
```

### Phase 2: boot()

`boot(Application &app)` is called after **all** eager providers have finished
`register_services()`. At this point every binding is in place and it is safe
to resolve services, register routes, attach middleware, and subscribe to
events.

```cpp
void boot(caramel::Application &app) override {
    // Safe: all services are now registered.
    auto db = app.services().make<DatabaseConnection>();
    db->run_pending_migrations();

    // Register routes.
    app.get("/mail/test", [](const caramel::Request &) {
        return caramel::Response::text("mail route");
    });
}
```

---

## Writing a Complete Provider

The following example shows a provider for a hypothetical payment subsystem:

```cpp
#include <caramel/service_provider.hpp>
#include <caramel/container.hpp>
#include <caramel/http.hpp>
#include <caramel/contracts/contracts.hpp>
#include <memory>
#include <string>

// Forward declarations of your service classes.
class StripeGateway;
class PaymentController;

class PaymentServiceProvider : public caramel::ServiceProvider {
public:
    // Inject configuration via the provider constructor.
    explicit PaymentServiceProvider(std::string api_key)
        : api_key_(std::move(api_key)) {}

    void register_services(caramel::Container &c) override {
        // Register the Stripe gateway as a singleton.
        std::string key = api_key_;
        c.singleton<StripeGateway>(
            [key](caramel::Container &) {
                return std::make_shared<StripeGateway>(key);
            }
        );

        // Bind the abstract PaymentGateway contract to the concrete Stripe impl.
        c.alias<PaymentGateway, StripeGateway>();
    }

    void boot(caramel::Application &app) override {
        // Register payment-related routes (safe: all bindings are ready).
        app.post("/payments/charge", [](const caramel::Request &req, caramel::Container &sc) {
            auto gateway = sc.make<PaymentGateway>();
            auto amount  = req.input("amount");
            auto token   = req.input("token");
            auto result  = gateway->charge(amount, token);
            return caramel::Response::json(result.to_json(), result.success ? 200 : 422);
        });

        app.get("/payments/history", [](const caramel::Request &req, caramel::Container &sc) {
            auto gateway = sc.make<PaymentGateway>();
            return caramel::Response::json(gateway->history());
        });
    }

    std::vector<std::string> provides() const override {
        return {"stripe_gateway", "payment_gateway"};
    }

private:
    std::string api_key_;
};
```

---

## Registering Providers

Attach providers to the application before calling `app.boot()`. Providers are
registered in the order you call `provider<T>()`, and their `register_services`
runs in that same order.

```cpp
// bootstrap/providers.cpp (or directly in main.cpp)
#include <caramel/http.hpp>
#include "providers/database_service_provider.hpp"
#include "providers/cache_service_provider.hpp"
#include "providers/auth_service_provider.hpp"
#include "providers/payment_service_provider.hpp"

void register_providers(caramel::Application &app) {
    // Core infrastructure first.
    app.provider<DatabaseServiceProvider>("sqlite:///storage/db.sqlite");
    app.provider<CacheServiceProvider>();

    // Auth depends on the database — register after.
    app.provider<AuthServiceProvider>();

    // Feature providers.
    app.provider<PaymentServiceProvider>(std::getenv("STRIPE_KEY"));
}
```

> **C++ Note:** Laravel stores provider class names in `config/app.php` and
> loads them via PHP's dynamic class instantiation. In Caramel, provider
> registration is explicit C++ code. You gain compile-time safety and can pass
> constructor arguments directly — no service container bootstrapping ceremony
> required.

Attempting to add a provider after `boot()` has been called throws
`std::logic_error`:

```cpp
app.boot();
app.provider<LateProvider>(); // throws std::logic_error
```

---

## Deferred Providers

A deferred provider delays its `register_services()` call to the **end of
`boot()`**, after all eager providers have fully booted. This is useful for
optional or heavy subsystems that are always loaded but should not interfere
with the main registration order.

Override `is_deferred()` to return `true`:

```cpp
class HeavyAnalyticsProvider : public caramel::ServiceProvider {
public:
    bool is_deferred() const override { return true; }

    std::vector<std::string> provides() const override {
        return {"analytics", "metrics_collector"};
    }

    void register_services(caramel::Container &c) override {
        // Called at the end of Application::boot(), after all eager providers.
        c.singleton<MetricsCollector>(
            [](caramel::Container &) {
                return std::make_shared<PrometheusCollector>();
            }
        );
    }

    void boot(caramel::Application &app) override {
        // Called immediately after register_services() for deferred providers.
        auto metrics = app.services().make<MetricsCollector>();
        metrics->start();
    }
};
```

### Ordering guarantees for deferred providers

```
app.provider<EagerA>();            // register_services(EagerA) runs now
app.provider<DeferredB>();         // is_deferred() == true; register_services deferred
app.provider<EagerC>();            // register_services(EagerC) runs now
app.boot();
// Sequence:
//   1. booting hooks
//   2. boot(EagerA)
//   3. boot(EagerC)
//   4. register_services(DeferredB)  ← deferred providers run here
//   5. boot(DeferredB)
//   6. booted hooks
```

> **C++ Note:** In Laravel, deferred providers are only loaded on demand when
> the service they provide is first resolved. Caramel's deferred providers are
> always loaded at the end of `boot()` — the deferral is purely about
> *ordering* within the boot sequence, not lazy-on-demand loading. This
> simplifies the implementation while still allowing optional or heavy providers
> to be isolated from the main registration phase.

---

## Registering Bindings in register_services()

### Singleton service

```cpp
void register_services(caramel::Container &c) override {
    c.singleton<SessionStore>(
        [](caramel::Container &) {
            return std::make_shared<FileSessionStore>("storage/sessions");
        }
    );
}
```

### Abstract-to-concrete binding

```cpp
void register_services(caramel::Container &c) override {
    // Bind the contract to the concrete implementation.
    c.singleton<ConcreteLogger>();
    c.alias<caramel::contracts::Logger, ConcreteLogger>();
}
```

### Auto-wired injection

```cpp
void register_services(caramel::Container &c) override {
    c.singleton<DatabaseConnection>(...);
    c.singleton<CacheStore, MemoryCache>();

    // inject<> resolves dependencies left-to-right from the container.
    c.singleton<UserRepository>(
        caramel::Container::inject<UserRepository,
                                   DatabaseConnection,
                                   CacheStore>()
    );
}
```

### Pre-built instance

```cpp
void register_services(caramel::Container &c) override {
    // Build the instance yourself and hand it to the container.
    auto config = std::make_shared<AppConfig>();
    config->load("config/app.json");
    c.instance(config);
}
```

---

## Event Listeners and Middleware in boot()

The `boot()` method is the right place for anything that *uses* services rather
than registering them.

### Attaching middleware

```cpp
void boot(caramel::Application &app) override {
    // Apply a global middleware to every request.
    app.use([](const caramel::Request &req, caramel::Application::Next next) {
        // e.g. record request start time.
        auto start = std::chrono::steady_clock::now();
        auto response = next();
        auto elapsed  = std::chrono::steady_clock::now() - start;
        // log elapsed...
        return response;
    });
}
```

### Registering event listeners

```cpp
void boot(caramel::Application &app) override {
    auto events = app.services().make<caramel::contracts::EventDispatcher>();

    events->listen("user.registered", [](const void *payload) {
        const auto *event = static_cast<const UserRegisteredEvent *>(payload);
        // Send welcome email, etc.
    });
}
```

### Registering routes

```cpp
void boot(caramel::Application &app) override {
    app.get("/api/status", [](const caramel::Request &) {
        return caramel::Response::json("{\"status\":\"ok\"}");
    });

    app.post("/api/users", [](const caramel::Request &req, caramel::Container &sc) {
        auto repo = sc.make<UserRepository>();
        // ...
        return caramel::Response::json("{\"created\":true}", 201);
    });
}
```

---

## Custom Provider: Full Example

```cpp
// providers/notification_service_provider.hpp
#pragma once
#include <caramel/service_provider.hpp>
#include <caramel/container.hpp>
#include <caramel/http.hpp>
#include <caramel/contracts/contracts.hpp>
#include <memory>
#include <string>

class NotificationServiceProvider : public caramel::ServiceProvider {
public:
    explicit NotificationServiceProvider(std::string from_address)
        : from_(std::move(from_address)) {}

    void register_services(caramel::Container &c) override {
        std::string from = from_;

        c.singleton<SmtpMailer>(
            [from](caramel::Container &) {
                return std::make_shared<SmtpMailer>("smtp.example.com", 587, from);
            }
        );
        c.alias<caramel::contracts::Mailer, SmtpMailer>();

        c.singleton<NotificationDispatcher>(
            caramel::Container::inject<NotificationDispatcher,
                                       caramel::contracts::Mailer,
                                       caramel::contracts::Logger>()
        );
    }

    void boot(caramel::Application &app) override {
        // Eagerly warm the SMTP connection pool on boot.
        auto mailer = app.services().make<SmtpMailer>();
        mailer->connect();

        // Register a notification endpoint.
        app.post("/notifications/test",
            [](const caramel::Request &req, caramel::Container &sc) {
                auto dispatcher = sc.make<NotificationDispatcher>();
                dispatcher->send(req.input("to"), req.input("message"));
                return caramel::Response::json("{\"sent\":true}");
            }
        );
    }

    std::vector<std::string> provides() const override {
        return {"smtp_mailer", "notification_dispatcher"};
    }

private:
    std::string from_;
};
```

Attach it in your bootstrap:

```cpp
app.provider<NotificationServiceProvider>("noreply@example.com");
app.boot();
```
