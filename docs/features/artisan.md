# Artisan CLI

Caramel ships with a built-in command-line interface called `caramel`. It provides generators for every framework component, database management commands, and a runner for custom application commands — closely mirroring Laravel's `artisan` CLI.

---

## Running Commands

After building the framework the CLI binary is located at `./caramel` in the framework root. For application projects it is copied to the project root during scaffolding.

```bash
# General form
./caramel <command> [arguments] [options]

# List all registered commands
./caramel --help

# Run against a specific application directory
./caramel --app /path/to/my-app <command>
```

---

## Available Commands

### Code Generators

All `make:*` commands generate a stub file in the appropriate `app/` subdirectory.

| Command | Output path | Description |
|---|---|---|
| `make:channel` | `app/Broadcasting/<Name>.hpp` | Broadcast channel class |
| `make:command` | `app/Console/Commands/<Name>.hpp` | Custom CLI command |
| `make:controller` | `app/Http/Controllers/<Name>Controller.hpp` | HTTP controller class |
| `make:event` | `app/Events/<Name>.hpp` | Event class |
| `make:exception` | `app/Exceptions/<Name>.hpp` | Exception class |
| `make:factory` | `database/factories/<Name>Factory.hpp` | Model factory |
| `make:job` | `app/Jobs/<Name>.hpp` | Queued job class |
| `make:listener` | `app/Listeners/<Name>.hpp` | Event listener class |
| `make:mail` | `app/Mail/<Name>.hpp` | Mailable class |
| `make:middleware` | `app/Http/Middleware/<Name>Middleware.hpp` | HTTP middleware callable |
| `make:migration` | `database/migrations/<timestamp>_<name>.hpp` | Schema migration file |
| `make:model` | `app/Models/<Name>.hpp` | Eloquent-style ORM model |
| `make:notification` | `app/Notifications/<Name>.hpp` | Notification class |
| `make:policy` | `app/Policies/<Name>Policy.hpp` | Authorization policy |
| `make:provider` | `app/Providers/<Name>ServiceProvider.hpp` | Service provider class |
| `make:request` | `app/Http/Requests/<Name>.hpp` | Form request class |
| `make:resource` | `app/Http/Resources/<Name>Resource.hpp` | API resource transformer |
| `make:rule` | `app/Rules/<Name>.hpp` | Validation rule class |
| `make:seeder` | `database/seeders/<Name>Seeder.hpp` | Database seeder class |
| `make:test` | `tests/<Name>Test.cpp` | Test file |

```bash
./caramel make:controller UserController
./caramel make:model Post -m        # -m also generates a migration
./caramel make:migration create_posts_table
./caramel make:event OrderShipped
./caramel make:listener SendShipmentNotification
./caramel make:mail WelcomeMail
./caramel make:notification InvoicePaid
./caramel make:resource PostResource
./caramel make:request StorePostRequest
```

### Database Commands

```bash
# Run all pending migrations
./caramel migrate

# Rollback the last batch of migrations
./caramel migrate:rollback

# Drop all tables and re-run all migrations from scratch
./caramel migrate:fresh

# Show the status of all migrations (run / pending)
./caramel migrate:status

# Roll back every migration (down to baseline)
./caramel migrate:reset

# Run all database seeders
./caramel db:seed

# Drop all tables without running migrations
./caramel db:wipe
```

### Route Commands

```bash
# Display all registered routes
./caramel route:list

# Cache the route table for faster boot
./caramel route:cache

# Remove the route cache
./caramel route:clear
```

Output format:

```
+--------+-----------+------------------+--------------------------+
| Method | URI       | Name             | Middleware               |
+--------+-----------+------------------+--------------------------+
| GET    | /         | home             |                          |
| POST   | /login    | login            | throttle                 |
| GET    | /users    | users.index      | auth                     |
+--------+-----------+------------------+--------------------------+
```

### Configuration Commands

```bash
# Cache the configuration files for faster boot
./caramel config:cache

# Remove the cached configuration
./caramel config:clear
```

### Cache & Optimization Commands

```bash
# Flush the application cache
./caramel cache:clear

# Clear compiled view files
./caramel view:clear

# Cache config and other framework resources
./caramel optimize

# Remove all optimization caches
./caramel optimize:clear
```

### Queue Commands

```bash
# Start a queue worker (processes jobs continuously)
./caramel queue:work
```

### Scheduler Commands

```bash
# Run all scheduled tasks that are due now (invoke from cron)
./caramel schedule:run
```

Add this to your system crontab to run the scheduler every minute:

```cron
* * * * * cd /path/to/app && ./caramel schedule:run >> /dev/null 2>&1
```

### Maintenance Mode

```bash
# Put the application into maintenance mode
./caramel down --message "Upgrading..." --retry 60

# Bring the application back online
./caramel up
```

### Storage & Environment

```bash
# Create the public/storage symlink
./caramel storage:link

# Display the current application environment
./caramel env

# Display an inspiring quote
./caramel inspire
```

### Key Generation

```bash
# Generate a new application encryption key and write it to .env
./caramel key:generate
```

---

## Writing Custom Commands

Generate the command stub with:

```bash
./caramel make:command SendDigestEmails
```

This creates `app/Console/Commands/SendDigestEmails.hpp`. Open it and implement the three virtual methods:

```cpp
#pragma once
#include <caramel/console/command.hpp>

class SendDigestEmails : public caramel::console::Command {
public:
    // The name used on the CLI: ./caramel emails:digest
    std::string name() const override { return "emails:digest"; }

    // Description shown in ./caramel --help
    std::string description() const override {
        return "Send the weekly digest email to all subscribers";
    }

    // Declare arguments, options, and flags (called before handle)
    void setup(caramel::console::CommandDef &def) override {
        def.add_argument("list", list_, "Mailing list slug");
        def.add_option("--limit,-l", limit_, "Maximum recipients", "100");
        def.add_flag("--dry-run,-d", dry_run_, "Preview without sending");
    }

    // Command logic; return 0 for success, non-zero for failure
    int handle() override {
        info("Sending digest for list: " + list_);

        if (dry_run_) {
            warn("Dry-run mode — no emails will be sent.");
        }

        int max = std::stoi(limit_);
        // ... query subscribers, dispatch mail jobs ...

        line("Done. Sent to " + std::to_string(max) + " recipients.");
        return 0;
    }

private:
    std::string list_;
    std::string limit_;
    bool        dry_run_ = false;
};
```

Register the command in your application bootstrap:

```cpp
app.command<SendDigestEmails>();
```

---

## Command Structure

A command class inherits from `caramel::console::Command` and overrides four members:

| Member | Required | Description |
|---|---|---|
| `name()` | Yes | CLI name, e.g. `"emails:digest"` or `"greet"` |
| `description()` | Yes | One-line help text shown in the command list |
| `setup(CommandDef &)` | No | Declare inputs — called before `handle()` |
| `handle()` | Yes | Command body; return 0 for success |

---

## Input: Arguments and Options

Inputs are declared inside `setup` using the `CommandDef` reference:

### Positional Arguments

```cpp
void setup(caramel::console::CommandDef &def) override {
    // Required positional argument
    def.add_argument("name", name_, "The user's name");

    // Optional positional argument with default
    def.add_argument("role", role_, "User role").optional("viewer");
}
```

Usage:

```bash
./caramel users:create Alice admin
./caramel users:create Alice          # role defaults to "viewer"
```

### Named Options

```cpp
void setup(caramel::console::CommandDef &def) override {
    // --output or -o  (comma-separated aliases)
    def.add_option("--output,-o", output_, "Output format", "table");

    // --count (long form only)
    def.add_option("--count", count_, "Number of records", "10");
}
```

Usage:

```bash
./caramel report:generate --output=json --count=50
./caramel report:generate --output json -count 50
./caramel report:generate -o csv
```

### Boolean Flags

```cpp
void setup(caramel::console::CommandDef &def) override {
    def.add_flag("--verbose,-v", verbose_, "Enable verbose output");
    def.add_flag("--force,-f",   force_,   "Skip confirmation prompts");
}
```

Usage:

```bash
./caramel migrate:fresh --force
./caramel db:seed -v
```

---

## Output Helpers

Inside `handle()` use the inherited output helpers. All write to `stdout`; `error` writes to `stderr`:

```cpp
int handle() override {
    line("Plain text output");
    info("Informational message");     // prefixed with "INFO  "
    warn("Warning message");           // prefixed with "WARN  "
    error("Something went wrong");     // prefixed with "ERROR " → stderr
    newline();                         // blank line
    return 0;
}
```

### Table Output

```cpp
int handle() override {
    table(
        {"ID", "Name", "Email"},
        {
            {"1", "Alice", "alice@example.com"},
            {"2", "Bob",   "bob@example.com"},
        }
    );
    return 0;
}
```

Output:

```
+----+-------+-------------------+
| ID | Name  | Email             |
+----+-------+-------------------+
| 1  | Alice | alice@example.com |
| 2  | Bob   | bob@example.com   |
+----+-------+-------------------+
```

Columns are auto-sized to fit the widest value.

### Progress Bar

```cpp
int handle() override {
    auto items = get_all_records();
    auto bar = create_progress(items.size());

    for (const auto &item : items) {
        process(item);
        bar.advance();
    }

    bar.finish();
    return 0;
}
```

The progress bar renders inline using `\r` to update in place:

```
[=============>                ] 350/1000
```

---

## Interactive Input

Commands can prompt the user during execution:

```cpp
int handle() override {
    // Free-form text input with optional default
    std::string name = ask("What is your name?", "Guest");

    // Yes/no confirmation (default = false = "N")
    bool confirmed = confirm("Are you sure?", false);
    if (!confirmed) {
        line("Aborted.");
        return 1;
    }

    // Multiple-choice selection
    std::string env = choice("Which environment?",
                             {"local", "staging", "production"}, 0);

    // Or get the numeric index
    int idx = choice_index("Pick a database",
                           {"sqlite", "mysql", "postgres"}, 0);

    info("Selected: " + env);
    return 0;
}
```

---

## Calling Commands Programmatically

Register and call commands from within other code:

```cpp
// Registration
app.command<MigrateCommand>();
app.command<SeedCommand>();

// Run a command by name from another context
// (e.g. from a test or another command)
int exit_code = app.call("migrate", {"--force"});
```

Commands can also be instantiated and invoked directly in tests by redirecting their streams:

```cpp
MyCommand cmd;
std::ostringstream out, err;
cmd.set_output(out, err);

// Simulate argv for argument parsing
const char *argv[] = {"caramel", "my:command", "arg1", "--flag"};
caramel::console::CommandDef def;
cmd.setup(def);
def.parse(4, const_cast<char **>(argv), 2);

int rc = cmd.handle();
// Inspect out.str() for output
```
