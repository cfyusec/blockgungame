# Block Gun Game account setup (Supabase Email Auth)

The game supports **email + password** and **Play as Guest**.

## Important: stop confirmation links from going to localhost:3000

The game requests a redirect to the page where it is hosted. Supabase only honours that URL if it is in the Redirect URLs allow-list. If the URL is missing or rejected, Supabase falls back to the project's **Site URL**. A new Supabase project commonly starts with `http://localhost:3000` as the Site URL.

Open Supabase Dashboard → Authentication → URL Configuration and set:

**Site URL**
```
https://cfyusec.github.io/blockgungame/
```

**Redirect URLs** (add both if both hosts are used)
```
https://cfyusec.github.io/blockgungame/
https://cfyusec.github.io/blockgungame/**
https://blockgungame.onrender.com/
https://blockgungame.onrender.com/**
```

If the game is hosted somewhere else, add that exact production URL too. Do not leave the Site URL as `http://localhost:3000` in production.

### Confirmation email template

Go to Authentication → Email Templates → Confirm signup.

The confirmation button should use the Supabase confirmation URL:

```html
<a href="{{ .ConfirmationURL }}">Confirm your email</a>
```

If a custom template manually redirects using SiteURL, change that final destination to `{{ .RedirectTo }}`. Do not build the final destination from `{{ .SiteURL }}` alone, because it ignores the redirect URL requested by the game.

The same Redirect URLs allow-list is used for password-recovery redirects.

## Enable Email and Password

In Authentication → Sign In / Providers → Email:
1. Keep Email enabled.
2. Keep password sign-in enabled.
3. Leave email confirmation enabled.
4. Configure a production SMTP provider under Authentication → SMTP Settings so confirmation and password-recovery emails are delivered reliably.

Players can create accounts, confirm their email, sign in with the same email/password, request a reset link, and set a new password after opening the recovery link. Guest mode remains available.

## XP rules

XP is awarded only in human-vs-human multiplayer matches:
- Multiplayer DM, TDM, Bomb Defusal, Knife, Sniper and Pistol modes count only when at least one other human player is in the room.
- New Game against local bots does not count.
- Multiplayer Training Range does not count.
- Preview Mode and Training maps do not count.
- Bot kills, deaths caused by bots, and environmental falls do not change competitive XP.
- Leaving a competitive match early through the in-game **Leave** action saves the K/D and XP already earned.

XP formula: **+100 XP per human kill, −20 XP per human-caused death**, floored at zero.

## Progress and privacy

- Guest progression is stored in localStorage on the current device.
- On first email sign-in, guest progress is merged once into the Supabase Auth user's `blockgungame` metadata.
- Signed-in progression is synchronized using Supabase Auth `updateUser`.
- Profile name and logo remain editable from the main-menu Player Info window.

Auth user metadata is self-editable by the user. This profile sync is convenient across devices but is not an anti-cheat or server-verified leaderboard.
