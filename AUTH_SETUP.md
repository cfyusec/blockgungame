# Block Gun Game account setup (Supabase Auth)

The game now uses Supabase Auth for Google, Facebook, Discord and Apple sign-in. "Play as Guest" requires no provider setup and saves progression locally on the current browser/device.

## Supabase project

The current game project is configured in the client as:

- Project URL: `https://tujgyvpvvpogzvrfpjzi.supabase.co`
- OAuth callback URL for identity providers: `https://tujgyvpvvpogzvrfpjzi.supabase.co/auth/v1/callback`
- Game redirect URL: `https://blockgungame.onrender.com/`

In Supabase Dashboard → Authentication → URL Configuration:
1. Set Site URL to `https://blockgungame.onrender.com/`.
2. Add `https://blockgungame.onrender.com/**` to Redirect URLs.
3. Add local development URLs only when testing locally (for example `http://localhost:8000/**`).

## Enable providers

In Authentication → Providers, enable each provider the game should show:

- Google: create a Web OAuth client in Google Cloud; add the Supabase callback URL above as an authorized redirect URI; paste the client ID and secret into the Supabase Google provider settings.
- Facebook: create a Facebook Login app; add the Supabase callback URL above as the Valid OAuth Redirect URI; paste the app ID and secret into Supabase.
- Discord: create an OAuth2 application and add the Supabase callback URL as its redirect URI; configure the client ID and secret in Supabase.
- Apple: configure the Apple Services ID / Sign in with Apple key and callback URL in Supabase.

The game only contains the Supabase project URL and publishable/anon client key. Do not put OAuth client secrets in `index.html`, GitHub, or Render static assets.

## Progress and privacy

- Guest K/D, XP, level, and match count are stored in localStorage on that device.
- On first sign-in, existing guest progress is merged once into the Supabase Auth user's `blockgungame` user-metadata object.
- Signed-in progression is synchronized using Supabase Auth `updateUser`; no SQL table is required for this first account version.
- XP is calculated only from match K/D: **+100 XP per kill, −20 XP per death**, with a floor of zero. Preview Mode and Training Range do not award progression.
- Profile name and logo remain editable from the main-menu Profile window. Logos are saved locally on the device.

Note: Auth user metadata is self-editable through a user's own session. This implementation is suitable for profiles and cross-device convenience, but it is not an anti-cheat or server-verified competitive leaderboard. A future ranked mode should move XP/K/D writes to a database function or trusted server that validates match events.
