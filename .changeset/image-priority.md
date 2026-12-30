---
"@coreleaf/render": patch
"@coreleaf/core": patch
"create-coreleaf": patch
---

`image_tag` takes `fetchpriority` (`high`, `low`, `auto`); `high` loads the image eagerly unless `loading` says otherwise, and `cms check` warns of `high` with `loading: "lazy"`. The starters' main images use `high`.
