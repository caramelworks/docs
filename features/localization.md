# Localization

Caramel provides a full internationalization (i18n) system through `caramel::Translator` and the `caramel::Lang` static facade. Translations are organized by locale and group, and support placeholder replacement, plural forms, and fallback locales.

## Include

```cpp
#include <caramel/translation/translator.hpp>
using namespace caramel;
```

## Language File Structure

Translations are stored in a three-level map: `locale → group → key → value`. In a typical application you load them from JSON files at boot, but they can also be registered directly in code.

Conceptual file layout:

```
lang/
  en/
    messages.json
    auth.json
    validation.json
  fr/
    messages.json
    auth.json
  es/
    messages.json
```

Each JSON file corresponds to a "group" (the filename without extension). The translator references them as `"group.key"`.

## Registering Translations

### Direct Registration

```cpp
Translator translator;

// Add all translations for locale "en", group "messages"
translator.add_translations("en", "messages", {
    {"welcome",    "Welcome!"},
    {"hello",      "Hello, :name!"},
    {"goodbye",    "Goodbye, :Name."},   // :Name capitalizes first letter
    {"login",      "Please log in."},
});

translator.add_translations("en", "auth", {
    {"failed",    "These credentials do not match our records."},
    {"throttle",  "Too many login attempts. Please try again in :seconds seconds."},
});

translator.add_translations("fr", "messages", {
    {"welcome",   "Bienvenue !"},
    {"hello",     "Bonjour, :name !"},
});
```

### Setting a Single Translation

```cpp
translator.set("en", "messages.welcome", "Welcome back!");
```

### Via the Lang Facade (global singleton)

```cpp
Lang::add("en", "messages", {
    {"welcome", "Welcome!"},
    {"hello",   "Hello, :name!"},
});

Lang::add("fr", "messages", {
    {"welcome", "Bienvenue !"},
});
```

## Locale Configuration

```cpp
// Set the active locale
translator.set_locale("fr");

// Get the current locale
std::string locale = translator.locale();  // "fr"

// Set the fallback locale (used when a key is missing in the current locale)
translator.set_fallback("en");

// Via the Lang facade
Lang::set_locale("fr");
```

## Retrieving Translations

### translator.get()

```cpp
translator.set_locale("en");

// Simple key lookup (returns key itself if not found — Laravel behaviour)
std::string msg = translator.get("messages.welcome");  // "Welcome!"

// Key with placeholder replacement
std::string hello = translator.get("messages.hello", {{"name", "Alice"}});
// "Hello, Alice!"

// :Name (capitalized variant) is auto-generated
std::string bye = translator.get("messages.goodbye", {{"name", "alice"}});
// "Goodbye, Alice."

// Missing key: returns the key string unchanged
std::string missing = translator.get("messages.nonexistent");
// "messages.nonexistent"
```

### Lang::get() and the __() Helper

```cpp
// Via the global facade
std::string msg = Lang::get("messages.welcome");
std::string hello = Lang::get("messages.hello", {{"name", "Bob"}});

// Via the __ shorthand (like Laravel's __())
std::string msg2 = __("messages.welcome");
std::string hello2 = __("messages.hello", {{"name", "Carol"}});
```

### Checking for Existence

```cpp
bool exists = translator.has("messages.welcome");   // true
bool missing = translator.has("messages.nonexistent"); // false
```

## Switching Locale at Runtime

Change the locale per request (e.g. from an Accept-Language header or user preference):

```cpp
// Middleware pattern
void set_locale_middleware(const std::string &locale) {
    Lang::set_locale(locale);
}

// In a request handler
app.get("/welcome", [](const Request &req) {
    std::string lang = req.header("Accept-Language");
    if (!lang.empty()) Lang::set_locale(lang.substr(0, 2));

    return Response::html(__("messages.welcome"));
});

// After request: restore default
Lang::set_locale("en");
```

## Pluralization

The `choice()` method selects the correct plural form for a count.

### Simple Pipe Syntax

The simplest form is `"singular|plural"`. Count = 1 selects the first form; any other count selects the second.

```cpp
translator.add_translations("en", "messages", {
    {"apples",   "one apple|many apples"},
    {"messages", ":count message|:count messages"},
});

translator.choice("messages.apples", 1);    // "one apple"
translator.choice("messages.apples", 5);    // "many apples"
translator.choice("messages.apples", 0);    // "many apples"

translator.choice("messages.messages", 1, {});   // "1 message"   (:count auto-added)
translator.choice("messages.messages", 7, {});   // "7 messages"
```

### Range Syntax

Use `{N}`, `{N,M}`, or `{N,*}` to match specific counts or open-ended ranges:

```cpp
translator.add_translations("en", "messages", {
    {"notifications",
        "{0}No notifications|"
        "{1}One notification|"
        "{2,10}A few notifications|"
        "{11,*}Many notifications"},
});

translator.choice("messages.notifications", 0);   // "No notifications"
translator.choice("messages.notifications", 1);   // "One notification"
translator.choice("messages.notifications", 5);   // "A few notifications"
translator.choice("messages.notifications", 50);  // "Many notifications"
```

### Via Lang Facade

```cpp
Lang::add("en", "messages", {
    {"item", "one item|:count items"},
});

std::string s = Lang::choice("messages.item", 1);   // "one item"
std::string p = Lang::choice("messages.item", 42);  // "42 items"
```

## Fallback Locale

When a key is missing in the current locale, the translator tries the fallback locale before returning the key itself:

```cpp
Translator t("fr", "en");   // locale=fr, fallback=en

t.add_translations("en", "messages", {{"welcome", "Welcome!"}});
// "fr" has no "welcome" key

std::string msg = t.get("messages.welcome");  // "Welcome!" — from "en" fallback
```

## Retrieving All Translations for a Group

```cpp
auto en_messages = translator.all("en", "messages");
// Returns std::unordered_map<std::string, std::string> with all keys

for (auto &[key, value] : en_messages) {
    std::cout << key << " = " << value << "\n";
}
```

## Full Example

```cpp
#include <caramel/translation/translator.hpp>
using namespace caramel;

int main() {
    // Set up translations
    Lang::add("en", "messages", {
        {"welcome",       "Welcome, :name!"},
        {"item_count",    "{0}No items|{1}One item|{2,*}:count items"},
        {"logout",        "You have been logged out."},
    });
    Lang::add("fr", "messages", {
        {"welcome",       "Bienvenue, :name !"},
        {"item_count",    "{0}Aucun article|{1}Un article|{2,*}:count articles"},
        {"logout",        "Vous avez été déconnecté."},
    });

    // English
    Lang::set_locale("en");
    std::cout << __("messages.welcome",    {{"name", "Alice"}}) << "\n";
    std::cout << Lang::choice("messages.item_count", 0)  << "\n";
    std::cout << Lang::choice("messages.item_count", 1)  << "\n";
    std::cout << Lang::choice("messages.item_count", 42) << "\n";

    // French
    Lang::set_locale("fr");
    std::cout << __("messages.welcome",    {{"name", "Alice"}}) << "\n";
    std::cout << Lang::choice("messages.item_count", 0)  << "\n";
    std::cout << Lang::choice("messages.item_count", 1)  << "\n";
    std::cout << Lang::choice("messages.item_count", 5)  << "\n";
}
```

Output:

```
Welcome, Alice!
No items
One item
42 items
Bienvenue, Alice !
Aucun article
Un article
5 articles
```

## Placeholder Rules

- Placeholders in translation strings use the `:name` syntax.
- The translator replaces `:name` with the provided value.
- `:Name` (capitalized first letter) is automatically generated and replaced with the value capitalized.
- The special `:count` placeholder is always set to `std::to_string(count)` in `choice()` calls.

```cpp
translator.add_translations("en", "messages", {
    {"greeting", "Hello, :name. Welcome, :Name."},
});

translator.get("messages.greeting", {{"name", "alice"}});
// "Hello, alice. Welcome, Alice."
```
