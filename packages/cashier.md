# Caramel Cashier

- [Introduction](#introduction)
- [Installation](#installation)
  - [Database Migrations](#database-migrations)
  - [Configuration](#configuration)
  - [Billable Model Setup](#billable-model-setup)
- [Configuration Reference](#configuration-reference)
- [The Billable Mixin](#the-billable-mixin)
  - [Stripe Customer Check](#stripe-customer-check)
- [Subscriptions](#subscriptions)
  - [Creating Subscriptions](#creating-subscriptions)
  - [Checking Subscription Status](#checking-subscription-status)
  - [Multiple Subscriptions](#multiple-subscriptions)
  - [Subscription Items and Multiple Prices](#subscription-items-and-multiple-prices)
  - [Canceling Subscriptions](#canceling-subscriptions)
  - [Resuming Subscriptions](#resuming-subscriptions)
  - [Subscription Status Reference](#subscription-status-reference)
- [Trials](#trials)
  - [Subscriptions with Trial Periods](#subscriptions-with-trial-periods)
  - [Skipping the Trial](#skipping-the-trial)
  - [Generic Trials (Without Subscribing)](#generic-trials-without-subscribing)
- [Payment Methods](#payment-methods)
  - [Adding Payment Methods](#adding-payment-methods)
  - [Retrieving Payment Methods](#retrieving-payment-methods)
  - [Deleting Payment Methods](#deleting-payment-methods)
- [Invoices](#invoices)
  - [Retrieving Invoices](#retrieving-invoices)
  - [Rendering Invoices](#rendering-invoices)
  - [Invoice Line Items](#invoice-line-items)
- [Webhooks](#webhooks)
  - [Registering Webhook Handlers](#registering-webhook-handlers)
  - [Signature Verification](#signature-verification)
  - [WebhookController](#webhookcontroller)
  - [Built-in Default Handlers](#built-in-default-handlers)
- [Testing](#testing)
  - [In-Memory Repositories](#in-memory-repositories)
  - [WebhookEvent Factory](#webhookevent-factory)

---

## Introduction

Caramel Cashier provides an expressive, fluent interface to Stripe's subscription billing services. It handles subscription management, payment methods, invoice retrieval, and webhook processing — the same domain as [Laravel Cashier (Stripe)](https://laravel.com/docs/billing), ported to idiomatic C++23.

Cashier is implemented as a CRTP mixin called `Billable<Derived>`. Any model class can gain billing capabilities by inheriting from `Billable<YourModel>` and exposing a small set of required fields. There is no macro magic and no dynamic reflection: the entire mixin is resolved at compile time.

> **C++ Note:** Laravel Cashier uses PHP traits — a copy-paste mechanism resolved at parse time. Caramel Cashier uses CRTP (Curiously Recurring Template Pattern), which achieves the same composition at compile time with full type safety. The derived model is the template argument; the mixin accesses derived fields through a `static_cast<const Derived*>(this)` downcast that is verified at compile time.

---

## Installation

Install the package using the Caramel CLI:

```bash
caramel install cashier
```

This command:
1. Fetches the `caramel/cashier` package via CMake `FetchContent`.
2. Appends `caramel::cashier::CashierServiceProvider` to your `bootstrap/providers.cpp`.
3. Publishes migration stubs to `database/migrations/`.
4. Updates `caramel.json` with the new dependency.

### Database Migrations

After installation, run the published migrations:

```bash
caramel migrate
```

The following tables are created:

**`subscriptions`**

```cpp
#include <caramel/database/migration.hpp>

struct CreateSubscriptionsTable : public caramel::Migration {
    void up(caramel::Schema &schema) override {
        schema.create("subscriptions", [](caramel::Blueprint &t) {
            t.id();
            t.unsignedBigInteger("user_id");
            t.string("name");
            t.string("stripe_id").unique();
            t.string("stripe_status");
            t.string("stripe_price").nullable();
            t.integer("quantity").nullable();
            t.timestamp("trial_ends_at").nullable();
            t.timestamp("paused_from").nullable();
            t.timestamp("ends_at").nullable();
            t.timestamps();

            t.index({"user_id", "stripe_status"});
        });
    }

    void down(caramel::Schema &schema) override {
        schema.drop_if_exists("subscriptions");
    }
};
```

**`subscription_items`**

```cpp
struct CreateSubscriptionItemsTable : public caramel::Migration {
    void up(caramel::Schema &schema) override {
        schema.create("subscription_items", [](caramel::Blueprint &t) {
            t.id();
            t.unsignedBigInteger("subscription_id");
            t.string("stripe_id").unique();
            t.string("stripe_product").nullable();
            t.string("stripe_price");
            t.integer("quantity").nullable();
            t.timestamps();

            t.index({"subscription_id", "stripe_price"});
        });
    }

    void down(caramel::Schema &schema) override {
        schema.drop_if_exists("subscription_items");
    }
};
```

### Configuration

Cashier reads configuration from `config/cashier.json`. After installation, the file contains:

```json
{
  "key":            "",
  "secret":         "",
  "webhook_secret": null,
  "currency":       "usd",
  "currency_locale": "en",
  "calculate_taxes": false,
  "grace_days":     null
}
```

Populate your Stripe keys via `.env`:

```bash
# .env
STRIPE_KEY=pk_live_...
STRIPE_SECRET=sk_live_...
STRIPE_WEBHOOK_SECRET=whsec_...
CASHIER_CURRENCY=usd
```

### Billable Model Setup

Add the three required Cashier columns to your users table:

```bash
caramel make:migration add_cashier_columns_to_users_table
```

```cpp
// database/migrations/add_cashier_columns_to_users_table.cpp
#include <caramel/database/migration.hpp>

struct AddCashierColumnsToUsersTable : public caramel::Migration {
    void up(caramel::Schema &schema) override {
        schema.table("users", [](caramel::Blueprint &t) {
            t.string("stripe_id").nullable().index();
            t.string("pm_type").nullable();
            t.string("pm_last_four").nullable();
            t.timestamp("trial_ends_at").nullable();
        });
    }

    void down(caramel::Schema &schema) override {
        schema.table("users", [](caramel::Blueprint &t) {
            t.drop_column("stripe_id");
            t.drop_column("pm_type");
            t.drop_column("pm_last_four");
            t.drop_column("trial_ends_at");
        });
    }
};
```

---

## Configuration Reference

The `CashierConfig` struct holds all Cashier settings:

```cpp
#include <caramel/cashier/config.hpp>

namespace caramel::cashier {

struct CashierConfig {
    std::string              key;              // Stripe publishable key
    std::string              secret;           // Stripe secret key
    std::optional<std::string> webhook_secret; // Stripe webhook signing secret
    std::string              currency     = "usd";
    std::string              currency_locale = "en";
    bool                     calculate_taxes = false;
    std::optional<int>       grace_days;       // Days of grace after subscription ends
};

} // namespace caramel::cashier
```

Retrieve the config from the container:

```cpp
#include <caramel/cashier/config.hpp>

auto cfg = app.make<caramel::cashier::CashierConfig>();
// cfg->currency      → "usd"
// cfg->calculate_taxes → false
```

> **C++ Note:** In Laravel, you would call `config('cashier.currency')` anywhere in the app. In Caramel the config object is resolved from the service container. The `CashierServiceProvider` registers `CashierConfig` as a singleton, so `app.make<CashierConfig>()` returns the same instance everywhere.

---

## The Billable Mixin

Apply the `Billable<Derived>` CRTP mixin to your user model by inheriting from it and exposing the required fields:

```cpp
#include <caramel/cashier/billable.hpp>

namespace app {

struct User : public caramel::cashier::Billable<User> {
    int64_t     id            = 0;
    std::string email;
    std::string stripe_id;         // cus_xxx — Stripe customer ID
    std::string pm_type;           // "card", "bank_account", etc.
    std::string pm_last_four;      // last 4 digits of default card
    std::string trial_ends_at;     // ISO 8601 date string, or empty
};

} // namespace app
```

The mixin requires the following public fields on the derived model:

| Field | Type | Purpose |
|---|---|---|
| `id` | `int64_t` | Primary key; used as the user identifier on subscriptions |
| `stripe_id` | `std::string` | Stripe customer ID (`cus_xxx`); empty if not yet a Stripe customer |
| `trial_ends_at` | `std::string` | ISO date for generic (subscription-less) trial end, or empty |

> **C++ Note:** Laravel's `Billable` trait works by injecting methods into the class at runtime with no compile-time contract. Caramel's `Billable<Derived>` requires the fields above to exist on `Derived` — if they do not, the program will not compile. This surfaces missing model fields as build errors rather than runtime exceptions.

### Stripe Customer Check

```cpp
using namespace caramel::cashier;

User user;
user.stripe_id = "cus_123abc";

if (user.stripe_customer_exists()) {
    // user has been synced to Stripe
}
```

---

## Subscriptions

### Creating Subscriptions

Use `new_subscription()` for a fluent builder, or `subscribe()` for a one-call shorthand:

```cpp
#include <caramel/cashier/billable.hpp>

using namespace caramel::cashier;

// Fluent builder:
auto sub = user.new_subscription("default", "price_monthly")
               .create("pm_card_visa4242");

// Shorthand (equivalent):
auto sub = user.subscribe("default", "price_monthly", "pm_card_visa4242");
```

The first argument to both `new_subscription()` and `subscribe()` is the **subscription name** — a logical label stored in your database. Users can hold multiple active subscriptions as long as they have different names. `"default"` is the conventional name for a user's primary subscription.

The second argument is a Stripe **Price ID** (`price_xxx`), which corresponds to a price object you have created in the Stripe Dashboard or via the Stripe API.

The optional third argument to `subscribe()` (or the argument to `create()`) is a Stripe **PaymentMethod ID** (`pm_xxx`).

#### Subscription Fields

A `Subscription` struct returned from creation contains:

```cpp
struct Subscription {
    int64_t     id;
    int64_t     user_id;
    std::string name;              // logical name, e.g. "default"
    std::string stripe_id;         // sub_xxx from Stripe
    std::string stripe_status;     // raw status string
    std::optional<std::string> stripe_price; // primary price ID
    int         quantity = 1;

    std::optional<std::chrono::system_clock::time_point> trial_ends_at;
    std::optional<std::chrono::system_clock::time_point> paused_from;
    std::optional<std::chrono::system_clock::time_point> ends_at;

    std::vector<SubscriptionItem> items;
};
```

> **C++ Note:** Laravel returns an Eloquent model with dynamic attributes. Caramel returns a plain `Subscription` struct. All fields are value types; `std::optional` is used for nullable timestamps instead of PHP's `null`. Timestamps are `std::chrono::system_clock::time_point` values, not Carbon instances.

### Checking Subscription Status

```cpp
using namespace caramel::cashier;

// Is the user subscribed to the "default" subscription?
if (user.subscribed()) { ... }

// Is the user subscribed to a specific named subscription?
if (user.subscribed("premium")) { ... }

// Is the user subscribed to a specific price within a subscription?
if (user.subscribed("default", "price_monthly")) { ... }

// Retrieve the subscription object
std::optional<Subscription> sub = user.subscription("default");

if (sub.has_value()) {
    bool active      = sub->active();
    bool on_trial    = sub->on_trial();
    bool canceled    = sub->canceled();
    bool past_due    = sub->past_due();
    bool paused      = sub->paused();
    bool recurring   = sub->recurring();
    bool ended       = sub->ended();
    bool grace       = sub->on_grace_period();
}
```

> **C++ Note:** `user.subscription()` returns `std::optional<Subscription>` — not a nullable object reference. Always check `.has_value()` before dereferencing with `->`. This is safer than PHP's nullable-by-default object access, which may produce fatal errors at runtime.

### Multiple Subscriptions

A user can hold any number of named subscriptions simultaneously:

```cpp
using namespace caramel::cashier;

user.subscribe("default", "price_monthly");
user.subscribe("premium", "price_premium_monthly");

// Check each independently
user.subscribed("default");   // true
user.subscribed("premium");   // true

// Retrieve all subscriptions
std::vector<Subscription> all_subs = user.subscriptions();
```

### Subscription Items and Multiple Prices

A `Subscription` can contain multiple `SubscriptionItem` entries, each tied to a different Stripe Price. This maps to Stripe's multi-price subscriptions feature.

```cpp
using namespace caramel::cashier;

Subscription sub = user.subscription("default").value();

// Does this subscription have exactly one price?
if (sub.has_single_price()) { ... }

// Does this subscription have more than one price?
if (sub.has_multiple_prices()) { ... }

// Is a specific price included in this subscription?
if (sub.has_price("price_addon_feature")) { ... }

// Iterate over all items
for (const auto &item : sub.items) {
    // item.stripe_price  → price ID
    // item.stripe_id     → si_xxx item ID
    // item.quantity      → seat count
}
```

A `SubscriptionItem` struct:

```cpp
struct SubscriptionItem {
    int64_t     id;
    int64_t     subscription_id;
    std::string stripe_id;        // si_xxx
    std::string stripe_product;   // prod_xxx
    std::string stripe_price;     // price_xxx
    int         quantity = 1;
};
```

### Canceling Subscriptions

```cpp
using namespace caramel::cashier;

// Graceful cancel — cancels at the end of the current billing period.
// on_grace_period() returns true; subscribed() still returns true.
user.cancel_subscription("default");

// Immediate cancel — takes effect right now.
// subscribed() returns false immediately.
user.cancel_subscription("default", /*immediately=*/true);
```

A gracefully canceled subscription stays accessible via `subscription()` during the grace period. After the billing period expires, `ended()` returns `true`.

```cpp
auto sub = user.subscription("default").value();

sub.canceled();        // true (ends_at is set)
sub.on_grace_period(); // true (now < ends_at)
sub.ended();           // false (still in grace period)

// After billing period expires:
sub.ended();           // true
sub.on_grace_period(); // false
```

> **C++ Note:** In Laravel you call `$subscription->cancel()` on the Eloquent model; Caramel calls `user.cancel_subscription(name)` on the Billable object. The method updates the in-memory `Subscription` struct and persists the change through the subscription repository. Direct mutation of the struct (e.g. `sub->cancel()`) does NOT persist to the repository; always go through the Billable API.

### Resuming Subscriptions

A subscription on a grace period can be resumed:

```cpp
using namespace caramel::cashier;

if (user.on_grace_period("default")) {
    user.resume_subscription("default");
    // Status returns to "active", ends_at is cleared
}
```

Attempting to resume a subscription that is not on a grace period throws `std::runtime_error`.

### Subscription Status Reference

| Status | `SubscriptionStatus` enum | Meaning |
|---|---|---|
| `"active"` | `Active` | Paid and in good standing |
| `"trialing"` | `Trialing` | In a trial period |
| `"past_due"` | `PastDue` | Payment failed; Stripe is retrying |
| `"paused"` | `Paused` | Billing paused |
| `"canceled"` | `Canceled` | Canceled and ended |
| `"incomplete"` | `Incomplete` | Awaiting payment confirmation |
| `"incomplete_expired"` | `IncompleteExpired` | Initial payment window expired |
| `"unpaid"` | `Unpaid` | All payment retries exhausted |

Convert between string and enum with the free functions:

```cpp
using namespace caramel::cashier;

std::string s = status_to_string(SubscriptionStatus::PastDue); // "past_due"
SubscriptionStatus e = status_from_string("trialing");          // SubscriptionStatus::Trialing
```

---

## Trials

### Subscriptions with Trial Periods

Pass `.trial_days(n)` to `new_subscription()` to start a trial:

```cpp
using namespace caramel::cashier;

// 14-day trial
auto sub = user.new_subscription("default", "price_monthly")
               .trial_days(14)
               .create("pm_card_visa4242");

sub.on_trial();              // true
sub.stripe_status;           // "trialing"
sub.trial_ends_at.has_value(); // true
```

You may also specify an exact end time using a `std::chrono::system_clock::time_point`:

```cpp
using namespace caramel::cashier;
using namespace std::chrono;

auto trial_end = system_clock::now() + hours(24 * 30); // 30 days

auto sub = user.new_subscription("default", "price_monthly")
               .trial_until(trial_end)
               .create();
```

> **C++ Note:** Laravel accepts Carbon instances or date strings for `trialUntil()`. Caramel uses `std::chrono::system_clock::time_point`, which is the idiomatic C++23 type for absolute timestamps. Convert from a Unix timestamp with `system_clock::from_time_t(unix_ts)`.

Check trial state through the Billable interface:

```cpp
user.on_trial("default");         // true if trial_ends_at is in the future
user.subscribed("default");       // true — trialing counts as active
```

### Skipping the Trial

Call `.skip_trial()` on the builder to bypass any configured trial and begin billing immediately:

```cpp
using namespace caramel::cashier;

auto sub = user.new_subscription("default", "price_yearly")
               .trial_days(14)   // configured, but will be ignored
               .skip_trial()
               .create("pm_card_visa4242");

sub.stripe_status;  // "active"
sub.on_trial();     // false
```

### Generic Trials (Without Subscribing)

You can put a user on trial without creating a subscription. Set the `trial_ends_at` field directly on the model:

```cpp
using namespace caramel::cashier;

User user;
user.trial_ends_at = "2027-01-01T00:00:00Z";

user.on_generic_trial();  // true if trial_ends_at is non-empty
```

> **C++ Note:** `on_generic_trial()` performs a simplified check: it returns `true` if `trial_ends_at` is a non-empty string. In a production integration with the ORM, compare the parsed timestamp against `std::chrono::system_clock::now()` to get a time-accurate result.

---

## Payment Methods

### Adding Payment Methods

```cpp
#include <caramel/cashier/payment_methods.hpp>

using namespace caramel::cashier;

// Add a card payment method (pm_id comes from Stripe.js / Elements on the frontend)
PaymentMethod pm = user.add_payment_method(
    "pm_card_visa4242",   // Stripe PaymentMethod ID
    "card",               // type
    "visa",               // card brand
    "4242"                // last four digits
);

pm.id;                    // "pm_card_visa4242"
pm.type;                  // "card"
pm.is_card();             // true
pm.card->brand;           // "visa"
pm.card->last4;           // "4242"
pm.card->exp_month;       // 12
pm.card->exp_year;        // 2026
pm.display_name();        // "visa **** 4242"
```

The `PaymentMethod` struct:

```cpp
struct PaymentMethod {
    std::string id;    // pm_xxx
    std::string type;  // "card", "bank_account", etc.

    struct Card {
        std::string brand;
        std::string last4;
        int         exp_month = 0;
        int         exp_year  = 0;
    };
    std::optional<Card> card;

    bool        is_card()      const;
    std::string display_name() const;
};
```

> **C++ Note:** Laravel returns a Cashier `PaymentMethod` object wrapping a Stripe SDK object. Caramel returns a plain `PaymentMethod` struct. The `card` field uses `std::optional<Card>` — check `.has_value()` before accessing card details when the type is not `"card"`.

### Retrieving Payment Methods

```cpp
using namespace caramel::cashier;

// All payment methods on file
std::vector<PaymentMethod> methods = user.payment_methods();

// The default payment method
std::optional<PaymentMethod> def = user.default_payment_method();

if (def.has_value()) {
    std::cout << def->display_name() << "\n"; // "visa **** 4242"
}

// Does the user have a default payment method?
if (user.has_default_payment_method()) { ... }
```

### Deleting Payment Methods

```cpp
using namespace caramel::cashier;

bool removed = user.delete_payment_method("pm_card_visa4242");
// Returns true if found and removed, false if not found
```

---

## Invoices

### Retrieving Invoices

```cpp
#include <caramel/cashier/invoices.hpp>

using namespace caramel::cashier;

// All invoices for the user
std::vector<Invoice> all = user.invoices();

// All invoices including pending/draft
std::vector<Invoice> including_pending = user.invoices_including_pending();

// Most recent paid invoice
std::optional<Invoice> latest = user.latest_invoice();

// Find a specific invoice by Stripe invoice ID
std::optional<Invoice> inv = user.find_invoice("in_1Abc123def456");
```

The `Invoice` struct:

```cpp
struct Invoice {
    std::string id;             // in_xxx
    std::string customer_id;    // cus_xxx
    std::string status;         // "draft", "open", "paid", "void", "uncollectible"
    int64_t     total    = 0;   // in cents
    int64_t     subtotal = 0;
    int64_t     tax      = 0;
    std::string currency = "usd";
    bool        attempted = false;

    std::optional<std::string>                              charge_id;
    std::chrono::system_clock::time_point                   created_at;
    std::optional<std::chrono::system_clock::time_point>    due_date;
    std::optional<std::chrono::system_clock::time_point>    period_start;
    std::optional<std::chrono::system_clock::time_point>    period_end;

    std::vector<InvoiceLineItem> lines;

    bool paid()   const;
    bool open()   const;
    bool draft()  const;
    bool voided() const;

    std::string formatted_total() const;  // e.g. "$29.99"
    std::string formatted_date()  const;  // e.g. "2026-12-01"
    std::string to_text()         const;  // text invoice representation
};
```

> **C++ Note:** All monetary amounts are stored as `int64_t` in **cents** to avoid floating-point rounding errors. Use `formatted_total()` and `formatted_amount()` to display human-readable values with the currency symbol prepended.

#### Status Helpers

```cpp
using namespace caramel::cashier;

auto inv = user.find_invoice("in_001").value();

inv.paid();    // status == "paid"
inv.open();    // status == "open"
inv.draft();   // status == "draft"
inv.voided();  // status == "void"
```

### Rendering Invoices

Caramel does not generate PDFs directly (there is no built-in PDF rendering library). Instead, `Invoice::to_text()` produces a plain-text invoice suitable for logging, plain-text email, or as the basis for custom rendering:

```cpp
using namespace caramel::cashier;

auto inv = user.latest_invoice().value();
std::string text = inv.to_text();

// INVOICE in_001
// Date: 2026-12-01
// Status: paid
// Currency: usd
// ---
// Monthly Plan  $29.99
// ---
// Total: $29.99
```

To deliver an invoice over HTTP, serve the text with appropriate headers:

```cpp
// In a route handler:
auto inv = user.find_invoice(request.param("id")).value();

return caramel::Response::make(inv.to_text())
    .with_header("Content-Type", "text/plain")
    .with_header("Content-Disposition",
                 "attachment; filename=\"invoice-" + inv.id + ".txt\"");
```

> **C++ Note:** Laravel Cashier generates PDF invoices using Dompdf. Caramel outputs structured plain text from `to_text()`. Integrating a C++ PDF library (such as libharu or PDFGen) is left to the application.

### Invoice Line Items

Each `Invoice` carries a `std::vector<InvoiceLineItem>`:

```cpp
struct InvoiceLineItem {
    std::string description;
    int64_t     amount   = 0;  // in cents
    std::string currency = "usd";
    int         quantity = 1;

    std::string formatted_amount() const; // e.g. "$49.99"
};
```

```cpp
using namespace caramel::cashier;

auto inv = user.latest_invoice().value();
for (const auto &line : inv.lines) {
    std::cout << line.description
              << "  "
              << line.formatted_amount() << "\n";
}
```

---

## Webhooks

Caramel Cashier provides a `WebhookController` and `WebhookDispatcher` for receiving and routing Stripe webhook events.

### Registering Webhook Handlers

Wire the webhook endpoint in `routes/web.cpp` and register custom handlers:

```cpp
#include <caramel/cashier/webhooks.hpp>

using namespace caramel::cashier;

void web_routes(caramel::Application &app) {

    // Build a controller (inject the webhook secret from config)
    auto controller = std::make_shared<WebhookController>("whsec_your_secret");

    // Register application-level handlers
    controller->dispatcher().on("customer.subscription.deleted",
        [](const WebhookEvent &ev) {
            // ev.data contains key/value pairs from the Stripe payload
            std::string sub_id = ev.data.at("id");
            // Cancel locally, send notification, etc.
        });

    controller->dispatcher().on("invoice.payment_failed",
        [](const WebhookEvent &ev) {
            std::string customer = ev.data.at("customer");
            // Notify the user their payment failed
        });

    // Register the route
    app.post("/stripe/webhook", [controller](const caramel::Request &req) {
        auto signature = req.header("Stripe-Signature");
        auto body      = req.body();

        // Parse the payload into a WebhookEvent
        // (In a real integration: deserialize JSON body)
        WebhookEvent ev; // ... populate from JSON
        controller->handle_signed(body, signature, ev);

        return caramel::Response::no_content();
    });
}
```

> **C++ Note:** Caramel does not automatically register a `/stripe/webhook` route the way Laravel Cashier does. Register the route manually in `routes/web.cpp`. This is intentional: Caramel routes are always explicit, never auto-discovered.

The `WebhookEvent` struct:

```cpp
struct WebhookEvent {
    std::string id;           // evt_xxx
    std::string type;         // e.g. "customer.subscription.updated"
    std::string object;       // "event"
    std::string api_version;

    std::unordered_map<std::string, std::string> data;
};
```

### Signature Verification

`WebhookController::handle_signed()` verifies the `Stripe-Signature` header before dispatching. If verification fails, it throws `WebhookException`:

```cpp
#include <caramel/cashier/webhooks.hpp>

using namespace caramel::cashier;

WebhookController controller("whsec_mysecret");

try {
    controller.handle_signed(payload_body, stripe_signature_header, event);
} catch (const WebhookException &e) {
    // Respond with 400 Bad Request
    return caramel::Response::make(e.what()).status(400);
}
```

You can also use the verifier standalone:

```cpp
using namespace caramel::cashier;

WebhookSignatureVerifier verifier("whsec_mysecret");

// A valid Stripe-Signature header looks like: "t=1700000000,v1=abc123..."
bool ok = verifier.verify(payload_body, stripe_signature_header);
```

The verifier checks that:
1. The secret, payload, and signature are all non-empty.
2. The signature header contains both `t=` (timestamp) and `v1=` (HMAC) components.

> **C++ Note:** The bundled `WebhookSignatureVerifier` performs a structural check on the signature format. A production deployment should replace or supplement this with a full HMAC-SHA256 verification using OpenSSL (`HMAC_SHA256(secret, "payload_body")`) to match Stripe's exact algorithm. The structural check is sufficient for unit testing and development.

### WebhookController

`WebhookController` combines signature verification and event dispatch into a single object:

```cpp
using namespace caramel::cashier;

// Constructor accepts the webhook secret
WebhookController controller("whsec_your_secret");

// Access the dispatcher to register handlers
WebhookDispatcher &dispatcher = controller.dispatcher();

// Dispatch without signature verification (testing / trusted internal calls)
bool handled = controller.handle_event(event);

// Dispatch with signature verification (production)
bool handled = controller.handle_signed(body, signature_header, event);
```

`handle_event()` and `handle_signed()` return `true` if at least one handler was invoked for the event type, `false` if no handler was registered.

### Built-in Default Handlers

`WebhookController` pre-registers no-op handlers for the following Stripe event types. Override them by registering your own handler on the same event type — multiple handlers per event are supported and all are called in registration order:

| Event type | Trigger |
|---|---|
| `customer.subscription.created` | New subscription created |
| `customer.subscription.updated` | Subscription modified |
| `customer.subscription.deleted` | Subscription canceled |
| `invoice.payment_succeeded` | Invoice paid successfully |
| `invoice.payment_failed` | Invoice payment failed |
| `customer.updated` | Customer record updated |
| `payment_method.attached` | Payment method attached to customer |

```cpp
using namespace caramel::cashier;

WebhookController controller("whsec_...");

// Add a second handler alongside the built-in no-op
controller.dispatcher().on("invoice.payment_succeeded",
    [](const WebhookEvent &ev) {
        // Send a receipt email, update internal records, etc.
    });
```

---

## Testing

### In-Memory Repositories

Caramel Cashier ships three in-memory repository classes that eliminate the need for a database or live Stripe connection in unit tests. Inject them via the `with_*()` methods on the Billable model:

```cpp
#include <caramel/cashier/cashier.hpp>

using namespace caramel::cashier;

// Define a minimal test model
struct User : public Billable<User> {
    int64_t     id    = 1;
    std::string email = "user@example.com";
    std::string stripe_id = "cus_test_001";
    std::string pm_type;
    std::string pm_last_four;
    std::string trial_ends_at;
};

// --- Subscription repository ---
auto sub_repo = std::make_shared<InMemorySubscriptionRepository>();
User user;
user.id = 42;
user.with_subscription_repository(sub_repo);

auto sub = user.subscribe("default", "price_monthly", "pm_card_visa");
assert(user.subscribed("default"));
assert(user.subscribed("default", "price_monthly"));

// Cancel gracefully
user.cancel_subscription("default");
assert(user.on_grace_period("default"));
assert(user.subscribed("default")); // still active during grace

// Resume
user.resume_subscription("default");
assert(!user.on_grace_period("default"));

// --- Payment method repository ---
auto pm_repo = std::make_shared<InMemoryPaymentMethodRepository>();
user.with_payment_repository(pm_repo);

auto pm = user.add_payment_method("pm_card_visa", "card", "visa", "4242");
assert(user.has_default_payment_method());
assert(pm.display_name() == "visa **** 4242");
assert(user.payment_methods().size() == 1);

user.delete_payment_method("pm_card_visa");
assert(user.payment_methods().empty());

// --- Invoice repository ---
auto inv_repo = std::make_shared<InMemoryInvoiceRepository>();
user.stripe_id = "cus_test_inv";
user.with_invoice_repository(inv_repo);

Invoice inv;
inv.id          = "in_001";
inv.customer_id = "cus_test_inv";
inv.status      = "paid";
inv.total       = 2999;   // $29.99 in cents
inv.created_at  = std::chrono::system_clock::now();

InvoiceLineItem line;
line.description = "Monthly Plan";
line.amount      = 2999;
inv.lines.push_back(line);
inv_repo->add(inv);

auto latest = user.latest_invoice();
assert(latest.has_value());
assert(latest->paid());
assert(latest->formatted_total() == "$29.99");
assert(line.formatted_amount() == "$29.99");
```

> **C++ Note:** In Laravel, testing Cashier often requires either Stripe's test-mode API or a mock HTTP layer. Because Caramel separates the data access layer into injected repository objects, test code never makes an HTTP call. The same `Billable` logic is exercised without any test doubles of an HTTP client.

### WebhookEvent Factory

Build `WebhookEvent` objects for dispatcher tests with the static `make()` factory:

```cpp
using namespace caramel::cashier;

auto ev = WebhookEvent::make(
    "customer.subscription.updated",
    {{"status", "canceled"}, {"id", "sub_001"}}
);

// ev.id      → "evt_1" (auto-incremented)
// ev.type    → "customer.subscription.updated"
// ev.data    → {{"status","canceled"}, {"id","sub_001"}}

WebhookDispatcher dispatcher;
int call_count = 0;
dispatcher.on("customer.subscription.updated",
    [&](const WebhookEvent &e) {
        assert(e.data.at("status") == "canceled");
        ++call_count;
    });

dispatcher.dispatch(ev);
assert(call_count == 1);

// Unknown event → dispatch returns false
auto unknown = WebhookEvent::make("unknown.event");
assert(!dispatcher.dispatch(unknown));
```

Multiple handlers for the same event type are all invoked in registration order:

```cpp
using namespace caramel::cashier;

WebhookDispatcher dispatcher;
int count = 0;

dispatcher.on("invoice.payment_succeeded", [&](const WebhookEvent &) { ++count; });
dispatcher.on("invoice.payment_succeeded", [&](const WebhookEvent &) { ++count; });

assert(dispatcher.handler_count("invoice.payment_succeeded") == 2);

auto ev = WebhookEvent::make("invoice.payment_succeeded");
dispatcher.dispatch(ev);
assert(count == 2);
```
