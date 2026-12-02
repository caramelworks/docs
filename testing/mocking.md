# Mocking

## Overview

In C++ there is no runtime reflection or dynamic method dispatch magic — you cannot swap a method on an arbitrary class the way PHP does with Mockery. Caramel's approach to test isolation is explicit: every I/O-bound service ships with a **fake** implementation that you can substitute at test time.

Fakes are real implementations, not stubs generated at runtime. They record interactions (sent mail, dispatched events, enqueued jobs) so you can assert on what happened. They produce no real I/O.

**Core faking APIs:**

| Service            | Fake/Stub Type                | Reset                       |
|--------------------|-------------------------------|-----------------------------|
| Outgoing HTTP      | `Http::fake()`                | `Http::reset_fake()`        |
| Mail               | `FakeMail` / `LogTransport`   | construct new instance      |
| Queue              | `Queue::sync()` / `Queue::array()` | construct new instance |
| Events             | `Dispatcher` (in-process)     | `flush()` or new instance   |
| Notifications      | `FakeNotifier`                | construct new instance      |
| Storage            | `MemoryDisk`                  | construct new instance      |

---

## Mocking in C++ Without PHP Magic

PHP Mockery works because PHP resolves class names at runtime and can intercept any method call. C++ does not. The idiomatic C++ alternatives are:

1. **Dependency injection** — pass the dependency as a constructor argument or template parameter. In tests, pass the fake; in production, pass the real thing.
2. **Strategy/policy objects** — make the transport/driver a swappable member (pointer or `std::function`).
3. **Static fake state** — for services like `Http` that are accessed globally, a static fake registry intercepts calls.

Caramel uses all three patterns:

```cpp
// Pattern 1: DI — MailManager takes a transport
MailManager mgr(std::make_unique<LogTransport>(/*...*/));  // in tests
MailManager mgr(std::make_unique<SmtpTransport>(config));  // in production

// Pattern 2: Policy — Queue driver selection
auto q = Queue::sync();   // in tests: runs jobs inline
auto q = Queue::redis();  // in production: enqueues to Redis

// Pattern 3: Static fake — Http intercepts all Http:: calls
Http::fake();
Http::get("https://api.example.com");   // intercepted, no network call
Http::reset_fake();                     // restore real HTTP
```

> **C++ Note:** The static fake pattern requires a RAII guard to avoid state leaking between tests. Always pair `Http::fake()` with a guard that calls `Http::reset_fake()` on destruction:
>
> ```cpp
> struct FakeGuard { ~FakeGuard() { caramel::Http::reset_fake(); } };
> ```

---

## Http::fake() — Faking Outgoing HTTP Requests

`Http` is Caramel's fluent outgoing HTTP client. In tests, replace real network calls with controlled responses.

```cpp
#include <caramel/http_client.hpp>

struct FakeGuard { ~FakeGuard() { caramel::Http::reset_fake(); } };
```

### Default Fake (200 OK)

```cpp
static void test_default_fake() {
    FakeGuard _;
    caramel::Http::fake();   // all requests return 200 OK with empty body

    auto r = caramel::Http::get("https://api.example.com/users");
    require(r.ok(), "default fake returns 200");
    require(r.body().empty(), "default fake has empty body");

    // Assert a request was made
    caramel::Http::assert_request_count(1);
    caramel::Http::assert_sent_to("https://api.example.com/users");
}
```

### Handler Fake — Custom Responses per Request

Supply a callback that receives a `HttpRequestRecord` and returns an `HttpResponse`:

```cpp
static void test_handler_fake() {
    FakeGuard _;
    caramel::Http::fake([](const caramel::HttpRequestRecord &req) {
        if (req.url.find("/users") != std::string::npos)
            return caramel::HttpResponse{200, R"([{"id":1,"name":"Alice"}])"};
        if (req.url.find("/orders") != std::string::npos)
            return caramel::HttpResponse{200, R"([])"};
        return caramel::HttpResponse{404, R"({"message":"Not Found"})"};
    });

    auto users = caramel::Http::get("https://api.example.com/users");
    require(users.ok(), "users OK");
    require(users.body().find("Alice") != std::string::npos, "users body");

    auto orders = caramel::Http::get("https://api.example.com/orders");
    require(orders.ok(), "orders OK");

    auto missing = caramel::Http::get("https://api.example.com/unknown");
    require(missing.status() == 404, "unknown 404");
}
```

### fake_sequence — Ordered Responses

Return responses in sequence, one per request:

```cpp
static void test_retry_logic() {
    FakeGuard _;
    caramel::Http::fake_sequence({
        caramel::HttpResponse{503, "Service Unavailable"},
        caramel::HttpResponse{503, "Service Unavailable"},
        caramel::HttpResponse{200, R"({"data":"ok"})"},
    });

    // Simulate a retry loop
    caramel::HttpResponse last{0, ""};
    for (int i = 0; i < 3; ++i) {
        last = caramel::Http::get("https://api.example.com/data");
        if (last.ok()) break;
    }

    require(last.ok(), "third attempt succeeded");
    caramel::Http::assert_request_count(3);
}
```

Exhausting a sequence throws `HttpClientError`:

```cpp
FakeGuard _;
caramel::Http::fake_sequence({caramel::HttpResponse{200, "only one"}});
caramel::Http::get("https://api.example.com/");     // OK
caramel::Http::get("https://api.example.com/");     // throws HttpClientError
```

### Asserting Requests

```cpp
FakeGuard _;
caramel::Http::fake();

caramel::Http::get("https://api.example.com/ping");
caramel::Http::post("https://api.example.com/data", R"({"key":"val"})");

// Count
caramel::Http::assert_request_count(2);

// URL sent
caramel::Http::assert_sent_to("https://api.example.com/ping");
caramel::Http::assert_sent_to("https://api.example.com/data");

// Not sent
caramel::Http::assert_not_sent();   // throws — requests were made

// Inspect recorded requests
auto recs = caramel::Http::recorded_requests();
require(recs[1].method == "POST", "second request is POST");
require(recs[1].body == R"({"key":"val"})", "POST body captured");
require(recs[1].url == "https://api.example.com/data", "POST URL captured");
```

### Fluent Client with Fake

The fluent builder works identically with fakes — the fake intercepts at the final dispatch step:

```cpp
FakeGuard _;
caramel::Http::fake([](const caramel::HttpRequestRecord &req) {
    bool has_bearer = req.headers.count("Authorization") &&
                      req.headers.at("Authorization").starts_with("Bearer ");
    return caramel::HttpResponse{has_bearer ? 200 : 401, ""};
});

auto r = caramel::Http::bearer_token("my-token")
                       .with_header("X-Request-ID", "test-123")
                       .get("https://api.example.com/protected");
require(r.ok(), "bearer token intercepted and checked");
```

---

## Mail::fake() — Faking Outgoing Mail

Caramel's mail system is fully injectable. The `MailManager` accepts any `MailTransport` implementation. For tests, use `LogTransport` (which writes a formatted log line) or capture `SentMail` structs directly with a custom transport:

```cpp
#include <caramel/mail/mail.hpp>

// --- Define a Mailable ---
struct WelcomeMail : caramel::Mailable {
    std::string user_name;
    std::string user_email;

    explicit WelcomeMail(std::string name, std::string email)
        : user_name(std::move(name)), user_email(std::move(email)) {}

    caramel::Envelope envelope() const override {
        return caramel::Envelope{}
            .from_(caramel::Address("noreply@example.com"))
            .to_(caramel::Address(user_email, user_name))
            .subject_("Welcome, " + user_name + "!");
    }

    caramel::MailContent content() const override {
        return caramel::MailContent::plain("Hello, " + user_name + "!");
    }
};
```

### LogTransport Fake

`LogTransport` accepts a callback and writes a human-readable description of each sent mail:

```cpp
static void test_welcome_mail_sent() {
    std::vector<std::string> log;
    caramel::MailManager mgr(std::make_unique<caramel::LogTransport>(
        [&log](const std::string &entry) { log.push_back(entry); }
    ));

    WelcomeMail mail("Alice", "alice@example.com");
    mgr.send(mail);

    require(log.size() == 1, "one mail sent");
    require(log[0].find("alice@example.com") != std::string::npos, "to: correct");
    require(log[0].find("Welcome, Alice") != std::string::npos, "subject contains name");
}
```

### Capture Transport — assertSent()

For structural assertions on the sent mail, capture `SentMail` objects directly:

```cpp
// A capture transport that records every sent mail
class CaptureMail : public caramel::MailTransport {
public:
    std::vector<caramel::SentMail> sent;
    void send(const caramel::SentMail &m) override { sent.push_back(m); }
};

static void test_invoice_mail() {
    auto capture = std::make_unique<CaptureMail>();
    auto *cap_ptr = capture.get();
    caramel::MailManager mgr(std::move(capture));

    struct InvoiceMail : caramel::Mailable {
        caramel::Envelope envelope() const override {
            return caramel::Envelope{}
                .from_(caramel::Address("billing@example.com"))
                .to_(caramel::Address("customer@example.com"))
                .subject_("Invoice #1001")
                .tag("invoice");
        }
        caramel::MailContent content() const override {
            return caramel::MailContent::html_("<p>Your invoice is ready.</p>");
        }
        std::vector<caramel::Attachment> attachments() const override {
            return { caramel::Attachment::from_data("PDF,data", "inv1001.pdf", "application/pdf") };
        }
    };

    mgr.send(InvoiceMail{});

    // assertSent: one mail was sent
    require(cap_ptr->sent.size() == 1, "assertSent: one mail");

    const auto &m = cap_ptr->sent[0];
    require(m.envelope.to[0].email == "customer@example.com", "to: correct");
    require(m.envelope.subject == "Invoice #1001", "subject: correct");
    require(!m.envelope.tags.empty() && m.envelope.tags[0] == "invoice", "tag: invoice");
    require(m.attachments.size() == 1, "one attachment");
    require(m.attachments[0].filename == "inv1001.pdf", "attachment filename");
}
```

> **C++ Note:** Because `MailTransport` is a pure virtual interface, writing a custom transport for tests is straightforward. This is dependency injection in its simplest form: the production `SmtpTransport` and the test `CaptureMail` both satisfy the same interface contract.

---

## Queue::fake() — Faking Queued Jobs

The queue system provides two fake-friendly drivers:

- `Queue::sync()` — executes jobs immediately in-process (best for most tests)
- `Queue::array()` — buffers jobs in a `std::deque`; call `pop()` or `run_all()` to process

### SyncQueue — Jobs Run Inline

```cpp
#include <caramel/queue/queue.hpp>

static void test_sync_queue() {
    auto q = caramel::Queue::sync();
    std::vector<std::string> log;

    q.push_fn([&log]{ log.push_back("job-1"); });
    q.push_fn([&log]{ log.push_back("job-2"); });

    // Jobs ran immediately
    require(log.size() == 2, "both jobs ran");
    require(log[0] == "job-1" && log[1] == "job-2", "order preserved");
    require(q.size() == 0, "sync queue always empty");
}
```

Using the job struct API:

```cpp
struct SendWelcomeEmail {
    std::string user_id;
    std::vector<std::string> *log;
    void handle() { log->push_back("welcome:" + user_id); }
};

static void test_job_dispatched() {
    auto q = caramel::Queue::sync();
    std::vector<std::string> log;

    q.push(SendWelcomeEmail{"user-42", &log});
    require(log.size() == 1 && log[0] == "welcome:user-42",
            "job ran with correct data");
}
```

### ArrayQueue — Inspect Before Running

```cpp
static void test_array_queue() {
    auto q = caramel::Queue::array();
    std::vector<std::string> log;

    q.push_fn([&log]{ log.push_back("a"); });
    q.push_fn([&log]{ log.push_back("b"); });

    // assertQueued: jobs buffered, not yet run
    require(q.size() == 2, "2 jobs queued");
    require(log.empty(), "no jobs run yet");

    // Pop and run individually
    auto job1 = q.pop();
    require(job1.has_value(), "pop returned a job");
    (*job1)();
    require(log.size() == 1 && log[0] == "a", "first job ran");

    // Run all remaining
    q.run_all();
    require(log.size() == 2, "second job ran");
}
```

---

## Event::fake() — Faking Events

The `Dispatcher` class is already an in-memory, synchronous event bus. For testing, construct one per test to get full isolation. No fake mode is needed — the dispatcher itself is the fake:

```cpp
#include <caramel/events.hpp>

struct OrderPlaced { int order_id; };
struct PaymentReceived { double amount; };

static void test_event_dispatched() {
    caramel::Dispatcher events;
    std::vector<int> received_orders;

    events.listen<OrderPlaced>([&](const OrderPlaced &e) {
        received_orders.push_back(e.order_id);
    });

    // assertDispatched: dispatch and check listener was called
    events.dispatch(OrderPlaced{42});
    require(received_orders.size() == 1, "listener called once");
    require(received_orders[0] == 42, "event data correct");

    // assertNotDispatched: wrong type, listener not called
    events.dispatch(PaymentReceived{99.0});
    require(received_orders.size() == 1, "PaymentReceived did not trigger OrderPlaced listener");
}
```

### Wildcard Listeners — assertAnyDispatched()

```cpp
static void test_wildcard_listener() {
    caramel::Dispatcher events;
    int dispatch_count = 0;

    events.listen_all([&](const std::any &) { ++dispatch_count; });

    events.dispatch(OrderPlaced{1});
    events.dispatch(PaymentReceived{50.0});
    events.dispatch(OrderPlaced{2});

    require(dispatch_count == 3, "wildcard listener caught all 3 events");
}
```

### Verifying No Events Dispatched

```cpp
static void test_no_events() {
    caramel::Dispatcher events;
    int called = 0;
    events.listen<OrderPlaced>([&](const OrderPlaced &) { ++called; });

    // Don't dispatch anything
    require(called == 0, "assertNothingDispatched: 0 events");
}
```

> **C++ Note:** Because `Dispatcher` is a value type, you create a fresh one per test. This is cleaner than a global dispatcher with a `fake()` mode: there is no global state to reset, and test order does not matter.

---

## Notification::fake() — Faking Notifications

The `FakeNotifier` records all notifications sent through it:

```cpp
#include <caramel/notifications/notification.hpp>

struct User : caramel::Notifiable {
    std::string id;
    std::string email;
    explicit User(std::string id_, std::string email_)
        : id(std::move(id_)), email(std::move(email_)) {}
    std::string notifiable_id()   const override { return id; }
    std::string notifiable_type() const override { return "User"; }
    std::string route_notification_for(const std::string &ch) const override {
        if (ch == caramel::Channel::MAIL) return email;
        return "";
    }
};

struct WelcomeNotification : caramel::Notification {
    std::vector<std::string> via(const caramel::Notifiable &) const override {
        return {caramel::Channel::MAIL};
    }
    caramel::MailMessage to_mail(const caramel::Notifiable &n) const override {
        return {.subject = "Welcome!", .body = "Hello, " + n.notifiable_id()};
    }
};

static void test_notification_sent() {
    caramel::FakeNotifier notifier;
    User user("user-1", "alice@example.com");

    notifier.send(user, WelcomeNotification{});

    // assertSentTo: check the notifiable received a notification
    require(notifier.sent_count() == 1, "one notification sent");
    auto &record = notifier.sent()[0];
    require(record.notifiable_id == "user-1", "sent to correct user");
    require(record.channel == caramel::Channel::MAIL, "sent via mail channel");
}

static void test_notification_not_sent() {
    caramel::FakeNotifier notifier;
    // assertNothingSent: no notifications sent
    require(notifier.sent_count() == 0, "nothing sent");
}
```

---

## Storage::fake() — Faking Filesystem Operations

Replace the real `LocalDisk` with `MemoryDisk` for in-process filesystem operations:

```cpp
#include <caramel/filesystem/storage.hpp>

static void test_avatar_upload() {
    caramel::MemoryDisk disk;  // fake — no real filesystem access

    // Test your upload logic by calling the same interface
    disk.put("avatars/user-1.jpg", "fake-image-bytes");

    require(disk.exists("avatars/user-1.jpg"), "file stored");
    require(disk.get("avatars/user-1.jpg") == "fake-image-bytes", "content correct");

    // assertStoredAt / assertMissing
    require(!disk.exists("avatars/user-2.jpg"), "other user has no avatar");
}

static void test_report_generation() {
    caramel::MemoryDisk disk;

    // Generate some content
    std::string csv = "name,score\nAlice,100\nBob,90\n";
    disk.put("reports/scores.csv", csv);

    require(disk.exists("reports/scores.csv"), "report created");
    require(disk.get("reports/scores.csv") == csv, "report content matches");

    // List files in a directory (prefix filter)
    auto files = disk.files("reports");
    require(files.size() == 1, "one file in reports/");
    require(files[0] == "reports/scores.csv", "correct filename");
}
```

Using `LocalDisk` with a temporary directory for integration tests that need real filesystem interaction:

```cpp
#include <filesystem>
namespace fs = std::filesystem;

struct TempDir {
    fs::path path;
    TempDir() : path(fs::temp_directory_path() /
                     ("caramel_test_" +
                      std::to_string(std::chrono::system_clock::now()
                                         .time_since_epoch().count()))) {
        fs::create_directories(path);
    }
    ~TempDir() { fs::remove_all(path); }
};

static void test_local_disk_integration() {
    TempDir tmp;
    caramel::LocalDisk disk(tmp.path);

    disk.put("config.json", R"({"version":1})");
    require(disk.exists("config.json"), "file exists");
    require(disk.get("config.json") == R"({"version":1})", "content correct");

    disk.delete_("config.json");
    require(!disk.exists("config.json"), "file removed");
}  // TempDir destructor cleans up
```

---

## Using Test Doubles / Mock Objects

For services without a built-in fake, write a test double by implementing the same interface:

```cpp
// Production interface
class PaymentGateway {
public:
    virtual ~PaymentGateway() = default;
    virtual std::string charge(const std::string &card_token, int amount_cents) = 0;
    virtual bool refund(const std::string &charge_id) = 0;
};

// Production implementation
class StripeGateway : public PaymentGateway {
public:
    std::string charge(const std::string &, int) override { /* real HTTP call */ return ""; }
    bool refund(const std::string &) override { /* real HTTP call */ return false; }
};

// Test double
class FakePaymentGateway : public PaymentGateway {
public:
    struct ChargeRecord { std::string card_token; int amount_cents; std::string charge_id; };
    struct RefundRecord  { std::string charge_id; };

    std::vector<ChargeRecord> charges;
    std::vector<RefundRecord> refunds;
    bool should_fail{false};

    std::string charge(const std::string &card_token, int amount_cents) override {
        if (should_fail) throw std::runtime_error("Card declined");
        std::string id = "charge_" + std::to_string(charges.size() + 1);
        charges.push_back({card_token, amount_cents, id});
        return id;
    }

    bool refund(const std::string &charge_id) override {
        refunds.push_back({charge_id});
        return true;
    }

    // Assertion helpers
    void assert_charged(int expected_amount_cents) {
        for (const auto &c : charges)
            if (c.amount_cents == expected_amount_cents) return;
        throw std::logic_error("Expected charge of " +
                               std::to_string(expected_amount_cents) + " cents not found");
    }

    void assert_refunded(const std::string &charge_id) {
        for (const auto &r : refunds)
            if (r.charge_id == charge_id) return;
        throw std::logic_error("Expected refund of " + charge_id + " not found");
    }
};

// Service under test
class OrderService {
public:
    explicit OrderService(PaymentGateway &gateway) : gateway_(gateway) {}

    std::string checkout(const std::string &card_token, int amount_cents) {
        return gateway_.charge(card_token, amount_cents);
    }

    void cancel(const std::string &charge_id) {
        gateway_.refund(charge_id);
    }

private:
    PaymentGateway &gateway_;
};

// Tests
static void test_checkout() {
    FakePaymentGateway fake;
    OrderService svc(fake);

    auto charge_id = svc.checkout("tok_visa", 4999);
    require(!charge_id.empty(), "charge id returned");
    fake.assert_charged(4999);
    require(fake.charges.size() == 1, "exactly one charge");
    require(fake.charges[0].card_token == "tok_visa", "correct card token");
}

static void test_cancel() {
    FakePaymentGateway fake;
    OrderService svc(fake);

    auto charge_id = svc.checkout("tok_visa", 1000);
    svc.cancel(charge_id);

    fake.assert_refunded(charge_id);
    require(fake.refunds.size() == 1, "one refund");
}

static void test_declined_card() {
    FakePaymentGateway fake;
    fake.should_fail = true;
    OrderService svc(fake);

    bool threw = false;
    try { svc.checkout("tok_bad", 500); }
    catch (const std::runtime_error &e) {
        require(std::string(e.what()) == "Card declined", "correct exception message");
        threw = true;
    }
    require(threw, "declined card throws");
    require(fake.charges.empty(), "no charge recorded on failure");
}
```

> **C++ Note:** This pattern — a pure virtual interface satisfied by both a production class and a test double — is the standard C++ equivalent of PHP's interface + mock. It is fully type-safe: any mismatch between the interface and the test double is caught at compile time, not at runtime.

---

## Combining Fakes

Real tests often need multiple fakes at once:

```cpp
static void test_order_placement_full() {
    // Fakes
    caramel::db::Connection conn(":memory:");
    // ... set up schema ...

    FakePaymentGateway payment;
    caramel::MemoryDisk storage;
    caramel::Dispatcher events;
    auto q = caramel::Queue::sync();
    std::vector<std::string> mail_log;
    caramel::MailManager mailer(
        std::make_unique<caramel::LogTransport>(
            [&mail_log](const std::string &s) { mail_log.push_back(s); }
        )
    );

    FakeGuard http_guard;
    caramel::Http::fake([](const caramel::HttpRequestRecord &) {
        return caramel::HttpResponse{200, R"({"tax_rate":0.1})"};
    });

    // Track events
    std::vector<int> placed_orders;
    events.listen<OrderPlaced>([&](const OrderPlaced &e) {
        placed_orders.push_back(e.order_id);
    });

    // Run the feature
    // ... OrderController::store() would use all these dependencies ...

    // Assert across all fakes
    payment.assert_charged(5499);
    require(!mail_log.empty(), "confirmation email sent");
    require(placed_orders.size() == 1, "OrderPlaced event fired");
    caramel::Http::assert_sent_to("https://tax-api.example.com/calculate");
}
```

---

## Quick Reference

```cpp
// Outgoing HTTP
caramel::Http::fake();                                // 200 OK for all
caramel::Http::fake([](auto &req) { return ...; });   // handler
caramel::Http::fake_sequence({resp1, resp2});          // sequence
caramel::Http::reset_fake();                          // cleanup
caramel::Http::assert_request_count(n);
caramel::Http::assert_sent_to("url");
caramel::Http::assert_not_sent();
auto recs = caramel::Http::recorded_requests();

// Mail (inject LogTransport or CaptureMail)
caramel::MailManager mgr(std::make_unique<caramel::LogTransport>(cb));
mgr.send(MyMail{});

// Queue
auto q = caramel::Queue::sync();    // runs inline
auto q = caramel::Queue::array();   // buffers
q.push(MyJob{});
q.push_fn([]{});
q.size();   // jobs buffered (array) or 0 (sync)

// Events (construct per test)
caramel::Dispatcher events;
events.listen<MyEvent>([](const MyEvent &e) { /*...*/ });
events.dispatch(MyEvent{});
events.listen_all([](const std::any &) { /*...*/ });

// Notifications (FakeNotifier)
caramel::FakeNotifier notifier;
notifier.send(user, MyNotification{});
notifier.sent_count();
notifier.sent();   // std::vector<SentRecord>

// Storage (MemoryDisk)
caramel::MemoryDisk disk;
disk.put("path", "content");
disk.get("path");
disk.exists("path");
disk.delete_("path");
disk.files("prefix");

// Test doubles (custom interface + fake impl)
class FakeGateway : public Gateway {
    // implement interface, record calls, expose assertions
};
MyService svc(fake_gateway);
```
