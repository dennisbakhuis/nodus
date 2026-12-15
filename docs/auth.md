# Authentication & roles — operator guide

This page documents how the Technology Radar backend authenticates users and
how it enforces permissions. It is the operator-facing complement to the
methodology overview in `docs/methodology.md`.

For env-var defaults and examples, see `src/backend/.env.example`.

## The four roles

Roles live in `src/backend/app/models/user.py` (`UserRole` StrEnum). The names
in the database are lowercase; the methodology uses the CamelCase names.

| Role            | What they see                                              | What they can change                              | Methodology persona      |
|-----------------|------------------------------------------------------------|---------------------------------------------------|--------------------------|
| `PublicReader`  | Only Topics flagged public (`not_for_external_publication=False`); no PII | Nothing                                          | External viewer          |
| `Reader`        | All Topics and factsheets                                  | Nothing                                          | Radar Sponsor / business-unit readers / peer-organisation partners |
| `Writer`        | All Topics and factsheets                                  | Topics, Technologies, Persons, Media, etc.       | Advisory Group           |
| `Admin`         | Everything                                                 | Everything + Users, Settings, Backups, API keys  | Radar Curator            |

Anonymous (logged-out) requests are treated as `PublicReader` by the backend —
see `is_public_only()` in `src/backend/app/auth.py`. There is no in-between
"guest" tier; visiting the site with no token is exactly equivalent to logging
in as a PublicReader.

## Three auth modes

The backend ships with three operating modes. Pick one per deployment.

### 1. Auth disabled — `NODUS_AUTH_DISABLED=1`

Every request is treated as a synthetic admin (UUID
`00000000-0000-0000-0000-000000000001`, username `local`, role `Admin`). No
login form is needed. The frontend shows an "Auth disabled — running as local
admin" badge so this mode is obvious from the UI.

Use it for:
- Single-user local development.
- Air-gapped or kiosk-style deployments where one trusted operator runs the app.

Never use it for:
- Multi-user deployments. Anyone with network access becomes admin.

### 2. Local accounts only — default

The standard mode. Users authenticate with username + password against the
`user` table; optional TOTP MFA per user; sessions are 14-day server-side
bearer tokens (hashed at rest). Admins manage users via the `/manage/users`
UI.

Use it for:
- Small teams with no enterprise IdP.
- Pilot deployments where SSO is not yet wired up.
- Service accounts and break-glass admins alongside Entra (mode 3).

### 3. Entra ID (Azure AD) SSO + emergency local — production target

Humans authenticate via Entra (OIDC authorization-code + PKCE). The backend
maps Entra app-role assignments → application role, falling back to
operator-configured group object IDs. A small set of local accounts
remains for break-glass
admin access and service automation; API keys still work the same way.

Toggled by setting `NODUS_AUTH_ENTRA_ENABLED=1` plus the other
`NODUS_AUTH_ENTRA_*` variables (see `src/backend/.env.example` and the
walkthrough in **§ Enabling Entra SSO** below).

## Env-var summary by mode

| Variable                              | Disabled | Local | Entra | Notes |
|---------------------------------------|----------|-------|-------|-------|
| `NODUS_AUTH_DISABLED`                 | `1`      | unset | unset | Wins over everything else when set. |
| `NODUS_PUBLIC_READER_DISABLED`        | unset    | optional | optional | When `1`, anonymous + `public_reader` get 401 everywhere. |
| `NODUS_ENV`                           | optional | optional | optional | Set to `dev`/`test` to seed demo users. Never in prod. |
| `NODUS_AUTH_ENTRA_ENABLED`            | unset    | unset | `1`   | Master switch for the OIDC routes. |
| `NODUS_AUTH_ENTRA_TENANT_ID`          | —        | —     | required | Entra directory GUID. |
| `NODUS_AUTH_ENTRA_CLIENT_ID`          | —        | —     | required | App registration's application (client) GUID. |
| `NODUS_AUTH_ENTRA_CLIENT_SECRET`      | —        | —     | required | A client secret from the app registration. |
| `NODUS_AUTH_ENTRA_REDIRECT_URI`       | —        | —     | required | Must match the redirect URI registered in Entra. |
| `NODUS_AUTH_ENTRA_GROUP_{ROLE}`       | —        | —     | optional | Fallback only, used when the token carries no app role. One per role (admin, writer, reader); unmatched users default to Reader. |
| `NODUS_API_KEY_MAX_DAYS`              | —        | optional | optional | Longest lifetime of a new API key in days. Default `365`. |
| `NODUS_ENTRA_ACCESS_SYNC`             | —        | —     | optional | When `1`, check Entra accounts against Microsoft Graph on a schedule. See "Removal in Entra and the access sync". |
| `NODUS_ENTRA_ACCESS_SYNC_HOURS`       | —        | —     | optional | Hours between two checks. Default `24`. |
| `NODUS_AUTH_ENTRA_SERVICE_PRINCIPAL_ID` | —      | —     | optional | Also treat an account without an app role assignment as removed. |

## Permission enforcement

Every router uses one of four FastAPI dependencies (defined in `auth.py`):

- `OptionalUserDep` — endpoint is public; visibility filtered by
  `is_public_only(user)` server-side.
- `ReaderDep` — requires an internal account: Reader, Writer or Admin.
  Anonymous → 401, `public_reader` → 403. It does not rely on
  `NODUS_PUBLIC_READER_DISABLED`: public callers are refused whether or not
  that flag is set. The synthetic admin of auth mode `disabled` passes.
- `WriterDep` — requires Writer or Admin. Anonymous → 401, Reader → 403.
- `AdminDep` — requires Admin. Anonymous → 401, anyone else → 403.

API keys (prefix `ntr_`) resolve to the owning user and are accepted on any
endpoint that accepts a bearer token. Each key has a level (`reader`, `writer`
or `admin`, default `reader`) and acts with the lower of that level and the
owner's current role, so demoting the owner also lowers the key. Writers mint
keys for themselves; only admins mint keys for another account, and no key gets
a level above the creator's or the owner's role. Every key expires, at most
`NODUS_API_KEY_MAX_DAYS` days (default 365) after it is created. Keys are
managed through a login session only: a key cannot mint or revoke keys, or
change its owner's password, MFA or profile.

Credentials follow the account:

- Changing your own password or turning MFA off ends your other sessions.
- An admin password reset ends every session of the account and revokes its
  API keys (send `revoke_api_keys: false` to keep them).
- Deactivating an account ends its sessions and suspends its API keys and the
  keys it minted for others; reactivating it restores those keys, but not the
  sessions. A revoked key stays revoked.
- An admin who loses the admin role has the keys they minted for other accounts
  suspended until they regain it.
- `python -m app.cli create-admin --force` is a recovery: it also turns MFA
  off, ends the sessions and revokes the API keys of that account.

### Teams

A team is a named set of user accounts (table `team`, members in
`team_member`); a user can be in several teams. Each team has a `key`, a slug
derived from its name at creation that never changes when the team is renamed,
so configuration can refer to a team by key. Endpoints, under `/api/teams`:

| Endpoint | Who | Notes |
|---|---|---|
| `GET /teams` | `ReaderDep` | Every team with its members |
| `GET /teams/member-options?q=` | `ReaderDep` | Up to 20 active internal accounts matching by name |
| `POST /teams` | `AdminDep` | 409 when the name or the derived key is taken |
| `PATCH /teams/{id}` | `AdminDep` | Rename or change the description; the key stays |
| `DELETE /teams/{id}` | `AdminDep` | 409 when the team is in use |
| `PUT /teams/{id}/members` | `AdminDep` | Replaces the member list; unknown user → 404, public-reader account → 422 |

Member data is a display name and a department only: the linked People
profile's full name (falling back to the account's first and last name) and
its department. E-mail addresses, usernames and roles are never returned, and
the picker never matches on them, so a reader who can add people to a record
gains no access to the user list or the person directory.

"In use" is decided by checks that later features register with
`register_team_usage_check(check)` in `app/services/teams.py`; a check returns a
short reason or `None`.

### Per-record grants

Table `record_grant` gives one user the level `owner` or `editor` on one record,
identified by `record_type` (e.g. `project`) and `record_id`. The table is
generic so other record types can use it later. Grants sit on top of roles
(`app/services/grants.py`):

| Caller | Without a grant | With an owner or editor grant |
|---|---|---|
| Anonymous, `public_reader` | Cannot edit | Cannot edit (grant ignored) |
| Reader | Cannot edit | Can edit that record |
| Writer | Cannot edit | Can edit that record |
| Admin (incl. the synthetic admin) | Can edit | Can edit |

Grants are checked against an active internal account on every request, so a
deactivated or demoted account loses its rights at once. Deleting a user
removes their grants and team memberships (`ON DELETE CASCADE`); "granted by"
is kept as a name snapshot. Routes guard a record with
`Depends(require_record_editor("project", id_param="project_id"))`:
anonymous → 401, anyone without edit rights → 403.

### Funnel access

The funnel is visible to a caller when all of these hold
(`can_view_funnel` in `app/services/visibility.py`):

- the caller is an active internal account (never anonymous or
  `public_reader`, even if an admin grants them the capability);
- the caller's role holds the `funnel_view` capability (default: reader,
  writer, admin), configured in the `access.capabilities` setting;
- the setting `funnel.enabled` is `true` (seeded as `false`).

The tab label is the setting `funnel.tab_label` (seeded as `Funnel`). Both
settings are read through `GET /api/settings/{key}` like other settings and
written through `PUT /api/settings/{key}`, which requires Admin.

### Portfolio routes

The routes in `app/routers/funnel_portfolio.py` use the same funnel gate;
public readers and anonymous callers never receive their data.

| Endpoint | Who |
|---|---|
| `GET /funnel/strategic-priorities`, `GET /funnel/overview`, `GET /funnel/similar` | Funnel readers; similar items list a proposal only when the caller may see it, and only submitted ones |
| `POST`, `PATCH`, `DELETE /funnel/strategic-priorities...` | Admins |
| `PUT`, `DELETE /funnel/projects/{identifier}/strategic-priorities/{id}` | Editors of the project |
| `POST /funnel/projects/{identifier}/pair` | Writers and admins who may edit the project |

### Help page overrides

Admins can override the help pages and Guide chapters bundled with the
frontend (table `help_page`, service `app/services/help_pages.py`). Endpoints,
under `/api/help`:

| Endpoint | Who | Notes |
|---|---|---|
| `GET /help/pages/{slug}` | `OptionalUserDep` | Always 200 for a well-formed slug; `markdown` is `null` without an override or when the caller may not read the page |
| `GET /help/pages` | `AdminDep` | Every override, without its text |
| `PUT /help/pages/{slug}` | `AdminDep` | 409 when `expected_updated_at` is stale, 422 for empty, oversized or unsupported markdown |
| `DELETE /help/pages/{slug}` | `AdminDep` | Reset to the bundled default |
| `GET /help/pages/{slug}/revisions`, `POST .../revisions/{id}/restore` | `AdminDep` | The newest 20 saves and resets |

Who may read a page follows its slug: `projects*`, `funnel*`,
`manage-process*`, `guide-funnel*` and `guide-projects*` need funnel access
(admins always), other `manage*` pages an internal account, every other page
anyone who may read the app.

## What anonymous visitors can do (canonical contract)

- Browse the radar (`/radar`) and list view (`/list`).
- Open the detail panel for any public-flagged topic.
- Switch between historical cycles.
- Cannot see: Persons (PII), `recent_events`, `created_by`, non-public
  topics, the `/manage` section, or any mutation endpoints.

## Requiring a login for every request

If a deployment must hide the radar entirely from logged-out visitors, set
`NODUS_PUBLIC_READER_DISABLED=1`. With that flag enabled:

- Every endpoint that previously accepted anonymous callers now returns
  `401 Authentication required`.
- Accounts with role `public_reader` cannot log in (`/api/auth/login`
  returns 401) and any session/API key resolving to a `public_reader` user
  is rejected at the same chokepoint.
- `GET /api/auth/config` includes `"public_reader_disabled": true` so the
  SPA can hide any "browse anonymously" affordance.

Enforcement lives in `current_user_optional()` in `app/auth.py` — a single
chokepoint covers every router that declares `OptionalUserDep`. The flag
has no effect when `NODUS_AUTH_DISABLED=1` is also set; the synthetic
admin always wins.

## Operational reminders

- Demo users (`demo_public`, `demo_reader`, `demo_writer`, `demo_admin`,
  password `demo`) only get seeded when `NODUS_ENV ∈ {dev, test}`. Production
  containers should leave `NODUS_ENV` unset. When a container starts outside
  dev and test, any demo account that still has the password `demo` is
  deactivated, so switching `NODUS_ENV` back after a debugging session closes
  those accounts again.
- `NODUS_BOOTSTRAP_ADMIN_USERNAME` and `NODUS_BOOTSTRAP_ADMIN_PASSWORD` only
  create the first admin: once any admin account exists the step is skipped,
  and the variables can be removed.
- Server-side session tokens have a 14-day sliding TTL (`SESSION_TTL` in
  `auth.py`). Logout invalidates the row immediately.
- Password logins are throttled per username: after 5 attempts without a
  success each further one doubles the wait before the next attempt, up to 5
  minutes, and an early attempt gets `429` with `Retry-After`. Attempts are
  counted before the password is checked, so parallel requests do not get
  extra guesses. A browser that signed in to the account before carries the
  HttpOnly `nodus_device` cookie and is counted on its own, so someone who
  hammers a username cannot keep its owner out. There is no lockout. MFA codes
  have their own counter per account (10 free attempts). There is no
  counter per client address, because behind a proxy every request has the
  proxy's address. The counters live in the process, which fits one container.
  Failures and refused attempts are logged on the `app.auth.throttle` logger as
  `login.failed`, `login.throttled`, `login.mfa_failed` and
  `login.mfa_throttled`, with the account id and a hash of the address, never
  the typed username or the password.
- An MFA challenge accepts 5 wrong codes, then the password is needed again. A
  TOTP code is accepted once, also when two logins send it at the same time. Setting up MFA needs the current password; Entra
  accounts manage their second factor in Entra. An admin can turn MFA off for a
  user who lost their authenticator (Users page, Reset MFA), which also ends
  that user's sessions.
- `NODUS_DOCS_DISABLED=1` (or `NODUS_DOCS_PASSWORD=...`) protects the
  OpenAPI surface — it does NOT gate `/api/*` endpoints.

## Previewing the public-reader surface

In `dev`/`test` environments, the easiest way to verify what an unauthenticated
visitor sees is to log in as the seeded `demo_public` user (password `demo`):
that account has role `PublicReader`, which goes through the exact same
visibility-stripping path as an anonymous request. Logging out of any session
and reloading also gives the anonymous surface.

For production debugging, set `NODUS_ENV` to `dev` temporarily on a staging
container, or create a dedicated `PublicReader` account via the
`/manage/users` page.

## Enabling Entra SSO

End-to-end checklist for an operator going from "local auth only" to
"Entra SSO + emergency local accounts." All steps must complete; a partial
setup will surface a `503 Entra SSO is not fully configured` from
`/api/auth/entra/start`.

### Step 1 — Register the app in Entra

In the [Entra admin center](https://entra.microsoft.com/) → **App
registrations** → **New registration**:

| Field                | Value |
|----------------------|-------|
| Name                 | e.g. `Technology Radar (prod)` — appears on the consent screen |
| Supported account types | "Accounts in this organizational directory only" (single tenant) |
| Redirect URI         | **Web** → `https://<your-radar-host>/api/auth/entra/callback` |

After registration, note:
- **Directory (tenant) ID** → `NODUS_AUTH_ENTRA_TENANT_ID`
- **Application (client) ID** → `NODUS_AUTH_ENTRA_CLIENT_ID`

### Step 2 — Create a client secret

App registration → **Certificates & secrets** → **New client secret**.
Pick the shortest expiry your operations process tolerates (12 months is
typical; rotate before expiry). Copy the **Value** immediately —
Entra only shows it once.

→ `NODUS_AUTH_ENTRA_CLIENT_SECRET`

### Step 3 — Configure the redirect URI(s)

App registration → **Authentication** → **Web** platform. Add every
redirect URI the deployment may use:

- Production: `https://radar.example.com/api/auth/entra/callback`
- Staging:    `https://radar-staging.example.com/api/auth/entra/callback`
- Local dev:  `http://localhost:8000/api/auth/entra/callback`

Each URI must exactly match the value the backend sends — the backend
uses whatever you put in `NODUS_AUTH_ENTRA_REDIRECT_URI`.

> The backend derives the SPA's `/auth/callback` URL by taking the
> scheme+host of the configured redirect URI. Backend and frontend
> therefore have to share an origin (or sit behind the same reverse
> proxy) for this to work without extra config.

### Step 4 — Define app roles (recommended)

App registration → **App roles** → **Create app role**. Create one per
application role you want to grant, with the **Value** set to the exact
lowercase role name:

| Display name | Value      | Allowed member types |
|--------------|------------|----------------------|
| Admin        | `admin`    | Users/Groups         |
| Writer       | `writer`   | Users/Groups         |
| Reader       | `reader`   | Users/Groups         |

Then, in **Enterprise applications** → your app → **Users and groups**,
assign each security group to its matching app role.

Entra emits the assigned values in the ID token's `roles` claim, and the
backend maps them straight onto application roles. **This is the
recommended path**: unlike `groups`, the `roles` claim has no overage cap,
so it keeps working for users who belong to hundreds of groups.

#### Alternative — ID-token group claims

Only needed if you would rather map by group object ID. App registration
→ **Token configuration** → **Add groups claim**.

| Setting                          | Value |
|----------------------------------|-------|
| Group types                      | **Security groups** (matches how most orgs model app roles) |
| ID token > Customize token properties | **Group ID** (the default; we use object IDs, not display names) |
| Access token / SAML              | not required |

This makes Entra emit a `groups` claim in the ID token containing the
user's transitive security-group object IDs.

> **Overage warning.** Entra caps the `groups` claim at roughly 200
> entries per token. Above that it omits `groups` entirely and emits a
> `_claim_names` overage pointer instead, which the backend cannot
> resolve — every affected user then lands as `Reader`. In large
> tenants accounts routinely exceed the cap, so **use app roles** rather
> than relying on this. See the section below on group overage.

### Step 5 — Create one security group per role

In **Groups** → **New group** (type: Security), create the groups your
deployment needs. You typically want at least:

- `radar-admins` — full administrative access
- `radar-writers` — Advisory Group members
- `radar-readers` — Sponsors, business-unit readers, peer-organisation partners

Add the relevant people as members. Copy each group's **Object ID** —
that's what the backend matches against, not the display name.

→ `NODUS_AUTH_ENTRA_GROUP_ADMIN`, `NODUS_AUTH_ENTRA_GROUP_WRITER`, etc.

Users who are in none of the configured groups default to `Reader`. A
signed-in Entra user is never `PublicReader` — that role is reserved for
anonymous visitors — so there is no group variable for it.

These variables are only the **fallback**. When the app roles from step 4
are assigned, the backend resolves the role from the `roles` claim and
never consults them.

### Step 6 — Grant API permissions

App registration → **API permissions** → **Add a permission** →
**Microsoft Graph** → **Delegated permissions**:

- `openid`
- `profile`
- `email`
- `User.Read`

The default consent flow handles the first three; `User.Read` is added
explicitly by the OIDC start endpoint. No admin consent is required for
delegated `User.Read` in most tenants.

No further permissions are needed. In particular `Group.Read.All` is
**not** required: the backend never calls Microsoft Graph to resolve group
membership, and app roles (step 4) make the overage problem it would work
around go away entirely.

The one exception is the optional access sync (see "Removal in Entra and the
access sync"), which needs the application permissions listed there.

### Step 7 — Set the backend env vars

In the production environment (Azure Container App, Kubernetes secret,
`.env` file behind a reverse proxy, whatever you use), set:

```sh
NODUS_AUTH_ENTRA_ENABLED=1
NODUS_AUTH_ENTRA_TENANT_ID=<directory tenant id from step 1>
NODUS_AUTH_ENTRA_CLIENT_ID=<application client id from step 1>
NODUS_AUTH_ENTRA_CLIENT_SECRET=<client secret value from step 2>
NODUS_AUTH_ENTRA_REDIRECT_URI=https://radar.example.com/api/auth/entra/callback

# Fallback only — omit these entirely when using app roles (step 4).
NODUS_AUTH_ENTRA_GROUP_ADMIN=<object id of radar-admins>
NODUS_AUTH_ENTRA_GROUP_WRITER=<object id of radar-writers>
NODUS_AUTH_ENTRA_GROUP_READER=<object id of radar-readers>
```

Make sure `NODUS_AUTH_DISABLED` is **not** set; it short-circuits every
other auth flag including Entra.

### Step 8 — Roll out and verify

After the backend restart, the boot log should print:

```
INFO  app.main: Nodus boot: auth mode = local + entra
```

If you see `local-only` instead, `NODUS_AUTH_ENTRA_ENABLED` did not reach
the process. If you see `auth-disabled (synthetic admin)`, you have
`NODUS_AUTH_DISABLED=1` set somewhere — unset it.

Quick smoke checks (browser):

1. `GET /api/auth/config` returns `{"auth_enabled": true, "providers": ["local", "entra"]}`.
2. The "Sign in" popover now shows a "Sign in with Microsoft" button above
   the local username/password form.
3. Clicking that button redirects to `login.microsoftonline.com`, you
   consent, and land back on `/auth/callback`. That page collects the session
   token with `POST /api/auth/entra/complete` from a short-lived HttpOnly
   cookie, so the token never appears in a URL or a proxy log.
4. Within a beat, the radar reloads and the account avatar in the header
   shows your role badge derived from your group membership.

`curl` smoke check (no browser):

```sh
curl -s https://radar.example.com/api/auth/config
# → {"auth_enabled":true,"providers":["local","entra"]}

curl -i https://radar.example.com/api/auth/entra/start
# → 200 with {"authorize_url": "https://login.microsoftonline.com/..."}
#   and a `Set-Cookie: nodus_oidc_state=…; HttpOnly; Secure` header.
```

### Step 9 — Keep emergency-local access working

Entra is the primary path, but local accounts remain available for:

- A break-glass admin used only if Entra is unreachable (recommended:
  one named account, MFA enabled, password stored in your secrets vault).
- Service automation via API keys (the `/manage/api` page is unaffected
  by Entra).

The local sign-in form is collapsed below the Microsoft button in the
popover, not removed. Local logins continue to hit `/api/auth/login`.

### Common failure modes

| Symptom                                              | Likely cause |
|------------------------------------------------------|--------------|
| Microsoft button missing from the popover            | `NODUS_AUTH_ENTRA_ENABLED` not set, or `/api/auth/config` returns `providers: ["local"]` only. |
| Redirect to Microsoft fails with `AADSTS50011`       | The redirect URI sent by the backend does not match any registered URI. Check `NODUS_AUTH_ENTRA_REDIRECT_URI` matches exactly (scheme, host, path, no trailing slash). |
| Callback returns `400 OIDC state cookie missing or expired` | The user took longer than 5 minutes between clicking the button and finishing the Microsoft prompt, or the SPA and backend are on different origins so the cookie was dropped. |
| Callback returns `401 Entra ID token validation failed` | The deployment's `NODUS_AUTH_ENTRA_CLIENT_ID` does not match the `aud` claim in tokens minted by this tenant, or the JWKS endpoint is unreachable. |
| Every Entra user lands as `Reader`                   | No app roles are assigned and the group mapping is not resolving. Check the backend log for the `no app roles and no usable groups claim` WARNING — `overage=True` there means the `groups` claim was suppressed and app roles (Step 4) are the fix. |
| `503 Entra SSO is not fully configured`              | One of the required `NODUS_AUTH_ENTRA_*` env vars is unset or empty. The error body lists which ones. |

## Entra → role mapping

When Entra is enabled, the backend resolves the role from the ID token in
this order, stopping at the first step that yields one:

1. **App roles.** The `roles` claim is matched against the application
   role names (`admin`, `writer`, `reader`), case-insensitively.
   Unrecognised values — `public_reader` included — are ignored, so an
   arbitrary claim string can never become a role. When the claim carries
   several values the highest privilege wins: Admin > Writer > Reader.
2. **Group object IDs.** Only when step 1 yields nothing. The backend
   reads three env vars and picks the highest-privilege role whose
   configured group object ID appears in the user's `groups` claim:

   ```
   NODUS_AUTH_ENTRA_GROUP_ADMIN=<object-id>
   NODUS_AUTH_ENTRA_GROUP_WRITER=<object-id>
   NODUS_AUTH_ENTRA_GROUP_READER=<object-id>
   ```

3. **`Reader`**, when neither applies. Signing in with Entra is itself
   proof of membership of the tenant, so it never yields the anonymous
   `PublicReader` role. A user with no app role and no matching group
   lands here, as does a user whose `groups` claim is in overage. The second case is logged as a WARNING on the `app.auth_entra`
   logger naming the overage explicitly, because it is otherwise
   indistinguishable from a correctly-configured user with no membership.

On every Entra login the role is re-derived and the local `user.role` row
is updated. A demotion in Entra therefore takes effect at the user's next
Entra sign-in, not before: an existing session (at most 14 days) and the
user's API keys keep the stored role until then. Local-only accounts (those
with `user.entra_oid IS NULL`) are never touched by this sync.

### Removal in Entra and the access sync

An account that is deleted or disabled in Entra cannot sign in again, but
Nodus does not see that by itself. Either deactivate the user in Nodus as part
of offboarding (that ends the sessions and suspends the API keys at once), or
turn on the access sync:

```bash
NODUS_ENTRA_ACCESS_SYNC=1
NODUS_ENTRA_ACCESS_SYNC_HOURS=24                     # optional, default 24
NODUS_AUTH_ENTRA_SERVICE_PRINCIPAL_ID=<object-id>    # optional, see below
```

At start-up and then every `NODUS_ENTRA_ACCESS_SYNC_HOURS` the backend asks
Microsoft Graph, with the app's client credentials, whether each active
Entra-linked account still exists and is enabled. For an account that does
not, it ends the sessions and suspends the API keys (and the keys that account
minted for others). When the account is back, or the user signs in through
Entra again, the keys are restored. A Graph error changes nothing. Run one
check by hand with `python -m app.cli entra-sync`.

With `NODUS_AUTH_ENTRA_SERVICE_PRINCIPAL_ID` (the object id of the app's
enterprise application) set, an account without any app role assignment on it
counts as removed too, which fits a registration with "Assignment required".

The sync needs **application** permissions on Microsoft Graph, granted with
admin consent: `User.Read.All` for the account lookup, and `Directory.Read.All`
when the service principal id is set (the least privileged permission for
listing a user's app role assignments).

### Group overage

Entra caps the `groups` claim at roughly 200 entries per token. Beyond
that it drops the claim and substitutes a `_claim_names` pointer to the
Graph endpoint that would enumerate the rest. The backend does not call
Graph — doing so would need `GroupMember.Read.All` with tenant admin
consent plus a network round-trip on every single login — so users in
overage cannot be mapped by group at all.

**The fix is app roles** (step 4 above). The `roles` claim has no overage
cap, so it resolves correctly no matter how many groups an account belongs
to. Assign the same security groups to the app roles and the group env
vars become unnecessary.
