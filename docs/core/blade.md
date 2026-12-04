# Blade Templates

Caramel's template engine uses a syntax inspired by Laravel's Blade. Templates
are `.blade.html` files that mix standard HTML with Blade directives. The
engine is defined in `include/caramel/view.hpp`.

This page is a complete reference for every directive supported by the engine.

---

## Variable Output

### HTML-escaped output `{{ }}`

Use double-curly-brace syntax to output a variable with HTML escaping applied.
Characters `<`, `>`, `&`, `"`, and `'` are replaced with their HTML entities,
preventing XSS:

```html
<p>Hello, {{ $name }}!</p>

{{-- If $name == "<script>evil()</script>", output is: --}}
<p>Hello, &lt;script&gt;evil()&lt;/script&gt;!</p>
```

Variables are referenced with a leading `$`. Missing variables render as an
empty string rather than causing an error.

### Raw (unescaped) output `{!! !!}`

Use double-bang syntax when you trust the content and need it rendered as-is:

```html
<div class="content">
  {!! $html_content !!}
</div>
```

> **Note:** Only use `{!! !!}` with data you control. Never output
> user-supplied strings unescaped.

### Dot-notation for nested maps

Access nested `TemplateMap` keys with a dot separator:

```html
<p>{{ $user.name }}</p>
<p>{{ $address.city }}, {{ $address.country }}</p>
```

---

## Comments

Blade comments are stripped from the output entirely — they never appear in
the rendered HTML:

```html
{{-- This comment is invisible in the final HTML --}}

{{--
  Multi-line comment.
  Useful for disabling blocks during development.
--}}
```

---

## Conditional Directives

### `@if` / `@elseif` / `@else` / `@endif`

```html
@if($user.admin)
  <span class="badge">Admin</span>
@elseif($user.moderator)
  <span class="badge">Moderator</span>
@else
  <span class="badge">Member</span>
@endif
```

Supported expression forms:

```html
@if($var)              {{-- truthy check --}}
@if(!$var)             {{-- negation --}}
@if($var == 'value')   {{-- string equality --}}
@if($var != 'value')   {{-- string inequality --}}
@if(isset($var))       {{-- variable exists and is non-null --}}
@if(empty($var))       {{-- variable is absent or falsy --}}
```

**Truthiness rules:** `null`, `false`, `0`, `0.0`, `""`, empty arrays, and
empty maps are all falsy. Everything else is truthy.

### `@unless` / `@endunless`

Renders the block when the expression is **falsy** — the inverse of `@if`:

```html
@unless($user.verified)
  <div class="alert alert-warning">
    Please verify your email address.
  </div>
@endunless
```

---

## Loop Directives

### `@foreach` / `@endforeach`

Iterate over a `TemplateArray`:

```html
<ul>
@foreach($products as $product)
  <li>{{ $product.name }} — ${{ $product.price }}</li>
@endforeach
</ul>
```

If the array is empty or the variable does not exist, the block is skipped
silently.

### The `$loop` variable

Inside every `@foreach`, Caramel injects a `$loop` map with iteration metadata:

| Property | Type | Description |
|---|---|---|
| `$loop.index` | integer (0-based) | Current iteration index |
| `$loop.iteration` | integer (1-based) | Current iteration number |
| `$loop.count` | integer | Total number of items |
| `$loop.first` | bool | True on the first iteration |
| `$loop.last` | bool | True on the last iteration |
| `$loop.remaining` | integer | Items left after the current one |
| `$loop.odd` | bool | True on odd iterations (1, 3, 5…) |
| `$loop.even` | bool | True on even iterations (2, 4, 6…) |

```html
<table>
@foreach($rows as $row)
  <tr class="@if($loop.odd)bg-gray-50@endif">
    <td>{{ $loop.iteration }}</td>
    <td>{{ $row.name }}</td>
    @if($loop.first)<td>First!</td>@endif
    @if($loop.last)<td>Last!</td>@endif
  </tr>
@endforeach
</table>
```

### `@forelse` / `@empty` / `@endforelse`

Like `@foreach` but provides an `@empty` fallback when the array is empty:

```html
@forelse($orders as $order)
  <div class="order">Order #{{ $order.id }}</div>
@empty
  <p class="text-gray-500">No orders found.</p>
@endforelse
```

The `$loop` variable is available inside `@forelse` exactly as in `@foreach`.

> **Note:** The `@empty` section may optionally carry a parenthesised argument
> (e.g. `@empty(no items)`) which is treated as literal text to render.

### `@for` / `@while`

Standard `@for` and `@while` are recognised by the engine for completeness.
Use `@foreach` for iterating arrays; reserve `@for`/`@while` for numeric
counting loops:

```html
@for($i = 0; $i < 5; $i++)
  <div>Item {{ $i }}</div>
@endfor

@while($pending)
  <div>Processing…</div>
@endwhile
```

---

## Switch Statements

```html
@switch($status)
@case('active')
  <span class="badge badge-green">Active</span>
@break
@case('pending')
  <span class="badge badge-yellow">Pending</span>
@break
@case('banned')
  <span class="badge badge-red">Banned</span>
@break
@default
  <span class="badge">Unknown</span>
@break
@endswitch
```

`@case` does string comparison against the value of the variable. `@default`
matches when no case does. Every case arm must end with `@break`.

---

## Includes

`@include` renders another template inline, inheriting all current variables:

```html
{{-- In home.blade.html --}}
<div class="header">
  @include('partials.navbar')
</div>
<main>
  @include('partials.hero')
</main>
@include('partials.footer')
```

```html
{{-- In partials/navbar.blade.html --}}
<nav>
  <a href="/">{{ $app_name }}</a>
  @if($user.admin)
    <a href="/admin">Admin</a>
  @endif
</nav>
```

Included templates share the same variable scope as their parent.

---

## Layout Inheritance

### The layout file

A layout defines the outer HTML shell and uses `@yield` to mark where child
content is injected:

```html
{{-- resources/views/layouts/app.blade.html --}}
<!DOCTYPE html>
<html lang="{{ $locale }}">
<head>
  <meta charset="utf-8">
  <title>@yield('title', 'My App')</title>
  @stack('styles')
</head>
<body>
  <nav>@include('partials.nav')</nav>
  <main>
    @yield('content')
  </main>
  <footer>@yield('footer', '&copy; 2026')</footer>
  @stack('scripts')
</body>
</html>
```

`@yield('name', 'default')` outputs the named section, or the default string
if the child did not define it.

### The child template

```html
{{-- resources/views/users/show.blade.html --}}
@extends('layouts.app')

@section('title')User Profile — {{ $user.name }}@endsection

@section('content')
<div class="container">
  <h1>{{ $user.name }}</h1>
  <p>{{ $user.email }}</p>
</div>
@endsection

@push('styles')
<link rel="stylesheet" href="/css/profile.css">
@endpush

@push('scripts')
<script src="/js/profile.js"></script>
@endpush
```

`@extends` must appear at the top of the file. The engine renders the layout
and substitutes all defined sections in one pass.

### `@hasSection` / `@sectionMissing`

Conditionally render layout elements based on whether the child defined a
section:

```html
@hasSection('sidebar')
  <div class="layout-with-sidebar">
    <aside>@yield('sidebar')</aside>
    <main>@yield('content')</main>
  </div>
@endif

@sectionMissing('sidebar')
  <div class="layout-full">
    @yield('content')
  </div>
@endif
```

---

## Content Stacks

Stacks let child templates push content (e.g. `<script>` or `<link>` tags)
into a named slot defined in the layout.

### `@stack` / `@push` / `@prepend`

```html
{{-- In layout --}}
<head>
  @stack('styles')
</head>

{{-- In child or included partial --}}
@push('styles')
<link rel="stylesheet" href="/css/dashboard.css">
@endpush

@prepend('styles')
<link rel="stylesheet" href="/css/reset.css">
@endprepend
```

`@push` appends content to the bottom of the stack. `@prepend` inserts it at
the top. Multiple pushes from the same or different included files accumulate
in registration order.

---

## Components

A component is a reusable template fragment that receives data through named
slots.

### Defining a component

```html
{{-- resources/views/components/alert.blade.html --}}
<div class="alert alert-{{ $type }}">
  <h4>{{ $title }}</h4>
  <div class="body">{!! $slot !!}</div>
</div>
```

`$slot` holds the default (unnamed) slot content. Additional named slots are
available as variables matching their names.

### Using a component

```html
@component('components.alert')
  @slot('type')warning@endslot
  @slot('title')Watch out!@endslot
  This is the <strong>default slot</strong> body.
@endcomponent
```

Outer scope variables are available inside slots:

```html
@component('components.card')
  @slot('title'){{ $post.title }}@endslot
  {{ $post.excerpt }}
@endcomponent
```

---

## Form Attribute Directives

These directives emit HTML boolean attributes conditionally, keeping templates
clean:

```html
<input type="checkbox" name="agree" @checked($user.agreed)>
<option value="admin" @selected($user.role == 'admin')>Admin</option>
<button type="submit" @disabled(!$form.valid)>Submit</button>
<input type="text" @readonly($view_only)>
<input type="email" name="email" @required($email_required)>
```

Each emits the attribute (e.g. ` checked`) when the expression is truthy,
or nothing when it is falsy.

### `@class`

Build a `class="..."` attribute with conditional entries:

```html
<div @class(['flex', 'p-4', 'bg-white'])>
  Unconditional classes.
</div>

<div @class(['btn', 'btn-primary' => $primary, 'btn-danger' => $danger])>
  Conditional classes.
</div>
```

Entries without a `=>` condition are always included. Entries with `=>
expression` are included only when the expression is truthy.

---

## JSON Output in JavaScript

`@json` serialises a template variable to a JSON-safe string, suitable for
embedding directly in a `<script>` block:

```html
<script>
  const config = @json($config);
  const user   = @json($user);
</script>
```

Strings are double-quoted; integers and booleans are bare; arrays produce
`[…]`.

---

## Verbatim Blocks

Wrap content in `@verbatim` / `@endverbatim` to pass it through the engine
without any Blade processing. Useful when embedding Vue, Alpine.js, or
Mustache templates that use `{{ }}` themselves:

```html
@verbatim
  <div id="app">
    <p>{{ message }}</p>
    <button @click="count++">{{ count }}</button>
  </div>
@endverbatim
```

---

## Code Blocks

Arbitrary C++ view-time logic can be executed via embedded expressions. Use
`@php` for inline computations — though it is usually better to pass computed
data from the handler:

```html
{{-- Supported: pre-formatted data injected from C++ handler --}}
{{ $formatted_date }}
```

> **Note:** Caramel's template engine does not support embedded C++ code.
> The `@php` block is recognised syntactically for forward compatibility but
> executes no code. All logic must be computed in the C++ handler and passed
> as template data.

---

## Authentication Directives

```html
@auth
  <a href="/logout">Logout</a>
@endauth

@guest
  <a href="/login">Login</a>
@endguest
```

```html
@can('edit-posts')
  <a href="/posts/{{ $post.id }}/edit">Edit</a>
@endcan

@cannot('delete-posts')
  {{-- hide delete button --}}
@endcannot
```

These require the `auth_check` and `can_check` callbacks to be registered on
the engine (see [Views — Authentication Directives](views.md)).

---

## Environment Directives

```html
@production
  <script src="https://cdn.example.com/app.min.js"></script>
@endproduction

@env('testing')
  <div class="debug-banner">TEST ENVIRONMENT</div>
@endenv
```

`@production` renders when `APP_ENV` is `"production"` (or unset).
`@env('name')` renders when `APP_ENV` matches the given string.

---

## Once Blocks

Content inside `@once` / `@endonce` is rendered only the first time the block
is encountered per engine request cycle, even if the same template is included
multiple times:

```html
@once
<script src="/js/chart-lib.js"></script>
@endonce
```

Call `engine.reset_once()` between requests to allow `@once` blocks to render
again.

---

## Error Blocks

Display validation error messages from a `$errors` map:

```html
<input type="email" name="email" value="{{ $old_email }}">
@error('email')
  <p class="text-red-600">{{ $message }}</p>
@enderror
```

The `$errors` variable must be a `TemplateMap` where each key is a field name
and each value is a `TemplateArray` of error message strings. `$message` inside
the block holds the first error for the field.

```cpp
// In the C++ handler, populate $errors after a failed validation:
using namespace caramel::view;
TemplateMap errors;
TemplateArray name_errs;
name_errs.push_back(TemplateData{"The name field is required."});
errors["name"] = TemplateData{name_errs};

std::string html = View::make("form", data({{"errors", TemplateData{errors}}}));
```
