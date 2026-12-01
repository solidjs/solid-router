---
"@solidjs/router": patch
---

Server link claims return early for a root-relative href made of letter, digit, `_` and `-` segments that cannot be the current location or one of its parents, so those links skip href resolution and matching.
