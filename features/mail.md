# Mail

Caramel's mail system follows the Mailable pattern. Each email is a C++ class that declares
its envelope (recipients, subject, from address) and its content (plain text, HTML, or Markdown)
via two overridden virtual methods. The `MailManager` and global `Mail` facade handle transport,
queuing, and event hooks.

```cpp
#include <caramel/mail/mail.hpp>
using namespace caramel;
```

---

## Key Types

| Type | Purpose |
|------|---------|
| `Mailable` | Abstract base class for every email message |
| `Envelope` | Collects to, cc, bcc, from, reply-to, subject, tags, metadata |
| `MailContent` | Holds plain-text, HTML, or Markdown body |
| `Attachment` | File or raw-data attachment |
| `Address` | An email address with optional display name |
| `MailManager` | Sends, queues, and hooks into the mail lifecycle |
| `Mail` | Static singleton facade over `MailManager` |
| `FakeMail` | Test double that records sends and queues without real delivery |

---

## Creating Mailables

Subclass `caramel::Mailable` and override the two pure-virtual methods:

- `Envelope envelope() const` — declares all address headers and subject
- `MailContent content() const` — returns the message body

Optionally override `attachments()` to include file or data attachments.

```cpp
// app/mail/welcome_mail.hpp
#include <caramel/mail/mail.hpp>
#include <string>

class WelcomeMail : public caramel::Mailable {
public:
    WelcomeMail(std::string email, std::string name)
        : user_email_(std::move(email))
        , user_name_(std::move(name)) {}

    caramel::Envelope envelope() const override {
        return caramel::Envelope{}
            .from_(caramel::Address("noreply@example.com", "Example App"))
            .to_(caramel::Address(user_email_, user_name_))
            .subject_("Welcome to Example App!");
    }

    caramel::MailContent content() const override {
        return caramel::MailContent::plain(
            "Hello, " + user_name_ + "!\n\n"
            "Thank you for signing up. Your account is now active.\n\n"
            "Best regards,\n"
            "The Example App Team"
        );
    }

private:
    std::string user_email_;
    std::string user_name_;
};
```

---

## Mailable Structure

### The Envelope

`Envelope` is a fluent builder with methods for each header field. Chain calls and return the
result from `envelope()`.

```cpp
caramel::Envelope envelope() const override {
    return caramel::Envelope{}
        .from_(caramel::Address("billing@example.com", "Billing Team"))
        .to_(caramel::Address(customer_email_))
        .cc_(caramel::Address("accounting@example.com"))
        .bcc_(caramel::Address("audit@example.com"))
        .reply_to_(caramel::Address("support@example.com"))
        .subject_("Invoice #" + invoice_number_)
        .tag("transactional")
        .tag("invoice")
        .with("invoice_number", invoice_number_)
        .with("customer_id", std::to_string(customer_id_));
}
```

The `.tag()` and `.with()` methods store metadata that transports can use for email service
provider features (categories, tracking, etc.).

### The Content

`MailContent` has three static factories for different body types:

```cpp
// Plain text
return caramel::MailContent::plain("Hello, " + name + "! Welcome aboard.");

// HTML
return caramel::MailContent::html_(
    "<h1>Welcome, " + name + "!</h1>"
    "<p>Thank you for signing up. Click below to get started.</p>"
    "<a href=\"https://app.example.com\">Go to App</a>"
);

// Markdown (rendered by the transport if supported)
return caramel::MailContent::markdown_(
    "# Welcome, " + name + "!\n\n"
    "Thank you for signing up. [Get started](https://app.example.com)."
);
```

---

## Addresses

`caramel::Address` holds an email address and an optional display name.

```cpp
caramel::Address plain("user@example.com");
// formatted(): "user@example.com"

caramel::Address named("user@example.com", "John Doe");
// formatted(): "John Doe <user@example.com>"
```

---

## Setting Subject, From, and To

These are set inside `envelope()`. You can also override them at send time using the fluent
methods on `Mailable`:

```cpp
WelcomeMail mail("alice@example.com", "Alice");

// Override subject at the call site
mail.subject("Special Offer for You, Alice!");

// Override sender
mail.from(caramel::Address("promo@example.com", "Promotions"));

// Add extra recipients
mail.cc(caramel::Address("manager@example.com"));
mail.bcc(caramel::Address("compliance@example.com"));

// All overrides are merged in resolved_envelope()
auto env = mail.resolved_envelope();
```

---

## Sending Mail

### Immediate Send

Use `Mail::send()` or `MailManager::send()` to deliver the message immediately via the configured
transport.

```cpp
// Via the global facade
WelcomeMail mail("alice@example.com", "Alice");
caramel::Mail::send(mail);
```

```cpp
// Via a MailManager instance
caramel::MailManager mgr(std::make_unique<caramel::LogTransport>(
    [](const std::string &msg) { std::cout << msg << "\n"; }
));
mgr.send(mail);
```

### Mail Configuration (Transport Selection)

Configure the transport at bootstrap time by calling `MailManager::set_transport()` or by
constructing `MailManager` with the desired transport.

```cpp
// Log transport — prints a summary (useful during development)
auto log_transport = std::make_unique<caramel::LogTransport>(
    [](const std::string &msg) { std::clog << "[MAIL] " << msg << "\n"; }
);
caramel::Mail::manager().set_transport(std::move(log_transport));

// Null transport — silently discards all mail (useful in tests)
auto null_transport = std::make_unique<caramel::NullTransport>();
caramel::Mail::manager().set_transport(std::move(null_transport));

// Custom SMTP transport — implement MailTransport and override send()
class SmtpTransport : public caramel::MailTransport {
public:
    SmtpTransport(std::string host, int port, std::string user, std::string pass)
        : host_(std::move(host)), port_(port)
        , user_(std::move(user)), pass_(std::move(pass)) {}

    void send(const caramel::SentMail &mail) override {
        // Build SMTP connection and send using libcurl or similar
        const auto &env = mail.envelope;
        // smtp_send(host_, port_, user_, pass_, env, mail.content, mail.attachments);
    }

private:
    std::string host_;
    int         port_;
    std::string user_, pass_;
};

caramel::Mail::manager().set_transport(
    std::make_unique<SmtpTransport>("smtp.example.com", 587, "user", "pass")
);
```

### Default From Address

Set a global default sender so individual mailables do not need to specify one:

```cpp
caramel::Mail::manager().always_from(
    caramel::Address("noreply@example.com", "Example App")
);
```

If a mailable's `envelope()` leaves `from` unset, the manager fills it with the default.

---

## Queuing Mail

### Queue for Later Delivery

`queue()` stores the message in an internal queue without delivering it. Call `process_queue()`
to flush and deliver all queued messages.

```cpp
WelcomeMail mail("alice@example.com", "Alice");

// Queue without delivering
caramel::Mail::queue(mail);

// At the end of the request (or in a background worker)
std::size_t count = caramel::Mail::process_queue();
// count == number of messages delivered
```

### Delayed Delivery

`later(delay_seconds, mailable)` queues the message with a delay annotation. The delay is stored
for inspection but not enforced by `process_queue()` itself — enforcement is the responsibility
of a task scheduler or queue worker.

```cpp
WelcomeMail mail("alice@example.com", "Alice");

// Queue with a 60-second delay annotation
caramel::Mail::later(60, mail);

// Inspect delay before processing
const auto &queued = caramel::Mail::manager().queued();
int64_t delay = queued.front().delay_seconds; // 60

// Flush the queue (delay is not enforced here)
caramel::Mail::process_queue();
```

---

## Attachments

### File Attachments

`Attachment::from_path()` creates an attachment from a file on disk. The filename is extracted
from the path automatically, or you may specify a custom display name.

```cpp
class InvoiceMail : public caramel::Mailable {
public:
    InvoiceMail(std::string email, std::string inv_no, std::string pdf_path)
        : email_(std::move(email))
        , inv_no_(std::move(inv_no))
        , pdf_path_(std::move(pdf_path)) {}

    caramel::Envelope envelope() const override {
        return caramel::Envelope{}
            .from_(caramel::Address("billing@example.com"))
            .to_(caramel::Address(email_))
            .subject_("Invoice " + inv_no_);
    }

    caramel::MailContent content() const override {
        return caramel::MailContent::html_(
            "<p>Your invoice <strong>" + inv_no_ + "</strong> is attached.</p>"
        );
    }

    std::vector<caramel::Attachment> attachments() const override {
        return {
            // Filename inferred from path: "invoice.pdf"
            caramel::Attachment::from_path(pdf_path_),

            // Custom display name
            caramel::Attachment::from_path("/var/app/terms.pdf", "Terms and Conditions.pdf"),
        };
    }

private:
    std::string email_, inv_no_, pdf_path_;
};
```

### Raw Data Attachments

`Attachment::from_data()` creates an attachment from in-memory bytes, useful for generated
content (CSV exports, images, etc.).

```cpp
std::vector<caramel::Attachment> attachments() const override {
    std::string csv = "id,name,amount\n1,Alice,100.00\n2,Bob,250.00\n";
    return {
        caramel::Attachment::from_data(csv, "report.csv", "text/csv"),
    };
}
```

Fluent modifiers on `Attachment`:

```cpp
auto att = caramel::Attachment::from_path("/tmp/file.pdf")
               .as("Invoice March 2026.pdf")
               .with_mime("application/pdf");
```

---

## Lifecycle Hooks

`MailManager` fires hooks before and after every delivery. Use these for logging, instrumentation,
or last-minute modification.

```cpp
caramel::Mail::manager().on_sending([](const caramel::MessageSending &ev) {
    std::clog << "Sending to " << ev.mail->envelope.to[0].email
              << " — Subject: " << ev.mail->envelope.subject << "\n";
});

caramel::Mail::manager().on_sent([](const caramel::MessageSent &ev) {
    std::clog << "Sent: " << ev.mail->envelope.subject << "\n";
});
```

Hooks are also fired for messages processed from the queue via `process_queue()`.

---

## Testing Mail

### FakeMail Test Double

`FakeMail` records all calls to `send()`, `queue()`, and `later()` without delivering anything.
Create one per test and pass it in place of `MailManager`.

```cpp
#include <caramel/mail/mail.hpp>

void test_welcome_mail_sent_on_registration() {
    caramel::FakeMail fake;

    // Simulate registration logic
    WelcomeMail mail("alice@example.com", "Alice");
    fake.send(mail);

    // Assert the mail was sent
    fake.assert_nothing_queued();
    fake.assert_sent_to("alice@example.com");
    assert(fake.sent_count() == 1);
}
```

### Asserting Sent Mail

```cpp
caramel::FakeMail fake;
WelcomeMail mail("alice@example.com", "Alice");
fake.send(mail);

// Assert by partial class name (uses typeid name, not human-readable class name in all compilers)
// Prefer assert_sent_to or inspecting fake.sent() directly
fake.assert_sent_to("alice@example.com");

// No mail sent
fake.assert_nothing_sent(); // throws if any mail was sent

// Sent count
assert(fake.sent_count() == 1);

// Inspect raw records
const auto &records = fake.sent();
assert(records[0].envelope.subject == "Welcome to Example App!");
```

### Asserting Queued Mail

```cpp
caramel::FakeMail fake;
WelcomeMail mail("alice@example.com", "Alice");
fake.queue(mail);
fake.later(30, mail);

fake.assert_queued_to("alice@example.com");
assert(fake.queued_count() == 2);
assert(fake.queued()[1].delay_seconds == 30);

// No mail queued
fake.assert_nothing_queued(); // would throw here

// Reset between tests
fake.reset();
assert(fake.sent_count()   == 0);
assert(fake.queued_count() == 0);
```

### Full Test Example

```cpp
#include <caramel/mail/mail.hpp>
#include <cassert>

void test_invoice_mail() {
    caramel::FakeMail fake;

    InvoiceMail mail("customer@example.com", "INV-2026-001", "/tmp/inv.pdf");
    fake.send(mail);

    // Address assertions
    assert(fake.was_sent_to("customer@example.com"));
    assert(fake.sent_count() == 1);

    // Content assertions
    const auto &record = fake.sent()[0];
    assert(record.envelope.subject.find("INV-2026-001") != std::string::npos);
    assert(record.content.html.find("INV-2026-001") != std::string::npos);

    // Attachment assertions
    assert(record.attachments.size() == 1);
    assert(record.attachments[0].filename == "inv.pdf");
    assert(record.attachments[0].type == caramel::Attachment::Type::FILE);

    // Tags
    assert(record.envelope.tags[0] == "transactional");
}
```

---

## Artisan Command: make:mail

Generate a Mailable skeleton from the CLI:

```sh
./caramel make:mail WelcomeMail
# creates app/mail/welcome_mail.hpp
```

The generated file provides the class declaration with `envelope()` and `content()` stubs ready
to fill in.

---

## Complete Example: Order Confirmation

```cpp
// app/mail/order_confirmation_mail.hpp
#include <caramel/mail/mail.hpp>
#include <string>
#include <vector>

struct OrderItem {
    std::string name;
    int         qty;
    double      price;
};

class OrderConfirmationMail : public caramel::Mailable {
public:
    OrderConfirmationMail(std::string customer_email,
                          std::string customer_name,
                          std::string order_id,
                          std::vector<OrderItem> items)
        : customer_email_(std::move(customer_email))
        , customer_name_(std::move(customer_name))
        , order_id_(std::move(order_id))
        , items_(std::move(items)) {}

    caramel::Envelope envelope() const override {
        return caramel::Envelope{}
            .from_(caramel::Address("orders@example.com", "Example Store"))
            .to_(caramel::Address(customer_email_, customer_name_))
            .subject_("Order #" + order_id_ + " confirmed")
            .tag("transactional")
            .with("order_id", order_id_);
    }

    caramel::MailContent content() const override {
        std::string body = "<h2>Thank you for your order, " + customer_name_ + "!</h2>"
                           "<p>Order number: <strong>" + order_id_ + "</strong></p>"
                           "<table><tr><th>Item</th><th>Qty</th><th>Price</th></tr>";
        for (const auto &item : items_) {
            body += "<tr><td>" + item.name + "</td><td>"
                  + std::to_string(item.qty) + "</td><td>$"
                  + std::to_string(item.price) + "</td></tr>";
        }
        body += "</table>";
        return caramel::MailContent::html_(body);
    }

private:
    std::string            customer_email_;
    std::string            customer_name_;
    std::string            order_id_;
    std::vector<OrderItem> items_;
};

// Sending:
// OrderConfirmationMail mail("alice@example.com", "Alice", "ORD-001",
//     {{"Widget", 2, 9.99}, {"Gadget", 1, 29.99}});
// caramel::Mail::send(mail);
```
