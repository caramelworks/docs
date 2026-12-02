# Caramel Dusk

Caramel Dusk provides browser automation testing for Caramel applications via the W3C WebDriver protocol. It is a C++ port of Laravel Dusk, letting you write end-to-end tests that drive a real Chrome or Firefox browser.

> **Status — Implemented.** `Element`, `BrowserAssertions<Derived>`, `WebDriverTransport`, `SocketTransport`, `MockTransport`, `By`, `DuskConfig`, and all assertion methods are fully implemented. A `Browser` class combining transport, element lookup, and assertions is planned but not yet wired together in a single header.

---

## Installation

```bash
caramel install dusk
```

The installer:
1. Publishes `config/dusk.hpp` with the WebDriver host, port, and browser settings.
2. Creates `tests/Browser/` and `tests/Browser/screenshots/`.
3. Registers `caramel::dusk::DuskServiceProvider` in `bootstrap/providers.cpp`.

You also need ChromeDriver (or GeckoDriver) running and accessible:

```bash
# Download ChromeDriver matching your Chrome version, then:
chromedriver --port=9515 &
```

---

## Configuration

After installation, `config/dusk.hpp` is published to your project:

```cpp
// config/dusk.hpp
#pragma once
#include <caramel/dusk/config.hpp>

inline caramel::dusk::DuskConfig dusk_config() {
    caramel::dusk::DuskConfig cfg;
    cfg.base_url        = "http://localhost:8080";  // Your app URL
    cfg.webdriver_host  = "localhost";
    cfg.webdriver_port  = 9515;                     // ChromeDriver port
    cfg.timeout_seconds = 10;
    cfg.headless        = true;
    cfg.browser         = "chrome";                 // "chrome", "firefox", "edge"
    cfg.browser_args    = {"--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"};
    cfg.screenshot_dir  = "tests/Browser/screenshots";
    return cfg;
}
```

### DuskConfig Fields

| Field | Default | Description |
|-------|---------|-------------|
| `base_url` | `"http://localhost"` | Base URL of the application under test |
| `webdriver_host` | `"localhost"` | ChromeDriver / GeckoDriver hostname |
| `webdriver_port` | `9515` | WebDriver server port |
| `timeout_seconds` | `10` | Implicit element wait timeout |
| `headless` | `true` | Run browser without a visible window |
| `browser` | `"chrome"` | Browser to drive |
| `browser_args` | (see below) | Additional CLI arguments for the browser |
| `screenshot_dir` | `"tests/Browser/screenshots"` | Where failure screenshots are saved |
| `console_dir` | `"tests/Browser/console"` | Where console logs are saved |

---

## WebDriver Transport Layer

Dusk communicates with ChromeDriver over the W3C WebDriver HTTP protocol. Two transport implementations are provided.

### SocketTransport (Real Browser)

`SocketTransport` connects to a running ChromeDriver process via POSIX TCP sockets:

```cpp
#include <caramel/dusk/webdriver.hpp>
using namespace caramel::dusk;

// Connect to ChromeDriver on localhost:9515 (default)
auto transport = std::make_shared<SocketTransport>("localhost", 9515);

// Or use defaults
auto transport = std::make_shared<SocketTransport>();
```

### MockTransport (Unit Tests)

`MockTransport` intercepts WebDriver calls and returns canned responses, enabling fast tests without a real browser:

```cpp
#include <caramel/dusk/webdriver.hpp>
using namespace caramel::dusk;

auto mock = std::make_shared<MockTransport>();

// Queue a response for the next POST to /session
mock->enqueue("POST", "/session",
    WebDriverTransport::Response{200, R"({"value":{"sessionId":"abc123","capabilities":{}}})"});

// Queue a successful value response
mock->enqueue_value("GET", "/url",
    caramel::json::JsonValue(std::string("http://localhost/users")));

// Verify calls were made
assert(mock->was_called("POST", "/session"));
assert(mock->call_count() == 2);

// Reset between tests
mock->reset();
```

#### MockTransport API

| Method | Description |
|--------|-------------|
| `enqueue(method, path_fragment, response)` | Queue a canned response matching method and path substring |
| `enqueue_value(method, path_fragment, json_value)` | Queue a `{"value": ...}` response |
| `was_called(method, path_fragment)` | Check if a call was recorded |
| `call_count()` | Total number of recorded calls |
| `recorded()` | Vector of all `RecordedCall{method, path, body}` structs |
| `reset()` | Clear queued responses and recorded calls |
| `default_response` | Returned when no queued entry matches (default: `{"value":null}`) |

---

## Selector Strategies

The `By` struct provides W3C WebDriver selector strategy constants:

```cpp
#include <caramel/dusk/webdriver.hpp>
using namespace caramel::dusk;

By::css_selector      // "css selector"   — standard CSS selectors
By::xpath             // "xpath"          — XPath expressions
By::link_text         // "link text"      — exact anchor text
By::partial_link_text // "partial link text"
By::tag_name          // "tag name"
By::name              // "name"           — [name=] attribute
By::id                // "id"             — #id shorthand
```

---

## Element Interaction

`Element` wraps a single DOM element located by WebDriver and provides a fluent API for interactions.

```cpp
#include <caramel/dusk/elements.hpp>
using namespace caramel::dusk;

// Elements are obtained via Browser::find() (see Browser section below)
// Once you have an Element:

// Click the element
el.click();

// Type text (appends to existing value; does not clear first)
el.type("hello@example.com");

// Clear then type
el.clear().type("new value");

// Submit the containing form
el.submit();

// Alias: send_keys is equivalent to type
el.send_keys("text");
```

### Reading Element Properties

```cpp
std::string text   = el.text();              // Visible text content
std::string val    = el.value();             // value attribute
std::string href   = el.attribute("href");   // Any named attribute
std::string color  = el.css_value("color"); // Computed CSS property
std::string tag    = el.tag_name();          // "input", "button", etc.
```

### Element State

```cpp
bool displayed = el.is_displayed();  // Visible on page (not hidden)
bool enabled   = el.is_enabled();    // Not disabled
bool selected  = el.is_selected();   // Checked (checkbox/radio) or selected (option)
bool valid     = el.valid();         // Has a non-empty element ID
```

### Element API Reference

| Method | Returns | Description |
|--------|---------|-------------|
| `click()` | `Element&` | Click the element |
| `type(string_view)` | `Element&` | Send keystrokes to the element |
| `clear()` | `Element&` | Clear the input value |
| `submit()` | `Element&` | Submit the containing form via JS |
| `send_keys(string_view)` | `Element&` | Alias for `type()` |
| `text()` | `string` | Visible inner text |
| `value()` | `string` | `value` attribute |
| `attribute(string_view)` | `string` | Named attribute value |
| `css_value(string_view)` | `string` | Computed CSS property |
| `tag_name()` | `string` | HTML tag name |
| `is_displayed()` | `bool` | Visibility check |
| `is_enabled()` | `bool` | Enabled state |
| `is_selected()` | `bool` | Selected/checked state |
| `valid()` | `bool` | True if element was found |

---

## Browser Assertions

`BrowserAssertions<Derived>` is a CRTP mixin providing all assertion methods. Assertions throw `caramel::dusk::AssertionError` on failure, which surfaces immediately with a descriptive message.

> **C++ Note:** In Laravel Dusk, `Browser` is a concrete class that you interact with. In Caramel Dusk, `BrowserAssertions<Derived>` is a CRTP template that injects assertion methods into whichever class you apply it to. This avoids virtual dispatch overhead on every assertion while keeping assertions chainable on the derived type.

### Page Content Assertions

```cpp
#include <caramel/dusk/assertions.hpp>
using namespace caramel::dusk;

// Assumes `browser` is a class deriving from BrowserAssertions<BrowserType>
// and implementing page_source(), current_url(), title(), find(), script()

browser
    .assert_see("Welcome to Caramel")
    .assert_dont_see("Error 500")
    .assert_see_in(".user-name", "Alice")
    .assert_dont_see_in(".alerts", "Failed");
```

### URL and Path Assertions

```cpp
browser
    .assert_path_is("/users/42")
    .assert_path_begins_with("/users")
    .assert_url_contains("?page=2");
```

### Title Assertions

```cpp
browser
    .assert_title("Dashboard — My App")
    .assert_title_contains("Dashboard");
```

### Element Presence Assertions

```cpp
browser
    .assert_present("#submit-button")     // Element exists in DOM
    .assert_missing(".error-banner")      // Element does not exist
    .assert_visible(".success-message")   // Element is visible
    .assert_invisible(".loading-spinner");// Element is hidden or absent
```

### Form Element Assertions

```cpp
browser
    .assert_value("#email-input", "user@example.com")
    .assert_checked("#remember-me")
    .assert_not_checked("#newsletter")
    .assert_selected("#country-select", "us");
```

### Link Assertions

```cpp
browser
    .assert_see_link("Sign Up")
    .assert_dont_see_link("Delete Account");
```

### JavaScript Assertions

```cpp
// Assert a JS expression evaluates to truthy
browser.assert_script("document.querySelectorAll('.item').length > 0");
browser.assert_script("window.appState.isLoggedIn === true");
```

The expression is wrapped as `return (<expression>);`. The assertion passes if the result is any truthy value (non-false bool, non-zero number, non-empty string/array/object).

### Full Assertion Reference

| Method | Description |
|--------|-------------|
| `assert_see(text)` | Page source contains text |
| `assert_dont_see(text)` | Page source does not contain text |
| `assert_see_in(selector, text)` | Element's text contains the given text |
| `assert_dont_see_in(selector, text)` | Element's text does not contain the given text |
| `assert_path_is(path)` | URL path equals path (strips query/fragment) |
| `assert_path_begins_with(prefix)` | URL contains prefix |
| `assert_url_contains(fragment)` | URL contains fragment anywhere |
| `assert_title(expected)` | Page title exactly equals expected |
| `assert_title_contains(text)` | Page title contains text |
| `assert_present(selector)` | Element exists in DOM |
| `assert_missing(selector)` | Element does not exist in DOM |
| `assert_visible(selector)` | Element is visible (`is_displayed()` = true) |
| `assert_invisible(selector)` | Element is hidden or absent |
| `assert_value(selector, expected)` | Input value equals expected |
| `assert_checked(selector)` | Checkbox/radio is checked |
| `assert_not_checked(selector)` | Checkbox/radio is not checked |
| `assert_selected(selector, value)` | Select element has value selected |
| `assert_see_link(text)` | A link with the given text is present |
| `assert_dont_see_link(text)` | A link with the given text is absent |
| `assert_script(js)` | JS expression is truthy |

All assertions return `Derived&` for chaining. All throw `AssertionError` on failure.

---

## Exceptions

| Exception | Base | When Thrown |
|-----------|------|-------------|
| `DuskError` | `std::runtime_error` | Base Dusk exception |
| `WebDriverError` | `DuskError` | WebDriver HTTP failure, connection refused |
| `ElementNotFoundError` | `DuskError` | `find()` could not locate an element |
| `AssertionError` | `DuskError` | An `assertXxx` call failed |

---

## Writing Browser Tests

### Using MockTransport in Unit Tests

```cpp
#include <caramel/dusk/webdriver.hpp>
#include <caramel/dusk/assertions.hpp>
#include <caramel/dusk/elements.hpp>

// A minimal Browser stub for assertion testing
class TestBrowser : public caramel::dusk::BrowserAssertions<TestBrowser> {
public:
    explicit TestBrowser(std::shared_ptr<caramel::dusk::WebDriverTransport> t)
        : transport_(std::move(t)) {}

    const std::string& page_source() const { return source_; }
    std::string current_url() const { return url_; }
    std::string title() const { return title_; }

    caramel::dusk::Element find(std::string_view selector) {
        // Delegate to WebDriver transport
        // ...
        return caramel::dusk::Element(transport_, session_id_, element_id_);
    }

    // Helpers for test setup
    void set_source(std::string s) { source_ = std::move(s); }
    void set_url(std::string u)    { url_    = std::move(u); }
    void set_title(std::string t)  { title_  = std::move(t); }

private:
    std::shared_ptr<caramel::dusk::WebDriverTransport> transport_;
    std::string source_, url_, title_, session_id_;
};

void test_assertions() {
    auto mock    = std::make_shared<caramel::dusk::MockTransport>();
    TestBrowser browser(mock);

    browser.set_source("<html><body><h1>Welcome</h1></body></html>");
    browser.set_url("http://localhost/dashboard");
    browser.set_title("Dashboard");

    browser
        .assert_see("Welcome")
        .assert_dont_see("Error")
        .assert_path_is("/dashboard")
        .assert_title("Dashboard")
        .assert_title_contains("Dash");
}
```

### Integration Tests (Real Browser)

```cpp
#include <caramel/dusk/webdriver.hpp>
using namespace caramel::dusk;

void integration_test_login() {
    // Real ChromeDriver on port 9515
    auto transport = std::make_shared<SocketTransport>("localhost", 9515);

    // Create session, navigate, interact, assert
    // (Full Browser class with navigate/find/screenshot planned)

    // For now, raw WebDriver protocol calls:
    auto resp = transport->post("/session",
        wd_json::session_body(/*headless=*/true, {}));
    // resp.body contains {"value": {"sessionId": "..."}}
}
```

---

## Planned Features

The following features are specified and planned for future implementation:

| Feature | Status |
|---------|--------|
| `Element`, `BrowserAssertions`, transports, `By`, config | Implemented |
| `Browser` class (session lifecycle, navigate, find, screenshot) | Planned |
| Page Objects (`Page` base class with `assert_on_page`) | Planned |
| `waitFor` / `waitUntil` helpers (polling with timeout) | Planned |
| Automatic screenshots on assertion failure | Planned |
| Cookie management (`cookie()`, `delete_cookie()`) | Planned |
| JavaScript execution via `Browser::script()` | Planned |
| Keyboard / mouse actions (W3C Actions API) | Planned |
| Multi-browser test runner | Planned |
| `DuskServiceProvider` wiring | Planned |
