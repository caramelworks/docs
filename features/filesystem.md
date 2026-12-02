# Filesystem

Caramel provides a filesystem abstraction that lets you work with local disk storage, plain-HTTP
remote storage (MinIO, WebDAV), and AWS S3 through a uniform interface. All drivers expose the
same set of operations: read, write, delete, list, and URL generation.

Headers:
- `<caramel/filesystem/storage.hpp>` — `LocalDisk`, `StorageManager`, `Storage`
- `<caramel/filesystem/remote.hpp>` — `HttpRemoteDisk`, `S3Disk`, `RemoteStorageManager`

## Storage Drivers

### Local Disk

`LocalDisk` stores files on the local filesystem. It requires a root directory and an optional
URL prefix used by the `url()` helper.

```cpp
#include <caramel/filesystem/storage.hpp>

// Root at /var/app/storage, public URLs at /storage/...
caramel::LocalDisk disk("/var/app/storage", "/storage");
```

### HTTP Remote Disk (MinIO, WebDAV)

`HttpRemoteDisk` speaks plain HTTP PUT/GET/DELETE, compatible with MinIO and similar servers.

```cpp
#include <caramel/filesystem/remote.hpp>

caramel::HttpRemoteConfig cfg{
    .base_url   = "http://minio:9000/my-bucket",
    .url_prefix = "https://cdn.example.com",
    .headers    = {{"Authorization", "Bearer minio-token"}},
};
caramel::HttpRemoteDisk remote_disk(cfg);
```

### AWS S3 Disk

`S3Disk` sends AWS Signature Version 4-signed requests directly to S3 (or any S3-compatible API
such as MinIO, Backblaze B2, or Cloudflare R2).

```cpp
#include <caramel/filesystem/remote.hpp>

caramel::S3Config s3_cfg{
    .endpoint   = "s3.amazonaws.com",
    .bucket     = "my-bucket",
    .region     = "us-east-1",
    .access_key = "AKIAIOSFODNN7EXAMPLE",
    .secret_key = "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
    .https      = true,
};
caramel::S3Disk s3(s3_cfg);
```

## Configuration: Named Disks

Use `StorageManager` (for local disks) or `RemoteStorageManager` (for mixed local + remote) to
register named disks and retrieve them by name. The global `Storage` facade wraps a singleton
`StorageManager`.

```cpp
// config/filesystems.hpp
#include <caramel/filesystem/storage.hpp>
#include <caramel/filesystem/remote.hpp>

inline void configure_storage(caramel::RemoteStorageManager &mgr) {
    // Local "local" disk
    mgr.add_disk("local", "/var/app/storage/app", "/storage");

    // Local "public" disk
    mgr.add_disk("public", "/var/app/storage/public", "/files");

    // HTTP remote disk (MinIO)
    mgr.add_remote_disk("minio", caramel::HttpRemoteConfig{
        .base_url   = "http://minio:9000/app-bucket",
        .url_prefix = "https://cdn.example.com",
        .headers    = {},
    });

    // AWS S3 disk
    mgr.add_remote_disk("s3", caramel::S3Config{
        .endpoint   = "s3.amazonaws.com",
        .bucket     = "my-prod-bucket",
        .region     = "us-east-1",
        .access_key = "AKIAIOSFODNN7EXAMPLE",
        .secret_key = "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
        .https      = true,
    });
}
```

The global singleton facade:

```cpp
// Bootstrap once at startup
caramel::Storage::manager().add_disk("local", "/var/app/storage");

// Use anywhere
caramel::Storage::disk("local").put("readme.txt", "Hello");
```

## Writing Files

### `put()` — Write or Overwrite

`put()` creates the file (and any missing parent directories) and overwrites any existing content.
Returns `true` on success.

```cpp
caramel::LocalDisk disk("/var/app/storage");

bool ok = disk.put("reports/monthly.csv", "id,name,amount\n1,Alice,100\n");
```

### `append()` — Append to a File

`append()` adds content to the end of an existing file, or creates it if it does not exist.

```cpp
disk.append("logs/app.log", "[2026-12-02] Request handled\n");
disk.append("logs/app.log", "[2026-12-02] Response sent\n");
// File now contains two lines
```

### `prepend()` — Prepend to a File

`prepend()` inserts content at the beginning of the file.

```cpp
disk.put("notices.txt", "Line 2\n");
disk.prepend("notices.txt", "Line 1\n");
// File now contains "Line 1\nLine 2\n"
```

## Reading Files

### `get()` — Read Entire File

`get()` returns the full contents as a `std::string`. Throws `StorageException` if the file does
not exist.

```cpp
std::string content = disk.get("reports/monthly.csv");
```

### `try_get()` — Safe Read

`try_get()` returns `std::optional<std::string>`. It returns `std::nullopt` rather than throwing
when the file is absent.

```cpp
auto maybe = disk.try_get("config/overrides.json");
if (maybe.has_value()) {
    std::string json = *maybe;
    // parse json...
}
```

### `exists()` — Check Existence

```cpp
if (disk.exists("uploads/avatar.png")) {
    // process file
}
```

## Deleting Files

`delete_()` removes a file and returns `true` if the file was present and removed, `false` if the
file did not exist.

```cpp
bool removed = disk.delete_("temp/scratch.txt");
```

> **C++ Note:** The method is named `delete_()` because `delete` is a reserved keyword in C++.

## Directory Operations

### Create a Directory

`make_directory()` creates a directory and all necessary parents (equivalent to `mkdir -p`).

```cpp
disk.make_directory("uploads/images/thumbnails");
```

### List Files

`files()` returns non-recursive filenames in a directory. `all_files()` recurses into
subdirectories. All paths are relative to the disk root.

```cpp
// Non-recursive listing of "uploads/"
std::vector<std::string> top_level = disk.files("uploads");
// e.g. {"uploads/logo.png", "uploads/banner.jpg"}

// Recursive listing
std::vector<std::string> all = disk.all_files("uploads");
// e.g. {"uploads/logo.png", "uploads/images/photo.jpg", "uploads/images/thumb.jpg"}
```

### List Subdirectories

```cpp
std::vector<std::string> dirs = disk.directories("uploads");
// e.g. {"uploads/images"}
```

### Delete a Directory

`delete_directory()` removes the directory and all its contents recursively.

```cpp
disk.delete_directory("temp");
```

## Copying and Moving Files

```cpp
// Copy src to dst (overwrites dst if present)
disk.copy("originals/photo.jpg", "processed/photo.jpg");

// Move (rename) src to dst
disk.move("inbox/document.pdf", "archive/document.pdf");
```

## File Metadata

```cpp
// Size in bytes
int64_t bytes = disk.size("uploads/video.mp4");

// Last modified as Unix epoch seconds (UTC)
int64_t mtime = disk.last_modified("reports/monthly.csv");

// MIME type inferred from file extension
std::string mime = disk.mime_type("image.png"); // "image/png"
std::string mime2 = disk.mime_type("data.bin"); // "application/octet-stream"
```

## File URLs

`url()` constructs a public URL for a stored file by combining the disk's configured URL prefix
with the given path.

```cpp
caramel::LocalDisk disk("/var/app/storage/public", "/files");

std::string public_url = disk.url("images/avatar.png");
// returns "/files/images/avatar.png"
```

For S3 disks the URL is a full HTTPS URL:

```cpp
caramel::S3Disk s3(s3_cfg);
std::string s3_url = s3.url("images/avatar.png");
// returns "https://s3.amazonaws.com/my-bucket/images/avatar.png"
```

## Streaming

Caramel reads files as `std::string` values via `get()`. For streaming-like behaviour, combine
`get()` with the `readStream` pattern using standard library streams:

```cpp
// Open the resolved path as a stream manually for large file processing
auto full_path = disk.resolve("large-file.csv"); // returns std::filesystem::path
std::ifstream stream(full_path, std::ios::binary);
std::string line;
while (std::getline(stream, line)) {
    process_line(line);
}
```

## Multiple Disks

Use `StorageManager` or the global `Storage::disk()` facade to switch between named disks at
runtime:

```cpp
// Write to local disk
caramel::Storage::disk("local").put("drafts/post.md", content);

// Upload to S3 when ready
caramel::Storage::manager().s3_disk("s3").put("posts/post.md", content);

// Read from MinIO remote
auto text = caramel::Storage::manager().http_disk("minio").get("assets/readme.txt");
```

The `StorageManager` only manages local disks. For mixed local + remote, use
`RemoteStorageManager`:

```cpp
caramel::RemoteStorageManager mgr;
mgr.add_disk("local", "/var/app/storage");
mgr.add_remote_disk("s3", s3_cfg);
mgr.add_remote_disk("minio", http_cfg);

// Access by type
caramel::LocalDisk      &local = mgr.disk("local");
caramel::S3Disk         &s3    = mgr.s3_disk("s3");
caramel::HttpRemoteDisk &minio = mgr.http_disk("minio");
```

## File Uploads from HTTP

When a user uploads a file via a multipart form, the framework stores it in the request. Persist
it to a disk using `put()` once you have read the uploaded bytes:

```cpp
app.post("/upload", [](const caramel::Request &req) {
    // The uploaded file bytes are available via req.body or a parsed field
    const std::string &file_bytes = req.body;
    std::string filename = "uploads/" + caramel::str::uuid4() + ".bin";

    bool saved = caramel::Storage::disk("local").put(filename, file_bytes);
    if (!saved) {
        return caramel::Response::json(R"({"error":"upload failed"})", 500);
    }

    std::string url = caramel::Storage::disk("local").url(filename);
    return caramel::Response::json(R"({"url":")" + url + R"("})");
});
```

## Path Traversal Protection

`LocalDisk::resolve()` checks that every path stays inside the disk's root directory. Attempts to
escape with `../` segments throw a `StorageException`:

```cpp
try {
    disk.resolve("../../etc/passwd"); // throws
} catch (const caramel::StorageException &ex) {
    // "Path traversal not allowed: ../../etc/passwd"
}
```

## Error Handling

All storage operations that encounter an irrecoverable error throw `caramel::StorageException`,
which derives from `std::runtime_error`.

```cpp
try {
    std::string content = disk.get("does-not-exist.txt");
} catch (const caramel::StorageException &ex) {
    std::cerr << "Storage error: " << ex.what() << "\n";
}
```

Operations that return `bool` (`put`, `delete_`, `copy`, `move`, `make_directory`,
`delete_directory`) indicate success or failure without throwing.
