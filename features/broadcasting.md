# Broadcasting

Caramel's broadcasting system allows you to broadcast events over WebSocket channels, enabling real-time features. It models Laravel's broadcasting API: events implement `broadcast_on()`, `broadcast_as()`, and `broadcast_with()`, and are dispatched via the `Broadcast` static facade or a `BroadcastManager`.

## Include

```cpp
#include <caramel/broadcasting/broadcast.hpp>
using namespace caramel;
```

## Channel Types

Three channel types are available as free functions that return a `BroadcastChannel`:

```cpp
// Public channel — anyone can subscribe without authorization
BroadcastChannel ch1 = Channel("news");

// Private channel — requires authorization check
BroadcastChannel ch2 = PrivateChannel("orders.42");

// Presence channel — authorized + carries member list
BroadcastChannel ch3 = PresenceChannel("room.general");
```

`BroadcastChannel` members:

```cpp
struct BroadcastChannel {
    std::string name;
    ChannelType type;    // PUBLIC, PRIVATE, PRESENCE

    bool is_public()   const;
    bool is_private()  const;
    bool is_presence() const;
};
```

## Defining a Broadcastable Event

An event satisfies the `BroadcastableEvent` concept by implementing three methods:

```cpp
struct OrderShipped {
    int         order_id;
    std::string status;

    // Which channels to broadcast on
    std::vector<BroadcastChannel> broadcast_on() const {
        return {
            PrivateChannel("orders." + std::to_string(order_id)),
            Channel("order-updates"),
        };
    }

    // The event name the client subscribes to
    std::string broadcast_as() const {
        return "order.shipped";
    }

    // The payload to send to the client
    std::unordered_map<std::string, std::string> broadcast_with() const {
        return {
            {"order_id", std::to_string(order_id)},
            {"status",   status},
        };
    }
};
```

The `BroadcastableEvent` concept:

```cpp
template<typename T>
concept BroadcastableEvent = requires(const T &e) {
    { e.broadcast_on()   } -> std::convertible_to<std::vector<BroadcastChannel>>;
    { e.broadcast_as()   } -> std::convertible_to<std::string>;
    { e.broadcast_with() } -> std::convertible_to<std::unordered_map<std::string,std::string>>;
};
```

## Broadcasting Events

### Via the Static Broadcast Facade

```cpp
// Broadcast a broadcastable event
OrderShipped event{42, "shipped"};
Broadcast::event(event);

// Raw broadcast without an event struct
Broadcast::raw(
    "chat-room.5",          // channel name
    "new.message",          // event name
    {{"text", "Hello!"}, {"user", "Alice"}}
);
```

### Via BroadcastManager

```cpp
BroadcastManager manager;

// Set the backend driver
manager.set_driver(std::make_unique<LogBroadcastDriver>([](const std::string &msg) {
    std::cout << msg << "\n";
}));

// Dispatch
OrderShipped event{10, "delivered"};
manager.event(event);

manager.raw("public-feed", "user.joined", {{"user_id", "99"}});
```

## Broadcast Drivers

### NullBroadcastDriver

Discards all events. Useful for environments where broadcasting is disabled:

```cpp
manager.set_driver(std::make_unique<NullBroadcastDriver>());
```

### LogBroadcastDriver

Logs a summary of each dispatched event to a sink function:

```cpp
manager.set_driver(std::make_unique<LogBroadcastDriver>([](const std::string &msg) {
    // msg = "[Broadcast] order.shipped on orders.42 order-updates "
    std::cout << msg << "\n";
}));
```

### Custom Driver

Implement `BroadcastDriver` to integrate with any real-time server (Reverb, Pusher, Ably, etc.):

```cpp
class ReverbDriver : public BroadcastDriver {
public:
    explicit ReverbDriver(const std::string &app_key, const std::string &secret)
        : app_key_(app_key), secret_(secret) {}

    void broadcast(const BroadcastEvent &event) override {
        for (const auto &channel : event.channels) {
            // POST to Reverb HTTP API
            http_client_.post(
                "https://reverb.example.com/apps/broadcast",
                {
                    {"channel",   channel.name},
                    {"event",     event.event_name},
                    {"data",      serialize(event.payload)},
                }
            );
        }
    }

private:
    std::string app_key_;
    std::string secret_;
    HttpClient  http_client_;
};

manager.set_driver(std::make_unique<ReverbDriver>(key, secret));
```

## Channel Authorization

Private and presence channels require an authorization check before a client can subscribe. Register authorization callbacks on the `BroadcastManager`:

```cpp
// Authorize by exact channel name
Broadcast::channel(
    "orders.42",
    [](const std::string &channel_name, const std::string &user_id) -> bool {
        return user_id == "owner-of-order-42";
    }
);

// Authorize using a pattern with {param} placeholder
Broadcast::channel(
    "orders.{id}",
    [](const std::string &channel_name, const std::string &user_id) -> bool {
        // channel_name = "orders.123"
        auto order_id = channel_name.substr(7); // extract "123"
        return user_owns_order(user_id, order_id);
    }
);

// Presence channel with member data
Broadcast::channel(
    "room.{id}",
    [](const std::string &channel_name, const std::string &user_id) -> bool {
        return is_room_member(user_id, channel_name);
    }
);

// Check authorization
bool allowed = Broadcast::authorize("orders.123", "user-42");  // true/false
```

Authorization uses exact match first, then pattern match. Patterns with `{param}` match any value in that segment. The check denies by default if no callback matches.

## Broadcasting from Application Events

You can pair the event system with broadcasting to automatically push events to clients when application events fire:

```cpp
// In your event listener
struct OrderShippedListener {
    void handle(const OrderShippedEvent &event) {
        // Fire an HTTP event to notify the front-end
        OrderShipped broadcast_event{event.order_id, event.status};
        Broadcast::event(broadcast_event);
    }
};
```

## BroadcastEvent Record

`BroadcastEvent` is what all drivers receive:

```cpp
struct BroadcastEvent {
    std::string              event_class;  // typeid name of the C++ event type
    std::string              event_name;   // broadcast_as() value
    std::vector<BroadcastChannel> channels; // broadcast_on() value
    std::unordered_map<std::string, std::string> payload; // broadcast_with() value
};
```

## Testing with FakeBroadcast

`FakeBroadcast` records dispatched events without delivering them, enabling assertion-based testing.

### Via FakeBroadcastDriver

```cpp
auto fake_driver = std::make_unique<FakeBroadcastDriver>();
FakeBroadcastDriver *driver_ptr = fake_driver.get();

BroadcastManager manager;
manager.set_driver(std::move(fake_driver));

// Dispatch events
OrderShipped event{1, "shipped"};
manager.event(event);
manager.raw("chat.5", "new.message", {{"text", "Hi"}});

// Assertions via driver_ptr->fake
driver_ptr->fake.assert_on("orders.1");           // passes
driver_ptr->fake.assert_on("chat.5");              // passes
driver_ptr->fake.assert_event("order.shipped");    // passes (substring match)
driver_ptr->fake.assert_nothing_broadcast();       // throws — events were broadcast

driver_ptr->fake.broadcast_count();               // 2
driver_ptr->fake.was_broadcast_on("orders.1");    // true
```

### Standalone FakeBroadcast

```cpp
FakeBroadcast fake;

OrderShipped event{10, "delivered"};
fake.event(event);
fake.raw("notifications", "ping", {});

fake.broadcast_count();                   // 2
fake.was_broadcast_on("orders.10");      // true
fake.assert_on("orders.10");             // passes
fake.assert_event("order");              // passes (substring match on event_name)
fake.assert_nothing_broadcast();         // throws

// Inspect recorded events
for (const auto &ev : fake.events()) {
    std::cout << ev.event_name << " on ";
    for (auto &ch : ev.channels) std::cout << ch.name << " ";
    std::cout << "\n";
}

fake.reset();
fake.broadcast_count();  // 0
fake.assert_nothing_broadcast();  // passes
```

## Client-side Connection (Reverb / Pusher)

The server-side C++ code pushes events to a WebSocket server (Reverb, Pusher, etc.). On the front-end, clients connect and subscribe to channels:

```javascript
// JavaScript client example
import Echo from 'laravel-echo';
import Pusher from 'pusher-js';

const echo = new Echo({
    broadcaster: 'reverb',
    key: 'your-reverb-key',
    wsHost: 'reverb.example.com',
    wsPort: 8080,
    forceTLS: false,
});

// Listen on a public channel
echo.channel('order-updates')
    .listen('order.shipped', (event) => {
        console.log('Order shipped:', event.order_id, event.status);
    });

// Listen on a private channel (requires authorization endpoint)
echo.private('orders.42')
    .listen('order.shipped', (event) => {
        console.log('Your order shipped:', event);
    });

// Join a presence channel
echo.join('room.general')
    .here((members) => { console.log('Members:', members); })
    .joining((user) => { console.log('Joined:', user); })
    .leaving((user) => { console.log('Left:', user); })
    .listen('new.message', (msg) => { console.log(msg.text); });
```

## Full Example

```cpp
#include <caramel/broadcasting/broadcast.hpp>
using namespace caramel;

// 1. Define broadcastable events
struct UserRegistered {
    std::string user_id;
    std::string email;

    std::vector<BroadcastChannel> broadcast_on() const {
        return {Channel("admin-feed")};
    }
    std::string broadcast_as() const { return "user.registered"; }
    std::unordered_map<std::string, std::string> broadcast_with() const {
        return {{"user_id", user_id}, {"email", email}};
    }
};

// 2. Set up at bootstrap
void bootstrap_broadcasting() {
    Broadcast::manager().set_driver(
        std::make_unique<LogBroadcastDriver>([](const std::string &msg) {
            std::clog << "[BROADCAST] " << msg << "\n";
        })
    );

    // Channel authorization
    Broadcast::channel("user.{id}", [](const std::string &ch, const std::string &uid) {
        auto target = ch.substr(5);  // extract user id from "user.42"
        return target == uid;
    });
}

// 3. Dispatch from application logic
void register_user(const std::string &email) {
    auto user_id = create_user_in_db(email);
    Broadcast::event(UserRegistered{user_id, email});
}
```
