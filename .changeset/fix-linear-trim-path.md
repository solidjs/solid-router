---
"@solidjs/router": patch
---

Trim leading and trailing slashes in `normalizePath` and `stripTrailingSlashes` in linear time to avoid quadratic regex backtracking on long slash runs.
