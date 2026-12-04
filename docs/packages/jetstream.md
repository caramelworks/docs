# Jetstream

## Introduction

Caramel Jetstream is a full application starter kit — a C++ port of [Laravel Jetstream](https://jetstream.laravel.com). It provides **teams**, **API token management**, **profile management**, and **two-factor authentication** built on top of Fortify and Sanctum.

## Installation

```bash
caramel install jetstream
```

This automatically installs dependencies (`caramel/fortify`, `caramel/sanctum`), registers the service provider, publishes the config, and publishes migrations for the teams tables.

## Configuration

After install, edit `config/jetstream.hpp`:

```cpp
inline void configure_jetstream(caramel::jetstream::JetstreamConfig& cfg) {
    cfg.teams           = true;   // Enable team management
    cfg.api_tokens      = true;   // Enable API token UI
    cfg.profile_photos  = true;   // Enable profile photo upload
    cfg.two_factor_auth = true;   // Enable 2FA setup UI
    cfg.account_deletion= true;   // Allow account deletion
    cfg.stack           = "blade"; // "blade", "inertia", or "api"
}
```

## Features

### Feature Flags

```cpp
#include <caramel/jetstream/jetstream.hpp>

caramel::jetstream::JetstreamConfig cfg;
cfg.teams = true;
cfg.api_tokens = true;

caramel::jetstream::FeatureManager features(cfg);
if (features.enabled(caramel::jetstream::Feature::Teams)) {
    // teams are on
}
```

### Teams

```cpp
// Create a personal team
auto team = caramel::jetstream::make_personal_team(user_id, "Alice");

// Invite a member
team.invite("bob@example.com", "editor");

// Accept invitation
team.accept_invitation("bob@example.com", bob_user_id);

// Update role
team.update_member_role(bob_user_id, "admin");

// Remove member
team.remove_member(bob_user_id);
```

Default roles: `owner`, `admin`, `editor`, `viewer`.

### API Tokens

```cpp
caramel::jetstream::ApiTokenManager tokens;
auto [view, plain] = tokens.create_token(user_id, "mobile-app", {"read", "create"});
// Show `plain` to the user once — it's the raw token
```

### Profile Management

```cpp
caramel::jetstream::ProfileManager pm;
auto result = pm.validate_profile_update({"Alice", "alice@example.com"});
if (!result.success) {
    // result.errors contains field names
}
```

### Two-Factor Authentication

```cpp
caramel::jetstream::TwoFactorManager tfm;
auto setup = tfm.begin_enable(user_id, "MyApp", "alice@example.com");
// Show setup.qr_code_url as QR code, then:
tfm.confirm_enable(setup, user_provided_code);
```

## Components

| Component | Description |
|-----------|-------------|
| `config.hpp` | Feature toggles and directory settings |
| `features.hpp` | `FeatureManager` — runtime feature checking |
| `team.hpp` | `Team` model — CRUD, membership, invitations |
| `membership.hpp` | `Role`, `TeamMembership`, `TeamInvitation` |
| `api_tokens.hpp` | `ApiTokenManager` — create, list, revoke tokens |
| `profile.hpp` | `ProfileManager` — validate name/email/password/photo updates |
| `two_factor.hpp` | `TwoFactorManager` — enable, confirm, disable TOTP 2FA |
| `views.hpp` | Blade view stubs (dashboard, profile, teams, API tokens, 2FA) |
| `service_provider.hpp` | `JetstreamServiceProvider` — auto-registration |

## Migrations

```bash
caramel migrate
```

Jetstream publishes two migrations:

- `create_teams_table` — teams with owner_id, name, personal flag
- `create_team_user_table` — membership pivot with role column

## Dependencies

- `caramel/fortify` — authentication backend (login, register, 2FA)
- `caramel/sanctum` — API token storage and authentication
