# Threat model: Nodus
<!-- threat-model-format: 1 -->

## System
Nodus is a self-hosted Technology Radar web app: a FastAPI backend (`src/backend/app`) with a SQL database (SQLite, PostgreSQL or MySQL) and a React/Vite SPA (`src/frontend`). The root `Dockerfile` builds one image that serves the API under `/api` and the built SPA from the same origin; `.github/workflows/docker-publish.yml` publishes it to GHCR. The operator runs it and chooses one of three auth modes (disabled, local accounts, Entra ID SSO plus local break-glass accounts). The production target is internet- or intranet-reachable behind TLS terminated by a proxy or PaaS ingress (assumed), single-tenant per organisation. Anonymous visitors see the public radar unless `NODUS_PUBLIC_READER_DISABLED` is set. Tests (`src/backend/tests`, `src/frontend/tests`), `scripts/`, `docs/`, `assets/` and `docker-compose.yml` (local development only) do not ship.

## Principals
- P1 Anonymous visitor: anyone who reaches the host. Controls: every request without a valid bearer token, query and path parameters, OIDC callback `code` and `state`, login and MFA bodies. Trusted for: reading topics not flagged `not_for_external_publication`, with PII stripped.
- P2 PublicReader account: a local account with role `public_reader`. Controls: same as P1 plus a session token. Trusted for: the same as P1.
- P3 Peer Nodus instance: another organisation whose exported JSON (peer references, technology share) a writer or admin pastes in. Controls: the whole import payload, including base64 image bytes, URLs and markdown text. Trusted for: nothing.
- P4 Reader: internal account (local or Entra). Controls: authenticated requests, project proposals, edits on records where they hold an owner or editor grant. Trusted for: reading all topics and factsheets; funnel access when the capability and setting allow it.
- P5 Writer: Advisory Group member. Controls: catalog content (topics, factsheets, persons, media uploads, markdown fields), peer-reference imports, technology-share exports, own API keys. Trusted for: changing catalog content; not users, settings, backups or methods.
- P6 Admin: Radar Curator. Controls: users, roles, teams, settings (visibility, capabilities, funnel), methods, help page markdown, backup files for restore, technology-share imports, API keys for any user. Trusted for: everything inside the application.
- P7 Entra ID tenant: issues ID tokens whose `roles` and `groups` claims decide the application role. Trusted for: identity and role claims, after signature, issuer, audience and nonce checks.
- P8 Operator: sets `NODUS_*` environment variables, the database URL, the image, the CLI (`app.cli create-admin`). Trusted for: everything; operator misconfiguration is out of scope for the app (assumed).

## Assets
- A1 Non-public topics, factsheets, assessments and scores: internal scouting and strategy content an organisation does not publish.
- A2 Personal data: persons (name, e-mail, phone, department), user accounts, team membership, `created_by` and movement history.
- A3 Credentials: password hashes, TOTP secrets, session tokens, API keys, MFA challenges, Entra client secret, backup encryption passwords.
- A4 Role and grant integrity: who is Admin or Writer, record grants, team membership; a gain here gives write access to A1 and A2.
- A5 Funnel data: projects, proposals, decisions, strategic priorities, visible only to funnel readers.
- A6 Database integrity and availability: a restore in `fresh` mode wipes the database; a bad import or parser crash can corrupt or stop the service.
- A7 Integrity of the published image and the SPA served to every user.

## Wanted
- W1 An anonymous caller or PublicReader reads a topic flagged `not_for_external_publication`, a person, or another PII field, through any read route, cycle snapshot, report, relation, movement or media endpoint (assumed). Where: S2. Why: A1 and A2 leak to the internet.
- W2 A caller authenticates as another user or gets a session without passing password, MFA or Entra validation; or a revoked, expired or deactivated credential still works (assumed). Where: S1. Why: A3 and A4.
- W3 A Reader or Writer performs an action reserved for a higher role, edits a record without a grant, or reads funnel data without funnel access (assumed). Where: S3, S4. Why: A4 and A5.
- W4 Stored script execution in the SPA from content a lower-trust principal controls: factsheet markdown, help markdown, imported peer or technology-share data, image bytes (assumed). Where: S5, S6. Why: session token theft from `localStorage` (A3).
- W5 A crafted upload or import (image, backup zip, share JSON) that crashes or exhausts the server, writes outside its tables, or bypasses the import's content limits (assumed). Where: S5. Why: A6.
- W6 A path where a credential or secret reaches logs, error details, URLs or API responses (assumed). Where: S1, S4, S7. Why: A3.

## Not wanted

## Validation
- V1 A finding names the request (method, path, body), the principal from Principals that sends it, the auth mode it needs (disabled, local, Entra), and the handler path from the router to the operation or data it reaches (assumed).
- V2 Findings that need `NODUS_AUTH_DISABLED=1` are only valid when they do not rely on that mode granting admin, since that mode is documented as single-user (`docs/auth.md`).
- V3 Backend behaviour can be checked with the pytest suite in `src/backend/tests` (in-memory SQLite per test, `tests/conftest.py`); authorization tests live in files such as `test_funnel_access.py`, `test_anonymous_flow.py`, `test_public_reader_disabled.py`, `test_grants.py`.

## Surfaces
### S1 Authentication and credentials
- paths: `src/backend/app/auth.py`, `src/backend/app/auth_entra.py`, `src/backend/app/routers/auth.py`, `src/backend/app/routers/auth_entra.py`, `src/backend/app/routers/api_keys.py`, `src/backend/app/models/auth_session.py`, `src/backend/app/models/mfa_challenge.py`, `src/backend/app/models/api_key.py`, `src/backend/app/models/user.py`, `src/backend/app/services/credentials.py`, `src/backend/app/services/login_throttle.py`, `src/backend/app/services/entra_access.py`, `src/frontend/src/shared/tokenStore.ts`, `src/frontend/src/shared/AuthCallbackPage.tsx`
- reached by: P1, P2, P4, P5, P6, P7
- input: `Authorization: Bearer` header, login username and password, `mfa_token` and TOTP code, OIDC `code`, `state` and the `nodus_oidc_state` cookie, ID token claims, API key create and revoke requests.
- invariants:
  - I1 Session tokens, MFA challenge tokens and API keys are stored only as SHA-256 hashes and looked up by hash. Enforced: `src/backend/app/auth.py` `hash_token`, `_resolve_session_token`, `_resolve_api_key`.
  - I2 A session or API key resolves to a user only when it is not expired, not revoked, not suspended, and the user exists and `is_active`; an API key acts with the lower of its `level` and the owner's current role. Enforced: `src/backend/app/auth.py` `_resolve_session_token`, `_resolve_api_key`.
  - I3 Login returns the same 401 for unknown user, inactive user and wrong password, and runs bcrypt in each case. Enforced: `src/backend/app/routers/auth.py` `login`, `_DUMMY_PASSWORD_HASH`.
  - I4 With MFA enabled, a session is issued only after a 6-digit TOTP check against an unexpired challenge that allows 5 wrong codes, and a TOTP time step is accepted once. Enforced: `src/backend/app/routers/auth.py` `login_mfa`; `src/backend/app/auth.py` `match_totp_step`; `src/backend/app/services/login_throttle.py` `record_mfa_failure`.
  - I5 The Entra callback checks `state` against the cookie, uses PKCE, and accepts the ID token only after signature (JWKS), issuer, audience, nonce and `oid` checks. Enforced: `src/backend/app/routers/auth_entra.py` `entra_callback`; `src/backend/app/auth_entra.py` `validate_id_token`.
  - I6 The Entra role comes only from the recognised values `admin`, `writer`, `reader` or configured group object IDs, defaults to Reader, and never yields PublicReader. Enforced: `src/backend/app/auth_entra.py` `role_from_app_roles`, `role_from_group_ids`; `src/backend/app/routers/auth_entra.py` `_resolve_or_provision_user`.
  - I7 A writer mints, lists and revokes only their own API keys; acting on another user's key needs Admin; no keys while auth is disabled. Enforced: `src/backend/app/routers/api_keys.py` `create_api_key`, `list_api_keys`, `revoke_api_key`.
  - I33 Password change, MFA disable, admin password reset, deactivation and `create-admin --force` end the account's other sessions; deactivation suspends its API keys and those it minted for others, and reactivation lifts only that suspension. Enforced: `src/backend/app/services/credentials.py` `apply_access_change`, `end_sessions`.
  - I34 Repeated password failures per username and wrong MFA codes per account are throttled (429 with Retry-After), and every password failure costs one bcrypt check. Enforced: `src/backend/app/services/login_throttle.py`; `src/backend/app/routers/auth.py` `login`.
  - I35 The Entra session token never appears in a URL: the callback stores it in an HttpOnly cookie scoped to `/api/auth/entra`, and the SPA collects it once with `POST /api/auth/entra/complete`; ID tokens need RS256 and a valid `exp`. Enforced: `src/backend/app/routers/auth_entra.py` `entra_callback`, `entra_complete`; `src/backend/app/auth_entra.py` `validate_id_token`.
  - I36 API keys cannot mint or revoke keys or change their owner's password, MFA or profile. Enforced: `src/backend/app/auth.py` `require_session_user`; `src/backend/app/routers/api_keys.py` `_require_login_session`.
  - I8 With `NODUS_PUBLIC_READER_DISABLED`, anonymous and `public_reader` callers get 401 on every gated route and at login. Enforced: `src/backend/app/auth.py` `current_user_optional`; `src/backend/app/routers/auth.py` `login`, `login_mfa`.
- sinks: `AuthSession` and `ApiKey` creation, user provisioning and role sync from Entra claims, redirect to the SPA callback with the session token.

### S2 Public read surface (radar, catalog, cycles, media)
- paths: `src/backend/app/routers/registry.py`, `src/backend/app/routers/radar.py`, `src/backend/app/routers/cycles.py`, `src/backend/app/routers/movements.py`, `src/backend/app/routers/relations.py`, `src/backend/app/routers/initiatives.py`, `src/backend/app/routers/peer_references.py`, `src/backend/app/routers/peer_export.py`, `src/backend/app/routers/segments.py`, `src/backend/app/routers/parties.py`, `src/backend/app/routers/media.py`, `src/backend/app/services/visibility.py`, `src/backend/app/services/deliverables.py`, `src/backend/app/services/peer_export.py`
- reached by: P1, P2, P4, P5, P6
- input: topic slugs and IDs, cycle IDs, filters and query parameters, media asset UUIDs.
- invariants:
  - I9 Every read route that returns a topic, its children or a snapshot filters out `not_for_external_publication` topics when `is_public_only(user)`. Enforced: `src/backend/app/auth.py` `is_public_only`; `src/backend/app/routers/registry.py`, `src/backend/app/routers/radar.py`, `src/backend/app/routers/cycles.py` call sites; `src/backend/app/services/peer_export.py` export query.
  - I10 Fields in topic, radar, factsheet, movement, peer-reference and deliverable payloads are stripped per role according to the visibility setting. Enforced: `src/backend/app/services/visibility.py` `apply_field_visibility`, `field_visible`, `strip_factsheet_fields`.
  - I37 Media bytes reach public-only callers only for an asset that a public topic uses as hero image. Enforced: `src/backend/app/routers/media.py` `get_media`.
  - I11 Person management routes require Writer. Enforced: `src/backend/app/routers/persons.py` `WriterDep` on every route.
  - I12 Every non-auth router runs `current_user_optional` as a router dependency. Enforced: `src/backend/app/main.py` `_gated`.
- sinks: JSON, CSV, XLSX and markdown responses containing topic, person and assessment data; media bytes served with the stored content type.

### S3 Internal writes, record grants and the funnel
- paths: `src/backend/app/routers/funnel*.py`, `src/backend/app/routers/teams.py`, `src/backend/app/routers/registry.py`, `src/backend/app/routers/persons.py`, `src/backend/app/services/grants.py`, `src/backend/app/services/teams.py`, `src/backend/app/services/projects.py`, `src/backend/app/services/project_*.py`, `src/backend/app/services/proposals.py`
- reached by: P4, P5, P6
- input: topic and factsheet bodies, project and proposal bodies, assessment answers, decisions, pairing and priority links, team member lists.
- invariants:
  - I13 Writer routes reject anonymous (401) and readers (403); admin routes reject everyone but Admin. Enforced: `src/backend/app/auth.py` `require_writer`, `require_admin`.
  - I14 Reader routes reject anonymous and `public_reader`, whatever the public-reader flag says. Enforced: `src/backend/app/auth.py` `require_reader`, `is_internal_user`.
  - I15 A record edit by a non-admin needs an owner or editor grant held by an active internal account; grants are ignored for public readers. Enforced: `src/backend/app/services/grants.py` `can_edit_record`, `require_record_editor`.
  - I38 Only an admin links an account to a Person named in a project role or as business owner; a user may claim only an account-less Person with their own name. Enforced: `src/backend/app/routers/auth.py` `link_my_profile`; `src/backend/app/routers/persons.py` `update_person_endpoint`; `src/backend/app/services/persons.py` `person_holds_project_role`.
  - I39 A lead or editor of a project does not decide for its team authorities or record a decision on behalf of a role holder, unless the method allows editor approval. Enforced: `src/backend/app/services/project_decisions.py` `decide_options`.
  - I16 Funnel routes need an internal account whose role holds `funnel_view` and `funnel.enabled` true, admins always. Enforced: `src/backend/app/routers/funnel.py` `require_funnel_reader`; `src/backend/app/services/visibility.py` `can_view_funnel`.
- sinks: database writes to topics, projects, proposals, decisions, grants and team membership.

### S4 Administration (users, settings, methods, help pages, backup)
- paths: `src/backend/app/routers/users.py`, `src/backend/app/routers/settings.py`, `src/backend/app/routers/methods.py`, `src/backend/app/routers/help_pages.py`, `src/backend/app/routers/backup.py`, `src/backend/app/services/backup_service.py`, `src/backend/app/services/method_validation.py`, `src/backend/app/services/help_pages.py`, `src/backend/app/cli.py`, `src/backend/app/scripts/create_user.py`
- reached by: P6, P8 (and P4 for `GET /help/pages/{slug}` and method reads)
- input: user create and update bodies with roles, setting values, method definition JSON, help markdown, backup files and their passwords, restore mode and conflict resolutions.
- invariants:
  - I17 User management, setting writes, method import, validate and delete, help page writes, and every backup route require Admin. Enforced: `src/backend/app/routers/users.py`, `src/backend/app/routers/settings.py`, `src/backend/app/routers/methods.py`, `src/backend/app/routers/help_pages.py`, `src/backend/app/routers/backup.py` `AdminDep` parameters.
  - I18 Encrypted backups use PBKDF2-HMAC-SHA256 (600k iterations) and AES-256-GCM; a wrong password fails authentication. Enforced: `src/backend/app/services/backup_service.py` `_derive_key`, `_encrypt_envelope`, `_decrypt_envelope`.
  - I19 A backup is restored only when its manifest `format_version` is supported, and restore mode is `fresh` or `addon`. Enforced: `src/backend/app/services/backup_service.py` `_read_manifest`; `src/backend/app/routers/backup.py` `restore_uploaded`.
  - I20 Help page markdown is refused when empty, over 60,000 characters, or containing raw HTML or non-figure images. Enforced: `src/backend/app/services/help_pages.py` `check_markdown`.
- sinks: role changes, account deletion, setting values that drive visibility and capabilities, table truncation and row inserts on restore.

### S5 Uploads and cross-instance imports
- paths: `src/backend/app/routers/media.py`, `src/backend/app/services/media.py`, `src/backend/app/routers/peer_import.py`, `src/backend/app/services/peer_import.py`, `src/backend/app/schemas/peer_import.py`, `src/backend/app/routers/technology_share.py`, `src/backend/app/services/technology_share.py`, `src/backend/app/schemas/technology_share.py`
- reached by: P3 (through P5 or P6), P5, P6
- input: multipart image uploads; peer-reference JSON; technology-share envelopes with names, URLs, markdown, segments and base64 images.
- invariants:
  - I21 Image uploads require Writer, an allowed content type (JPEG, PNG, WebP, AVIF) and at most 10 MB, and are re-encoded to AVIF before storage. Enforced: `src/backend/app/routers/media.py` `upload_media`; `src/backend/app/services/media.py` `decode_image`, `build_media_asset`.
  - I22 Shared images pass the same decode and re-encode path as uploads. Enforced: `src/backend/app/services/technology_share.py` `_image_readable`, `_create_technology`.
  - I23 Shared links keep only web URLs within the length limit. Enforced: `src/backend/app/schemas/technology_share.py` `is_web_url`; `src/backend/app/services/technology_share.py` `_share_links`.
  - I24 Technology-share import requires Admin and never changes an existing technology; export requires Writer and leaves out non-public and off-radar technologies and internal data. Enforced: `src/backend/app/routers/technology_share.py` `import_technologies`, `export_technologies`; `src/backend/app/services/technology_share.py` `build_export`.
  - I25 Peer-reference import requires Writer. Enforced: `src/backend/app/routers/peer_import.py` `import_peer_references`.
- sinks: Pillow decode and resize, database inserts of imported rows, media blobs later served to every visitor.

### S6 Rendering of user content in the SPA
- paths: `src/frontend/src/topic-detail/FactsheetMarkdown.tsx`, `src/frontend/src/help/HelpMarkdown.tsx`, `src/frontend/src/shared/tokenStore.ts`
- reached by: P3, P5, P6 (authors); every principal (viewers)
- input: factsheet and help markdown, link targets, image references.
- invariants:
  - I26 Markdown is rendered with react-markdown without a raw-HTML plugin, so HTML in content is not rendered as markup. Enforced: `src/frontend/src/topic-detail/FactsheetMarkdown.tsx` `FactsheetMarkdown`; `src/frontend/src/help/HelpMarkdown.tsx`.
  - I27 Help links keep only `help:`, figure, `http(s)`, `mailto`, fragment and same-origin path URLs. Enforced: `src/frontend/src/help/HelpMarkdown.tsx` `helpUrlTransform`.
  - I28 Factsheet markdown images are rendered as alt text, never fetched. Enforced: `src/frontend/src/topic-detail/FactsheetMarkdown.tsx` `components.img`.
- sinks: DOM of every user's session, which holds the bearer token in `localStorage`.

### S7 Configuration, serving and release pipeline
- paths: `src/backend/app/config.py`, `src/backend/app/main.py`, `Dockerfile`, `src/backend/Dockerfile`, `src/frontend/Dockerfile`, `src/frontend/nginx.conf`, `.github/workflows/*.yml`
- reached by: P8, and P1 for the docs routes and static files
- input: `NODUS_*` environment variables, HTTP Basic credentials for API docs, static file paths, pushes to `main`.
- invariants:
  - I29 API docs routes are absent when docs are disabled and need HTTP Basic, compared in constant time, when a docs password is set. Enforced: `src/backend/app/main.py` `_require_docs_auth`.
  - I30 CORS allows only the configured origin list, defaulting to the Vite dev origin. Enforced: `src/backend/app/config.py` `cors_origins`; `src/backend/app/main.py` `CORSMiddleware`.
  - I31 Demo users are seeded only when `NODUS_ENV` is `dev` or `test`, and outside those a demo account that still accepts the demo password is deactivated at start-up. Enforced: `src/backend/app/config.py` `env_allows_demo_seeding`; `src/backend/app/main.py` `deactivate_demo_users`.
  - I32 The publish workflow uses read-only contents permission and refuses to overwrite an existing version tag. Enforced: `.github/workflows/docker-publish.yml` `permissions`, step "Fail if version tag already exists in GHCR".
- sinks: process configuration, the published container image, static SPA assets.

## Global invariants
- G1 Role checks run server-side through the FastAPI dependencies `OptionalUserDep`, `ReaderDep`, `WriterDep`, `AdminDep`; the SPA hides controls but is never the enforcement point. Enforced: `src/backend/app/auth.py` `current_user_optional`, `require_reader`, `require_writer`, `require_admin`.
- G2 Anonymous callers and `public_reader` accounts are treated identically by every visibility check. Enforced: `src/backend/app/auth.py` `is_public_only`, `is_internal_user`.
- G3 The synthetic admin exists only when `NODUS_AUTH_DISABLED` is set and is never persisted. Enforced: `src/backend/app/auth.py` `AuthDisabledProvider`, `synthetic_admin`.
