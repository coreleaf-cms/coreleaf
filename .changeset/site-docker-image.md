---
"create-coreleaf": patch
---

A new site gets a `Dockerfile` and a `.dockerignore`: an image on `node:24-slim`, installed from the lockfile, running as `node`, with one volume at `/data` for the site's data, a health check, and a clean stop on SIGTERM. Secrets stay out of the image.
