---
"@solidjs/router": patch
---

Client link claims skip href resolution and matching for the same kind of href when it cannot be the current location or one of its parents, when the anchor has no link state to clear and no links plugin is installed.
