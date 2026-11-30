---
"@solidjs/router": patch
---

Fix liveQuery leaving its producer open after a server render: a request-scoped channel read one value ahead of its consumers, so a producer that waits for a change after its first yield was parked in that wait when the document took the first value and left, and the closing `return()` queued behind the pending `next()` without ever running the producer's `finally`. Request-scoped channels now pull from the producer only when a consumer is waiting for a value, so the producer rests at its `yield` and closes with its last consumer.
