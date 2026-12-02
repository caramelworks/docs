# Caramel Pint

Caramel Pint is an opinionated C++ code formatter for Caramel projects. It wraps
[`clang-format`](https://clang.llvm.org/docs/ClangFormat.html) and exposes a simple,
programmatic API for formatting source files, verifying style in CI, and configuring
per-project rules — mirroring the experience of Laravel Pint for PHP projects.

> **C++ Note:** Laravel Pint is built on PHP CS Fixer and operates on PHP source
> files. Caramel Pint delegates all AST-level formatting to `clang-format`, which
> must be present on the system. Pint's role is to discover the binary, assemble
> the correct style string from the active preset and rule overrides, and drive the
> formatting run.

---

## Installation

Install the package via the Caramel CLI:

```bash
caramel install pint
```

This registers `caramel::pint::PintServiceProvider` in your application and publishes
a `config/pint.hpp` stub that you can edit to customise behaviour.

### System Requirement: clang-format

`clang-format` must be installed on the host. Caramel Pint automatically probes
common versioned names (`clang-format-18` through `clang-format-14`, then
`clang-format`) in `PATH` order, preferring the newest version found.

```bash
# Debian / Ubuntu
sudo apt install clang-format

# macOS (Homebrew)
brew install clang-format

# Verify
clang-format --version
```

You may also specify an exact binary path in the configuration (see
[Configuration](#configuration)).

### CMake Integration

Add the package to your project's `CMakeLists.txt`:

```cmake
find_package(CaramelPint CONFIG REQUIRED)
target_link_libraries(my_app PRIVATE Caramel::pint)
```

---

## Running Pint

### Format a Directory

```cpp
#include <caramel/pint/pint.hpp>   // umbrella header

#include <iostream>

int main() {
    // Construct a Formatter with default configuration (Caramel preset).
    caramel::pint::Formatter formatter;

    // Format all matching files under src/ recursively.
    caramel::pint::RunResult result = formatter.format_directory("src/");

    std::cout << result.changed_count << " file(s) reformatted.\n";

    return result.all_ok() ? 0 : 1;
}
```

### Format an Explicit List of Files

```cpp
#include <caramel/pint/pint.hpp>

#include <iostream>
#include <vector>

int main() {
    using namespace caramel::pint;

    Formatter formatter;

    std::vector<std::string> files = {
        "src/main.cpp",
        "include/app/kernel.hpp",
    };

    RunResult result = formatter.format_files(files);

    for (const FormatResult& fr : result.files) {
        if (!fr.ok) {
            std::cerr << "ERROR  " << fr.file << ": " << fr.error << "\n";
        } else if (fr.changed) {
            std::cout << "FIXED  " << fr.file << "\n";
        } else {
            std::cout << "OK     " << fr.file << "\n";
        }
    }

    return result.all_ok() ? 0 : 1;
}
```

### Format a Single File

```cpp
using namespace caramel::pint;

Formatter formatter;
FormatResult fr = formatter.format_file("src/controllers/user_controller.cpp");

if (!fr.ok) {
    throw std::runtime_error("Formatting failed: " + fr.error);
}

if (fr.changed) {
    std::cout << "Reformatted: " << fr.file << "\n";
}
```

### Artisan Command

After installing the package, Pint registers a `pint` Artisan command:

```bash
# Format all source files
./caramel pint

# Check only — do not write files (exits non-zero if any file would change)
./caramel pint --check

# Format files matching a path prefix
./caramel pint src/controllers/
```

---

## Configuration

After running `caramel install pint`, edit the published `config/pint.hpp` stub:

```cpp
#include <caramel/pint/config.hpp>

inline caramel::pint::PintConfig configure_pint() {
    caramel::pint::PintConfig cfg;

    // Choose a preset (see Presets section below).
    cfg.preset = caramel::pint::Preset::Caramel;

    // Override the column limit imposed by the preset.
    cfg.rules = {"ColumnLimit: 120"};

    // Restrict formatting to .cpp and .hpp files (default also includes .h).
    cfg.include_patterns = {"**/*.cpp", "**/*.hpp"};

    // Exclude generated and third-party directories.
    cfg.exclude_patterns = {"build/**", "vendor/**", "third_party/**", ".git/**"};

    // Emit the name of each file as it is processed.
    cfg.verbose = true;

    return cfg;
}
```

Pass the configuration when constructing a `Formatter`:

```cpp
using namespace caramel::pint;

PintConfig cfg = configure_pint();
Formatter  formatter(cfg);

formatter.format_directory("src/");
```

### PintConfig Fields

| Field                | Type                        | Default                                    | Description                                      |
|----------------------|-----------------------------|--------------------------------------------|--------------------------------------------------|
| `preset`             | `Preset`                    | `Preset::Caramel`                          | Base formatting style (see Presets)              |
| `clang_format_path`  | `std::string`               | `""` (auto-detect)                         | Explicit path to the `clang-format` binary       |
| `include_patterns`   | `std::vector<std::string>`  | `{"**/*.cpp", "**/*.hpp", "**/*.h"}`       | Glob patterns for files to format                |
| `exclude_patterns`   | `std::vector<std::string>`  | `{"build/**", "vendor/**", ".git/**"}`     | Glob patterns for files to skip                  |
| `rules`              | `std::vector<std::string>`  | `{}`                                       | Extra `Key: Value` overrides merged on top of preset rules |
| `check_only`         | `bool`                      | `false`                                    | Dry-run mode: detect changes without writing     |
| `verbose`            | `bool`                      | `false`                                    | Print each file name as it is processed          |

### Specifying a Custom clang-format Binary

```cpp
using namespace caramel::pint;

PintConfig cfg;
cfg.clang_format_path = "/usr/lib/llvm-18/bin/clang-format";

Formatter formatter(cfg);

if (!formatter.available()) {
    throw std::runtime_error("clang-format not found at the specified path.");
}
```

---

## Presets

Presets correspond to named `clang-format` base styles. Each preset sets the
`BasedOnStyle` key and may layer additional Caramel-specific overrides on top.

| Preset              | Based on           | Extra overrides      |
|---------------------|--------------------|----------------------|
| `Preset::Caramel`   | Google             | Caramel house rules (default) |
| `Preset::Google`    | Google             | Column limit 100 only |
| `Preset::LLVM`      | LLVM/Clang         | Column limit 100 only |
| `Preset::Mozilla`   | Mozilla            | Column limit 100 only |
| `Preset::WebKit`    | WebKit             | Column limit 100 only |
| `Preset::None`      | none               | No overrides; raw user rules only |

> **C++ Note:** Laravel Pint's presets (`laravel`, `psr12`, `symfony`) correspond
> to PHP coding standards. Caramel Pint presets map to established C++ style guides
> (`Google`, `LLVM`, `Mozilla`, `WebKit`) plus the Caramel house style. The
> `Preset::Caramel` preset extends Google style with framework-specific overrides
> and is the recommended choice for Caramel application code.

### Switching Presets in Code

```cpp
using namespace caramel::pint;

PintConfig cfg;
cfg.preset = Preset::LLVM;

Formatter formatter(cfg);
formatter.format_directory("src/");
```

### Switching Presets by Name

The `preset_from_string` helper converts a string name to the enum value, which is
useful when reading a preset name from a configuration file or command-line argument:

```cpp
#include <caramel/pint/config.hpp>

using namespace caramel::pint;

std::string preset_name = "webkit";   // from user input
PintConfig cfg;
cfg.preset = preset_from_string(preset_name);  // Preset::WebKit

Formatter formatter(cfg);
```

Supported string values: `"caramel"`, `"google"`, `"llvm"`, `"mozilla"`,
`"webkit"`, `"none"`. Any unrecognised string falls back to `Preset::Caramel`.

---

## Rules

Rules are individual `clang-format` YAML key-value pairs that are merged on top of
the preset's built-in overrides. User-supplied rules take precedence over preset
rules when a key conflicts.

### Caramel Preset Rules

The `Preset::Caramel` preset applies the following overrides on top of Google style:

```
ColumnLimit: 100
IndentWidth: 4
TabWidth: 4
UseTab: Never
AccessModifierOffset: -4
AlignConsecutiveDeclarations: false
AlignConsecutiveAssignments: false
AlignTrailingComments: true
AllowShortFunctionsOnASingleLine: Inline
AllowShortIfStatementsOnASingleLine: false
AllowShortLoopsOnASingleLine: false
BraceWrapping: {AfterClass: false, AfterFunction: false}
BreakBeforeBraces: Attach
IncludeBlocks: Regroup
PointerAlignment: Left
ReferenceAlignment: Left
SpaceAfterCStyleCast: false
SpaceBeforeParens: ControlStatements
SpacesInAngles: false
SortIncludes: CaseSensitive
Standard: c++23
```

### Overriding Individual Rules

Supply a `rules` vector in `PintConfig` to override or add specific keys. Each entry
must be a string in the form `"Key: Value"` as understood by `clang-format --style`:

```cpp
#include <caramel/pint/config.hpp>
#include <caramel/pint/formatter.hpp>

using namespace caramel::pint;

PintConfig cfg;
cfg.preset = Preset::Caramel;
cfg.rules  = {
    "ColumnLimit: 120",                // widen from 100 to 120
    "AllowShortFunctionsOnASingleLine: None",  // disallow all short functions
    "SortIncludes: Never",             // disable include sorting
};

Formatter formatter(cfg);
formatter.format_directory("src/");
```

### Building a Style String Manually

For debugging or scripting purposes, you can inspect the full style string that Pint
would pass to `clang-format`:

```cpp
#include <caramel/pint/config.hpp>
#include <caramel/pint/formatter.hpp>
#include <caramel/pint/rules.hpp>

#include <iostream>

using namespace caramel::pint;

int main() {
    PintConfig cfg;
    cfg.preset = Preset::Caramel;
    cfg.rules  = {"ColumnLimit: 120"};

    Formatter formatter(cfg);

    // Prints: {BasedOnStyle: Google, ColumnLimit: 100, IndentWidth: 4, ..., ColumnLimit: 120}
    std::cout << formatter.style_string() << "\n";

    // Also show which binary was resolved.
    std::cout << "Using: " << formatter.binary_path() << "\n";
}
```

> **C++ Note:** Pint assembles a compact inline style string of the form
> `{BasedOnStyle: X, Key: Value, ...}` and passes it via `clang-format --style='...'`.
> This is equivalent to maintaining a `.clang-format` file, but is fully driven from
> C++ at runtime. If you prefer a static `.clang-format` file, set
> `cfg.preset = Preset::None` and place your own `.clang-format` in the project root
> — Pint will then invoke `clang-format` without injecting any style flags.

### Using Preset Rules Directly

```cpp
#include <caramel/pint/rules.hpp>

#include <iostream>

using namespace caramel::pint;

int main() {
    // Retrieve the built-in rules for the Caramel preset.
    std::vector<std::string> rules = caramel_rules();

    for (const std::string& rule : rules) {
        std::cout << rule << "\n";
    }
}
```

---

## File Inclusion and Exclusion

Pint uses simple glob patterns to decide which files are processed during a directory
run. Patterns are evaluated relative to the root directory passed to
`format_directory`.

### Supported Pattern Syntax

| Pattern        | Meaning                                              |
|----------------|------------------------------------------------------|
| `**/*.cpp`     | Any file ending in `.cpp` at any directory depth     |
| `**/*.hpp`     | Any file ending in `.hpp` at any directory depth     |
| `build/**`     | Any file under the `build/` directory                |
| `vendor/**`    | Any file under the `vendor/` directory               |

### Custom Patterns

```cpp
using namespace caramel::pint;

PintConfig cfg;
cfg.include_patterns = {"**/*.cpp", "**/*.hpp", "**/*.h", "**/*.cc"};
cfg.exclude_patterns = {
    "build/**",
    "vendor/**",
    "third_party/**",
    ".git/**",
    "tests/fixtures/**",
};

Formatter formatter(cfg);
formatter.format_directory(".");
```

> **C++ Note:** The pattern engine is intentionally minimal — it supports `**/*.ext`
> extension matching and `prefix/**` directory exclusion. It does not implement full
> shell globbing (no character classes, no `?` wildcards). For more complex filtering,
> pre-build the file list yourself and pass it to `format_files()`.

---

## Inspecting Results

Every format operation returns a `FormatResult` (single file) or `RunResult`
(directory or file list) value that describes what happened.

### FormatResult

```cpp
struct FormatResult {
    std::string file;      // Path to the file
    bool changed = false;  // true if the file was (or would be) modified
    bool ok      = true;   // false if clang-format returned a non-zero exit code
    std::string error;     // Non-empty when ok == false
};
```

### RunResult

```cpp
struct RunResult {
    std::vector<FormatResult> files;
    int changed_count = 0;
    int error_count   = 0;

    bool all_ok() const;   // true when error_count == 0
};
```

### Iterating Results

```cpp
using namespace caramel::pint;

Formatter formatter;
RunResult result = formatter.format_directory("src/");

for (const FormatResult& fr : result.files) {
    if (!fr.ok) {
        std::cerr << "[ERROR] " << fr.file << "\n"
                  << "        " << fr.error << "\n";
    } else if (fr.changed) {
        std::cout << "[FIXED] " << fr.file << "\n";
    }
}

std::cout << result.changed_count << " fixed, "
          << result.error_count   << " errors, "
          << result.files.size()  << " total.\n";
```

---

## CI Integration

### Check Mode

Enable `check_only` to have Pint detect style violations without writing any files.
`FormatResult::changed` is set to `true` when a file would have been modified. This
mode is intended for use in CI pipelines where write access to source files should
be prevented.

```cpp
#include <caramel/pint/pint.hpp>

#include <cstdlib>
#include <iostream>

int main() {
    using namespace caramel::pint;

    PintConfig cfg;
    cfg.check_only = true;   // dry-run: detect without writing
    cfg.verbose    = true;

    Formatter formatter(cfg);
    RunResult result = formatter.format_directory("src/");

    if (result.changed_count > 0) {
        std::cerr << result.changed_count
                  << " file(s) are not formatted. Run `./caramel pint` to fix.\n";
        std::exit(1);
    }

    if (!result.all_ok()) {
        std::cerr << result.error_count << " formatting error(s).\n";
        std::exit(1);
    }

    std::cout << "All files are correctly formatted.\n";
    return 0;
}
```

### GitHub Actions

```yaml
# .github/workflows/pint.yml
name: Code Style

on: [push, pull_request]

jobs:
  pint:
    runs-on: ubuntu-latest

    steps:
      - uses: actions/checkout@v4

      - name: Install clang-format
        run: sudo apt-get install -y clang-format-18

      - name: Configure
        run: cmake -B build -DBUILD_TESTING=OFF

      - name: Build pint check binary
        run: cmake --build build --target pint_check -j4

      - name: Run Pint (check only)
        run: ./build/pint_check
```

> **C++ Note:** Unlike Laravel Pint, which is distributed as a Composer package
> and invoked as a standalone PHP script, Caramel Pint is a compiled library. The
> typical CI setup builds a small executable that links `Caramel::pint` and calls
> `formatter.format_directory()` with `check_only = true`. Alternatively, use the
> `./caramel pint --check` Artisan command if your project already builds the
> framework CLI.

### Artisan Check Command

```bash
# In CI — exits with code 1 if any file is not formatted
./caramel pint --check
```

---

## Service Container Integration

`PintServiceProvider` registers two deferred bindings in the container:

| Binding key                | Resolved type               |
|----------------------------|-----------------------------|
| `"caramel.pint.config"`    | `caramel::pint::PintConfig` |
| `"caramel.pint.formatter"` | `caramel::pint::Formatter`  |

The provider is deferred — it only boots when one of its bindings is first resolved,
so it adds no overhead to request handling.

### Resolving from the Container

```cpp
#include <caramel/pint/service_provider.hpp>

// Inside an Artisan command or service:
auto& formatter = app.make<caramel::pint::Formatter>();
auto  result    = formatter.format_directory("src/");
```

### Registering a Custom Configuration

Override the `PintConfig` binding before the provider resolves it:

```cpp
#include <caramel/pint/config.hpp>

// In AppServiceProvider::register_services():
container.singleton<caramel::pint::PintConfig>([](caramel::Container&) {
    caramel::pint::PintConfig cfg;
    cfg.preset     = caramel::pint::Preset::Caramel;
    cfg.check_only = false;
    cfg.verbose    = true;
    cfg.rules      = {"ColumnLimit: 120"};
    return std::make_shared<caramel::pint::PintConfig>(cfg);
});
```

---

## Programmatic API Reference

### `caramel::pint::Formatter`

```cpp
// Construction
explicit Formatter(PintConfig cfg = default_config());

// Availability
bool        available()     const;  // true if clang-format binary was found
std::string binary_path()   const;  // resolved binary path
std::string style_string()  const;  // assembled --style='...' argument
PintConfig  config()        const;  // active configuration

// Formatting
FormatResult format_file(const std::string& path)                      const;
RunResult    format_directory(const std::filesystem::path& root)       const;
RunResult    format_files(const std::vector<std::string>& paths)       const;
```

### `caramel::pint::PintConfig`

```cpp
Preset                   preset             = Preset::Caramel;
std::string              clang_format_path  = "";
std::vector<std::string> include_patterns   = {"**/*.cpp", "**/*.hpp", "**/*.h"};
std::vector<std::string> exclude_patterns   = {"build/**", "vendor/**", ".git/**"};
std::vector<std::string> rules              = {};
bool                     check_only         = false;
bool                     verbose            = false;
```

### Free Functions (`caramel/pint/config.hpp`, `caramel/pint/rules.hpp`)

```cpp
// Config helpers
PintConfig  default_config();
Preset      preset_from_string(const std::string& name);
std::string preset_name(Preset p);
std::string preset_to_style(Preset p);    // returns clang-format BasedOnStyle string

// Rule helpers
std::vector<std::string> caramel_rules();                       // Caramel house rules
std::vector<std::string> minimal_rules();                       // only ColumnLimit: 100
std::vector<std::string> rules_for_preset(Preset p);           // built-in rules for preset
std::string              build_style_string(const PintConfig&); // assemble --style value
```

---

## Troubleshooting

### `clang-format not found`

`Formatter::available()` returns `false` when no `clang-format` binary is found in
`PATH`. Install `clang-format` (see [Installation](#installation)) or set
`PintConfig::clang_format_path` to an explicit path.

```cpp
Formatter formatter;
if (!formatter.available()) {
    std::cerr << "Install clang-format and retry.\n";
    return 1;
}
```

### File Not Written (Permissions)

`FormatResult::ok` is `false` and `FormatResult::error` contains
`"Cannot write file: ..."` when the process lacks write permission. Run the
formatter as a user with write access, or format into a copy of the file.

### No Files Processed

If `RunResult::files` is empty after a `format_directory` call, verify that:

1. The directory path is correct and non-empty.
2. `PintConfig::include_patterns` matches the file extensions in your project
   (e.g. add `"**/*.cc"` for projects using `.cc` source files).
3. The files are not matched by an `exclude_pattern` (e.g. if your source tree
   lives inside `build/`, adjust `exclude_patterns` accordingly).

### Inspecting the Generated Style String

```cpp
Formatter formatter(cfg);
std::cout << "style: " << formatter.style_string() << "\n";
```

Paste the printed string into `clang-format --style='<string>' --dump-config` to
inspect the full resolved configuration.
