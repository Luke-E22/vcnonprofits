# Supabase auth email templates

Paste these into the Supabase dashboard under Authentication, Email templates. Supabase sends
these itself, so they do not go through Resend or the layout in `layout.ts`. The variables in
double braces are Supabase's; leave them as written.

The site signs in by magic link only (SPEC 5.10). A first-time address receives the "Confirm
signup" template; a returning address receives "Magic link". Both say the same thing.

## Magic link

Subject: `Your sign-in link for Ventura County Nonprofits`

```html
<p>Hi,</p>
<p>Use this link to sign in to Ventura County Nonprofits. It works once.</p>
<p><a href="{{ .ConfirmationURL }}">Sign in</a></p>
<p>If you did not ask for this link, you can ignore this email.</p>
<p>Ventura County Nonprofits<br />{{ .SiteURL }}</p>
```

## Confirm signup

Subject: `Your sign-in link for Ventura County Nonprofits`

```html
<p>Hi,</p>
<p>Use this link to confirm your email and sign in to Ventura County Nonprofits. It works once.</p>
<p><a href="{{ .ConfirmationURL }}">Sign in</a></p>
<p>If you did not ask for this link, you can ignore this email.</p>
<p>Ventura County Nonprofits<br />{{ .SiteURL }}</p>
```

## Change email address

Subject: `Confirm your new email address`

```html
<p>Hi,</p>
<p>
  You asked to change the email address on your Ventura County Nonprofits account from {{ .Email }}
  to {{ .NewEmail }}.
</p>
<p><a href="{{ .ConfirmationURL }}">Confirm the new address</a></p>
<p>If you did not ask for this, reply to this email and we will look into it.</p>
<p>Ventura County Nonprofits<br />{{ .SiteURL }}</p>
```

## Reset password

The site does not use passwords, so this template should not be sent. It is here in voice in case
the setting is ever turned on.

Subject: `Reset your password`

```html
<p>Hi,</p>
<p>You asked to reset the password for your Ventura County Nonprofits account.</p>
<p><a href="{{ .ConfirmationURL }}">Choose a new password</a></p>
<p>If you did not ask for this, you can ignore this email. Your account stays as it is.</p>
<p>Ventura County Nonprofits<br />{{ .SiteURL }}</p>
```

## Settings to check

- Delivery through Resend (SPEC 8.3 lists the magic link among the Resend emails). Until custom
  SMTP is on, Supabase sends auth email from its own shared sender, with its own rate limits and
  its own sender address. Under Authentication, SMTP settings, turn on custom SMTP and point it at
  Resend's SMTP relay: host `smtp.resend.com`, port 465 (or 587 with STARTTLS), username `resend`,
  password the same key as `RESEND_API_KEY`, sender the same address as `EMAIL_FROM`. The sending
  domain must be verified in Resend first. Check Resend's SMTP page for the current host and ports
  before saving. The Send Email auth hook is the alternative if these templates should one day
  render through `layout.ts`; it is not set up.
- Sender name: Ventura County Nonprofits. Sender address: the same address as `EMAIL_FROM`.
- Site URL: the production address, so `{{ .SiteURL }}` and the redirect after sign-in are right:
  `https://vcnonprofits.org`, or the site's `https://<site-name>.netlify.app` address on Netlify
  until the domain is live.
- Redirect URLs: the sign-in link returns to `/auth/callback` on the address that asked for it,
  with the page to land on in `?next=`, so add each address with `/**`:
  `https://vcnonprofits.org/**`, `https://<site-name>.netlify.app/**` and
  `http://localhost:3300/**`. Netlify deploy previews run in preview mode, with sign-in turned
  off, while the Supabase variables have a value for the Production deploy context only; add
  `https://deploy-preview-*--<site-name>.netlify.app/**` only if previews get Supabase values of
  their own.

`docs/LAUNCH.md` step 2 has these settings in launch order.
