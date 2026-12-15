# Monet Status Board

Private team board for Ilanh, Ilanp and Moshe. Sign in with a provisioned
Supabase email/password account. The server assigns the name. Only a member
can read team data or update their own entries, bookings and waiting list.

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
  tabs on private per-sender channels. No chat history or delivery guarantee.
  Suspended tabs can miss notices. Timers refresh on return.

## Local tests

Use Node 24 with Microsoft Edge installed. Tests run in isolated PGlite
databases and a two-tab browser with simulated Auth and Realtime.

    npm install --no-save --no-package-lock playwright@1.66.0 @electric-sql/pglite@0.6.3
    node tests/duration.cjs
    node tests/team.cjs
    node tests/board.cjs

## Activation

This version requires both migrations and member provisioning. The second
migration removes anonymous board access. Coordinate the cutover with the UI
release. Do not run it alone on a live legacy board.

1. Use staging with the existing monet_entries, monet_last_used and
   trg_enforce_single_monet_holder. Check that both tables are already in
   supabase_realtime and that no other Realtime policy grants broad access
   to the three monet: topics. Use the staging URL and public key in config.js.
2. Verify the three account UUIDs in Supabase Auth with the account owners.
   Never infer membership from display names. No self-registration is needed.
3. Apply the two files under supabase/migrations in timestamp order.
   As an administrator populate the following mapping with verified UUIDs.
   Do not put credentials, real emails or account identifiers in the repository.

    INSERT INTO public.monet_members(account,user_name) VALUES
      ('<Ilanh UUID>', 'ilanh'),
      ('<Ilanp UUID>', 'ilanp'),
      ('<Moshe UUID>', 'moshe');

4. Serve locally with npx http-server -p 8080. Test two independent signed-in
   browsers, including concurrent claims, private presence, messages, and a
   rejected cross-user update. Verify the anonymous API no longer reads data.
5. Release the static HTML, CSS and JS together after database activation.
   Existing tabs should reload. No service-role key belongs in the browser.

The migrations are designed for the audited schema at master 9fca4ce.
The old public board trusted a name in local storage, allowed anonymous
changes to other people's rows, and did not record automatic expiries.
