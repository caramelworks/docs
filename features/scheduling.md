# Task Scheduling

Caramel's task scheduler lets you fluently define recurring tasks — shell commands, closures, or job dispatches — using a cron-based `Schedule` class. Tasks are registered with frequency methods and evaluated each time `caramel schedule:run` is invoked.

## Namespace and Include

```cpp
#include <caramel/console/schedule.hpp>
using namespace caramel::console;
```

## Defining a Schedule

Create a `Schedule` instance and register events using `call()` (for closures) or `command()` (for shell commands):

```cpp
Schedule schedule;

// Closure task
schedule.call([]{ std::cout << "Heartbeat\n"; })
        .every_minute()
        .description("heartbeat");

// Shell command task
schedule.command("php artisan emails:send")
        .daily()
        .description("Send daily email digest");

// Another closure
schedule.call([]{ /* clean up temp files */ })
        .weekly()
        .description("Weekly cleanup");
```

## Frequency Methods

### Minute-level

```cpp
event.every_minute();           // * * * * *
event.every_two_minutes();      // */2 * * * *
event.every_five_minutes();     // */5 * * * *
event.every_ten_minutes();      // */10 * * * *
event.every_fifteen_minutes();  // */15 * * * *
event.every_thirty_minutes();   // */30 * * * *
```

### Hourly

```cpp
event.hourly();                 // 0 * * * *  (at :00 of every hour)
event.hourly_at(15);            // 15 * * * * (at :15 of every hour)
event.hourly_at(30);            // 30 * * * *
```

### Daily

```cpp
event.daily();                  // 0 0 * * *  (midnight every day)
event.daily_at("09:00");        // 0 9 * * *
event.daily_at("14:30");        // 30 14 * * *
event.twice_daily(1, 13);       // 0 1,13 * * * (1am and 1pm)
```

### Weekly

```cpp
event.weekly();                 // 0 0 * * 0  (Sunday midnight)
event.weekly_on(1);             // Monday midnight
event.weekly_on(1, "08:00");    // Monday at 08:00
event.weekly_on(5, "17:00");    // Friday at 17:00

// Day-of-week helpers
event.sundays();
event.mondays();
event.tuesdays();
event.wednesdays();
event.thursdays();
event.fridays();
event.saturdays();

// Weekdays only (Mon–Fri) or weekends only
event.weekdays();               // 0 0 * * 1-5
event.weekends();               // 0 0 * * 0,6
```

### Monthly and Yearly

```cpp
event.monthly();                // 0 0 1 * *  (1st of each month, midnight)
event.monthly_on(15);           // 0 0 15 * * (15th of each month)
event.monthly_on(15, "10:00"); // 10th at 10:00

event.quarterly();              // 0 0 1 1,4,7,10 * (1st of Jan, Apr, Jul, Oct)

event.yearly();                 // 0 0 1 1 *  (Jan 1st, midnight)
event.yearly_on(6, 1);          // June 1st, midnight
event.yearly_on(12, 25, "00:00"); // Christmas midnight
```

### Raw Cron Expressions

```cpp
// Provide any valid 5-field cron expression directly
event.cron("0,30 9-17 * * 1-5");   // at :00 and :30 during business hours Mon-Fri
event.cron("*/10 8 * * *");          // every 10 minutes starting at 8am
event.cron("0 0 L * *");             // not supported (L not in parser)
```

The cron parser supports:
- `*` — any value
- `N` — specific value
- `*/N` — every N steps
- `N-M` — inclusive range
- `N,M,...` — comma-separated list
- Combinations: `0,30`, `1-5`, `*/15`

## Timing: at() / dailyAt()

`daily_at()` accepts `"HH:MM"` strings:

```cpp
schedule.call([]{ /* generate report */ })
        .daily_at("07:30")
        .description("Morning report");

schedule.call([]{ /* backup */ })
        .daily_at("23:45")
        .description("Nightly backup");
```

## Conditions: when() and skip()

Conditionally run an event using `when()` (run only if predicate returns `true`) or `skip()` (skip if predicate returns `true`):

```cpp
bool maintenance_mode = false;

schedule.call([]{ /* sync data */ })
        .every_minute()
        .when([&]{ return !maintenance_mode; })
        .description("Data sync — skipped in maintenance");

schedule.call([]{ /* expensive report */ })
        .daily_at("03:00")
        .skip([&]{ return maintenance_mode; })
        .description("Skip during maintenance");

// Multiple conditions: all must pass
schedule.call([]{ /* work */ })
        .hourly()
        .when([&]{ return has_work_to_do(); })
        .when([&]{ return !is_rate_limited(); });
```

## Metadata: description() and name()

```cpp
schedule.call([]{ /* ... */ })
        .daily()
        .name("daily-report")
        .description("Generate and email the daily analytics report");
```

Access metadata on `Event` objects:

```cpp
for (const auto &event : schedule.events()) {
    std::cout << event.get_name() << ": " << event.get_description() << "\n";
}
```

## Running the Scheduler

### run() — against the current local time

```cpp
// Run all events that are due right now
int ran = schedule.run();
std::cout << ran << " events fired\n";
```

### run_at() — against a specific time (useful in tests)

```cpp
std::tm t{};
t.tm_min  = 30;
t.tm_hour = 9;
t.tm_mday = 1;
t.tm_mon  = 0;   // January (0-based)
t.tm_wday = 1;   // Monday

int ran = schedule.run_at(t);
```

### Custom Clock (dependency injection for testing)

`Schedule::run()` accepts an optional clock object with a `now_local()` method:

```cpp
struct FixedClock {
    std::tm fixed;
    std::tm now_local() const { return fixed; }
};

FixedClock clock;
clock.fixed.tm_min  = 0;
clock.fixed.tm_hour = 9;
clock.fixed.tm_wday = 1;  // Monday

int ran = schedule.run(clock);
```

The default `SystemClock` calls `localtime_r` for the current wall-clock time.

## Preventing Overlaps: on_one_server()

Mark an event to avoid running on more than one server in a distributed deployment (the flag is stored on the `Event`; actual distributed locking depends on your infrastructure):

```cpp
schedule.call([]{ /* generate global report */ })
        .daily_at("02:00")
        .on_one_server()
        .description("Global report (run on one server only)");
```

## Running in Background

```cpp
schedule.call([]{ /* long running */ })
        .daily()
        .run_in_background()   // flag: execute asynchronously
        .description("Async nightly job");
```

Note: `run_in_background()` sets a flag on the event. It is the scheduler runner's responsibility to honor it (e.g. spawn a thread).

## Full Example

```cpp
#include <caramel/console/schedule.hpp>
using namespace caramel::console;

void define_schedule(Schedule &schedule) {
    // Heartbeat: every minute
    schedule.call([]{ ping_monitoring_service(); })
            .every_minute()
            .name("heartbeat")
            .description("Monitoring ping");

    // Email digest: 8am on weekdays only
    schedule.call([]{ send_email_digest(); })
            .daily_at("08:00")
            .weekdays()
            .when([&]{ return email_service_available(); })
            .description("Daily email digest");

    // Weekly report: Monday at 9am
    schedule.call([]{ generate_weekly_report(); })
            .weekly_on(1, "09:00")
            .on_one_server()
            .description("Weekly analytics report");

    // Log cleanup: 1st of each month at 3am
    schedule.call([]{ rotate_logs(); })
            .monthly_on(1, "03:00")
            .description("Monthly log rotation");

    // Shell command: run artisan migrations
    schedule.command("./caramel migrate --force")
            .daily_at("04:00")
            .skip([&]{ return is_maintenance(); })
            .description("Nightly migration run");
}

int main() {
    Schedule schedule;
    define_schedule(schedule);
    std::cout << "Events registered: " << schedule.count() << "\n";
    int fired = schedule.run();
    std::cout << "Fired: " << fired << "\n";
}
```

## CronExpression

You can use `CronExpression` standalone to evaluate schedules:

```cpp
auto expr = CronExpression::parse("*/5 9-17 * * 1-5");

std::tm t{};
t.tm_min  = 15;
t.tm_hour = 10;
t.tm_wday = 2;  // Tuesday
bool due = expr.matches(t);  // true
```

## CLI

```bash
# Trigger the scheduler (run from cron every minute)
./caramel schedule:run

# List all registered scheduled events
./caramel schedule:list
```

Add this to your system crontab to run the scheduler every minute:

```cron
* * * * * /path/to/app/caramel schedule:run >> /var/log/caramel-schedule.log 2>&1
```
