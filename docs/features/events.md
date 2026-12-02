# Events

Caramel's event system provides a simple, type-safe observer pattern. Events are plain C++ structs
or classes. Listeners are callables. The `Dispatcher` connects them at runtime with no macros or
registration tables required.

The event system is provided by `caramel::Dispatcher` in `<caramel/events.hpp>`.

## Defining Events

An event is any C++ struct or class that carries data. There is no base class to inherit from.

```cpp
// app/events/order_placed.hpp
struct OrderPlaced {
    int    order_id;
    double total;
    std::string customer_email;
};

// app/events/payment_received.hpp
struct PaymentReceived {
    int    order_id;
    double amount;
    std::string payment_method;
};

// app/events/user_registered.hpp
struct UserRegistered {
    int         user_id;
    std::string email;
    std::string name;
};
```

Events are identified by their C++ type (`std::type_index`). Two different structs are always
distinct events, even if they have identical fields.

## Writing Listeners

A listener is any callable that accepts a `const E &` where `E` is the event type. This can be a
lambda, a free function, a member function wrapped in a lambda, or a functor.

```cpp
// Lambda listener
auto on_order_placed = [](const OrderPlaced &event) {
    std::cout << "Order #" << event.order_id
              << " placed for $" << event.total << "\n";
};

// Free function listener
void send_confirmation_email(const OrderPlaced &event) {
    // Send email to event.customer_email
}

// Class-based listener
class OrderNotifier {
public:
    void handle(const OrderPlaced &event) {
        // notify fulfilment team
        notify_team(event.order_id);
    }

private:
    void notify_team(int id) { /* ... */ }
};
```

## Creating a Dispatcher

Create a `Dispatcher` instance and register listeners using `listen<EventType>()`.

```cpp
#include <caramel/events.hpp>

caramel::Dispatcher events;
```

## Registering Listeners

The `listen<E>()` template method registers a listener for event type `E`. It returns an integer
listener ID that can later be used to deregister the specific listener.

```cpp
// Register a lambda
events.listen<OrderPlaced>([](const OrderPlaced &e) {
    std::cout << "Order #" << e.order_id << " received\n";
});

// Register a free function
events.listen<OrderPlaced>(send_confirmation_email);

// Register a member function via lambda capture
OrderNotifier notifier;
events.listen<OrderPlaced>([&notifier](const OrderPlaced &e) {
    notifier.handle(e);
});

// Store the listener ID for later removal
int listener_id = events.listen<PaymentReceived>([](const PaymentReceived &e) {
    std::cout << "Payment of $" << e.amount << " received\n";
});
```

Multiple listeners may be registered for the same event type. They are called in registration
order when the event is dispatched.

## Dispatching Events

Call `dispatch()` with an event instance. The dispatcher routes it to all registered listeners
for that event type, then to any wildcard listeners.

```cpp
// Dispatch by value — the dispatcher type-erases internally
events.dispatch(OrderPlaced{
    .order_id        = 42,
    .total           = 149.99,
    .customer_email  = "alice@example.com"
});

// dispatch() returns true if at least one listener was called
bool handled = events.dispatch(PaymentReceived{
    .order_id       = 42,
    .amount         = 149.99,
    .payment_method = "credit_card"
});

if (!handled) {
    // No listeners were registered for this event type
}
```

## Removing Listeners

There are three ways to deregister listeners.

### Remove by Event Type

`forget<E>()` removes all listeners registered for event type `E`:

```cpp
events.listen<OrderPlaced>([](const OrderPlaced &) { /* ... */ });
events.listen<OrderPlaced>([](const OrderPlaced &) { /* ... */ });

events.forget<OrderPlaced>(); // removes both listeners above
```

### Remove by ID

`forget_id(id)` removes the specific listener that returned the given ID from `listen()`:

```cpp
int id_a = events.listen<OrderPlaced>([](const OrderPlaced &) { /* listener A */ });
         events.listen<OrderPlaced>([](const OrderPlaced &) { /* listener B */ });

events.forget_id(id_a); // only listener A is removed; listener B remains
```

### Remove All Listeners

`flush()` removes all listeners of all types:

```cpp
events.flush();
// events.listener_count() == 0
```

## Queued Listeners

Events can be pushed into an internal queue with `push()` and held until `flush_queued()` is
called. This allows you to defer event delivery — for example, until after the current HTTP
response is sent.

```cpp
caramel::Dispatcher events;
std::vector<int> log;

events.listen<OrderPlaced>([&log](const OrderPlaced &e) {
    log.push_back(e.order_id);
});

// Queue events — listeners are NOT called yet
events.push(OrderPlaced{.order_id = 1, .total = 10.0, .customer_email = "a@b.com"});
events.push(OrderPlaced{.order_id = 2, .total = 20.0, .customer_email = "b@c.com"});

// Check if anything is queued
if (events.has_queued()) {
    events.flush_queued(); // dispatches in insertion order
}
// log is now {1, 2}
```

Events pushed from inside a `flush_queued()` callback are deferred to the next flush call,
preventing infinite dispatch loops:

```cpp
events.listen<OrderPlaced>([&events](const OrderPlaced &e) {
    if (e.order_id == 1) {
        events.push(OrderPlaced{.order_id = 99, .total = 0, .customer_email = ""});
    }
});

events.push(OrderPlaced{.order_id = 1, .total = 5.0, .customer_email = "x@y.com"});
events.flush_queued(); // dispatches order_id=1; order_id=99 stays queued
events.flush_queued(); // now dispatches order_id=99
```

## Wildcard Listeners

A wildcard listener receives every event regardless of type. Register one with `listen_all()`.
The event is delivered as a `const std::any &`.

```cpp
// Audit log: record every event that passes through the dispatcher
events.listen_all([](const std::any &event) {
    std::cout << "Event fired: " << event.type().name() << "\n";
});

events.dispatch(OrderPlaced{.order_id = 1, .total = 50.0, .customer_email = "a@b.com"});
events.dispatch(PaymentReceived{.order_id = 1, .amount = 50.0, .payment_method = "card"});
// Wildcard listener fires twice
```

To inspect the concrete type inside a wildcard listener, use `std::any_cast`:

```cpp
events.listen_all([](const std::any &event) {
    if (auto *order = std::any_cast<OrderPlaced>(&event)) {
        std::cout << "Saw OrderPlaced #" << order->order_id << "\n";
    } else if (auto *payment = std::any_cast<PaymentReceived>(&event)) {
        std::cout << "Saw PaymentReceived $" << payment->amount << "\n";
    }
});
```

## Event Subscribers

An event subscriber is a class that groups related listeners together. There is no special
subscriber base class; the convention is to implement a `subscribe(Dispatcher &)` method:

```cpp
class OrderSubscriber {
public:
    void subscribe(caramel::Dispatcher &events) {
        events.listen<OrderPlaced>([this](const OrderPlaced &e) {
            on_order_placed(e);
        });
        events.listen<PaymentReceived>([this](const PaymentReceived &e) {
            on_payment_received(e);
        });
    }

private:
    void on_order_placed(const OrderPlaced &e) {
        std::cout << "Subscriber: order #" << e.order_id << " placed\n";
        // update inventory, trigger fulfilment, etc.
    }

    void on_payment_received(const PaymentReceived &e) {
        std::cout << "Subscriber: payment $" << e.amount << " received\n";
        // update accounting records
    }
};
```

Register the subscriber with the dispatcher:

```cpp
caramel::Dispatcher events;
OrderSubscriber subscriber;
subscriber.subscribe(events);

events.dispatch(OrderPlaced{.order_id = 1, .total = 99.0, .customer_email = "a@b.com"});
events.dispatch(PaymentReceived{.order_id = 1, .amount = 99.0, .payment_method = "card"});
```

## Using Events in Service Providers

The `Dispatcher` is typically owned by the application container and shared throughout the
application. Register your listeners in a service provider's `boot()` method:

```cpp
#include <caramel/application.hpp>
#include <caramel/events.hpp>
#include "app/events/order_placed.hpp"
#include "app/events/user_registered.hpp"

class EventServiceProvider {
public:
    void boot(caramel::Application &app) {
        // Obtain the shared dispatcher from the container
        auto &events = app.make<caramel::Dispatcher>();

        // Register typed listeners
        events.listen<OrderPlaced>([](const OrderPlaced &e) {
            // Send confirmation email, update inventory, etc.
        });

        events.listen<UserRegistered>([](const UserRegistered &e) {
            // Send welcome email
        });

        // Register a subscriber
        events.listen<OrderPlaced>([this](const OrderPlaced &e) {
            order_subscriber_.on_order_placed(e);
        });
    }

private:
    OrderSubscriber order_subscriber_;
};
```

## Listener Count

Inspect the number of registered listeners at any time:

```cpp
caramel::Dispatcher events;
events.listen<OrderPlaced>([](const OrderPlaced &) {});
events.listen<PaymentReceived>([](const PaymentReceived &) {});
events.listen_all([](const std::any &) {});

std::size_t count = events.listener_count(); // 3
```

## Complete Example

```cpp
#include <caramel/events.hpp>
#include <iostream>
#include <string>

struct UserRegistered {
    int         user_id;
    std::string email;
};

struct ProfileUpdated {
    int         user_id;
    std::string field;
    std::string new_value;
};

class AuditLogger {
public:
    void subscribe(caramel::Dispatcher &events) {
        // Log all events via wildcard
        events.listen_all([this](const std::any &) { ++total_events_; });

        // Type-specific handling
        events.listen<UserRegistered>([this](const UserRegistered &e) {
            log("User registered: " + e.email);
        });
        events.listen<ProfileUpdated>([this](const ProfileUpdated &e) {
            log("Profile field '" + e.field + "' updated for user " +
                std::to_string(e.user_id));
        });
    }

    void log(const std::string &msg) {
        std::cout << "[AUDIT] " << msg << "\n";
        ++entries_;
    }

    int total_events() const { return total_events_; }
    int entries()      const { return entries_; }

private:
    int total_events_ = 0;
    int entries_      = 0;
};

int main() {
    caramel::Dispatcher events;
    AuditLogger logger;
    logger.subscribe(events);

    events.dispatch(UserRegistered{.user_id = 1, .email = "alice@example.com"});
    events.dispatch(ProfileUpdated{.user_id = 1, .field = "name", .new_value = "Alice"});

    // total_events_ == 2 (wildcard fired twice)
    // entries_      == 2 (typed listeners fired once each)
}
```
