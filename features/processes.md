# Process Execution

Caramel provides a fluent interface for running external shell commands via `caramel::Process`. Results carry stdout, stderr, exit code, and convenience methods for success testing.

## Include

```cpp
#include <caramel/process/process.hpp>
using namespace caramel;
```

## Process::run() — Simple Execution

Run a shell command string directly and get a `ProcessResult`:

```cpp
ProcessResult result = Process::run("ls -la /tmp");

result.successful();     // true if exit code == 0
result.failed();         // true if exit code != 0
result.exit_code();      // int: the raw exit code
result.output();         // std::string: everything written to stdout (and stderr, combined)
result.error_output();   // std::string: empty when using popen (stderr merged into stdout)
result.trimmed_output(); // std::string: output with trailing \n / \r stripped
```

### Checking Success

```cpp
auto r = Process::run("git status");
if (r.successful()) {
    std::cout << r.output();
} else {
    std::cerr << "git failed with code " << r.exit_code() << "\n";
}
```

### Throwing on Failure

```cpp
// Throws ProcessFailedException if exit code != 0
Process::run("git pull").throw_if_failed();

// Chain: get the result only if successful
const ProcessResult &r = Process::run("make build").throw_if_failed();
std::cout << "Build output:\n" << r.output() << "\n";
```

`ProcessFailedException` carries the full `ProcessResult`:

```cpp
try {
    Process::run("false").throw_if_failed();
} catch (const ProcessFailedException &e) {
    std::cerr << e.what() << "\n";           // "Process failed with exit code 1: ..."
    int code = e.result().exit_code();        // 1
    std::string out = e.result().output();
}
```

## Fluent Builder: Process::command()

`Process::command()` returns a `PendingProcess` that you can configure before calling `run()`:

```cpp
ProcessResult r = Process::command("git log --oneline -5")
    .path("/home/user/my-repo")     // working directory
    .timeout(30)                    // seconds (default 60)
    .env("GIT_TERMINAL_PROMPT", "0")
    .env("HOME", "/tmp/sandbox")
    .run();

std::cout << r.output() << "\n";
```

### Builder Methods

```cpp
PendingProcess &path(std::string dir);              // set working directory
PendingProcess &timeout(int seconds);               // execution timeout
PendingProcess &env(std::string key, std::string val); // add env variable
PendingProcess &input(std::string stdin_data);      // pipe data to stdin
```

### Examples

```cpp
// Run a migration script from a specific directory
auto result = Process::command("./migrate.sh --env=production")
    .path("/var/www/app")
    .timeout(120)
    .env("DB_PASSWORD", db_password)
    .run();

result.throw_if_failed();

// Compress a file with gzip
auto gz = Process::command("gzip -c /var/log/app.log")
    .timeout(60)
    .run();

if (gz.successful()) {
    write_to_file("/var/log/app.log.gz", gz.output());
}

// Pipe input to a command
auto encoded = Process::command("base64")
    .input("Hello, World!\n")
    .run();

std::cout << encoded.trimmed_output() << "\n";  // "SGVsbG8sIFdvcmxkIQo="
```

## Process Output

```cpp
auto r = Process::run("echo 'line one'; echo 'line two'");

r.output();           // "line one\nline two\n"
r.trimmed_output();   // "line one\nline two"  (trailing newline stripped)

// Split output lines manually
auto lines = caramel::str::split(r.trimmed_output(), "\n");
```

Since `popen` is used, stderr is redirected to stdout by default (`2>&1`). `error_output()` is always empty when using the default backend; it is provided for future drivers that capture stderr separately.

## Exit Codes

```cpp
auto r = Process::run("exit 42");
r.exit_code();      // 42
r.successful();     // false (only 0 is success)
r.failed();         // true
```

## Process Pools (Concurrent Execution)

Run multiple processes concurrently using `caramel::Concurrency` from `caramel/concurrency/pool.hpp`:

```cpp
#include <caramel/concurrency/pool.hpp>
using namespace caramel;

// Run several shell commands concurrently, collect all results
auto results = Concurrency::run<std::function<ProcessResult()>, ProcessResult>({
    []{ return Process::run("sleep 1 && echo task-a"); },
    []{ return Process::run("sleep 1 && echo task-b"); },
    []{ return Process::run("sleep 1 && echo task-c"); },
});
// All three run in parallel; total wall time ~1 second

for (auto &r : results) {
    std::cout << r.trimmed_output() << "\n";
}
```

Alternatively, use a `ThreadPool` manually:

```cpp
ThreadPool pool(4);

auto f1 = pool.submit([]{ return Process::run("ls /tmp").output(); });
auto f2 = pool.submit([]{ return Process::run("ls /var").output(); });
auto f3 = pool.submit([]{ return Process::run("ls /etc").output(); });

pool.wait();

std::cout << f1.get();
std::cout << f2.get();
std::cout << f3.get();
```

## Timeouts

The timeout is set via `.timeout(seconds)` on the `PendingProcess`. The default is 60 seconds. Note: with the `popen` backend the timeout is advisory — the shell command itself must respect it. For hard process timeouts, wrap the command with `timeout`:

```cpp
auto r = Process::command("timeout 10 ./slow-script.sh")
    .timeout(15)   // outer timeout for the wrapper
    .run();

if (r.exit_code() == 124) {
    std::cerr << "Script timed out\n";
}
```

## FakeProcess — Testing

`FakeProcess` lets you define canned responses for commands and assert which commands were invoked, without running any real shell processes.

```cpp
FakeProcess fake;

// Register canned responses (matched by prefix)
fake.add("ls",   ProcessResult{0, "file.txt\ndir/\n",  ""});
fake.add("git",  ProcessResult{0, "On branch main\n",  ""});
fake.add("fail", ProcessResult{1, "",                  "command not found"});

// Install the fake
Process::fake(&fake);

// Now all Process::run() / Process::command().run() calls go through the fake
auto r1 = Process::run("ls /tmp");
r1.output();       // "file.txt\ndir/\n"
r1.successful();   // true

auto r2 = Process::run("git status");
r2.output();       // "On branch main\n"

auto r3 = Process::run("fail");
r3.exit_code();    // 1
r3.failed();       // true

// Assertions
fake.was_ran("ls");                   // true
fake.was_ran("curl");                 // false

Process::assert_ran("ls");            // passes
Process::assert_ran("git");           // passes
Process::assert_not_ran("curl");      // passes
// Process::assert_ran("curl");       // throws std::logic_error

// Inspect all ran commands
for (auto &cmd : fake.ran()) {
    std::cout << "Ran: " << cmd << "\n";
}

// Reset the fake
fake.reset();
fake.ran().empty();   // true

// Restore real processes
Process::fake(nullptr);
```

### Default Fake Response

If no pattern matches, `FakeProcess::run()` returns `ProcessResult{0, "", ""}` (success, no output). This means unregistered commands silently succeed.

```cpp
FakeProcess fake;
Process::fake(&fake);

auto r = Process::run("any-unregistered-command");
r.successful();   // true
r.output();       // ""
```

## ProcessResult Reference

```cpp
class ProcessResult {
public:
    bool        successful() const;       // exit_code == 0
    bool        failed()     const;       // exit_code != 0
    int         exit_code()  const;
    const std::string &output()        const;
    const std::string &error_output()  const;
    std::string trimmed_output()       const;  // strips trailing \n / \r
    const ProcessResult &throw_if_failed() const; // throws ProcessFailedException
};
```

## PendingProcess Reference

```cpp
class PendingProcess {
public:
    PendingProcess &path(std::string dir);
    PendingProcess &timeout(int seconds);
    PendingProcess &env(std::string key, std::string value);
    PendingProcess &input(std::string stdin_data);
    ProcessResult   run() const;
};
```

## Process Facade Reference

```cpp
class Process {
public:
    static ProcessResult    run(const std::string &command);
    static PendingProcess   command(std::string cmd);
    static void             fake(FakeProcess *fp = nullptr);
    static FakeProcess *    current_fake();
    static void             assert_ran(const std::string &pattern);
    static void             assert_not_ran(const std::string &pattern);
};
```
