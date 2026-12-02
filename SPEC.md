# Caramel Documentation

C++ adaptation of the [Laravel documentation](https://github.com/laravel/docs).
Every doc page is rewritten for Caramel's C++ API, conventions, and build system.

## Overview
The docs are the **first thing a developer reads**. They must be accurate, complete,
and show idiomatic C++ usage — not just a find-and-replace of PHP to C++.

Reference: Laravel 13.x docs (108 pages). We adapt each to Caramel equivalents.

## Principles
1. **DX first** — examples must compile and be copy-pasteable
2. **C++ idiomatic** — RAII, value semantics, templates where Laravel uses reflection
3. **Honest** — if a feature diverges from Laravel, say so explicitly
4. **Progressive** — getting-started → core → advanced → packages

## Documentation Map

### Tier 0 — Getting Started (write first)
| Doc | Laravel source | Notes |
|-----|---------------|-------|
| installation.md | installation.md | cmake, caramel new, skeleton |
| configuration.md | configuration.md | Config system, .env-like support |
| structure.md | structure.md | Project directory layout |
| deployment.md | deployment.md | Building release, running in prod |

### Tier 1 — Core Concepts
| Doc | Laravel source | Notes |
|-----|---------------|-------|
| lifecycle.md | lifecycle.md | Bootstrap, service providers, request lifecycle |
| container.md | container.md | DI container, bindings, resolution |
| providers.md | providers.md | Service providers, deferred providers |
| facades.md | facades.md | C++ static proxies (or explain alternative pattern) |
| routing.md | routing.md | Route definitions, groups, middleware, named routes |
| middleware.md | middleware.md | Writing middleware, groups, global |
| controllers.md | controllers.md | Controller classes, DI, resource controllers |
| requests.md | requests.md | Request object, input, files, validation |
| responses.md | responses.md | Response builder, JSON, redirects, file downloads |
| views.md | views.md | Blade templates |
| blade.md | blade.md | Blade directives reference |
| urls.md | urls.md | URL generation, named routes |
| session.md | session.md | Session drivers, flash data |
| validation.md | validation.md | Rules, form requests, custom rules |
| errors.md | errors.md | Error handling, HttpException, abort() |
| logging.md | logging.md | Log channels, levels |

### Tier 2 — Database
| Doc | Laravel source | Notes |
|-----|---------------|-------|
| database.md | database.md | Connections, SQLite/MySQL/PostgreSQL |
| queries.md | queries.md | Query builder |
| migrations.md | migrations.md | Schema builder, migrations |
| seeding.md | seeding.md | Database seeding |
| eloquent.md | eloquent.md | ORM basics, models |
| eloquent-relationships.md | eloquent-relationships.md | All relationship types |
| eloquent-collections.md | eloquent-collections.md | Model collections |
| eloquent-mutators.md | eloquent-mutators.md | Accessors, mutators, casts |
| eloquent-resources.md | eloquent-resources.md | API resources |
| eloquent-serialization.md | eloquent-serialization.md | JSON serialization |
| eloquent-factories.md | eloquent-factories.md | Model factories |
| pagination.md | pagination.md | Paginator |

### Tier 3 — Features
| Doc | Laravel source | Notes |
|-----|---------------|-------|
| authentication.md | authentication.md | Guards, providers, login |
| authorization.md | authorization.md | Gates, policies |
| encryption.md | encryption.md | AES-256-GCM |
| hashing.md | hashing.md | PBKDF2 |
| passwords.md | passwords.md | Password reset |
| verification.md | verification.md | Email verification |
| csrf.md | csrf.md | CSRF protection |
| artisan.md | artisan.md | CLI commands (caramel CLI) |
| cache.md | cache.md | Cache drivers, tags, locks |
| collections.md | collections.md | Support collections |
| events.md | events.md | Event dispatcher, listeners |
| filesystem.md | filesystem.md | Local, HTTP, S3 drivers |
| helpers.md | helpers.md | Helper functions |
| http-client.md | http-client.md | Outgoing HTTP requests |
| mail.md | mail.md | Sending mail |
| notifications.md | notifications.md | Notification channels |
| queues.md | queues.md | Job queuing |
| rate-limiting.md | rate-limiting.md | Throttling |
| strings.md | strings.md | String helpers |
| scheduling.md | scheduling.md | Task scheduler |
| localization.md | localization.md | Translation |
| processes.md | processes.md | Process execution |
| concurrency.md | concurrency.md | Async/thread primitives |
| broadcasting.md | broadcasting.md | Event broadcasting |
| redis.md | redis.md | Redis RESP2 client |

### Tier 4 — Testing
| Doc | Laravel source | Notes |
|-----|---------------|-------|
| testing.md | testing.md | Testing overview |
| http-tests.md | http-tests.md | HTTP test helpers |
| console-tests.md | console-tests.md | CLI test helpers |
| database-testing.md | database-testing.md | DB test helpers |
| mocking.md | mocking.md | Mocking/faking in C++ |

### Tier 5 — Package Docs (one per package, written when package is built)
| Doc | Laravel source | Notes |
|-----|---------------|-------|
| sanctum.md | sanctum.md | API tokens, SPA auth |
| fortify.md | fortify.md | Auth backend |
| passport.md | passport.md | OAuth2 |
| socialite.md | socialite.md | Social auth |
| scout.md | scout.md | Full-text search |
| cashier.md | billing.md | Stripe billing |
| horizon.md | horizon.md | Queue dashboard |
| telescope.md | telescope.md | Debug assistant |
| pulse.md | pulse.md | Performance monitoring |
| pennant.md | pennant.md | Feature flags |
| octane.md | octane.md | Persistent server |
| reverb.md | reverb.md | WebSockets |
| folio.md | folio.md | Page-based routing |
| precognition.md | precognition.md | Live validation |
| prompts.md | prompts.md | CLI prompts |
| dusk.md | dusk.md | Browser testing |
| pint.md | pint.md | Code formatting |
| sail.md | sail.md | Docker dev env |
| packages.md | packages.md | Package development guide |

### Skipped (not applicable to Caramel)
- mix.md, vite.md, frontend.md — no JS build tooling
- homestead.md, valet.md — PHP-specific dev environments
- envoy.md — PHP deployment tool
- mongodb.md — no MongoDB driver yet
- head.md — meta tag helper, PHP-specific
- starter-kits.md — covered by breeze/jetstream docs
- contributions.md, releases.md, upgrade.md, license.md, readme.md — repo meta

## Components (match progress.json)
1. **getting_started** — installation, configuration, structure, deployment (4 docs)
2. **core** — lifecycle through logging (16 docs)
3. **database** — database through pagination (12 docs)
4. **features** — auth through redis (20 docs)
5. **testing** — testing overview through mocking (5 docs)
6. **packages** — one doc per package (19 docs, written alongside packages)

## File Structure
```
packages/docs/
  getting-started/
    installation.md
    configuration.md
    structure.md
    deployment.md
  core/
    lifecycle.md
    container.md
    ...
  database/
    database.md
    queries.md
    ...
  features/
    authentication.md
    ...
  testing/
    testing.md
    ...
  packages/
    sanctum.md
    ...
```

## Writing Guidelines
- Every code example must be valid C++23 that works with the Caramel framework
- Show the `#include` at the top of each example
- Use `caramel::` namespace explicitly in first example, then abbreviate with `using`
- Note differences from Laravel with a "C++ Note" callout
- Link between related docs (e.g., validation.md links to form-request section in requests.md)
- Keep the same heading structure as Laravel docs where it makes sense
