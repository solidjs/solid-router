---
"@solidjs/router": patch
---

Allow anchor click and preload handling on custom standard schemes (such as Electron `app://`) by matching `url.protocol` against `window.location.protocol`, while still ignoring `blob:`, `file:`, opaque `"null"` origins, and mismatched schemes.
