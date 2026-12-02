# Caramel Reverb

Caramel Reverb is a first-party WebSocket server package for Caramel applications. It implements the [Pusher WebSocket Protocol](https://pusher.com/docs/channels/library_auth_reference/pusher-websocket-protocol/), making it compatible with the standard `pusher-js` and Laravel Echo JavaScript clients without any JavaScript-side changes.

Reverb is a native C++ WebSocket server — not a wrapper around an external process. It runs embedded in your application or as a standalone binary, sharing the same container bindings, configuration, and event system as the rest of your Caramel app.

- [Installation](#installation)
- [Configuration](#configuration)
- [Starting the Server](#starting-the-server)
- [Channels](#channels)
  - [Public Channels](#public-channels)
  - [Private Channels](#private-channels)
  - [Presence Channels](#presence-channels)
- [Authentication](#authentication)
- [Broadcasting Events](#broadcasting-events)
- [Client-Side Events](#client-side-events)
- [Introspection](#introspection)
- [Scaling](#scaling)
- [Low-Level API](#low-level-api)

---

## Installation

Install Reverb using the Caramel CLI package manager:

```bash
caramel install reverb
```

This single command:

1. Adds `caramel/reverb` to `caramel.json`
2. Fetches the package source via CMake FetchContent
3. Registers `ReverbServiceProvider` in `bootstrap/providers.cpp`
4. Publishes the default configuration to `config/reverb.hpp`
5. Re-configures the CMake build to link against `Caramel::reverb`

After installation your project gains the `reverb:start` Artisan-equivalent command and the full Reverb API is available via:

```cpp
#include <caramel/reverb/reverb.hpp>
```

> **C++ Note:** Unlike Laravel Reverb, which is installed via Composer and runs as a separate PHP process, Caramel Reverb compiles into your application and can run in-process or in a dedicated thread. There is no separate binary to manage unless you choose to build one.

---

## Configuration

After installation, `config/reverb.hpp` is published to your project. It looks like this:

```cpp
// config/reverb.hpp — edit to suit your environment
#pragma once
#include <caramel/config.hpp>

inline void configure_reverb(caramel::Config& config) {
    config.set("reverb.host",             "0.0.0.0");
    config.set("reverb.port",             int64_t(8080));
    config.set("reverb.app_key",          "reverb-app-key");
    config.set("reverb.app_secret",       "reverb-app-secret");
    config.set("reverb.app_id",           "1");
    config.set("reverb.max_connections",  int64_t(1000));
    config.set("reverb.activity_timeout", int64_t(120));
}
```

This file is loaded during application bootstrap. Call `configure_reverb` before any Reverb code runs.

### Available Options

| Key | Default | Description |
|-----|---------|-------------|
| `reverb.host` | `"0.0.0.0"` | IP address to bind to. Use `"127.0.0.1"` for localhost-only. |
| `reverb.port` | `8080` | TCP port for WebSocket connections. |
| `reverb.app_key` | `"reverb-app-key"` | Public key used by JavaScript clients to identify the app. |
| `reverb.app_secret` | `"reverb-app-secret"` | Secret used to sign private/presence channel auth tokens. |
| `reverb.app_id` | `"1"` | Application identifier (used in multi-app deployments). |
| `reverb.max_connections` | `1000` | Maximum concurrent WebSocket connections in the listen backlog. |
| `reverb.activity_timeout` | `120` | Seconds of inactivity before the server expects a client ping. |

### Loading Config Programmatically

```cpp
#include <caramel/reverb/config.hpp>
#include <caramel/config.hpp>

using caramel::Config;
using caramel::reverb::ReverbConfig;
using caramel::reverb::register_reverb_defaults;

Config app_config;
register_reverb_defaults(app_config);           // set defaults
app_config.set("reverb.port", int64_t(9000));   // override

ReverbConfig rc = ReverbConfig::from_config(app_config);
// rc.host == "0.0.0.0", rc.port == 9000, ...
```

> **C++ Note:** Caramel configuration is typed and stored in a `caramel::Config` object. Integer values must be set as `int64_t`; `reverb.port = 9000` (bare int) will not compile — use `int64_t(9000)`.

---

## Starting the Server

### Via Artisan Command (Recommended)

After installing Reverb, start the server with:

```bash
./caramel reverb:start
```

This reads `config/reverb.hpp`, constructs a `ReverbServer`, and blocks until `SIGINT`/`SIGTERM` is received.

Options:

```bash
./caramel reverb:start --host=127.0.0.1 --port=8080
```

### Embedded in Application Code

You can also start Reverb programmatically, for example in a background thread alongside your HTTP server:

```cpp
#include <caramel/reverb/reverb.hpp>
#include <caramel/reverb/config.hpp>
#include <thread>

using namespace caramel::reverb;

// Build config from application Config object
ReverbConfig rc = ReverbConfig::from_config(app.make<caramel::Config>());

ReverbServer server(rc);

// start() is non-blocking — it spawns an internal accept thread
if (!server.start()) {
    throw std::runtime_error("Reverb failed to bind on " + rc.host + ":" + std::to_string(rc.port));
}

// ... run HTTP server on another thread ...

server.stop(); // graceful shutdown
```

### Dedicated Reverb Binary

For production deployments where you want to run the WebSocket server separately from the HTTP process, build a minimal executable:

```cpp
// src/reverb_main.cpp
#include <caramel/reverb/reverb.hpp>
#include <caramel/reverb/config.hpp>
#include <csignal>
#include <iostream>

using namespace caramel::reverb;

static ReverbServer* g_server = nullptr;

int main() {
    ReverbConfig config;
    config.host   = "0.0.0.0";
    config.port   = 8080;
    config.app_key = "my-app-key";

    ReverbServer server(config);

    std::signal(SIGINT, [](int) {
        if (g_server) g_server->stop();
    });
    g_server = &server;

    if (!server.start()) {
        std::cerr << "Failed to start Reverb\n";
        return 1;
    }

    std::cout << "Reverb listening on " << config.host << ":" << config.port << "\n";

    // Block main thread until stop() is called from signal handler
    while (server.is_running()) {
        std::this_thread::sleep_for(std::chrono::milliseconds(100));
    }

    return 0;
}
```

> **C++ Note:** `ReverbServer::start()` is non-blocking. It spawns a dedicated accept thread internally and returns immediately. Each accepted connection is handled on its own `std::thread`. This one-thread-per-connection model is straightforward and low-overhead for typical real-time use cases. For extreme concurrency (tens of thousands of simultaneous connections), an event-loop model is preferable and planned for a future release.

---

## Channels

Reverb uses the Pusher channel naming convention to determine access control. The channel name prefix is the sole mechanism for distinguishing channel types.

| Prefix | Type | Auth Required |
|--------|------|---------------|
| *(none)* | Public | No |
| `private-` | Private | Yes |
| `presence-` | Presence | Yes |

### Public Channels

Public channels are open to any connected client. No authentication is required to subscribe.

**JavaScript client (pusher-js / Laravel Echo):**

```js
const channel = Echo.channel('news');
channel.listen('.PostPublished', (e) => {
    console.log('New post:', e.title);
});
```

**Broadcasting from C++:**

```cpp
#include <caramel/reverb/server.hpp>

using caramel::reverb::ReverbServer;

server.broadcast(
    "news",                              // channel name
    "PostPublished",                     // event name
    R"({"title":"Hello, World!"})"       // JSON payload
);
```

Channels are created lazily on first subscription and destroyed automatically when the last subscriber disconnects.

### Private Channels

Private channels require the client to obtain a signed auth token from your application server before subscribing. The channel name must begin with `private-`.

**JavaScript client:**

```js
const channel = Echo.private('orders.' + orderId);
channel.listen('.OrderShipped', (e) => {
    console.log('Order shipped:', e.order_id);
});
```

Echo automatically calls your app's `/broadcasting/auth` endpoint to get the auth signature before subscribing.

**Broadcasting from C++:**

```cpp
#include <caramel/reverb/server.hpp>

using caramel::reverb::ReverbServer;

// Broadcast to all subscribers of "private-orders.42"
server.broadcast(
    "private-orders.42",
    "OrderShipped",
    R"({"order_id":"42","tracking":"1Z999AA10123456784"})"
);
```

You can also exclude a specific connection from receiving the broadcast (useful for client-initiated events):

```cpp
server.broadcast(
    "private-orders.42",
    "OrderUpdated",
    R"({"status":"processing"})",
    originating_socket_id  // exclude this connection
);
```

> **C++ Note:** Unlike Laravel, which validates the HMAC-SHA256 auth signature on subscribe, the current Reverb implementation trusts that your HTTP auth endpoint has already verified the user before the client receives the token. Full server-side signature verification is planned for a future release. For production deployments, ensure your `/broadcasting/auth` endpoint requires authentication.

### Presence Channels

Presence channels extend private channels by also tracking the set of members currently subscribed — including their user IDs and arbitrary user metadata. The channel name must begin with `presence-`.

Presence channels are ideal for features like:

- Online user lists in a chat room
- "Who is viewing this document" indicators
- Collaborative editing participant lists

**JavaScript client:**

```js
const channel = Echo.join('chat.42');

channel
    .here((members) => {
        console.log('Current members:', members);
    })
    .joining((member) => {
        console.log('Joined:', member.name);
    })
    .leaving((member) => {
        console.log('Left:', member.name);
    })
    .listen('.MessagePosted', (e) => {
        console.log(e.user, ':', e.message);
    });
```

The `here`, `joining`, and `leaving` callbacks are driven by the `pusher_internal:subscription_succeeded`, `pusher_internal:member_added`, and `pusher_internal:member_removed` events that Reverb sends automatically.

**Member data** is provided by your auth endpoint in the `channel_data` field. When the client subscribes with `channel_data` such as:

```json
{
  "user_id": "42",
  "user_info": { "name": "Alice", "avatar": "https://example.com/alice.jpg" }
}
```

Reverb stores this via `PresenceChannel::join()` and broadcasts membership changes to all other subscribers.

**Introspecting presence from C++:**

```cpp
#include <caramel/reverb/presence/presence_channel.hpp>

using caramel::reverb::PresenceManager;

auto& pm = *server.presence_manager();

auto pc = pm.get("presence-chat.42");
if (pc) {
    std::cout << "Members in chat: " << pc->count() << "\n";
    for (auto& member : pc->members()) {
        std::cout << "  " << member.user_id << " " << member.user_info_json << "\n";
    }
}
```

---

## Authentication

Private and presence channels require a signed auth token that your application server generates and returns to the JavaScript client when it calls `/broadcasting/auth`.

### Setting Up the Auth Endpoint

Add a route to your Caramel HTTP application that validates the user session and signs the channel auth string:

```cpp
#include <caramel/reverb/reverb.hpp>
#include <caramel/routing/router.hpp>
#include <caramel/http/request.hpp>
#include <caramel/http/response.hpp>
#include <openssl/hmac.h>

using namespace caramel;
using namespace caramel::reverb;

// HMAC-SHA256 helper (OpenSSL)
static std::string hmac_sha256_hex(std::string_view key, std::string_view data) {
    unsigned char digest[32];
    unsigned int  len = 32;
    HMAC(EVP_sha256(),
         key.data(),  key.size(),
         reinterpret_cast<const unsigned char*>(data.data()), data.size(),
         digest, &len);
    // hex encode
    std::string hex;
    hex.reserve(64);
    for (unsigned char b : digest) {
        char buf[3];
        std::snprintf(buf, sizeof(buf), "%02x", b);
        hex += buf;
    }
    return hex;
}

router.post("/broadcasting/auth", [&](Request& req, Response& res) {
    // Require an authenticated user (integrate with your Auth guard here)
    if (!req.user()) {
        res.status(403).json({{"error", "Unauthenticated"}});
        return;
    }

    std::string socket_id    = req.input("socket_id");
    std::string channel_name = req.input("channel_name");
    std::string app_secret   = app.make<Config>()->string("reverb.app_secret");

    // The auth string Pusher protocol expects:
    // "<app_key>:<socket_id>:<channel_name>"  for private channels
    // "<app_key>:<socket_id>:<channel_name>"  for presence (channel_data appended below)
    std::string auth_string = socket_id + ":" + channel_name;

    if (channel_name.starts_with("presence-")) {
        // Include user metadata for presence channels
        std::string channel_data = R"({"user_id":")" + req.user()->id + R"(","user_info":{"name":")" + req.user()->name + R"("}})";
        auth_string += ":" + channel_data;

        std::string signature = hmac_sha256_hex(app_secret, auth_string);
        std::string app_key   = app.make<Config>()->string("reverb.app_key");

        res.json({
            {"auth",         app_key + ":" + signature},
            {"channel_data", channel_data}
        });
    } else {
        std::string signature = hmac_sha256_hex(app_secret, auth_string);
        std::string app_key   = app.make<Config>()->string("reverb.app_key");

        res.json({{"auth", app_key + ":" + signature}});
    }
});
```

> **C++ Note:** OpenSSL is already a dependency of Reverb (used for the WebSocket handshake SHA-1 computation). Link with `-lssl -lcrypto` in your CMakeLists.txt if you use OpenSSL in application code outside of Reverb headers.

---

## Broadcasting Events

Broadcasting connects Caramel's event system to Reverb so that application events are automatically delivered to subscribed WebSocket clients.

### Defining a Broadcastable Event

Create an event struct that holds the data to broadcast:

```cpp
#include <caramel/reverb/server.hpp>
#include <string>

struct OrderShipped {
    std::string order_id;
    std::string tracking_number;

    // The channel to broadcast on
    std::string broadcast_on() const {
        return "private-orders." + order_id;
    }

    // The event name as seen by the JavaScript client
    std::string broadcast_as() const {
        return "OrderShipped";
    }

    // The JSON payload
    std::string to_json() const {
        return R"({"order_id":")" + order_id + R"(","tracking":")" + tracking_number + R"("})";
    }
};
```

### Dispatching the Broadcast

```cpp
#include <caramel/reverb/server.hpp>

using caramel::reverb::ReverbServer;

OrderShipped event{"42", "1Z999AA10123456784"};

server.broadcast(
    event.broadcast_on(),
    event.broadcast_as(),
    event.to_json()
);
```

### Broadcasting to Multiple Channels

```cpp
using namespace caramel::reverb;

// Notify a team channel and an admin channel simultaneously
for (const auto& channel : {"private-team.7", "private-admin"}) {
    server.broadcast(channel, "OrderShipped", event.to_json());
}
```

### Broadcasting with Exclusion

When a client triggers an action that broadcasts to a channel, you typically want to skip sending the event back to the originating connection. Pass the `socket_id` as the fourth argument:

```cpp
// socket_id is available in the HTTP auth request as req.input("socket_id")
server.broadcast(
    "presence-collab.doc42",
    "CursorMoved",
    R"({"x":120,"y":45})",
    originating_socket_id   // this connection will not receive the event
);
```

### Integration with Caramel Events

Tie broadcasting into Caramel's event dispatcher so that firing an event automatically pushes it over WebSocket:

```cpp
#include <caramel/events/dispatcher.hpp>
#include <caramel/reverb/server.hpp>

using caramel::events::Dispatcher;
using caramel::reverb::ReverbServer;

// In your service provider or bootstrap:
auto& dispatcher = app.make<Dispatcher>();
auto& ws_server  = app.make<ReverbServer>();

dispatcher.listen<OrderShipped>([&ws_server](const OrderShipped& e) {
    ws_server.broadcast(e.broadcast_on(), e.broadcast_as(), e.to_json());
});

// Now firing the event broadcasts it automatically:
dispatcher.fire(OrderShipped{"42", "1Z999AA10123456784"});
```

---

## Client-Side Events

Client events allow JavaScript clients to broadcast events directly to other subscribers within private or presence channels, without the message passing through your application server. The event name must begin with `client-`.

Client events are only permitted on `private-` and `presence-` channels. Reverb will silently drop client events sent to public channels.

**JavaScript (sending):**

```js
const channel = Echo.private('collab.doc42');
channel.whisper('CursorMoved', { x: 120, y: 45 });
```

**JavaScript (receiving):**

```js
channel.listenForWhisper('CursorMoved', (e) => {
    updateCursor(e.x, e.y);
});
```

Reverb automatically routes `client-CursorMoved` to all other subscribers in `private-collab.doc42`, excluding the sender.

> **C++ Note:** Client events are forwarded peer-to-peer through the Reverb server but do not invoke any C++ application code. If you need server-side processing of client events, use regular server-originated events via `broadcaster.broadcast()` instead.

---

## Introspection

The `ReverbServer`, `ChannelManager`, and `PresenceManager` expose APIs to inspect server state at runtime — useful for health checks, admin dashboards, or metrics.

```cpp
#include <caramel/reverb/server.hpp>
#include <caramel/reverb/channels/channel_manager.hpp>
#include <caramel/reverb/presence/presence_channel.hpp>

using namespace caramel::reverb;

// --- Server-level ---

std::size_t total_connections = server.connection_count();
bool running = server.is_running();

// --- Channel-level ---

auto& cm = *server.channel_manager();

std::vector<std::string> names = cm.channel_names();
std::size_t channel_count = cm.channel_count();

auto ch = cm.get("private-orders.42");
if (ch) {
    std::cout << ch->name() << " has "
              << ch->subscriber_count() << " subscribers\n";
    std::cout << "is_private:  " << ch->is_private()  << "\n";
    std::cout << "is_presence: " << ch->is_presence() << "\n";
    std::cout << "is_public:   " << ch->is_public()   << "\n";
}

// --- Presence-level ---

auto& pm = *server.presence_manager();

auto pc = pm.get("presence-chat.42");
if (pc) {
    for (auto& member : pc->members()) {
        std::cout << member.user_id << ": " << member.user_info_json << "\n";
    }
}
```

### Exposing a Debug Endpoint

```cpp
router.get("/reverb/status", [&server](Request&, Response& res) {
    res.json({
        {"connections", server.connection_count()},
        {"channels",    server.channel_manager()->channel_count()},
        {"running",     server.is_running()}
    });
});
```

---

## Scaling

The default Reverb server uses one thread per connection and holds all state in-process. This is appropriate for many production workloads, but has two implications for horizontal scaling:

1. **Multiple processes cannot share WebSocket state.** If you run two Reverb processes behind a load balancer, a client connected to process A will not receive broadcasts fired from process B.
2. **Connection capacity is bounded by thread count and OS limits.** Each connection holds one `std::thread`.

### Single-Server Scaling

For a single-server deployment, Reverb supports a large number of concurrent connections out of the box. Tune the OS:

```bash
# /etc/security/limits.conf — increase per-process file descriptor limit
*  soft  nofile  65536
*  hard  nofile  65536

# Confirm:
ulimit -n 65536
```

Increase `reverb.max_connections` in `config/reverb.hpp` to match.

### Multi-Process Scaling with a Redis Pub/Sub Bridge

For horizontal scaling (multiple Reverb processes), use Redis as a shared pub/sub bus. Each Reverb process subscribes to Redis and re-broadcasts messages it receives to its local connections.

```cpp
#include <caramel/reverb/server.hpp>
#include <caramel/redis/redis.hpp>  // caramel/redis package
#include <thread>

using namespace caramel::reverb;
using caramel::redis::Redis;

// Connect to Redis
Redis redis("127.0.0.1", 6379);

ReverbServer server(config);
server.start();

// Listen on Redis for cross-process broadcasts
std::thread redis_listener([&] {
    redis.subscribe("reverb:broadcast", [&server](const std::string& message) {
        // message format: "channel|event|data"
        auto sep1 = message.find('|');
        auto sep2 = message.find('|', sep1 + 1);
        std::string channel = message.substr(0, sep1);
        std::string event   = message.substr(sep1 + 1, sep2 - sep1 - 1);
        std::string data    = message.substr(sep2 + 1);
        server.broadcast(channel, event, data);
    });
});

// When broadcasting, publish to Redis instead of calling server.broadcast() directly
auto publish_broadcast = [&redis](const std::string& ch, const std::string& ev,
                                   const std::string& data) {
    redis.publish("reverb:broadcast", ch + "|" + ev + "|" + data);
};
```

> **C++ Note:** Unlike Laravel Reverb, which has built-in support for a Redis scaling driver, Caramel Reverb's Redis bridge is wired manually using the `caramel/redis` package. The pattern above is straightforward and gives you full control over the message format and routing logic. First-class scaling drivers are planned for a future Reverb release.

### Load Balancer Configuration

When running Reverb behind a reverse proxy (nginx, HAProxy), configure WebSocket upgrade proxying and sticky sessions (if not using Redis):

**nginx example:**

```nginx
upstream reverb {
    ip_hash;  # sticky sessions — required without Redis bridge
    server 127.0.0.1:8080;
    server 127.0.0.1:8081;
}

server {
    listen 443 ssl;

    location /app/ {
        proxy_pass         http://reverb;
        proxy_http_version 1.1;
        proxy_set_header   Upgrade    $http_upgrade;
        proxy_set_header   Connection "Upgrade";
        proxy_set_header   Host       $host;
        proxy_read_timeout 86400;  # keep WebSocket connections alive
    }
}
```

---

## Low-Level API

For advanced use cases you can interact directly with Reverb's internal components without going through `ReverbServer`.

### Working with ChannelManager Directly

```cpp
#include <caramel/reverb/channels/channel_manager.hpp>

using caramel::reverb::ChannelManager;
using caramel::reverb::ChannelType;
using caramel::reverb::channel_type_from_name;
using caramel::reverb::channel_requires_auth;

ChannelManager cm;

// Subscribe a connection to a channel
auto ch = cm.subscribe("conn-1", "private-orders.42");

// Inspect the channel
std::cout << ch->name()             << "\n";  // "private-orders.42"
std::cout << ch->subscriber_count() << "\n";  // 1
std::cout << ch->is_private()       << "\n";  // true

// Broadcast to a channel with a custom callback
if (auto target = cm.get("private-orders.42")) {
    target->broadcast(
        R"({"event":"OrderShipped","channel":"private-orders.42","data":{}})",
        [](const std::string& conn_id, const std::string& json) {
            // deliver `json` to the connection identified by `conn_id`
        }
    );
}

// Cleanly remove a connection from all channels it subscribed to
cm.disconnect("conn-1");
```

### Working with PresenceChannel Directly

```cpp
#include <caramel/reverb/presence/presence_channel.hpp>

using caramel::reverb::PresenceChannel;
using caramel::reverb::PresenceManager;
using caramel::reverb::PresenceMember;

PresenceChannel pc;

// Members join with a connection ID, a user ID, and arbitrary JSON user info
pc.join("conn-1", "user-100", R"({"name":"Alice","role":"admin"})");
pc.join("conn-2", "user-200", R"({"name":"Bob"})");

std::cout << pc.count() << "\n";  // 2

// Look up a specific member
if (auto m = pc.member("conn-1")) {
    std::cout << m->user_id << "\n";           // "user-100"
    std::cout << m->user_info_json << "\n";    // {"name":"Alice","role":"admin"}
}

// Get the full member list in Pusher presence JSON format
//   {"count":2,"ids":["user-100","user-200"],"hash":{"user-100":{...},...}}
std::string presence_json = pc.to_presence_json();

// A member leaving returns the removed PresenceMember (or nullopt)
auto removed = pc.leave("conn-1");
if (removed) {
    std::cout << removed->user_id << " left\n";
}
```

### Working with the Pusher Protocol Codec

```cpp
#include <caramel/reverb/protocol/pusher_protocol.hpp>

using caramel::reverb::PusherCodec;
using caramel::reverb::PusherMessage;

// --- Encoding (server → client) ---

// Sent immediately after WebSocket handshake
std::string welcome = PusherCodec::connection_established("123.456", 120);

// Sent after a successful subscribe
std::string ack = PusherCodec::subscription_succeeded("my-channel");

// Sent after a successful presence subscribe (includes member list)
std::string presence_ack = PusherCodec::subscription_succeeded(
    "presence-chat.42",
    R"({"count":2,"ids":["user-1","user-2"],"hash":{"user-1":{},"user-2":{}}})"
);

// Broadcast an application event
std::string event_msg = PusherCodec::event_message(
    "OrderShipped",
    "private-orders.42",
    R"({"order_id":"42"})"
);

// Presence member lifecycle
std::string added   = PusherCodec::member_added("presence-chat.42", "user-3", R"({"name":"Carol"})");
std::string removed = PusherCodec::member_removed("presence-chat.42", "user-3");

// Error (sent to a single connection)
std::string err = PusherCodec::error("Unauthorized", 4009);

// Keepalive pong
std::string pong = PusherCodec::pong();

// --- Decoding (client → server) ---

std::string raw = R"({"event":"pusher:subscribe","data":{"channel":"private-orders","auth":"key:sig"}})";

auto msg = PusherCodec::decode(raw);
if (msg) {
    std::cout << msg->event << "\n";   // "pusher:subscribe"
    std::cout << msg->is_subscribe()   << "\n";  // true
    std::cout << msg->is_ping()        << "\n";  // false
    std::cout << msg->is_unsubscribe() << "\n";  // false

    auto sd = PusherCodec::decode_subscribe(msg->data);
    std::cout << sd.channel << "\n";  // "private-orders"
    std::cout << sd.auth    << "\n";  // "key:sig"
}
```

### Working with WebSocket Frames Directly

For testing or building custom WebSocket tooling, the RFC 6455 frame encoder and decoder are available directly:

```cpp
#include <caramel/reverb/websocket/frame.hpp>

using namespace caramel::reverb;

// Encode frames (server → client, unmasked)
std::vector<uint8_t> text_frame  = FrameEncoder::text("hello");
std::vector<uint8_t> close_frame = FrameEncoder::close(1000, "bye");
std::vector<uint8_t> ping_frame  = FrameEncoder::ping();
std::vector<uint8_t> pong_frame  = FrameEncoder::pong({});

// Decode frames (handles partial data, multiple frames per buffer)
FrameDecoder decoder;

// Feed raw bytes received from a socket
std::vector<Frame> frames = decoder.feed(raw_bytes);

for (auto& frame : frames) {
    if (frame.is_text())  { /* handle text message */ }
    if (frame.is_close()) { /* handle close */        }
    if (frame.is_ping())  { /* send pong back */      }
    std::cout << "payload: " << frame.text() << "\n";
}

// Reset the internal buffer (e.g. after connection close)
decoder.reset();
```

> **C++ Note:** `FrameDecoder` is stateful and handles fragmented TCP reads correctly. It buffers incomplete frames internally and returns them only when a complete frame has been received. You can feed arbitrarily-sized byte chunks and the decoder will assemble frames transparently.

### Performing a WebSocket Handshake Manually

```cpp
#include <caramel/reverb/websocket/handshake.hpp>

using namespace caramel::reverb;

// Given a raw HTTP request string read from a socket:
HandshakeResult result = perform_handshake(raw_http_request);

if (result.valid) {
    // Send result.response (HTTP 101) back to the client
    ::send(client_fd, result.response.data(), result.response.size(), 0);
    std::cout << "Upgraded WebSocket on path: " << result.path << "\n";
} else {
    // Invalid upgrade request — close the connection
    ::close(client_fd);
}

// Compute the Sec-WebSocket-Accept value directly
std::string accept = compute_accept_key("dGhlIHNhbXBsZSBub25jZQ==");
// accept == "s3pPLMBiTxaQ9kYGzzhZRbK+xOo="  (RFC 6455 §1.3 test vector)
```

---

## JavaScript Client Setup

Configure `pusher-js` or Laravel Echo to connect to your Caramel Reverb server:

**Using pusher-js directly:**

```js
import Pusher from 'pusher-js';

const pusher = new Pusher('reverb-app-key', {
    wsHost:          'localhost',
    wsPort:          8080,
    forceTLS:        false,
    disableStats:    true,
    enabledTransports: ['ws', 'wss'],
});
```

**Using Laravel Echo:**

```js
import Echo from 'laravel-echo';
import Pusher from 'pusher-js';

window.Pusher = Pusher;

const Echo = new Echo({
    broadcaster:     'reverb',
    key:             'reverb-app-key',
    wsHost:          window.location.hostname,
    wsPort:          8080,
    wssPort:         443,
    forceTLS:        false,
    enabledTransports: ['ws', 'wss'],
});
```

The `app_key` in the client must match `reverb.app_key` in `config/reverb.hpp`.

> **C++ Note:** Because Reverb implements the Pusher WebSocket Protocol verbatim, any Pusher-compatible JavaScript client works without modification. This includes `pusher-js`, `laravel-echo` (with the `reverb` broadcaster), and third-party Pusher client libraries for mobile platforms (Swift, Kotlin, etc.).
