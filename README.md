# Monet Status Board

Shared board for Ilanh, Ilanp and Moshe. Select your name in the browser.
Anyone with access to the link can see board data and select a name. Avoid
including sensitive information in comments or announcements.

## Using the board

- Choose a duration, then check a box. All four statuses default to 6 hours.
  Changing duration keeps the original start. Editing a comment keeps the end.
  The owner receives a reminder during the last 15 minutes and can extend to
  the next supported duration up to 24 hours, subject to other reservations.
- Reserve future time in the weekly calendar. Times use your browser's zone.
  A booking blocks other users. Check in separately to record use. Choose a
  duration that fits before the next person's booking. Early release clears
  the owner's current reservation. Cancel future reservations in the calendar.
- Join the waiting list for a busy resource. All waiting members with the page
  connected get a popup when it becomes available. Arrival order is visible,
  with no exclusive hold. Leave manually or check in to leave automatically.
- History measures declared sessions, not machine activity. It includes timed
  rows still present at migration and sessions recorded since. Older deleted
  sessions cannot be reconstructed. The end is release time or timer expiry.
- Presence deduplicates connected tabs by member. Popups go to other connected
  tabs using Supabase Realtime. No chat history or delivery guarantee.
  Suspended tabs can miss notices. Timers refresh on return.

## Local tests

Use Node 24 with Microsoft Edge installed. Tests run in isolated PGlite
databases and a two-tab browser with simulated Supabase Realtime.

    npm install --no-save --no-package-lock playwright@1.66.0 @electric-sql/pglite@0.6.3
    node tests/duration.cjs
    node tests/team.cjs
    node tests/board.cjs

## Deployment

Apply both migrations under supabase/migrations in timestamp order. They
require the existing monet_entries, monet_last_used and
trg_enforce_single_monet_holder, plus the supabase_realtime publication.
Keep public channels enabled for the board's announcements and presence.
The migrations apply server-side duration and reservation rules, retain
legacy usage history and allow new records for the three current names.

The Netlify project publishes from the default branch. For local testing,
serve the folder with npx http-server -p 8080. config.js targets the live
Supabase project, so use a separate project for manual write tests.
