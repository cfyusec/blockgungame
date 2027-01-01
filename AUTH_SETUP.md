# Block Gun Game account setup (Supabase Email Auth)

The game supports **email + password** and **Play as Guest**. No social login provider is used.

## Supabase project

- Project URL: `https://tujgyvpvvpogzvrfpjzi.supabase.co`
- Game redirect URL: the exact public URL where the game is opened.

In Supabase Dashboard → Authentication → URL Configuration:
1. Set Site URL to the production game URL.
2. Add the production game URL (including its path) to Redirect URLs.
3. If the game is also served from GitHub Pages, add that exact URL too.
4. Add local development URLs only when testing locally.

Email confirmation and password recovery links redirect back to the game URL; that URL must be allow-listed.

## Enable Email and Password

In Authentication → Sign In / Providers → Email:
1. Keep the Email provider enabled.
2. Keep password sign-in enabled.
3. Leave email confirmation enabled.
4. Configure a production SMTP provider under Authentication → SMTP Settings so confirmation and password-recovery emails are delivered reliably.

Players can create accounts, confirm their email, sign in with the same email/password, request a reset link, and set a new password after opening the recovery link. Guest mode remains available without registration.

No Google Cloud Client ID or Client Secret is required. Do not put SMTP credentials or a Supabase service-role key in the public client or GitHub.

## Progress and privacy

- Guest K/D, XP, level and match count are stored in localStorage on the current device.
- On first email sign-in, guest progress is merged once into the Supabase Auth user's `blockgungame` user-metadata object.
- Signed-in progression is synchronized using Supabase Auth `updateUser`.
- XP formula: **+100 XP per kill, −20 XP per death**, floored at zero. Preview Mode and Training Range do not award progression.
- Profile name and logo remain editable in the main-menu Player Info window.

Auth user metadata is self-editable by the user. The current sync is convenient across devices but is not an anti-cheat or server-verified leaderboard.
