# Block Gun Game account setup (Supabase Auth)

The game supports **Google sign-in** and **Play as Guest**. Guest mode requires no provider setup and saves progression locally on the current browser/device.

## Supabase project

- Project URL: `https://tujgyvpvvpogzvrfpjzi.supabase.co`
- Google OAuth callback URL: `https://tujgyvpvvpogzvrfpjzi.supabase.co/auth/v1/callback`
- Game redirect URL: `https://blockgungame.onrender.com/`

In Supabase Dashboard → Authentication → URL Configuration:
1. Set Site URL to `https://blockgungame.onrender.com/`.
2. Add `https://blockgungame.onrender.com/**` to Redirect URLs.
3. Add local development URLs only when testing locally (for example `http://localhost:8000/**`).
4. If the game is also served from GitHub Pages or another domain, add that exact origin/path to Redirect URLs too.

## Enable Google

In Authentication → Sign In / Providers → Google:
1. Enable Google.
2. Create a Web OAuth Client ID in Google Cloud Console.
3. Add the Supabase Google callback URL above as an authorized redirect URI in Google Cloud.
4. Copy the Google Client ID and Client Secret into the Supabase Google provider settings.

The game only contains the Supabase project URL and publishable/anon client key. Do not put the Google OAuth Client Secret in `index.html`, GitHub, or Render static assets.

## Progress and privacy

- Guest K/D, XP, level, and match count are stored in localStorage on that device.
- On first Google sign-in, existing guest progress is merged once into the Supabase Auth user's `blockgungame` user-metadata object.
- Signed-in progression is synchronized using Supabase Auth `updateUser`; no SQL table is required for this first account version.
- XP is calculated only from match K/D: **+100 XP per kill, −20 XP per death**, with a floor of zero. Preview Mode and Training Range do not award progression.
- Profile name and logo remain editable from the main-menu Player Info window. Logos are saved locally on the device.

Note: Auth user metadata is self-editable through a user's own session. This implementation is suitable for profiles and cross-device convenience, but it is not an anti-cheat or server-verified competitive leaderboard. A future ranked mode should move XP/K/D writes to a database function or trusted server that validates match events.
