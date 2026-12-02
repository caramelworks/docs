# Pagination

Caramel provides three pagination strategies matching Laravel's approach. Each targets a
different tradeoff between feature richness, performance, and scalability. All paginator
classes live in `caramel/pagination/paginator.hpp` under the `caramel` namespace.

## Overview of Pagination Types

| Type                   | Class                   | Total count query | Scales to large tables |
|------------------------|-------------------------|-------------------|------------------------|
| Length-aware           | `LengthAwarePaginator`  | Yes               | Moderate               |
| Simple (prev/next)     | `Paginator`             | No                | Good                   |
| Cursor (keyset)        | `CursorPaginator`       | No                | Excellent              |

## Length-Aware Pagination

`LengthAwarePaginator` knows the total number of records and can compute the last page
number. This is the most feature-rich paginator and mirrors Laravel's default `paginate()`.

Construct it by running two queries: one COUNT(*) query and one data query with LIMIT/OFFSET:

```cpp
#include <caramel/pagination/paginator.hpp>
#include <caramel/database/query_builder.hpp>
#include <caramel/database/connection.hpp>

// Read the page number from the query string (default to 1):
int64_t page     = std::max(int64_t{1}, std::stoll(request.query("page", "1")));
int64_t per_page = 15;

// Count query (no LIMIT/OFFSET):
int64_t total = User::query(conn).count();

// Data query:
auto rows = User::query(conn)
    .order_by("name")
    .limit(per_page)
    .offset((page - 1) * per_page)
    .get();

caramel::LengthAwarePaginator paginator(rows, total, per_page, page);
```

### LengthAwarePaginator Methods

```cpp
paginator.items()           // const std::vector<db::Row> & — current page rows
paginator.total()           // int64_t — total record count across all pages
paginator.per_page()        // int64_t — items per page (defaults to 15 if <= 0)
paginator.current_page()    // int64_t — 1-based current page number
paginator.last_page()       // int64_t — ceil(total / per_page), minimum 1
paginator.has_more_pages()  // bool — current_page < last_page
paginator.on_first_page()   // bool — current_page == 1

paginator.from()            // int64_t — 1-based index of first item on page (0 when empty)
paginator.to()              // int64_t — 1-based index of last item on page

paginator.next_page()       // std::optional<int64_t> — nullopt on last page
paginator.previous_page()   // std::optional<int64_t> — nullopt on first page

paginator.to_json()         // std::string — JSON metadata object
```

### Navigating Pages

```cpp
if (paginator.has_more_pages()) {
    int64_t next = *paginator.next_page();  // safe: has_more_pages() checked
    std::string next_url = "/users?page=" + std::to_string(next);
}

if (!paginator.on_first_page()) {
    int64_t prev = *paginator.previous_page();
    std::string prev_url = "/users?page=" + std::to_string(prev);
}

std::cout << "Showing " << paginator.from()
          << " to " << paginator.to()
          << " of " << paginator.total() << " results\n";
// e.g.: "Showing 16 to 30 of 87 results"
```

> **C++ Note:** `next_page()` and `previous_page()` return `std::optional<int64_t>`.
> Always check `has_value()` or use the guard methods (`has_more_pages()`,
> `on_first_page()`) before dereferencing. Dereferencing an empty optional is undefined
> behaviour.

## Simple Pagination

`Paginator` avoids the COUNT(*) query by fetching one extra row (a "sentinel") to detect
whether more pages exist. It supports only next/previous navigation — there is no last-page
or total concept:

```cpp
int64_t page     = std::max(int64_t{1}, std::stoll(request.query("page", "1")));
int64_t per_page = 15;

// Fetch per_page + 1 rows so we can detect "has more":
auto rows = User::query(conn)
    .order_by("id")
    .limit(per_page + 1)
    .offset((page - 1) * per_page)
    .get();

caramel::Paginator paginator(std::move(rows), per_page, page);
// The constructor automatically discards the sentinel row if present.
```

### Paginator Methods

```cpp
paginator.items()           // const std::vector<db::Row> & — per_page (or fewer) rows
paginator.per_page()        // int64_t
paginator.current_page()    // int64_t
paginator.has_more_pages()  // bool — true when sentinel was present
paginator.on_first_page()   // bool

paginator.next_page()       // std::optional<int64_t>
paginator.previous_page()   // std::optional<int64_t>

paginator.to_json()         // std::string — JSON metadata (no total/last_page keys)
```

```cpp
// Render next/previous links:
std::string links;
if (!paginator.on_first_page()) {
    links += "<a href='?page=" + std::to_string(*paginator.previous_page()) + "'>Previous</a> ";
}
if (paginator.has_more_pages()) {
    links += "<a href='?page=" + std::to_string(*paginator.next_page()) + "'>Next</a>";
}
```

> **C++ Note:** Fetching `per_page + 1` rows is the standard technique for simple
> paginators. The `Paginator` constructor pops the extra row internally if more than
> `per_page` rows are present, so `items()` always returns at most `per_page` rows.

## Cursor Pagination

`CursorPaginator` uses keyset (cursor) pagination instead of OFFSET. It is the most
scalable option for large tables because it avoids full table scans. Cursors encode the
last seen column value and direction as a URL-safe string.

```cpp
#include <caramel/pagination/paginator.hpp>

int64_t per_page = 15;

// Decode the incoming cursor from the query string:
std::optional<caramel::Cursor> cursor;
std::string cursor_param = request.query("cursor", "");
if (!cursor_param.empty())
    cursor = caramel::Cursor::decode(cursor_param);

// Apply keyset WHERE clause based on the cursor:
auto qb = User::query(conn).order_by("id").limit(per_page + 1);
if (cursor && cursor->forward && !cursor->value.empty())
    qb.where("id > ?", {caramel::db::Value{std::stoll(cursor->value)}});
else if (cursor && !cursor->forward && !cursor->value.empty())
    qb.where("id < ?", {caramel::db::Value{std::stoll(cursor->value)}});

auto rows = qb.get();

caramel::CursorPaginator paginator(
    std::move(rows),
    per_page,
    cursor,        // std::optional<Cursor> — nullopt on first page
    "id"           // cursor column name
);
```

### CursorPaginator Methods

```cpp
paginator.items()           // const std::vector<db::Row> & — per_page (or fewer) rows
paginator.per_page()        // int64_t
paginator.has_more_pages()  // bool

paginator.next_cursor()     // std::optional<Cursor> — nullopt when no more pages
paginator.previous_cursor() // std::optional<Cursor> — nullopt on the first page

paginator.to_json()         // std::string — includes next_cursor / prev_cursor strings
```

### Cursor Encoding and Decoding

```cpp
// Encode the next cursor to a URL-safe string:
if (auto nc = paginator.next_cursor()) {
    std::string encoded = nc->encode();
    // Pass as query parameter: /users?cursor=id%7C1%7C15
}

// Decode on the next request:
auto decoded = caramel::Cursor::decode(encoded_string);
if (decoded.has_value()) {
    std::cout << "column: " << decoded->column   << "\n";  // "id"
    std::cout << "value:  " << decoded->value    << "\n";  // "15"
    std::cout << "forward:" << decoded->forward  << "\n";  // true
}
```

The `Cursor` struct:

```cpp
struct caramel::Cursor {
    std::string column;   // The column being paginated on (e.g., "id", "created_at")
    std::string value;    // Last seen value as a string
    bool forward = true;  // true = next page, false = previous page

    std::string encode() const;                              // URL-safe encoded string
    static std::optional<Cursor> decode(const std::string &s); // Decode or nullopt
};
```

> **C++ Note:** Cursor values are stored as strings to remain type-agnostic. When applying
> the WHERE clause, cast the string to the appropriate type with `std::stoll()` for integer
> columns or leave as a string for text columns. The encode/decode uses percent-encoding
> for pipe characters so values containing `|` survive round-trips safely.

## Using Pagination in Views (Blade Templates)

Pass the paginator to a Blade view and render links manually:

```cpp
// In a controller:
auto rows = User::query(conn).order_by("name").limit(per_page + 1)
    .offset((page - 1) * per_page).get();
caramel::Paginator pager(std::move(rows), per_page, page);

caramel::ViewData data;
data["users"]    = /* serialized rows */;
data["pager"]    = pager.to_json();
data["prev_url"] = pager.on_first_page() ? "" :
    "/users?page=" + std::to_string(*pager.previous_page());
data["next_url"] = !pager.has_more_pages() ? "" :
    "/users?page=" + std::to_string(*pager.next_page());

return Response{view("users.index", data)};
```

In the Blade template (`views/users/index.blade`):

```blade
@foreach($users as $user)
    <div>{{ $user['name'] }}</div>
@endforeach

<nav>
    @if($prev_url)
        <a href="{{ $prev_url }}">Previous</a>
    @endif
    @if($next_url)
        <a href="{{ $next_url }}">Next</a>
    @endif
</nav>
```

## JSON Pagination Responses

All three paginators expose `to_json()` which returns a JSON metadata string. Use it
to build API responses that include both the data and pagination metadata:

```cpp
// LengthAwarePaginator JSON:
paginator.to_json();
// {"current_page":2,"per_page":15,"total":87,"last_page":6,
//  "from":16,"to":30,"has_more_pages":true,
//  "next_page":3,"prev_page":1}

// Paginator (simple) JSON:
simple_pager.to_json();
// {"current_page":1,"per_page":15,"has_more_pages":true,
//  "next_page":2}

// CursorPaginator JSON:
cursor_pager.to_json();
// {"per_page":15,"has_more_pages":true,
//  "next_cursor":"aWQ%7C1%7C15"}
```

Combine with a resource collection for a complete API response:

```cpp
#include <caramel/http/resource.hpp>
#include <caramel/pagination/paginator.hpp>
#include <caramel/support/json.hpp>

int64_t page     = std::max(int64_t{1}, std::stoll(request.query("page", "1")));
int64_t per_page = 15;
int64_t total    = User::query(conn).count();

auto users = User::query(conn)
    .order_by("id")
    .limit(per_page)
    .offset((page - 1) * per_page)
    .get();

caramel::LengthAwarePaginator pager(users, total, per_page, page);

// Build the resource items:
auto coll_json = UserResource::collection(users).to_json();

// Build composite response:
caramel::json::JsonObject response;
response["data"] = coll_json["data"];
response["meta"] = caramel::json::parse(pager.to_json());

return Response::json(caramel::json::serialize(caramel::json::JsonValue{std::move(response)}));
```

Example response body:

```json
{
  "data": [
    {"id": 16, "name": "Frank", "email": "frank@example.com"},
    {"id": 17, "name": "Grace", "email": "grace@example.com"}
  ],
  "meta": {
    "current_page": 2,
    "per_page": 15,
    "total": 87,
    "last_page": 6,
    "from": 16,
    "to": 30,
    "has_more_pages": true,
    "next_page": 3,
    "prev_page": 1
  }
}
```

## Customizing Pagination

### Custom Per-Page Value from Request

```cpp
// Allow clients to request up to 100 items per page:
int64_t per_page = std::min(int64_t{100},
    std::max(int64_t{1}, std::stoll(request.query("per_page", "15"))));
```

### Empty Result Sets

All paginators handle empty result sets gracefully:

```cpp
caramel::LengthAwarePaginator empty_pager({}, 0, 15, 1);
assert(empty_pager.last_page()     == 1);
assert(!empty_pager.has_more_pages());
assert(empty_pager.from()          == 0);
assert(empty_pager.to()            == -1);  // to() = from() + size - 1 = 0 + 0 - 1

caramel::Paginator simple_empty({}, 15, 1);
assert(!simple_empty.has_more_pages());
assert(simple_empty.items().empty());
```

### Combining with Global Scopes and Filters

Pagination composes cleanly with query builder chains:

```cpp
// Filter by role, paginate the result:
int64_t total = User::query(conn)
    .where("role", caramel::db::Value{std::string{"admin"}})
    .count();

auto admins = User::query(conn)
    .where("role", caramel::db::Value{std::string{"admin"}})
    .order_by("name")
    .limit(per_page)
    .offset((page - 1) * per_page)
    .get();

caramel::LengthAwarePaginator pager(admins, total, per_page, page);
```

### Conditional Ordering for Cursor Pagination

Always order by the cursor column, and ensure an index exists on that column in your
schema for optimal performance:

```cpp
// Schema: add an index on the cursor column.
caramel::db::Schema::table(conn, "users", [](caramel::db::Blueprint &t) {
    t.index({"created_at"});
    t.index({"id"});
});

// Use the indexed column as the cursor:
caramel::CursorPaginator pager(std::move(rows), per_page, cursor, "created_at");
```

> **C++ Note:** Cursor pagination requires a strict total ordering on the cursor column
> (usually the primary key or a unique timestamp). If two rows have the same cursor value,
> the WHERE clause may skip or duplicate records. Use a composite cursor (e.g., `id` as a
> tiebreaker) for columns with possible duplicates.

## Full Route Handler Example

```cpp
#include <caramel/pagination/paginator.hpp>
#include <caramel/http/resource.hpp>
#include <caramel/support/json.hpp>
#include "app/Models/User.hpp"
#include "app/Http/Resources/UserResource.hpp"

Response users_index(Request &req, caramel::db::Connection &conn) {
    int64_t page     = std::max(int64_t{1}, std::stoll(req.query("page", "1")));
    int64_t per_page = 15;

    int64_t total = User::query(conn).count();
    auto    rows  = User::query(conn)
        .order_by("name")
        .limit(per_page)
        .offset((page - 1) * per_page)
        .get();

    caramel::LengthAwarePaginator pager(rows, total, per_page, page);

    // Build response with data + meta:
    caramel::json::JsonObject envelope;
    envelope["data"] = UserResource::collection(rows).to_json()["data"];
    envelope["meta"] = caramel::json::parse(pager.to_json());

    if (auto np = pager.next_page())
        envelope["links"]["next"] = caramel::json::JsonValue{
            std::string{"/users?page="} + std::to_string(*np)};
    if (auto pp = pager.previous_page())
        envelope["links"]["prev"] = caramel::json::JsonValue{
            std::string{"/users?page="} + std::to_string(*pp)};

    return Response::json(
        caramel::json::serialize(caramel::json::JsonValue{std::move(envelope)}));
}
```
