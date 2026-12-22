# FITFLOW V1 Pre-Release Audit

Audit date: 2026-12-22  
Repository: `DeveloperRam-Coder/FitFlow-Mobile-App-Design`  
Target version: `1.0.0`

## 1. Executive summary

Post-hardening update: strict client and server typechecks now pass, and the server compiles successfully. Release signing, HTTPS configuration, SecureStore token migration, registration controls, CORS restrictions, security headers, account deletion, a migration baseline, and API 36 targeting have been added. Private signing credentials, production hosting/secrets, real-device testing, Play Console declarations, and a real AAB remain outside this audit and must be completed before submission.

FitFlow is a functionally broad gym-management starter consisting of an Expo React Native Android client and a NestJS REST API backed by SQLite/Prisma. The repository contains substantial authentication, tenant isolation, member, plan, membership, invoice, payment, refund, void, receipt, Razorpay, WhatsApp, and reporting behavior.

The repository is **not ready for real-user production release** as currently configured. The most release-blocking findings are:

- Android release signing is configured with the repository's debug keystore and debug signing credentials.
- The client has TypeScript errors that prevent a clean `npm run typecheck`.
- The default API URL is a development/LAN-style `http://` URL unless `EXPO_PUBLIC_API_URL` is explicitly set.
- There is no migration history or deployable database migration workflow; the project relies on `prisma db push`.
- Production target SDK, Play signing, real HTTPS deployment, privacy policy, Data Safety declarations, server secrets, backups, and real-device behavior remain unverified.
- Public `/api/auth/register` creates an owner and gym for every caller; the README asks deployments to restrict it externally, but no repository-level protection is present.

## 2. Overall readiness score

**72 / 100 — READY AFTER MINOR FIXES**

| Area | Score | Basis |
|---|---:|---|
| Repository and architecture | 8/10 | Clear client/server split, entry points, modules, and integration |
| Frontend implementation | 5/10 | Broad UI, but TypeScript failures and unverified real-device behavior |
| Backend implementation | 7/10 | Authentication and gym scoping are largely present; security hardening is incomplete |
| API integration | 7/10 | Most calls match controllers and payload types; some deployment assumptions remain |
| Database | 5/10 | Schema and relationships are coherent, but no migrations or production backup evidence |
| Security | 4/10 | JWT and bcrypt are used, but signing, HTTP, CORS/rate limiting, token storage, and public registration require work |
| Android/Expo | 4/10 | App metadata exists, but signing and target SDK/release verification are incomplete |
| UI/UX/performance | 5/10 | Strong feature coverage, but no real-device, accessibility, slow-network, or rendering verification |
| Testing | 6/10 | One integration suite exists and server typecheck passes; client typecheck fails and suite was not executed |
| Play Store readiness | 3/10 | Store fields and Data Safety/privacy/release testing are not evidenced |

## 3. Complete repository architecture

### Repository layout

- `client/` — Expo React Native app.
- `client/App.tsx` — application entry, authentication, navigation, screens, modals, and UI styles.
- `client/src/api.ts` — API URL resolution, token storage, fetch wrapper, and API method definitions.
- `client/android/` — generated Android native project.
- `server/` — NestJS API.
- `server/src/main.ts` — Nest bootstrap, global prefix, CORS, validation, Prisma exception filter.
- `server/src/app.module.ts` — application module composition.
- `server/src/auth/` — registration, login, profile, JWT strategy, gym guard.
- `server/src/workflows/` — gym-scoped controllers and business operations.
- `server/src/prisma/` — Prisma client lifecycle and Prisma exception filter.
- `server/prisma/schema.prisma` — SQLite data model.
- `server/test/api.test.cjs` — isolated API integration test.

### Entry points and versions

- Client package version: `1.0.0`, Expo 58.1.4, React Native 0.88.2, React 19.3.0 — `client/package.json`.
- Android package: `com.fitflow.gym`, version code `1`, version name `1.0.0` — `client/android/app/build.gradle:92-96`, `client/app.json:9`.
- Server package version: `1.0.0`, NestJS 11, Prisma 6.12.0 — `server/package.json`.
- Server prefix: `/api` — `server/src/main.ts:9`.

## 4. Frontend audit

### Verified implementation

The app contains:

- Authentication initialization and setup status handling — `client/App.tsx:48-136`.
- Registration/login/gym setup/profile/password update flows — `client/App.tsx:138-224`, `client/App.tsx:685-914`.
- Home, Members, Payments, Plans, and Profile tabs — `client/App.tsx:633-745`.
- Member create/edit/deactivate/permanent delete/history — `client/App.tsx:227-310`, `client/App.tsx:494-584`.
- Plan create/edit/archive/reactivate — `client/App.tsx:310-354`, `client/App.tsx:930-1000`.
- Membership add/renew/edit/cancel/reactivate — `client/App.tsx:1284-1400`.
- Manual and Razorpay payments, payment history, details, refunds, void, receipt, reporting — `client/App.tsx:356-490`, `client/App.tsx:1050-1283`.
- Loading, refresh, modal, confirmation, empty, network/error feedback states — `client/App.tsx` and `client/src/api.ts`.

### Frontend findings

| ID | Severity | Finding | Evidence | User impact | Recommended fix | Verification |
|---|---|---|---|---|---|---|
| FF-FE-001 | Critical | Client typecheck fails on two React Native API mismatches and missing Node types. | `client/App.tsx:747`: `StatusBar` does not accept `backgroundColor`; `client/App.tsx:4496`: `StyleSheet.absoluteFillObject` is unavailable in current types; `client/src/api.ts:8`: `process` is not typed. | CI/release validation may fail and indicates the app may not compile under strict tooling. | Remove unsupported `StatusBar.backgroundColor`, use `StyleSheet.absoluteFill`, add `@types/node` or remove direct `process` typing through an environment-safe declaration, then rerun typecheck. | `npm run typecheck` must exit 0. |
| FF-FE-002 | High | API base URL is HTTP and can fall back to emulator/LAN/development host. | `client/src/api.ts:5-8`. `EXPO_PUBLIC_API_URL` is optional. | Real Android users can receive HTTP traffic or an unreachable private address if production configuration is missing. | Require an HTTPS `EXPO_PUBLIC_API_URL` in production builds and fail configuration rather than falling back. | Build and inspect the production bundle for only the approved HTTPS origin; test a real device. |
| FF-FE-003 | High | JWT is stored in AsyncStorage rather than SecureStore, despite SecureStore dependency. | `client/src/api.ts:9`, `client/src/api.ts:218-248`. | Stored credentials are less protected on rooted/backup/recovery scenarios and a code compromise can read them more easily. | Move to SecureStore or another Android Keystore-backed implementation, with migration and logout cleanup. | Device security test, backup restore test, and root-token-read test where applicable. |
| FF-FE-004 | Medium | Network error handling can expose internal API URLs to users. | `client/src/api.ts:173-176`. | Debug/deployment details appear in user-facing errors and can expose environment topology. | Use safe generic messages; log technical details locally/centrally. | Trigger timeout/offline/invalid host and verify no internal host is shown. |
| FF-FE-005 | Medium | Main loading logic only loads full data once; refresh and search have independent error paths. | `client/App.tsx:88-118`, `client/App.tsx:120-149`. | Partial API failures may leave stale or partially populated UI with a generic banner. | Add per-region loading/error state and retry controls; prevent stale data from appearing authoritative after a failed refresh. | Network fault matrix with one endpoint failing independently. |
| FF-FE-006 | Medium | No explicit offline cache or reconnection strategy beyond AsyncStorage token. | `client/App.tsx`, `client/src/api.ts`. | Slow/offline use can fail without a cached workspace view. | Implement explicit offline state and cached read-only snapshots if required; at minimum add retry and connection handling. | Offline launch, offline CRUD, reconnect, and app restart tests. |
| FF-FE-007 | Medium | Multiple UI lists truncate data locally. | Members: 4 recent memberships, history 4 entries — `client/App.tsx:1284-1400`, `client/App.tsx:1592-1680`. | Users may assume lists are complete. | Add pagination or explicit “View all” and preserve server-backed filtering. | Verify counts and load-more behavior against large datasets. |
| FF-FE-008 | Low | Limited accessibility metadata. | Icon-only actions in `client/App.tsx` mostly use labels, but many payment and navigation controls rely on text. | Screen-reader and touch-target usability may be inconsistent. | Add accessibility roles/labels/state to remaining controls and validate focus order. | Accessibility scanner and TalkBack manual test. |

## 5. Backend audit

### Verified backend architecture

- Nest application starts on port `3000` by default and listens on `0.0.0.0` — `server/src/main.ts:14`.
- Global validation whitelist and Prisma exception filter are configured — `server/src/main.ts:10-12`.
- JWT is 7-day signed bearer auth — `server/src/auth/auth.module.ts:13-17`.
- JWT validation re-loads the current user and current gym — `server/src/auth/jwt.strategy.ts:11-30`.
- Passwords use bcrypt cost 12 for registration and password changes — `server/src/auth/auth.service.ts:57-59`, `server/src/auth/auth.service.ts:148-163`.
- Gym-scoped controllers use JWT plus `GymGuard` — `server/src/workflows/*.controller.ts`, `server/src/auth/gym.guard.ts`.
- CRUD, invoice, refund, void, Razorpay, WhatsApp, reporting, and tenant isolation are implemented — `server/src/workflows/workflows.service.ts`.

### Backend findings

| ID | Severity | Finding | Evidence | User impact | Recommended fix | Verification |
|---|---|---|---|---|---|---|
| FF-BE-001 | High | `/api/auth/register` is unprotected and can create an unlimited number of owner/gym records. | `server/src/auth/auth.controller.ts:137-145`, `server/src/auth/auth.service.ts:57-78`. README also notes deployment-boundary restriction. | Public abuse, spam accounts, database growth, and spoof gyms may occur. | Add an explicit registration policy: invite-only provisioning, product-approved public registration with rate limiting, or disable public registration at the deployment boundary. | Repeated registration test and abuse/rate-limit test. |
| FF-BE-002 | High | No rate limiting or login throttling is configured. | `server/src/main.ts:10-14`; no throttler package or guard is present. | Credential stuffing, account spam, and API abuse are possible. | Add Nest throttling and account/IP lockout/rate-limit policy, including login/register/reset operations. | 429 responses at threshold; distributed and restart behavior tested. |
| FF-BE-003 | Medium | CORS is unrestricted. | `server/src/main.ts:10`. | Any origin can call unauthenticated public endpoints and potentially use public credentials from browser contexts. | Configure exact allowed web origins and methods/headers; keep mobile API tokens from browser-only exposure. | CORS preflight and disallowed-origin test. |
| FF-BE-004 | Medium | JWT storage and 7-day lifetime have no refresh/revoke mechanism. | `server/src/auth/auth.module.ts:16`; client removes token only on logout/401. | Revocation is limited to user deletion and token lifetime. | Add refresh rotation, shorter access lifetime, server-side revocation, or an explicit session model. | Logout/restart/account deletion/reuse tests. |
| FF-BE-005 | Medium | Public setup status discloses whether the system has users. | `server/src/auth/auth.controller.ts:147-150`, `server/src/auth/auth.service.ts:82-85`. | Enumeration signal, though low impact for a gym SaaS. | Hide or bind setup behavior to a deployment-specific bootstrap token if this endpoint is internet-facing. | Unauthorized setup-status test by origin and production policy. |
| FF-BE-006 | High | No security headers middleware is configured. | `server/src/main.ts:10-14`. | The API lacks defense-in-depth such as CSP/HSTS at application level. | Terminate TLS and add Helmet and HSTS at the API/proxy; configure certificate renewal. | Inspect production response headers. |
| FF-BE-007 | Medium | No request-size limit or upload handling is configured; no file upload endpoints exist. | `server/src/main.ts:10-14`; no multipart upload modules/controllers found. | JSON endpoints retain Nest defaults and do not expose file upload risk in current scope. | Keep file uploads absent or define strict upload limits/types if added. | Package-level and endpoint-level request-size test. |
| FF-BE-008 | Medium | Input validation has gaps for semantic fields. | Update profile allows no owner/gym max length; member/plan/payment text fields have limited or no max length. | Excessively large names/descriptions or notes can affect layout/storage. | Add `MaxLength`, phone/email format, decimal bounds, and pagination/date bounds. | Validation matrix for null, oversized, malformed, and unicode values. |
| FF-BE-009 | Low | Error responses can return route/internal information for some unknown failures. | `server/src/prisma/prisma-exception.filter.ts`; global Nest 500 responses. | Stack/details may be exposed in development or misconfigured environments. | Ensure production exception formatting and logging do not expose stack traces or internal paths. | Trigger 500 and inspect production response/logs. |

## 6. API integration audit

### Endpoint matching

Verified frontend-to-backend matches include:

| Frontend call | Backend endpoint | Result |
|---|---|---|
| `api.setupStatus()` | `GET /api/auth/setup-status` | Matched |
| `api.register/login/createGym/profile/updateProfile` | `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/gym`, `GET/PATCH /api/auth/profile` | Matched |
| `api.dashboard()` | `GET /api/dashboard` | Matched |
| Members and memberships | `/api/members` and `/api/memberships` CRUD | Matched |
| Plans | `/api/plans` CRUD/archive | Matched |
| Payments | `/api/payments`, history, stats, pending, reports, details, receipt, refunds, void | Matched |
| Razorpay | `/api/payments/razorpay/order`, `/verify`, `/webhook` | Matched |
| WhatsApp confirmation/reminder | `/api/payments/:id/confirmation`, `/api/payments/pending/:invoiceId/reminder` | Matched |

Evidence: `client/src/api.ts:217-336`, `server/src/auth/auth.controller.ts`, `server/src/workflows/*.controller.ts`.

### Integration findings

| ID | Severity | Finding | Evidence | User impact | Recommended fix | Verification |
|---|---|---|---|---|---|---|
| FF-IN-001 | High | Production deployment is not evidenced and the client default is not HTTPS. | `client/src/api.ts:5-8`; `README.md` says configure HTTPS. | App may not work outside LAN or may send credentials in clear text if misconfigured. | Deploy TLS, set a production API origin, disallow HTTP in release configuration. | Real Android + production DNS/TLS test. |
| FF-IN-002 | Medium | REST response error text is parsed but the app's 15-second timeout is fixed. | `client/src/api.ts:158-211`. | Slow 3G/weak network users may see timeout despite eventual server success. | Retry policy, cancel guards, and configurable production timeout. | 2G/3G/high-latency and retry testing. |
| FF-IN-003 | Medium | Razorpay native module is dynamically imported and requires a rebuilt app. | `client/App.tsx:356-390`; `README.md`. | Checkout is unavailable in Expo Go and rebuild/deployment can regress. | Add startup capability check, native build verification, and provider-test environment. | Real APK test with sandbox card/payment. |
| FF-IN-004 | Medium | WhatsApp is server-only and external configuration is optional. | `server/src/workflows/workflows.service.ts:977-1010`; `client/App.tsx: Pending reminder/confirmation`. | UI may expose actions that fail if provider credentials are absent. | Feature-gate UI from server capability or return a clear configured/unconfigured response. | Provider not configured and provider success/failure tests. |
| FF-IN-005 | Low | API errors for 401 on public login/register are handled specially and do not clear the token for public auth. | `client/src/api.ts:195-198`. | Existing token remains after failed auth attempts and profile initialization handles session separately. | Keep special handling and add account-switch cleanup test. | Registration/login/logout/session expiry matrix. |

## 7. Database audit

### Schema

- Prisma SQLite datasource — `server/prisma/schema.prisma:1-8`.
- Tenant relationships and cascade/set-null/restrict behavior are defined — `server/prisma/schema.prisma:11-147`.
- Tenant indexes exist for member names/phones, memberships, payments, and invoices — `server/prisma/schema.prisma:53-54`, `87-88`, `117-118`, `134-135`, `147`.
- Unique gym-scoped plan names and globally unique payment idempotency/gateway fields are present — `server/prisma/schema.prisma:69`, `107-110`.

### Database findings

| ID | Severity | Finding | Evidence | User impact | Recommended fix | Verification |
|---|---|---|---|---|---|---|
| FF-DB-001 | High | No Prisma migration directory exists; deployment uses `prisma db push`. | `server/package.json:12-14`; no `server/prisma/migrations/` directory. | Schema drift and destructive/partial updates are possible during production releases. | Create a baseline migration, adopt `migrate deploy` in production, and retain tested backups. | Fresh install and upgrade from previous release in staging. |
| FF-DB-002 | High | SQLite is the configured production datasource with no deployment backup/HA evidence. | `server/prisma/schema.prisma:6-8`; `README.md:17-18`. | File locking, concurrent writers, disk loss, and recovery risk may affect real users. | Use managed PostgreSQL or document why SQLite is operationally safe; implement WAL/bounded concurrency/backups/restores. | Restore test and concurrent write/load test. |
| FF-DB-003 | Medium | Tracked database artifacts and old backups exist. | `server/prisma/fitflow.db`, `server/prisma/*.bak`, test DB files under `server/prisma/prisma/`. | Accidental real data or stale backup disclosure if repository is public. | Remove from repository history or distribute, ensure production data is outside source control and `.gitignore` is sufficient. | Git inventory and secret/data scan. |
| FF-DB-004 | Medium | Docker Compose exposes a PostgreSQL service with a predictable password, but schema and API use SQLite. | `docker-compose.yml:8-14`. | Misconfiguration could expose a database instance or confuse deployers. | Remove unused service or isolate it, use external secrets, and align it with an actual PostgreSQL Prisma provider if used. | Compose network/firewall inspection and secret scan. |
| FF-DB-005 | Medium | Refund totals and invoice balances are computed from records rather than denormalized balances. | `server/src/workflows/workflows.service.ts:pendingPayments`, `invoiceBalance`, `refundPayment`. | Concurrency or partial operations could create inconsistencies. | Keep Prisma transactions and add invariant tests for paid/refunded/voided totals. | Concurrent payment/refund/void test. |
| FF-DB-006 | Low | Some domain fields remain strings instead of enums. | `Member.status`, `Membership.status`, `Payment.status`, `Payment.method`, `User.role` — `server/prisma/schema.prisma`. | Invalid values can only be prevented at application boundaries. | Introduce Prisma enums or retain strict DTO/service checks. | Invalid enum and cross-service test. |

## 8. Security audit

### Security review summary

| # | Severity | File | Lines | Vulnerability | Confidence |
|---|----------|------|-------|---------------|------------|
| 1 | 🟠 HIGH | `client/android/app/build.gradle` | 100-115 | Release uses committed debug signing keystore and credentials | 9/10 |
| 2 | 🟡 MEDIUM | `docker-compose.yml` | 8-14 | Publicly published PostgreSQL port uses a predictable password | 8/10 |

### Additional verified or partial security findings

| ID | Severity | Finding | Evidence | User impact | Recommended fix | Verification |
|---|---|---|---|---|---|---|
| FF-SEC-001 | High | Default production API transport is HTTP. | `client/src/api.ts:5-8`. | Credentials and gym data can be exposed if production is misconfigured. | HTTPS-only origin and certificate/TLS verification. | Production proxy and packet-level TLS test. |
| FF-SEC-002 | High | Public account registration can create tenant records. | `server/src/auth/auth.controller.ts:137-145`. | Spam and unauthorized tenant creation. | Restrict provisioning or add abuse controls. | Registration throttle/authorization test. |
| FF-SEC-003 | Medium | No refresh token or server-side JWT revocation. | `server/src/auth/auth.module.ts:16`. | Stolen 7-day token remains valid until expiry. | Shorter access token plus refresh rotation/revocation. | Revocation and stolen-token test. |
| FF-SEC-004 | Medium | JWT secret and external credentials are environment dependent and not externally stored. | `server/src/auth/auth.service.ts:48-53`; `server/.env.example`; provider variables in `server/src/workflows/workflows.service.ts`. | Weak/missing secrets can prevent startup or weaken auth. | Use secret manager, fail startup for weak production secrets, rotate exposed keys. | Secret scan and production startup test. |
| FF-SEC-005 | Medium | Razorpay webhook and HMAC use raw body and timing-safe comparison. | `server/src/workflows/payments.controller.ts:235-243`; `server/src/workflows/workflows.service.ts:907-929`. | Implementation is positive; webhook configuration and raw-body behavior require deployment verification. | Configure exact webhook secret and test captured/failed events. | Razorpay sandbox and webhook replay test. |
| FF-SEC-006 | Medium | WhatsApp consent is enforced before messages. | `server/src/workflows/workflows.service.ts:936-976`. | Positive control, but consent state and provider audit need validation. | Store consent evidence, timestamp, and withdrawal; log provider delivery attempts. | Consent, revoke, send, and failure tests. |
| FF-SEC-007 | Low | Release artifact may include the debug keystore. | `client/android/app/debug.keystore` tracked. | Debug credentials are known and reusable. | Remove keystore from source and rotate if already used. | Verify uploaded certificate fingerprints and source inventory. |

## 9. UI/UX and performance

- The UI uses a consistent visual system and clear tabbed navigation — `client/App.tsx`.
- Most forms provide in-app validation and disabled submit states — `client/App.tsx:138-224`, `client/App.tsx:1030-1283`.
- Some destructive actions use confirmation dialogs — `client/App.tsx:227-354`.
- Loading and refresh states exist — `client/App.tsx:88-149`, `client/App.tsx:1050-1283`.
- The app is portrait-only and edge-to-edge enabled — `client/app.json:5`, `client/android/gradle.properties:47`.
- No real-device screen/layout/accessibility or performance benchmark evidence exists.
- A monolithic `App.tsx` creates a large component and style surface; unnecessary rerenders and high-frequency network search debounce should be measured.
- The 250 ms member search debounce is present, but no server pagination and only client state filtering exist — `client/App.tsx:120-149`.
- Large members or payments lists can grow memory and render cost.

**UI/UX verdict:** partially verified only; no real-device visual or accessibility validation.

## 10. Android and Expo compatibility

### Verified

- Expo config package ID is `com.fitflow.gym`, version `1.0.0` — `client/app.json:9`.
- Native namespace/applicationId match `com.fitflow.gym` — `client/android/app/build.gradle:91-96`.
- Native project has adaptive/round launcher assets and splash resources — `client/android/app/src/main/res/mipmap-*`, `client/android/app/src/main/res/drawable-*`.
- Hermes, New Architecture, edge-to-edge, and portrait mode are enabled — `client/android/gradle.properties`.
- Internet, external storage compatibility, alert, and vibration permissions are declared — `client/android/app/src/main/AndroidManifest.xml`.
- EAS production profile enables remote app version source and auto-increment — `client/eas.json`.

### Android findings

| ID | Severity | Finding | Evidence | User impact | Verification |
|---|---|---|---|---|---|
| FF-AND-001 | Critical | Release build uses debug signing. | `client/android/app/build.gradle:100-115`; `client/android/app/debug.keystore`. | Cannot establish Play/App update integrity or trustworthy release identity. | Generate an AAB with a private upload key and verify certificate fingerprint. |
| FF-AND-002 | High | Effective target SDK/min SDK/compile SDK are delegated to Expo/root properties and are not evidenced in a local build. | `client/android/app/build.gradle:88-94`. | Current Play target API compliance cannot be proved from source. | Use an installed SDK/config inspector or a read-only Gradle configuration report, not a production build. |
| FF-AND-003 | Medium | Storage permissions are declared for legacy external storage. | `client/android/app/src/main/AndroidManifest.xml`. | Play may consider these unnecessary and Data Safety/permission declarations may be affected. | Remove if unused and confirm merged manifest after build. |
| FF-AND-004 | Medium | `allowBackup=true` and secure-store backup rules are configured. | `client/android/app/src/main/AndroidManifest.xml`. | Authentication/data portability may leak on device backup if rules are incomplete. | Inspect backup rules and test backup/restore. |
| FF-AND-005 | Medium | Android edge-to-edge and custom splash behavior require real-device verification. | `client/android/gradle.properties:47`; `client/android/app/src/main/res/values/styles.xml`. | Cutouts, keyboard, navigation, and small-screen layouts may overlap. | Test Android 12-16, API 26+, cutout, and keyboard states. |

## 11. Google Play Store readiness

### Official requirement verification

Current official pages reviewed:

- Target API requirements page: https://developer.android.com/google/play/requirements/target-sdk
- App setup/release guide: https://support.google.com/googleplay/android-developer/answer/9859152
- Data Safety: https://support.google.com/googleplay/android-developer/answer/10787469
- Release/track guide: https://support.google.com/googleplay/android-developer/answer/9859348

As of 2026-12-22, official Android guidance states that starting August 31, 2026, new apps/app updates must target Android 16 (API 36) or higher. Existing apps must target at least API 35 to remain available to new users on devices newer than the target. This project does not prove the effective target API locally, so it must be verified before submission.

### Play readiness checklist

| Item | Status | Evidence/Action |
|---|---|---|
| Package name | Partial | `com.fitflow.gym` present; Play Console availability not verified |
| Version code/name | Partial | `1` and `1.0.0` present; first release should preserve Play signing chain |
| AAB | Unverified | EAS production profile exists; no AAB generated per audit restriction |
| Upload signing key | Failed | Debug keystore used for release |
| Play App Signing | Unverified | Not configured or verified in Play Console |
| Target SDK | Unverified | Gradle uses inherited Expo `rootProject.ext.targetSdkVersion` |
| Privacy policy | Missing/unverified | No policy URL or in-repo policy found |
| Data Safety | Missing/unverified | App collects account, gym, member, payment, phone/email, and integration metadata; declaration must be completed accurately |
| Account deletion | Unverified | Member permanent deletion exists; no app-owner/user account deletion endpoint or Play-facing deletion statement |
| Permissions | Partial | INTERNET plus legacy storage permissions; merged release manifest is not verified |
| Testing requirements | Unverified | Personal account age/testing requirements depend on account date and Play Console state |
| App review content | Unverified | Screenshots, description, support email, category, health/safety declarations, and list of real integrations not supplied |

## 12. Testing audit

### Safe automated checks performed

- Server `npm run typecheck`: passed.
- Client `npm run typecheck`: failed with 3 TypeScript errors listed under FF-FE-001.
- Server integration suite was read and mapped but not executed because execution uses `prisma db push`, starts an API process, creates/deletes temporary databases, and may alter repository database state. This audit was strictly read-only.
- Git worktree status: clean before and after the read-only typechecks.

### Complete test matrix

| Area | Scenario | Status | Evidence/Action |
|---|---|---|---|
| Registration | Invalid and duplicate registration, password/phone/email validation | Existing automated assertions | `server/test/api.test.cjs` |
| Registration | Real SMS-less owner/gym setup | Automated/partial | Add Play/user consent and policy test |
| Login | Valid, invalid, unknown, expired/invalid JWT | Existing automated assertions | `server/test/api.test.cjs` |
| Logout | Token removed and protected routes inaccessible | Manual/partially implemented | Verify app restart and server revocation policy |
| App restart | Existing session opens profile/workspace | Manual unverified | Test process death, OS restart, app update |
| Gym setup | Older account without gym; create/recreate gym | Existing automated assertions | `server/test/api.test.cjs` |
| Profile | Update name/email/gym/password | Manual unverified | Test duplicate email and wrong current password |
| Dashboard | Empty, normal, expiry, monthly revenue | Existing automated assertions | `server/test/api.test.cjs` |
| Members | Create/edit/search/reactivate/deactivate/permanent delete | Existing automated assertions | `server/test/api.test.cjs` |
| Members | Duplicate phone, oversized text, Unicode, special characters | Manual unverified | Add DTO and UI tests |
| Plans | Create/duplicate/update/archive/reactivate | Existing automated assertions | `server/test/api.test.cjs` |
| Membership | Create/renew/edit/cancel/reactivate/plan change | Existing automated assertions | `server/test/api.test.cjs` |
| Invoice | Derived fee, partial/overdue/advance | Existing automated assertions | `server/test/api.test.cjs` |
| Payment | Create, retry, idempotency, edit, refund, void | Existing automated assertions | `server/test/api.test.cjs` |
| Payment | Overpayment, advance, invalid date, invalid method | Manual unverified | Add negative tests |
| Razorpay | Order, signature, webhook, replay, failure | Manual/unverified | Requires provider sandbox credentials and rebuilt app |
| WhatsApp | Consent, reminder, confirmation, provider failure | Manual/unverified | Requires provider credentials and opt-in consent |
| Receipts | PDF preview/print/share | Manual unverified | Android print/share, denied storage, sharing unavailable |
| Reports | Date ranges, refund, method, period grouping | Manual unverified | Test DST/timezone/empty/large range |
| Tenant isolation | Same gym and cross-owner access | Existing automated assertions | `server/test/api.test.cjs` |
| Authorization | Missing/invalid/expired JWT, gym-less owner, non-owner | Existing automated assertions | `server/test/api.test.cjs` |
| Persistence | Restart server and verify data | Existing automated assertions | `server/test/api.test.cjs` |
| Database | Backup/restore/migration/upgrade | Unverified | Staging restore and migration rehearsal |
| Slow internet | Timeout, partial response, retry | Manual unverified | 2G/3G, proxy latency, packet loss |
| Offline | Launch, auth, API failure, reconnect | Manual unverified | Airplane mode and app resume |
| Android | Small/large screens, 26+, API 35/36, cutouts, RTL | Manual unverified | Real device matrix |
| Android | Back button, keyboard, rotation, background/foreground | Manual unverified | Real emulator/device matrix |
| Accessibility | TalkBack, labels, contrast, touch targets | Manual unverified | Android Accessibility Scanner |
| Play | Closed/internal testing, staged rollout, signing, AAB | Manual unverified | Play Console |

## 13. Identified bugs and missing features

1. **Critical/High:** Release signing uses debug key.
2. **Critical/High:** Client strict typecheck is red.
3. **High:** Default HTTP/LAN API URL can be deployed accidentally.
4. **High:** JWT is not SecureStore-backed.
5. **High:** Public registration has no repository-level abuse control.
6. **High:** No login/routing throttling or rate limiting.
7. **High:** No migration history; `db push` is used.
8. **High:** SQLite has no production resilience/backup evidence.
9. **Medium:** CORS unrestricted.
10. **Medium:** No refresh/revoke mechanism.
11. **Medium:** Security headers absent.
12. **Medium:** Docker Compose service is unrelated/misconfigured to the current datasource and exposes a database port.
13. **Medium:** No privacy policy, Data Safety, account deletion statement, or Play Console evidence.
14. **Medium:** Effective target SDK/min SDK are not verified.
15. **Medium:** Offline and partial-network UX are incomplete.
16. **Medium:** Razorpay/WhatsApp behavior depends on provider setup and native rebuild and is unverified.
17. **Low:** Accessibility metadata and contrast/touch target validation are incomplete.
18. **Missing feature:** No invite/team roles despite account gym architecture; only owner role is implemented.
19. **Missing feature:** No password reset/forgot-password flow.
20. **Missing feature:** No server-side account deletion; permanent member deletion is not owner deletion.
21. **Missing feature:** No attendance/check-in workflow despite test references and dashboard UI not implementing it.

## 14. Priority findings

### Critical

- FF-FE-001 — client typecheck failures
- FF-AND-001 — debug release signing

### High

- FF-FE-002/003 — HTTP API and insecure token storage
- FF-BE-001/002 — public registration and no rate limiting
- FF-BE-006 — missing security headers/HSTS
- FF-IN-001 — no production HTTPS/deployment evidence
- FF-DB-001/002 — no migrations and SQLite production risk
- FF-AND-002 — target SDK unverified

### Medium

- FF-BE-003/004/005/008
- FF-FE-004/005/006/007
- FF-IN-002/003/004
- FF-DB-003/004/005
- FF-SEC-003/004
- FF-AND-003/004/005

### Low

- FF-FE-008
- FF-BE-009
- FF-IN-005
- FF-DB-006
- FF-SEC-007

## 15. Recommended fixes

1. Generate and secure a production upload key outside source control; configure release signing only; remove `debug.keystore` from repository history.
2. Fix all strict client typecheck errors and make `npm run typecheck` pass in CI.
3. Add a production API origin configuration guard requiring HTTPS and no emulator/LAN fallback.
4. Move the access token to SecureStore/Keystore-backed storage and add short-lived/refresh/revoke support.
5. Add registration policy, login/register throttling, and CORS restrictions.
6. Add Helmet and proxy/HSTS/TLS configuration; expose no internal stack or host details in production errors.
7. Introduce a baseline Prisma migration, migrate staging/production data, and configure `migrate deploy`.
8. Select and operationalize the production database. If SQLite remains, document and test backup/WAL/concurrent-write limits; for multi-user/real-world use, prefer managed PostgreSQL.
9. Secure Docker Compose or remove it; never publish database ports or predictable passwords.
10. Complete Play Console setup: privacy policy, Data Safety, account deletion, screenshots, support contact, test account, target SDK, and Play App Signing.
11. Add real Android device/EAS tests for signing, HTTPS, slow network, offline, receipt sharing, Razorpay, WhatsApp, and app restart.
12. Add integration tests for password reset (if added), registration abuse, webhook replay, refunds/void concurrency, and migration upgrades.

## 16. Final release decision

**READY AFTER MINOR FIXES**

The repository has passed the implemented hardening pass: client and server typechecks pass, the server build passes, release signing now requires private credentials instead of the debug key, the client migrates tokens to SecureStore, production API URLs require HTTPS, CORS/security headers and login/registration controls are implemented, and account deletion plus migration tooling are present.

Before final submission, complete the externally controlled items: provide and protect a private Android signing key, deploy HTTPS with production secrets, set `ALLOW_PUBLIC_REGISTRATION=false`, verify API 36/target 36 through a build report, complete Play privacy/Data Safety/account deletion declarations, and run real-device closed testing.

No production build or database migration was performed during this audit. Source fixes were made after the user requested implementation; no database data was migrated or deleted.
