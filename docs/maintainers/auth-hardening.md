# Auth hardening for an internet-reachable deployment

The control plane can be published outside the local network. Sign-up is open to anyone who
reaches the URL, and until this change an account became usable the moment it was created: no
email was verified, there was no second factor, and the passwords were short. The maintainer
docs recorded the gap in `auth-architecture.md`, which calls out email verification, password
reset and MFA as absent.

This note records the shape of the fix and why each piece is bounded the way it is.

## Why the boundary sits where it does

Two different callers send outbound requests on behalf of a user:

| Caller | Request it makes | Can a user aim it at an internal address |
| --- | --- | --- |
| Team AI provider base URL | An API call carrying the team's model credentials | Yes, by typing a URL into the API settings form |
| Browser test target | A page load and a screenshot of the result | Yes, by typing a URL into a test case |

Both go through `validateRuntimeRequestUrl`, which rejects private-network addresses. That guard
exists because a signed-in user who can point the control plane at `169.254.169.254` or an
internal service gets the control plane to fetch it on their behalf.

The hardening therefore had to close the *account* gap without widening the *network* gap. The
first draft of this work considered lifting the guard for the whole application with
`ALLOW_LOCALHOST_TEST_TARGETS`. That was rejected: it would have let every test case reach every
private address, trading a small account problem for a much larger one.

## Decisions

### Email verification is enforced at sign-up, not by request

`requireEmailVerification` is on. better-auth then does not create a session on sign-up, so an
unverified address holds no access at all. The verification link points at
`${GREENTEST_BASE_URL}/verify-email`, so the app owns that route.

The three accounts that existed before this change are backfilled to `emailVerified = true` in
the migration. They were admitted under the old rule, and leaving them unverified would lock the
operator out of their own deployment.

### Mail fails closed

A verification link that never arrives locks the account out, so the sign-up and resend routes
refuse the request when the mail transport is missing or unreachable, answering `503` with
`MAIL_TRANSPORT_UNAVAILABLE`.

The check is a pre-flight, not a change to the send path, because Better Auth runs the
`sendVerificationEmail` callback as a background task and swallows its failure
(`runInBackgroundOrAwait` logs the error and returns). Left alone, a deployment with no working
relay would create an account that can never be activated and tell the user nothing.

The gate is deliberately narrow: it covers the two paths that send a message. A relay that fails
mid-session still leaves the send to fail silently, and the operator has to read the server log,
where Better Auth records the background task failure.

### Two-factor is opt-in per account, and TOTP only

The two-factor plugin stores its state in a `TwoFactor` table, addressed by better-auth as
`twoFactor`. The Prisma client exposes model `TwoFactor` as `prisma.twoFactor`, which is the
property better-auth looks up, so the model is named `TwoFactor`.

TOTP is the only factor offered. It needs no mail transport, so a deployment can have
two-factor enabled even when mail is not working. Backup codes are stored encrypted and shown
once.

### No QR code

There is no QR dependency, and the npm registry is not reachable from the development
environment. A third-party QR image service would leak the TOTP secret, so the setup key is
shown as text with a copy button, which every authenticator app accepts.

### The SMTP client is written here, not added

The registry is unreachable, so the transport is a small client over `node:net` and `node:tls`.
It covers what a relay needs: `EHLO`, `STARTTLS`, `AUTH LOGIN` and `AUTH PLAIN`, and the
`MAIL FROM` / `RCPT TO` / `DATA` sequence with proper multi-line reply parsing.

## Where things live

| Concern | Location |
| --- | --- |
| Two-factor state | `apps/web/prisma/schema.prisma`, model `TwoFactor` |
| Mail transport | `apps/web/src/lib/mail/` |
| Mail settings | `apps/web/src/config/app.ts`, `config.mail` |
| Password minimum | `apps/web/src/lib/auth/password-policy.ts` |
| Auth wiring | `apps/web/src/lib/auth/server.ts` |
| Verification landing page | `apps/web/src/app/verify-email/page.tsx` |
| Two-factor settings | `apps/web/src/components/features/account-security/` |

## Locking a deployment to one account

Two settings close a deployment to a single tenant:

| Variable | Effect |
| --- | --- |
| `GREENTEST_DISABLE_SIGN_UP=true` | `POST /api/auth/sign-up/email` answers 400 `EMAIL_PASSWORD_SIGN_UP_DISABLED` and the sign-in page hides the sign-up form |
| `GREENTEST_ALLOWED_LOGIN_EMAILS=one@example.com` | Only the listed addresses may sign in or sign up; any other is refused with 403 `ACCOUNT_NOT_ALLOWED` |

The allowlist is enforced at the auth route, because Better Auth has no per-email sign-in hook.
The check sits on a clone of the request body so the library still receives the original stream.

The email list never reaches the client. `signUpEnabled` is part of `IdentityRuntimeConfig`
because the page needs it to hide the form, but the allowlist is a separate server-only export.

A malformed value throws instead of falling back to the permissive default, because silently
leaving registration open after a typo in a security switch is the wrong failure.

**This does not delete accounts.** Other accounts keep their teams and data; they simply cannot
sign in. Deleting them is a separate, destructive decision.

## What this does not cover

Password reset is still absent. better-auth's `request-password-reset` endpoint needs a
`sendResetPassword` callback and there is no page that calls it, so the endpoint reports that
the feature is not enabled. The mail transport is now in place, so a follow-up can add the
callback and the page without new infrastructure.

## Verifying

```
npm run --workspace @greentest/web test
npm run --workspace @greentest/web lint
```

Restart the control plane after changing configuration. The config is read when the process
starts.

The two auth smoke scripts need an account to sign in as. They draw their fixture addresses from
`GREENTEST_ALLOWED_LOGIN_EMAILS` when it is set, and stop with an explicit precondition error when
every allowlisted address already has an account, because they cannot know its password. To run
the smoke against a locked deployment, add a spare address to the allowlist for the duration of
the run, or leave the allowlist unset and only set `GREENTEST_DISABLE_SIGN_UP`.
