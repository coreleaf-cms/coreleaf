---
"@coreleaf/db": patch
---

SQLite connections set `PRAGMA synchronous = FULL` explicitly, whatever the default SQLite was compiled with: every commit is synced to the disk. A restored database is prepared the same way.
