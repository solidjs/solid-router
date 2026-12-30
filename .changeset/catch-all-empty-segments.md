---
"@solidjs/router": patch
---

A top-level catch-all route (`*404`) now matches paths with empty interior segments (doubled slashes, e.g. `//dash` or `/foo//bar`), so they render the not-found route instead of nothing.
