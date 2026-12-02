# Console Tests

## Overview

Caramel's console testing helpers let you run Artisan-style commands in-process and assert on their output, exit code, and error stream — without spawning a child process or touching the real filesystem.

The `CommandTester` class (in `caramel/testing/console.hpp`) instantiates a command, redirects its stdout and stderr to in-memory string buffers, optionally injects fake stdin, calls `handle()`, and returns a `CommandResult` with assertion methods.

```cpp
#include <caramel/testing/console.hpp>

using namespace caramel::testing;
using namespace caramel::console;
```

---

## CommandResult — The Return Type

Every `CommandTester` call returns a `CommandResult`:

```cpp
class CommandResult {
public:
    int         exit_code()    const;   // raw exit code from handle()
    std::string output()       const;   // captured stdout
    std::string error_output() const;   // captured stderr
    bool        ok()           const;   // exit_code() == 0

    // Assertions (throw std::logic_error on failure)
    const CommandResult &assert_ok()                                    const;
    const CommandResult &assert_failed()                                const;
    const CommandResult &assert_exit_code(int expected)                 const;
    const CommandResult &assert_output_contains(const std::string &str) const;
    const CommandResult &assert_output_missing(const std::string &str)  const;
    const CommandResult &assert_stdout_contains(const std::string &str) const;
    const CommandResult &assert_stderr_contains(const std::string &str) const;
    const CommandResult &dump()                                         const;
};
```

> **C++ Note:** `assert_output_contains()` searches both stdout and stderr simultaneously. Use `assert_stdout_contains()` or `assert_stderr_contains()` when you need to distinguish between the two streams. This matches the convention that `line()` and `info()` write to stdout while `error()` writes to stderr.

---

## Writing a Testable Command

Commands must derive from `caramel::console::Command` and implement `name()`, `description()`, and `handle()`. Optionally override `setup()` to declare arguments, options, and flags:

```cpp
#include <caramel/console/command.hpp>

struct GreetCommand : caramel::console::Command {
    std::string greeting;
    std::string target;
    bool        loud{false};

    std::string name()        const override { return "greet"; }
    std::string description() const override { return "Greet someone"; }

    void setup(CommandDef &def) override {
        def.add_argument("target",       target,   "Who to greet").optional("World");
        def.add_option("--greeting,-g",  greeting, "Greeting word", "Hello");
        def.add_flag("--loud,-L",        loud,     "UPPERCASE output");
    }

    int handle() override {
        std::string msg = greeting + ", " + target + "!";
        if (loud)
            for (auto &c : msg) c = static_cast<char>(std::toupper(c));
        line(msg);
        return 0;
    }
};
```

---

## Running Commands in Tests

### run\<Cmd\>() — Type-Based Dispatch

The simplest form: instantiate and run a command type with no arguments:

```cpp
CommandTester tester;
auto result = tester.run<GreetCommand>();
result.assert_ok();
result.assert_output_contains("Hello, World!");   // uses defaults
```

### run_with_args\<Cmd\>() — With CLI Arguments

Pass a `std::vector<std::string>` that mirrors what a user would type after the command name:

```cpp
CommandTester tester;

// Pass a positional argument
auto r1 = tester.run_with_args<GreetCommand>({"Alice"});
r1.assert_ok();
r1.assert_output_contains("Hello, Alice!");

// Pass a named option
auto r2 = tester.run_with_args<GreetCommand>({"--greeting", "Hi", "Bob"});
r2.assert_ok();
r2.assert_output_contains("Hi, Bob!");

// Pass a flag
auto r3 = tester.run_with_args<GreetCommand>({"--loud", "Eve"});
r3.assert_ok();
r3.assert_output_contains("HELLO, EVE!");
r3.assert_output_missing("Hello, Eve!");   // lowercase must NOT appear
```

### call() — With an Existing Instance

Use `call()` when the command requires constructor arguments or you want to inspect its state after running:

```cpp
struct MigrateCommand : caramel::console::Command {
    caramel::db::Connection &conn;
    int migrations_run{0};

    explicit MigrateCommand(caramel::db::Connection &c) : conn(c) {}

    std::string name()        const override { return "migrate"; }
    std::string description() const override { return "Run database migrations"; }

    int handle() override {
        // ... run migrations ...
        migrations_run = 3;
        line("Migrated 3 tables.");
        return 0;
    }
};

static void test_migration_command() {
    caramel::db::Connection conn(":memory:");
    MigrateCommand cmd(conn);

    CommandTester tester;
    auto result = tester.call(cmd);

    result.assert_ok();
    result.assert_output_contains("Migrated 3 tables.");
    require(cmd.migrations_run == 3, "command state accessible");
}
```

---

## assertExitCode()

```cpp
CommandTester tester;

// A command that returns 0
auto ok = tester.run<HelloCommand>();
ok.assert_exit_code(0);
ok.assert_ok();          // alias for assert_exit_code(0)

// A command that returns 1
auto fail = tester.run<FailingCommand>();
fail.assert_exit_code(1);
fail.assert_failed();    // any non-zero

// Specific error codes
auto r = tester.run<ValidationCommand>();
r.assert_exit_code(2);   // common convention: 2 = invalid arguments
```

A mismatch throws `std::logic_error` with the actual exit code and captured output:

```
CommandResult: expected exit code 99 but got 0
Output: Hello, World!
Error:
```

---

## Asserting Output

### assert_output_contains() — Stdout or Stderr

Searches both stdout and stderr. This is the most common assertion:

```cpp
struct ReportCommand : caramel::console::Command {
    std::string name()        const override { return "report"; }
    std::string description() const override { return "Print a report"; }
    int handle() override {
        info("Processing...");
        line("Users: 42");
        line("Orders: 15");
        line("Revenue: $1,234");
        return 0;
    }
};

CommandTester tester;
auto result = tester.run<ReportCommand>();

result.assert_ok()
    .assert_output_contains("Users: 42")
    .assert_output_contains("Orders: 15")
    .assert_output_contains("Revenue: $1,234")
    .assert_output_missing("Error")
    .assert_output_missing("Exception");
```

### assert_stdout_contains() / assert_stderr_contains()

For stream-specific assertions:

```cpp
struct MixedOutputCommand : caramel::console::Command {
    std::string name()        const override { return "mixed"; }
    std::string description() const override { return "Writes to both streams"; }
    int handle() override {
        line("Processed 10 records.");   // stdout
        error("Skipped 2 invalid rows"); // stderr
        return 1;
    }
};

CommandTester tester;
auto result = tester.run<MixedOutputCommand>();

result.assert_failed();
result.assert_stdout_contains("Processed 10 records.");
result.assert_stderr_contains("Skipped 2 invalid rows");

// assert_output_contains finds either
result.assert_output_contains("Processed");
result.assert_output_contains("Skipped");
```

### Table Output

Commands that render tables with `table(headers, rows)` produce formatted text. Assert on column headers and cell values:

```cpp
struct UserTableCommand : caramel::console::Command {
    std::string name()        const override { return "users:table"; }
    std::string description() const override { return "Show users"; }
    int handle() override {
        table({"Name", "Email", "Role"}, {
            {"Alice", "alice@example.com", "admin"},
            {"Bob",   "bob@example.com",   "user"},
        });
        return 0;
    }
};

CommandTester tester;
auto result = tester.run<UserTableCommand>();

result.assert_ok()
    .assert_output_contains("Name")
    .assert_output_contains("Email")
    .assert_output_contains("Alice")
    .assert_output_contains("alice@example.com")
    .assert_output_contains("admin")
    .assert_output_contains("Bob");
```

---

## Testing Interactive Commands

Commands that prompt for input use `ask()`, `confirm()`, and similar methods that read from stdin. Supply fake stdin with `with_stdin()`:

```cpp
struct SetupCommand : caramel::console::Command {
    std::string name()        const override { return "setup"; }
    std::string description() const override { return "Interactive setup"; }
    int handle() override {
        std::string nm    = ask("What is your name?", "Guest");
        std::string email = ask("What is your email?", "user@example.com");
        line("Setting up for: " + nm + " <" + email + ">");
        return 0;
    }
};

CommandTester tester;

// Supply multiple lines of input (one per prompt)
auto result = tester.with_stdin("Alice\nalice@example.com\n")
                    .run<SetupCommand>();

result.assert_ok();
result.assert_output_contains("Alice <alice@example.com>");
```

### Default Values

When stdin provides only a newline (empty input), `ask()` returns its default:

```cpp
CommandTester tester;
auto result = tester.with_stdin("\n\n")   // empty for both prompts
                    .run<SetupCommand>();

result.assert_ok();
result.assert_output_contains("Guest <user@example.com>");
```

> **C++ Note:** `with_stdin()` stores the data in a `std::istringstream`. After the command runs, the stored data is cleared (`stdin_data_.reset()`), so each `CommandTester` can be reused across multiple tests with independent stdin.

### Confirmation Prompts

```cpp
struct DestructiveCommand : caramel::console::Command {
    std::string name()        const override { return "db:wipe"; }
    std::string description() const override { return "Wipe the database"; }
    int handle() override {
        bool confirmed = confirm("This will delete all data. Continue?", false);
        if (!confirmed) {
            line("Aborted.");
            return 1;
        }
        line("Database wiped.");
        return 0;
    }
};

// User types "yes"
{
    CommandTester tester;
    auto result = tester.with_stdin("yes\n").run<DestructiveCommand>();
    result.assert_ok();
    result.assert_output_contains("Database wiped.");
}

// User presses Enter (uses default: false)
{
    CommandTester tester;
    auto result = tester.with_stdin("\n").run<DestructiveCommand>();
    result.assert_failed();
    result.assert_output_contains("Aborted.");
}
```

---

## PendingCommand — Fluent Builder

`PendingCommand<Cmd>` provides a fluent alternative to `run_with_args` for building argument lists incrementally:

```cpp
CommandTester tester;

PendingCommand<GreetCommand> pending(tester);
auto result = pending
    .with_argument("Charlie")          // positional arg
    .with_option("--greeting", "Hey")  // --option value
    .with_flag("--loud")               // boolean flag
    .run();

result.assert_ok();
result.assert_output_contains("HEY, CHARLIE!");
```

Combining `with_input()` with `PendingCommand`:

```cpp
CommandTester tester;
PendingCommand<SetupCommand> pending(tester);
auto result = pending
    .with_input("Dave\ndave@example.com\n")
    .run();
result.assert_output_contains("Dave <dave@example.com>");
```

---

## Exception Handling

If `handle()` throws an unhandled exception, `CommandTester` catches it, writes the exception message to stderr, and returns exit code `1`:

```cpp
struct ThrowingCommand : caramel::console::Command {
    std::string name()        const override { return "throw"; }
    std::string description() const override { return "Always throws"; }
    int handle() override {
        throw std::runtime_error("something went very wrong");
    }
};

CommandTester tester;
auto result = tester.run<ThrowingCommand>();

result.assert_failed();
result.assert_exit_code(1);
result.assert_stderr_contains("something went very wrong");
```

> **C++ Note:** The `CommandTester` wraps `handle()` in a `try/catch(...)` block. `std::exception` subclasses have their `.what()` message written to stderr. Unknown exceptions produce "Unknown exception". This prevents one bad command from crashing the whole test binary.

---

## Testing Generate Commands

Commands from `make:*` families create files. Use a temporary directory and inspect the filesystem:

```cpp
#include <caramel/console/command.hpp>
#include <caramel/testing/console.hpp>
#include <filesystem>

namespace fs = std::filesystem;

struct TempDir {
    fs::path path;
    TempDir() : path(fs::temp_directory_path() / ("caramel_test_" +
                     std::to_string(std::chrono::system_clock::now()
                                        .time_since_epoch().count()))) {
        fs::create_directories(path);
    }
    ~TempDir() { fs::remove_all(path); }
};

struct MakeModelCommand : caramel::console::Command {
    fs::path output_dir;
    std::string model_name;

    std::string name()        const override { return "make:model"; }
    std::string description() const override { return "Create a model"; }

    void setup(CommandDef &def) override {
        def.add_argument("name", model_name, "Model name");
    }

    int handle() override {
        auto file = output_dir / (model_name + ".hpp");
        std::ofstream ofs(file);
        ofs << "struct " << model_name << " {};";
        line("Created: " + file.string());
        return 0;
    }
};

static void test_make_model() {
    TempDir tmp;

    MakeModelCommand cmd;
    cmd.output_dir = tmp.path;

    caramel::testing::CommandTester tester;
    auto result = tester.run_with_args<MakeModelCommand>({"Product"});

    result.assert_ok();
    result.assert_output_contains("Created:");
    require(fs::exists(tmp.path / "Product.hpp"), "file was generated");
}
```

---

## dump() — Debugging

When a test fails unexpectedly, call `dump()` to print captured output to `std::cout`:

```cpp
auto result = tester.run<ComplexCommand>();
result.dump();   // prints stdout, stderr, and exit code
result.assert_ok();
```

Output format:

```
=== stdout ===
Processing item 1...
Processing item 2...

=== stderr ===

=== exit code: 0 ===
```

---

## Quick Reference

```cpp
#include <caramel/testing/console.hpp>

CommandTester tester;

// Basic run (no args)
auto r = tester.run<MyCommand>();

// Run with CLI args
auto r2 = tester.run_with_args<MyCommand>({"arg1", "--flag", "--opt", "val"});

// Run an instance (for constructor-arg commands)
MyCommand cmd(dependency);
auto r3 = tester.call(cmd);

// Interactive input
auto r4 = tester.with_stdin("input\n").run<PromptCommand>();

// Fluent builder
PendingCommand<MyCommand> p(tester);
auto r5 = p.with_argument("val")
           .with_option("--key", "value")
           .with_flag("--verbose")
           .with_input("user input\n")
           .run();

// Assertions
r.assert_ok();                              // exit code == 0
r.assert_failed();                          // exit code != 0
r.assert_exit_code(2);                      // specific code
r.assert_output_contains("text");           // stdout or stderr
r.assert_output_missing("text");            // absent from both
r.assert_stdout_contains("text");           // stdout only
r.assert_stderr_contains("text");           // stderr only
r.dump();                                   // print for debugging

// Accessors
r.exit_code();     // int
r.output();        // std::string (stdout)
r.error_output();  // std::string (stderr)
r.ok();            // bool
```
