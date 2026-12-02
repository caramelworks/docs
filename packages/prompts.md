# Caramel Prompts

Caramel Prompts provides beautiful, interactive CLI prompts for Caramel commands and console applications. It is a C++ port of Laravel Prompts, offering text inputs, selects, confirmations, search, tables, spinners, and progress bars — all with ANSI colour output and swappable I/O for testing.

> **Status — Implemented.** All prompt types (`TextPrompt`, `SelectPrompt`, `ConfirmPrompt`, `MultiselectPrompt`, `SearchPrompt`, `Table`, `Spinner`, `ProgressBar`), the terminal abstraction layer, fake I/O doubles, and configuration are fully implemented.

---

## Installation

```bash
caramel install prompts
```

Include the umbrella header to access everything:

```cpp
#include <caramel/prompts/prompts.hpp>
```

Or include individual headers:

```cpp
#include <caramel/prompts/text.hpp>
#include <caramel/prompts/select.hpp>
#include <caramel/prompts/confirm.hpp>
#include <caramel/prompts/multiselect.hpp>
#include <caramel/prompts/search.hpp>
#include <caramel/prompts/table.hpp>
#include <caramel/prompts/spinner.hpp>
#include <caramel/prompts/progress.hpp>
```

---

## Quick Start

```cpp
#include <caramel/prompts/prompts.hpp>
using namespace caramel::prompts;

int main() {
    auto name = text("What is your name?")
                    .placeholder("Jane Doe")
                    .required()
                    .ask();

    auto language = select("Pick a language:", {"C++", "Rust", "Go"}).ask();

    bool confirmed = confirm("Deploy to production?")
                        .default_value(false)
                        .ask();

    std::cout << "Hello, " << name << "!\n";
    return 0;
}
```

> **C++ Note:** Every prompt type exposes an `operator std::string()` or `operator bool()` implicit conversion, so you can omit the `.ask()` call and assign directly:
> ```cpp
> std::string name = text("Your name?");
> bool ok          = confirm("Sure?");
> ```
> This works because C++ allows implicit conversion operators. The conversion calls `ask()` internally.

---

## Text Prompt

`TextPrompt` reads a single line of text from the user.

```cpp
#include <caramel/prompts/prompts.hpp>
using namespace caramel::prompts;

// Simple required field
auto name = text("What is your name?")
                .placeholder("Jane Doe")
                .required()
                .ask();

// With default value and hint
auto path = text("Output directory:")
                .default_value("/tmp/output")
                .hint("Press Enter to use default")
                .ask();

// With custom validation
auto email = text("Email address:")
                 .required()
                 .validate([](const std::string& val) -> std::optional<std::string> {
                     if (val.find('@') == std::string::npos) {
                         return "Must be a valid email address.";
                     }
                     return std::nullopt; // no error
                 })
                 .ask();
```

### TextPrompt API

| Method | Description |
|--------|-------------|
| `placeholder(std::string)` | Dimmed hint text shown before input |
| `default_value(std::string)` | Value returned when user presses Enter with no input |
| `required(bool = true)` | Reject empty input with an error message |
| `hint(std::string)` | Additional hint shown beside the label |
| `validate(fn)` | Custom validator; return `std::optional<std::string>` with error or `std::nullopt` |
| `ask()` | Display the prompt and return the entered value |

---

## Select Prompt

`SelectPrompt` presents a numbered list; the user enters the number or types a matching label.

```cpp
using namespace caramel::prompts;

// Simple string options (label == value)
auto language = select("Pick a language:", {
    "C++", "Rust", "Go", "Python"
}).ask();

// Label/value pairs (label shown, value returned)
using Opt = caramel::prompts::SelectPrompt::Option;

auto env = select("Environment:", {
    Opt{"Development", "dev"},
    Opt{"Staging",     "staging"},
    Opt{"Production",  "prod"},
}).default_value("dev").ask();

// env is "dev", "staging", or "prod"
```

### Selection Input

The user can respond by:
- Entering the item number (1-based): `2`
- Typing the exact label or value string
- Pressing Enter when a default is set

### SelectPrompt API

| Method | Description |
|--------|-------------|
| `default_value(std::string)` | Pre-selected value (highlighted in bold) |
| `hint(std::string)` | Additional hint text |
| `ask()` | Display and return the selected value |

> **C++ Note:** Unlike Laravel Prompts which supports arrow-key navigation, Caramel Prompts uses number-based selection over standard ANSI terminals. Full arrow-key TUI navigation is planned for a future version.

---

## Confirm Prompt

`ConfirmPrompt` asks a yes/no question.

```cpp
using namespace caramel::prompts;

bool deploy = confirm("Deploy to production?")
                  .default_value(false)  // Enter → No
                  .ask();

if (deploy) {
    // proceed
}

// Custom labels (display only — logic still uses true/false)
bool proceed = confirm("Continue?")
                   .yes_label("Absolutely")
                   .no_label("Cancel")
                   .ask();
```

The prompt accepts: `y`, `Y`, `yes`, `YES`, `Yes` → `true`; `n`, `N`, `no`, `NO`, `No` → `false`.

The displayed hint reflects the default:
- `default_value(true)` → shows `[Y/n]`
- `default_value(false)` → shows `[y/N]`
- No default → shows `[y/n]`

### ConfirmPrompt API

| Method | Description |
|--------|-------------|
| `default_value(bool)` | Returned when user presses Enter with no input |
| `yes_label(std::string)` | Display label for the Yes option |
| `no_label(std::string)` | Display label for the No option |
| `ask()` | Display and return `true` or `false` |

---

## Multiselect Prompt

`MultiselectPrompt` lets the user toggle multiple items from a list.

```cpp
using namespace caramel::prompts;

auto features = multiselect("Select features to enable:", {
    "Authentication",
    "API Rate Limiting",
    "File Uploads",
    "WebSockets",
    "Caching",
}).ask(); // returns std::vector<std::string>

// With pre-selected defaults and required
auto services = multiselect("Services to start:", {
    "mysql", "redis", "mailpit", "meilisearch"
}).default_values({"mysql", "redis"})
  .required()
  .ask();
```

### Interaction

The user enters comma-separated numbers to toggle items:
- `1,3` → toggles items 1 and 3
- Empty Enter → confirms the current selection

Pre-selected items appear with `[x]`; unselected with `[ ]`.

### MultiselectPrompt API

| Method | Description |
|--------|-------------|
| `default_values(std::vector<std::string>)` | Pre-check items by value |
| `required(bool = true)` | Reject empty selection |
| `hint(std::string)` | Additional hint text |
| `ask()` | Display and return `std::vector<std::string>` of selected values |

---

## Search Prompt

`SearchPrompt` accepts a search query, calls your callback, and lets the user select from the filtered results.

```cpp
using namespace caramel::prompts;

// The search function is called with the user's query string
auto chosen = search("Find a user:", [](const std::string& query) {
    return User::where("name", "like", "%" + query + "%")
                ->pluck("name");  // returns vector<string>
}).placeholder("Type to search...").ask();
```

### Interaction Flow

1. The user types a search query and presses Enter.
2. The `SearchFn` is called with the query string.
3. If results are returned, they are displayed as a numbered list.
4. The user selects by number, or types a new query to search again.
5. If no results match, the user is prompted to try again.

### SearchPrompt API

| Method | Description |
|--------|-------------|
| `placeholder(std::string)` | Dimmed hint shown at the search input |
| `hint(std::string)` | Additional hint text |
| `ask()` | Run the interactive search and return the selected value |

The `SearchFn` signature:

```cpp
using SearchFn = std::function<std::vector<std::string>(const std::string&)>;
```

> **C++ Note:** The search callback may be called multiple times as the user refines their query. Keep it fast — avoid full table scans. Use indexed queries or in-memory fuzzy search for large datasets.

---

## Table

`Table` renders a formatted ASCII table to the terminal. Unlike the prompt types, it does not read input — it is purely for display.

```cpp
#include <caramel/prompts/prompts.hpp>
using namespace caramel::prompts;

// Inline construction
table({"ID", "Name", "Email", "Status"}, {
    {"1", "Alice", "alice@example.com", "active"},
    {"2", "Bob",   "bob@example.com",   "inactive"},
    {"3", "Carol", "carol@example.com", "active"},
}).render();
```

Output:

```
+----+-------+-------------------+----------+
| ID | Name  | Email             | Status   |
+====+=======+===================+==========+
| 1  | Alice | alice@example.com | active   |
| 2  | Bob   | bob@example.com   | inactive |
| 3  | Carol | carol@example.com | active   |
+----+-------+-------------------+----------+
```

### Builder API

```cpp
using namespace caramel::prompts;

Table t({"Name", "Score"});

for (auto& player : leaderboard) {
    t.row({player.name, std::to_string(player.score)});
}

t.render();

// Or capture as a string instead of printing
std::string output = t.to_string();
```

### Table API

| Method | Description |
|--------|-------------|
| `rows(vector<vector<string>>)` | Set all rows at once |
| `row(vector<string>)` | Append a single row |
| `render()` | Print the table to stdout |
| `to_string()` | Return the table as a string (no stdout write) |
| `get_headers()` | Retrieve the header list |
| `get_rows()` | Retrieve all rows |

Column widths are computed automatically to fit the longest value in each column.

---

## Spinner

`Spinner` displays an animated braille spinner while executing a task. It runs the spinner in a background thread while your callable executes on the main thread.

```cpp
#include <caramel/prompts/prompts.hpp>
using namespace caramel::prompts;

// spin(label, fn) — template free function
auto result = spin("Fetching remote data...", []() {
    return HttpClient::get("https://api.example.com/data");
});

// Or use Spinner class directly for more control
Spinner s("Compiling assets...");
s.interval(std::chrono::milliseconds(80));

auto compiled = s.spin([]() {
    return AssetCompiler::run();
});
```

### Void tasks

```cpp
Spinner s("Running migrations...");
s.spin_void([]() {
    Artisan::call("migrate");
});
```

### Custom Frames

```cpp
Spinner s("Loading...");
s.frames({"-", "\\", "|", "/"});  // ASCII fallback for non-unicode terminals
```

### Spinner API

| Method | Description |
|--------|-------------|
| `frames(vector<string>)` | Custom animation frames (default: braille dots) |
| `interval(chrono::milliseconds)` | Frame rate (default: 100ms) |
| `spin(fn)` | Spin while `fn()` executes; returns `fn()`'s return value |
| `spin_void(fn)` | Spin while void `fn()` executes |

The `spin` free function template:

```cpp
template <typename Fn>
auto spin(std::string label, Fn&& fn, TerminalOutput* out = nullptr)
    -> decltype(fn());
```

> **C++ Note:** The spinner spawns a `std::thread` to animate while your lambda runs on the calling thread. If `fn()` throws, the exception is captured, the spinner thread is cleanly joined, and the exception is re-thrown. This matches Laravel Prompts' `withSpinner` behaviour, but requires `<thread>` support in your build.

---

## Progress Bar

`ProgressBar` renders an inline progress bar that updates in place using ANSI escape sequences.

```cpp
#include <caramel/prompts/prompts.hpp>
using namespace caramel::prompts;

// Manual control
auto bar = progress("Processing records", records.size());
bar.start();

for (const auto& record : records) {
    process(record);
    bar.advance();
}

bar.finish();
```

### Output

```
 Processing records [###############-------------------------] 37% (37/100)
```

After `finish()`:

```
+ Processing records -- done
```

### Builder API

```cpp
using namespace caramel::prompts;

progress("Uploading files", total_files)
    .width(50)         // bar width in characters (default: 40)
    .fill_char('=')    // filled character (default: '#')
    .empty_char(' ')   // empty character (default: '-')
    .hint("Please wait");
```

### Iteration Helper

The `each` method handles start/advance/finish automatically:

```cpp
ProgressBar bar("Sending emails", 0); // total set by each()

bar.each(recipients.size(), [&](std::size_t i) {
    Mailer::send(recipients[i]);
});
```

### Absolute Progress

```cpp
bar.start();
bar.set(50);       // Jump to 50%
bar.set(75);       // Jump to 75%
bar.finish();
```

### ProgressBar API

| Method | Description |
|--------|-------------|
| `width(size_t)` | Bar width in characters |
| `fill_char(char)` | Character for the filled portion |
| `empty_char(char)` | Character for the unfilled portion |
| `hint(string)` | Additional hint text |
| `start()` | Render at 0% |
| `advance(size_t step = 1)` | Increment by step and re-render |
| `set(size_t value)` | Set absolute progress and re-render |
| `finish()` | Set to 100% and print the done message |
| `each(size_t, fn)` | Iterate with automatic progress tracking |
| `current()` | Return current count |
| `total()` | Return total count |
| `percent()` | Return percentage (0.0–100.0) |

---

## Terminal Abstraction

All prompts accept optional `TerminalOutput*` and `TerminalInput*` pointers. When `nullptr` is passed, the prompt uses `StdoutOutput` and `StdinInput` (real terminal). Inject fake implementations for testing.

```cpp
#include <caramel/prompts/terminal.hpp>
using namespace caramel::prompts;

struct TerminalOutput {
    virtual void write(std::string_view text) = 0;
    virtual void flush() = 0;
};

struct TerminalInput {
    virtual std::string read_line() = 0;
    virtual bool is_interactive() const = 0;
};
```

ANSI escape codes are available in the `caramel::prompts::ansi` namespace:

```cpp
using namespace caramel::prompts::ansi;

std::cout << bold << green << "Success!" << reset << "\n";
std::cout << red  << "Error: something went wrong" << reset << "\n";
std::cout << dim  << "hint text" << reset << "\n";
```

Available colours: `black`, `red`, `green`, `yellow`, `blue`, `magenta`, `cyan`, `white`, `gray`.
Available styles: `bold`, `dim`, `italic`, `underline`.

---

## Testing

Caramel Prompts ships `FakeOutput` and `FakeInput` for deterministic testing without a terminal.

```cpp
#include <caramel/prompts/fake.hpp>
#include <caramel/prompts/text.hpp>
#include <caramel/prompts/confirm.hpp>
using namespace caramel::prompts;

void test_text_prompt_required() {
    FakeOutput out;
    FakeInput  in({"", "Alice"});  // first response empty → retry, second accepted

    auto val = text("Your name?", &out, &in)
                   .required()
                   .ask();

    assert(val == "Alice");
    assert(out.contains("This field is required."));
}

void test_confirm_default() {
    FakeOutput out;
    FakeInput  in({""});  // empty → use default

    bool ok = confirm("Continue?", &out, &in)
                  .default_value(true)
                  .ask();

    assert(ok == true);
}

void test_select() {
    FakeOutput out;
    FakeInput  in({"2"});  // select item 2

    auto lang = select("Language:", {"C++", "Rust", "Go"}, &out, &in).ask();
    assert(lang == "Rust");
}

void test_multiselect() {
    FakeOutput out;
    FakeInput  in({"1,3", ""});  // toggle 1 and 3, then confirm

    auto chosen = multiselect("Choose:", {"A", "B", "C", "D"}, &out, &in).ask();
    assert(chosen.size() == 2);
    assert(chosen[0] == "A");
    assert(chosen[1] == "C");
}
```

### FakeOutput

```cpp
struct FakeOutput : TerminalOutput {
    std::string buffer;        // Accumulates all written text
    void write(std::string_view t) override { buffer += t; }
    void flush() override {}
    void clear() { buffer.clear(); }
    bool contains(std::string_view substr) const;
};
```

### FakeInput

```cpp
struct FakeInput : TerminalInput {
    std::deque<std::string> responses;

    explicit FakeInput(std::initializer_list<std::string> resps);
    void push(std::string s);           // Add more responses at runtime
    std::string read_line() override;   // Pops front; throws if empty
    bool is_interactive() const override { return false; }
};
```

---

## Global Configuration

```cpp
#include <caramel/prompts/config.hpp>
using namespace caramel::prompts;

PromptsConfig& cfg = global_config();

cfg.colors          = true;   // Enable ANSI colour output
cfg.unicode_spinner = true;   // Use braille spinner frames
cfg.table_style     = "ascii"; // "ascii" or "unicode"
cfg.test_mode       = false;  // Set true in CI to suppress prompts
```

Disable colours for CI environments:

```cpp
if (std::getenv("CI")) {
    global_config().colors = false;
    global_config().unicode_spinner = false;
}
```
