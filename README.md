# Monet Status Board

A tiny shared status board for Janos, Ilanh, Ilanp and Moshe to flag when they're
using or need Monet 1 / Monet 2. Pick your name, check a box for a number of hours,
optionally leave a comment. It unchecks itself automatically once the time is up,
and updates live for everyone via Supabase Realtime.

Plain HTML/CSS/JS, no build step. Data lives in a Supabase Postgres table
(`monet_entries`) with row-level security enabled.

## Local development

Serve the folder with any static file server, e.g.:

```
npx http-server -p 8080
```

Then open http://localhost:8080.
