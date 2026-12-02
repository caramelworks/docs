# Notifications

Caramel's notification system allows you to send notifications across a variety of delivery channels including mail, database, broadcast, and Slack. Each notification is a class that declares which channels it uses and provides a message factory per channel.

## Defining a Notification

A notification extends `caramel::Notification` and overrides `via()` plus one or more channel message methods.

```cpp
#include <caramel/notifications/notification.hpp>
using namespace caramel;

struct InvoicePaidNotification : Notification {
    std::string invoice_id;
    explicit InvoicePaidNotification(std::string id) : invoice_id(std::move(id)) {}

    // Declare which channels to use
    std::vector<std::string> via(const Notifiable &notifiable) const override {
        return {Channel::MAIL, Channel::DATABASE};
    }

    // Build the mail message
    MailMessage to_mail(const Notifiable &notifiable) const override {
        MailMessage m;
        m.subject_("Invoice #" + invoice_id + " Paid")
         .from_("billing@example.com")
         .greeting("Hello!")
         .line("Your invoice " + invoice_id + " has been paid.")
         .line("Thank you for your business.");
        return m;
    }

    // Serialize for the database channel
    std::unordered_map<std::string, std::string> to_array(const Notifiable &) const override {
        return {
            {"invoice_id", invoice_id},
            {"event",      "invoice.paid"},
        };
    }
};
```

## Channel Constants

The `Channel` struct provides string constants for all supported channels:

```cpp
Channel::MAIL       // "mail"
Channel::DATABASE   // "database"
Channel::BROADCAST  // "broadcast"
Channel::SLACK      // "slack"
```

## Making a Notifiable

Any class that inherits from `caramel::Notifiable` can receive notifications. Override `notifiable_id()`, `notifiable_type()`, and `route_notification_for()` to control routing.

```cpp
struct User : caramel::Notifiable {
    std::string id;
    std::string email;
    std::string slack_channel;

    std::string notifiable_id()   const override { return id; }
    std::string notifiable_type() const override { return "User"; }

    std::string route_notification_for(const std::string &channel) const override {
        if (channel == caramel::Channel::MAIL)  return email;
        if (channel == caramel::Channel::SLACK) return slack_channel;
        return "";
    }
};
```

## Sending Notifications

### Via NotificationSender

`NotificationSender` is the primary dispatcher. Configure sinks (delivery backends) and call `send()`.

```cpp
#include <caramel/notifications/notification.hpp>
using namespace caramel;

// Configure the sender with channel sinks
NotificationSender sender;

// Mail sink — receives a MailMessage when the mail channel fires
sender.set_mail_sink([](const MailMessage &msg) {
    // integrate with your SMTP library
    // msg.to, msg.subject, msg.from, msg.body, msg.lines
    std::cout << "Sending mail to " << msg.to << ": " << msg.subject << "\n";
});

// Database sink — receives a SentNotification record
sender.set_database_sink([](SentNotification &record) {
    // persist record.data to your notifications table
    // record.notifiable_id, record.notifiable_type, record.channel, record.data
});

// Broadcast sink
sender.set_broadcast_sink([](const BroadcastMessage &msg) {
    // push over WebSocket
});

// Slack sink
sender.set_slack_sink([](const SlackMessage &msg) {
    // POST to Slack Incoming Webhook
});

User user;
user.id    = "42";
user.email = "alice@example.com";

InvoicePaidNotification notif("INV-007");
sender.send(user, notif);
```

### Via the Static Facade

`Notification_` provides a process-global singleton sender:

```cpp
// Set up sinks on the global sender once at bootstrap
Notification_::sender().set_mail_sink([](const MailMessage &msg) {
    // deliver mail
});

// Send from anywhere in the application
Notification_::send(user, InvoicePaidNotification{"INV-100"});
```

### Sending to Multiple Notifiables

```cpp
User alice, bob, carol;
// ... populate users ...

std::vector<const Notifiable *> users = {&alice, &bob, &carol};
sender.send_to_many(users, WelcomeNotification{});
```

## Queued Notifications

Queue a notification for deferred delivery. The queue holds pending dispatch functions and processes them on demand.

```cpp
// Enqueue for immediate processing later
sender.queue(user, InvoicePaidNotification{"INV-200"});

// Enqueue with a delay (delay is metadata; actual sleep is application-managed)
sender.later(120, user, InvoicePaidNotification{"INV-201"});

// Check the queue
std::size_t pending = sender.queued_count();
const auto &queued  = sender.queued(); // vector<QueuedNotification>
queued[0].notifiable_id;   // "42"
queued[0].delay_seconds;   // 120

// Process all queued notifications
std::size_t processed = sender.process_queue();
```

### QueuedNotification Fields

```cpp
struct QueuedNotification {
    std::string notifiable_id;
    std::string notifiable_type;
    std::string notification_type;  // typeid name of the Notification subclass
    std::vector<std::string> channels;
    int64_t delay_seconds{0};
};
```

## Mail Notifications

`MailMessage` supports a fluent builder API:

```cpp
MailMessage to_mail(const Notifiable &notifiable) const override {
    MailMessage m;
    m.subject_("Your Account Was Activated")
     .from_("no-reply@example.com")
     .greeting("Welcome aboard!")
     .line("Your account is now active.")
     .line("Login at https://example.com");
    return m;
}
```

`MailMessage` fields: `to`, `subject`, `body`, `from`, `lines` (vector of `{heading, content}` pairs).

## Database Notifications

`DatabaseMessage` stores a typed key-value record:

```cpp
DatabaseMessage to_database(const Notifiable &) const override {
    DatabaseMessage d;
    d.type_("invoice.paid")
     .with("invoice_id", invoice_id_)
     .with("amount",     "9900");
    return d;
}
```

For the database channel, `to_array()` is what actually gets persisted via the `DatabaseSink`:

```cpp
std::unordered_map<std::string, std::string> to_array(const Notifiable &) const override {
    return {{"event", "invoice.paid"}, {"invoice_id", invoice_id_}};
}
```

## Broadcast Notifications

```cpp
BroadcastMessage to_broadcast(const Notifiable &n) const override {
    BroadcastMessage b;
    b.on("presence-user." + n.notifiable_id())
     .with("event",      "invoice.paid")
     .with("invoice_id", invoice_id_);
    return b;
}
```

## Slack Notifications

```cpp
SlackMessage to_slack(const Notifiable &) const override {
    SlackMessage s;
    s.content("Invoice " + invoice_id_ + " has been paid.")
     .to("#billing-alerts");
    return s;
}
```

The `channel` field on the resulting `SlackMessage` is overwritten by `route_notification_for(Channel::SLACK)` at dispatch time.

## Testing with FakeNotification

`FakeNotification` records all `send()` / `queue()` / `later()` calls without actually delivering anything, enabling assertion-based testing.

```cpp
FakeNotification fake;

User user;
user.id    = "10";
user.email = "test@example.com";

fake.send(user, WelcomeNotification{});

// Inspect
fake.sent_count();              // 1
fake.was_sent_to("10");        // true

// Assert
fake.assert_sent_to("10", "WelcomeNotification");  // passes
fake.assert_sent_to("99", "WelcomeNotification");  // throws std::logic_error

// Queue assertions
fake.queue(user, InvoicePaidNotification{"INV-X"});
fake.later(60, user, InvoicePaidNotification{"INV-Y"});

fake.queued_count();             // 2
fake.was_queued_to("10");       // true
fake.assert_queued_to("10", "InvoicePaid");
fake.assert_nothing_queued();   // throws — there are queued items

// Assert nothing was sent at all
FakeNotification clean;
clean.assert_nothing_sent();    // passes

// Reset between tests
fake.reset();
fake.sent_count();  // 0
fake.queued_count(); // 0
```

## CLI

Generate a notification stub:

```
caramel make:notification InvoicePaid
```

This creates `app/Notifications/InvoicePaid.hpp` with the class scaffold.
