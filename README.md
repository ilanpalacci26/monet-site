# Planning équipe

Shared board for Ilanh, Ilanp and Moshe. Select your name in the browser.
Anyone with access to the link can see board data and select a name. Avoid
including sensitive information in comments or announcements.

## Using the board

- Choose a duration, then check a box. All four statuses default to 6 hours.
  Changing duration keeps the original start. Editing a comment keeps the end.
  The owner receives a reminder during the last 15 minutes and can extend to
  the next supported duration up to 24 hours, subject to other reservations.
- Click a free slot in the two-day calendar to reserve it. Times use your browser's zone.
  A booking blocks other users and counts as usage from its start time.
  Release early by unchecking the card or ending use in the calendar. Cancel
  a future reservation in the calendar.
- Join the waiting list for a busy resource. All waiting members with the page
  connected get a popup when it becomes available. Arrival order is visible,
  with no exclusive hold. Leave manually or check in to leave automatically.
- History includes manual sessions and reservations. A cancelled future
  booking adds no usage. When a manual session overlaps the same person's
  reservation, only time outside the reservation is counted separately.
  Reservations retained at migration are included.
- Presence deduplicates connected tabs by member. The latest team announcement
  is shown at the top. Team chat keeps messages and allows browsing older
  ones. The last legacy announcement is imported as the first message.
- Install Monet from a supported browser. On iPhone or iPad, add it to Home
  Screen from Safari and open it from its icon. Enable web push inside chat.
  Notifications work on a per-browser, per-device basis. On this shared
  board, notifications may show messages on the device lock screen.

## Local tests

Use Node 24 with Microsoft Edge installed. Tests run in isolated PGlite
databases and a two-tab browser with a simulated Planning API.

    npm install --no-save --no-package-lock playwright@1.66.0 @electric-sql/pglite@0.6.3
    node tests/duration.cjs
    node tests/team.cjs
    node tests/board.cjs
    node tests/responsiveness.cjs

The responsiveness test measures click-to-visible feedback with 450 ms
per simulated API request and verifies that a rejected change is undone.

## Deployment

The site deploys from the default branch to Netlify. The database is a
dedicated Neon Free PostgreSQL project. The two Netlify functions use
MONET_DATABASE_URL from a Netlify secret set in the production context.
Redeploy Netlify after changing that secret. Its SQL role
inherits only the board's existing data permissions. The browser refreshes
the board every 30 seconds while visible and recently used, on return to the
tab and after local changes. Polling pauses after 15 minutes of inactivity. A single request fetches board state and new chat messages.
Push subscriptions and the Web Push key pair remain in private Netlify Blobs.

For a new database, apply database/bootstrap.sql, then the historical SQL
migrations under supabase/migrations in order, skipping statements that
alter the Supabase-specific publication. Apply future SQL migrations to
Neon before deploying API changes that depend on them. Do not include
database credentials or real records in source control.
