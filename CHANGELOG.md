# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- Superusers can review and approve controlled bulk student email updates through **Sync Roster** (`roster-preview` and `roster-import`) with explicit per-student selection, Select All Eligible, a required 1–250 character administrative reason, a final sign-in confirmation step, deterministic PostgreSQL destination advisory locking, and masked individual + summary `ActivityLog` entries.
- Superusers can correct a student's sign-in email in **Edit Profile** with a reason and explicit confirmation. The system checks for duplicate addresses and linked identities, then records the correction and masked addresses in the audit log.
- Superusers can download **Export Active Roster** in User Management. The CSV includes all active students across pages, with separate name fields and program codes for Sync Roster. The existing **Export CSV** remains a filtered report for the current page.

### Changed
- Roster preview and import now classify eligible student email changes (same active student ID with an unused ASCII email and no Google/allauth link conflicts) for explicit superuser approval while keeping unapproved rows skipped and active, blocking regular staff from bulk email edits or seeing existing addresses in errors, and disabling unlisted-student deactivation whenever validation errors or unapproved email changes remain. Duplicate or conflicting identities, email swaps, inactive accounts, Google/allauth-linked accounts, and staff or administrator matches continue to block the whole import.

### Fixed
- Check email ownership across primary addresses, allauth addresses, and Google identities during registration, Google API signup and linking, first-time profile email entry, Django admin email edits, and superuser provisioning. These writes share the roster workflow's PostgreSQL destination lock. Existing Google links and the password and first-login confirmation rules are preserved.
- **Roster Sync Preview Consistency & Deactivation Protection**: Added a signed, PII-free, expiring `preview_token` returned by `roster-preview` and verified inside the locked `roster-import` transaction (mandatory for every otherwise valid roster import — including creation-only, no-change, profile-update, email-change, and deactivation imports across CSV/XLSX and route aliases; external import clients must obtain a `preview_token` from `roster-preview` before calling `roster-import`). Missing or blank tokens return HTTP `400` (`code: "roster_preview_stale"`), and stale/expired tokens or changed deactivation candidate identities return HTTP `409 Conflict` (`code: "roster_preview_stale"`). Exposed the complete unsliced `preview.to_deactivate` candidate list with searchable, paginated review and client-side validation blocking missing, malformed, duplicate, or incomplete deactivation previews; prevented unchecked students from being silently reclassified into profile updates (including via tokenless imports); and prevented newly added or reactivated students from being deactivated.
- **New Student Linked Email Ownership**: Enforced `allauth.account.EmailAddress` and Google `SocialAccount` email ownership checks during new student creation across CSV and XLSX uploads for both staff and superusers with O(1) batch classification queries and pre-persistence revalidation.
- **Email-Only Verification Preservation**: Compared canonical normalized year levels during roster diffing and execution so semantically equivalent representations (e.g., `"1"` vs `"1st Year"`) do not trigger false-positive profile updates or flip `UserProfile.is_verified` during email-only corrections.
- **Roster Sync Approval Selection State**: Disabling **Apply Reviewed Email Corrections** (or clearing the last selection / handling a stale preview) now immediately clears all selected student IDs, confirmation state, and reason so hidden or paginated selections never silently return.

## [5.1.0] - 2026-12-09

### Added
- **Shared Redis Cache (`REDIS_URL`)**:
  - Added Django 5.2 built-in `RedisCache` support in `backend/backend/settings.py` when `REDIS_URL` is configured, with automatic `LocMemCache` fallback for local development without Redis.
  - Added `redis` to `backend/requirements.txt` and a memory-bounded `redis:7-alpine` service (`--maxmemory 128mb --maxmemory-policy allkeys-lru`) to `docker-compose.yml`.
- **PostgreSQL Connection Reuse & Health Checks**:
  - Added env-configurable `DATABASE_CONN_MAX_AGE` (default `60`s) and `DATABASE_CONN_HEALTH_CHECKS` (default `True`) to `DATABASES['default']` in `backend/backend/settings.py`.
- **Container Health Probe (`HEALTHCHECK`)**:
  - Added a zero-dependency Python `urllib.request` `HEALTHCHECK` against `/health/` in `backend/Dockerfile`.
- **Environment Template Sync**:
  - Expanded `.env.example` with database (`DATABASE_SSLMODE`, `DATABASE_CONN_MAX_AGE`, `DATABASE_CONN_HEALTH_CHECKS`), hosts/CORS/CSRF/proxy security, Redis cache, and optional override variables.

### Fixed & Improved
- **Election Query Optimization (`apps/elections/services.py`)**:
  - Replaced Cartesian `Count(..., distinct=True)` joins in `annotate_election_list_metrics` with correlated scalar `Subquery` + `Coalesce(..., 0)` annotations.
  - Removed unused `prefetch_related('applications')` from `ElectionDataService.get_all_active_elections()` and materialized cached active/upcoming election lists.
- **Nginx Compression & Asset Caching (`frontend/nginx.conf`)**:
  - Enabled Gzip compression (`gzip_comp_level 5`) for JS, CSS, JSON, XML, and SVG responses.
  - Added 1-year `immutable` caching for Vite's content-hashed `/assets/` directory and `no-cache` on the SPA `index.html` fallback.
- **Frontend Bundle & Render Optimization**:
  - Added Vite `manualChunks` in `frontend/vite.config.js` splitting `vendor-react`, `vendor-ui`, and `vendor-http`, cutting the main `index` chunk by 31% (`353 kB -> 243 kB`).
  - Converted `jsPDF` in `DataExportPage.jsx` to on-demand dynamic `import('jspdf')`, reducing the `DataExportPage` chunk by 93% (`415 kB -> 29 kB`).
  - Memoized the context `value` in `BrandingContext.jsx` with `useMemo` to prevent unnecessary consumer re-renders.
- **Backend Container Hardening (`backend/Dockerfile`)**:
  - Removed unused `gcc` and `libpq-dev` build packages from the runtime image, added `--noinput` to `manage.py migrate`, and switched Gunicorn to threaded workers (`--worker-class gthread --workers 3 --threads 4`).

## [5.0.0] - 2026-10-03

### Added
- **Canonical Versioned API Gateway (`/api/v1/`)**:
  - Established canonical `/api/v1/` route prefix across all domain services in `backend/urls.py` while maintaining a 100% backward-compatible `/api/` alias.
  - Updated frontend default `getBaseURL()` in `api.js` to automatically target `/api/v1`.
- **Domain Service Isolation (`BallotSubmissionService`)**:
  - Extracted business logic from views into dedicated service layer (`apps/voting/services.py`).
  - Enforced strict row-level lock `User.objects.select_for_update().get(id=user.id)` inside `transaction.atomic()` to eliminate double-voting race conditions.
  - Shrunk `BallotViewSet.submit()` from 150 lines of database transactions to 25 lines of HTTP coordination.
- **Unthrottled Active Platform Health Probe**:
  - Upgraded `/health/` and `/api/v1/health/` endpoints with `@throttle_classes([])` and active connectivity checks for PostgreSQL database (`connection.ensure_connection()`) and cache responsiveness (`cache.set`/`cache.get`).
- **Comprehensive Security & Integrity Test Matrix**:
  - Added dedicated test suites `test_health_and_infrastructure.py` and `test_security_and_integrity.py` covering Auth/RBAC, election lifecycles, atomic rollback, constant-time verification, and SQL injection protections (73/73 tests passing).
- **Application Error Boundary & Crash Protection**:
  - Implemented application-level `ErrorBoundary` in `components/common/ErrorBoundary.jsx` around `AppRoutes` in `App.jsx` to gracefully recover from runtime display exceptions and prevent whole-page whiteout unmounting.
- **Unified Floating Toast Notifications (`ToastNotification.jsx`)**:
  - Centralized floating toast notification UI in `components/common/ToastNotification.jsx` with shared global animations in `assets/styles/global/components.css`.
  - Upgraded `MaintenanceFeaturesPage.jsx` and `BrandingSettingsPage.jsx` to use the unified floating toast, eliminating layout shift and providing consistent auto-dismiss timers.
- **Active Brand Asset Deletion Hardening**:
  - Fixed missing `Alert` import in `BrandingSettingsPage.jsx` when confirming active logo deletion.
  - Hardened `BrandingAssetDeleteView` in `apps/common/views.py` to match active logo by both relative storage path and resolved media URL.

### Changed & Hardened
- **Framework-First Architecture**:
  - Pruned bespoke integration views and serializers in favor of DRF native `ModelViewSet`, `ReadOnlyModelViewSet`, scoped throttling, and query parameter filtering (`?status=active`, `?compact=true`).
- **Cryptographic & Side-Channel Protections**:
  - Enforced constant-time hash comparisons (`hmac.compare_digest`) across both receipt code verification and blockchain ledger chain validation (`verify_election_vote_chain`), eliminating timing attack surfaces.
- **Production Infrastructure & Stateless Guarantees**:
  - Enforced fail-fast secret key checking in `settings.py` (raises `ValueError` if `SECRET_KEY` is missing or default insecure key when `IS_PRODUCTION=True` or `DEBUG=False`).
  - Explicitly configured database session engine (`SESSION_ENGINE = 'django.contrib.sessions.backends.db'`) for zero local disk dependency.
  - Repositioned `WhiteNoiseMiddleware` immediately following `SecurityMiddleware` per official specifications and configured `WHITENOISE_MANIFEST_STRICT` fallback.
  - Updated `Procfile` with configurable workers (`WEB_CONCURRENCY:-3`), timeout (`GUNICORN_TIMEOUT:-120`), and stdout/stderr log streaming.
- **Database Composite Indexes**:
  - Added composite indexes `election_schedule_idx` on `SchoolElection`, `cand_election_active_pos_idx` on `Candidate`, and `cand_app_election_status_idx` on `CandidateApplication`.

## [4.1.0] - 2026-10-03

### Added
- **Headless Sliding-Window Pagination Hook (`useSlidingWindowPagination.js`)**:
  - Implemented a headless pagination primitive featuring a bounded FIFO cache (`windowSize = 4`), in-flight request cancellation guard (`activeFetchIdRef`), and dependency reset triggers.
  - Guarantees immediate zero-lag transitions when toggling between recently viewed pages and enforces a strictly bounded browser memory footprint.
  - Integrated into Receipt Audit (`ReceiptAuditPage.jsx`) and Voting Status (`VotingStatusPage.jsx`).
- **User Gateway Adapter Pattern (`userAdapter.js`)**:
  - Implemented client-side Gateway Adapters (`adaptUserProfileListItem`, `adaptUserProfileList`, `adaptVotingStatusList`) that normalize flat/lean and nested payloads into consistent, immutable ViewModels.
  - Synthesizes backward-compatible `user`, `course`, and `department` accessors to protect UI components from backend schema shifts.
- **Streamed Receipt Audit CSV Export**:
  - Added dedicated streaming CSV export action to the Receipt Audit admin toolbar, delivering cryptographically verifiable audit trails directly via chunked transfers.

### Performance
- **Lazy Data Pipelines via Generator Streaming (`StreamingHttpResponse`)**:
  - Replaced in-memory string concatenations and large QuerySet list evaluations with Django `StreamingHttpResponse` generator pipelines across all system CSV exports.
  - Streamed results breakdown export (`GET /api/voting/results/export-csv/`), program registry export (`GET /api/programs/export_csv/`), and receipt audit log export (`GET /api/voting/receipts/audit-log/`).
  - Achieves $O(1)$ memory consumption on the server regardless of student population size or ballot count.
- **Lean Payload Serialization Mode (`UserProfileListSerializer`)**:
  - Introduced lightweight serialization mode (`?lean=1`) on `/api/auth/profiles/` and `/api/auth/directory/` stripping heavy nested object graphs and reducing payload transfer size by up to ~60%.

### Fixed & Improved
- **Admin Design System Parity & Unified Toolbar Controls**:
  - **Voting Status (`VotingStatusPage.jsx`)**: Hoisted pagination hooks to eliminate the temporal dead zone white-screen crash, replaced the standalone election card with an interactive Election dropdown pill and Vote Status dropdown pill in the gold-standard `.admin-users-toolbar-card`, and standardized CSV export controls.
  - **User Management (`UserManagementPage.jsx`)**: Added standard `.admin-header` title and icon block, wired the Gateway Adapter to restore full names and course tags under lean serialization, and added direct property fallbacks for role badges.
  - **Data Export (`DataExportPage.jsx`)**: Replaced custom isolated export headers and wrapper backgrounds with standard `.admin-header` and rounded brand-green `.admin-filter-tabs` pills.
  - **Program Management (`ProgramManagementPage.jsx`)**: Aligned header layout with `.admin-header-layout` and restored `.admin-filter-btn.active` styling so program filter pills highlight with brand green.

## [4.0.0] - 2026-09-05

### Added
- **Multi-Institution Branding & Dynamic Theming Engine**:
  - **Administrative Branding & Settings Hub (`/admin/branding`)**: Dedicated interface for superusers and institution administrators to configure university identity, acronyms, taglines, support channels, and real-time color palettes.
  - **Dynamic Theme Engine (`themeEngine.js`)**: Real-time CSS token generator deriving `--primary-color`, `--primary-hover`, `--primary-active`, `--primary-soft-bg`, `--primary-soft-border`, `--primary-soft-text`, `--topbar-bg`, `--sidebar-bg`, and `--sidebar-item-active-bg` directly on `document.documentElement` without page reloads.
  - **Institutional Preset Management**: Switchable client configuration presets (including default client preset **Surigao del Norte State University (SNSU)** with Emerald and Yellow identity, UP Diliman, ADMU, DLSU, and UST).
  - **Custom Preset Creation & Deletion**: Administrators can save the current form configuration as a custom preset via `+ Save Current as Preset`, store presets across browser sessions in local storage, and delete unwanted presets with a single click.
  - **Live Real-Time Viewport Preview**: Interactive preview cards simulating the topbar navigation header and voter ballot card updating instantaneously as colors or institutional names change.
  - **Single Unified Brand Asset & Auto-Compression**: Primary Institution Logo automatically synchronizes with the browser tab Favicon. Media assets exceeding 2MB are automatically compressed both on the client side via HTML5 canvas and verified server-side with Pillow.
  - **Uploaded Brand Asset Library & Deduplication**:
    - **Visual Asset Gallery**: Display all previously uploaded logos with live thumbnail previews, file size badges, upload timestamps, and active status indicators.
    - **Re-Select Without Re-Uploading**: Admins can activate any previously uploaded logo from the library with a single click, eliminating redundant file uploads and storage bloat.
    - **Duplicate Upload Prevention**: Server-side SHA-256 hash checking detects identical files on upload, automatically re-activating the existing asset and informing the administrator without saving duplicate files.
    - **Asset Deletion with Safe Fallback**: Admins can delete unused assets from storage; if the deleted asset is currently active, the system cleanly reverts active branding back to the canonical E-Botar default (`logo.png`).
- **Backend Branding API & Storage Architecture**:
  - Upgraded `SystemSettings.value` from `CharField(max_length=255)` to `TextField()` to support flexible, rich institutional metadata and URLs.
  - Public cached endpoint `GET /api/common/branding/` (cached with 5-minute TTL, zero redundant database queries per page load).
  - Superuser mutation endpoint `PATCH /api/common/branding/` with strict hex color regex validation (`^#([A-Fa-f0-9]{6}|[A-Fa-f0-9]{3})$`) and `ActivityLog` audit records.
  - Media asset upload endpoint `POST /api/common/branding/upload-asset/` with Pillow compression fallback, SHA-256 deduplication, and automatic favicon mirroring.
  - Asset library endpoints `GET /api/common/branding/assets/`, `POST /api/common/branding/assets/<asset_id>/activate/`, and `DELETE /api/common/branding/assets/<asset_id>/`.
  - Canonical factory reset endpoint `POST /api/common/branding/reset-defaults/` restoring the clean baseline **E-Botar** identity.

- **Brand Asset Architecture & Auto-Compression**:
  - Replaced legacy default logo with the newly designed, high-resolution **E-Botar Banner Logo** (`logo.png`).
  - Auto-trimmed transparent margin padding on `logo.png` from `(1024, 1024)` canvas down to `(951, 352)` tight bounding box to prevent letterboxing.
  - Deployed dedicated circular **"E" + Checkmark** browser tab favicon (`favicon.png` & `favicon.ico`) with tight `(868, 868)` bounding box for maximum legibility at 16×16 and 32×32 pixel sizes.
  - Automatically compressed image uploads exceeding 2MB both client-side (HTML5 canvas) and server-side (Pillow).

### Fixed & Improved
- **Navbar & Sidebar Layout Theme Adaptation**:
  - Updated navigation topbar (`.topbar`) to dynamically bind to `--topbar-bg`, generating smooth gradient transitions matching the active institution theme.
  - Updated desktop sidebar (`.desktop-sidebar`) and mobile offcanvas (`.offcanvas.offcanvas-end`) to reflect `--sidebar-bg` and active menu items to `--sidebar-item-active-bg` and `--sidebar-item-active-text`.
  - **Special-Case Large Logo Rendering (`.brand-default-ebotar`)**: Enlarged default E-Botar logo container to `175px x 66px` (responsive on mobile to `135px x 52px`), and suppressed duplicate adjacent "E-BOTAR" text label since the banner logo inherently contains the system title.
  - Preserved standard side-by-side title and subtitle layout for custom client institutions (e.g. Surigao del Norte State University).
- **Comprehensive Testing**:
  - Added dedicated test suite `backend/tests/test_branding.py` with 9 comprehensive tests covering public access, superuser permissions, strict hex validation, large image auto-compression, duplicate prevention, asset library listing, activation, deletion fallback, and canonical default reset. Full backend test suite passing at 42/42 tests.

## [3.4.0] - 2026-09-04

### Added
- **Official Registrar Student Roster Synchronization**:
  - **Dual-Format Parser (`backend/apps/accounts/services/roster_sync.py`)**: High-performance streaming parser supporting `.xlsx` (via `openpyxl`) and `.csv` roster files with UTF-8 BOM auto-detection and forgiving column normalization.
  - **Pre-Flight Dry-Run Preview (`POST /api/auth/students/roster-preview/`)**: In-memory inspection and validation without database mutation; calculates categorized diffs (`to_create`, `to_update`, `to_deactivate`) and returns row-level validation errors.
  - **Atomic Transaction Execution (`POST /api/auth/students/roster-import/`)**: Commits user creation, profile update, optional unlisted account deactivation, `ActivityLog` audit entries, and cache invalidation within a single `transaction.atomic()` block.
  - **Roster Sync Admin Interface (`RosterSyncModal.jsx`)**: Drag-and-drop file upload, instant CSV template download, live 4-card metric summary, tabbed diff inspector, and toggle for unlisted account deactivation in `UserManagementPage.jsx`.
- **Roster-Restricted Authentication & Registration Lockdown**:
  - Closed public self-registration by default (`user_registration: false` feature flag); unauthenticated calls return `403 Forbidden` (`registration_closed`), while administrators retain the ability to manually add users.
  - Enforced roster restriction on Google OAuth: unlisted emails are rejected with `403 Forbidden` (`unlisted_roster_email`), while pre-imported students are seamlessly auto-linked on first Google sign-in.
  - **Mandatory First-Login Password Reset (`FirstLoginPasswordModal.jsx`)**: Mounted modal requiring pre-registered students with temporary credentials (`must_change_password=True`) to set a permanent password before gaining full platform access.
- **Global Click-to-Sort Rollout Across All Admin Tables**:
  - Integrated the reusable [`useTableSort`](frontend/src/hooks/useTableSort.js) hook and [`SortableHeader`](frontend/src/components/common/SortableHeader.jsx) component across all primary administration data tables:
    - **User Directory** ([`UserDirectoryPage.jsx`](frontend/src/modules/admin/pages/UserDirectoryPage.jsx)): sortable by User (name), Contact (email), College / Course, Year Level, Status, and Verified flag.
    - **Receipt Audit** ([`ReceiptAuditPage.jsx`](frontend/src/modules/admin/pages/ReceiptAuditPage.jsx)): sortable by Student (name/ID), Election, Receipt Code, Created At (timestamp), and Verification Status.
    - **Voting Status** ([`VotingStatusPage.jsx`](frontend/src/modules/admin/pages/VotingStatusPage.jsx)): sortable by First Name, Middle Name, Last Name, ID, Course, Year Level, and Vote Status.
    - **Program Management** ([`ProgramManagementPage.jsx`](frontend/src/modules/admin/pages/ProgramManagementPage.jsx)): sortable by Name, Code, Type (College vs Course), Colleges, and Status.
    - **Parties Management** ([`PartyManagementPage.jsx`](frontend/src/modules/admin/pages/PartyManagementPage.jsx)): sortable by Name, Description, and Status.
  - Features 3-state cycling (`None` → `Ascending` → `Descending` → `None`), visual directional indicator chevrons, and full accessibility labels (`aria-sort`).
- **Project Licensing**:
  - Formally licensed the platform under the open-source **MIT License** with copyright attribution to John Julve & E-Botar Research Team (`LICENSE` added in both `E_Botar` and `E_Botar-Lite`).
- **Global Verbose Testing Architecture**:
  - Consolidated unit tests from disparate app directories into a centralized `backend/tests/` package with `VerboseTestRunner` (`verbosity=2`) displaying individual test pass/fail results.
  - Cleaned up repository root and backend directories, isolating local test scripts and benchmarking logs via `.gitignore`.

### Fixed & Improved
- **System-Wide Mobile Responsiveness Overhaul**:
  - Replaced legacy vertical column tab stacking with touch-friendly horizontal scrolling tabs (`.admin-filter-tabs`) featuring iOS/Android momentum scrolling and hidden scrollbars.
  - Implemented responsive mobile toolbar stacking (`.admin-registry-toolbar-row`): full-width search pill on the top row, smooth horizontally scrolling filter pills underneath.
  - Redesigned mobile Admin Dashboard Quick Actions into a balanced, thumb-friendly 2-column grid (`.admin-quick-actions-grid`).
  - Restructured mobile action buttons into flexible rows instead of full-width blocks to maximize screen estate and eliminate unnecessary scrolling.
- **Voting Status Design System Elevation (`VotingStatusPage.jsx`)**:
  - Brought `/admin/voting-status` into full parity with `/admin/users` (User Management).
  - Integrated `.admin-users-toolbar-card` with magnifying search pill, 300ms debouncing, and one-click clear (`×`) button.
  - Integrated collapsible Advanced Filters button with dynamic active filter badge counter (`(1)`).
  - Replaced raw text metric summaries with interactive 3-card stat grid (`.admin-users-stats-grid.three-cols`) allowing administrators to filter by "Total Voted" or "Total Not Voted" with a single click.
- **Global Theme & Token Harmonization**:
  - Aligned primary action buttons, active tab indicators, and brand accents to SSCT Deep Forest Green (`#0b6e3b`).
  - Enforced strict preservation of Red (`#ef4444`) exclusively for destructive/delete/archive actions.
  - Harmonized toolbar search pills across Elections (`/admin/elections`), Applications (`/admin/applications`), and Voting Status (`/admin/voting-status`).
  - Centralized responsive layout utility classes (`.admin-metrics-stats-grid`, `.admin-toolbar-card`, `.admin-search-pill`) in `admin.css` for future extensibility and simplified debugging.
    - **User Directory** ([`UserDirectoryPage.jsx`](frontend/src/modules/admin/pages/UserDirectoryPage.jsx)): sortable by User (name), Contact (email), College / Course, Year Level, Status, and Verified flag.
    - **Receipt Audit** ([`ReceiptAuditPage.jsx`](frontend/src/modules/admin/pages/ReceiptAuditPage.jsx)): sortable by Student (name/ID), Election, Receipt Code, Created At (timestamp), and Verification Status.
    - **Voting Status** ([`VotingStatusPage.jsx`](frontend/src/modules/admin/pages/VotingStatusPage.jsx)): sortable by First Name, Middle Name, Last Name, ID, Course, Year Level, and Vote Status.
    - **Program Management** ([`ProgramManagementPage.jsx`](frontend/src/modules/admin/pages/ProgramManagementPage.jsx)): sortable by Name, Code, Type (College vs Course), Colleges, and Status.
    - **Parties Management** ([`PartyManagementPage.jsx`](frontend/src/modules/admin/pages/PartyManagementPage.jsx)): sortable by Name, Description, and Status.
  - Features 3-state cycling (`None` → `Ascending` → `Descending` → `None`), visual directional indicator chevrons, and full accessibility labels (`aria-sort`).
- **Project Licensing**:
  - Formally licensed the platform under the open-source **MIT License** with copyright attribution to John Julve & E-Botar Research Team (`LICENSE` added in both `E_Botar` and `E_Botar-Lite`).
- **Global Verbose Testing Architecture**:
  - Consolidated unit tests from disparate app directories into a centralized `backend/tests/` package with `VerboseTestRunner` (`verbosity=2`) displaying individual test pass/fail results.

### Fixed & Improved
- **Universal Modal Prop Interoperability (`Modal.jsx`)**:
  - Enhanced [`frontend/src/components/common/Modal.jsx`](frontend/src/components/common/Modal.jsx) to recognize both `show` and `isOpen` visibility props, and both `onHide` and `onClose` dismissal callback functions.
  - Fixed the header close ("X") button in Add User, Edit User, Password Reset, and Deletion dialogs which previously failed when passed `onClose`.
  - Resolved Roster Sync modal launch where passing `isOpen` resulted in an unrendered dialog.
- **Streamlined Repository README**:
  - Cleaned up over 200 lines of cascading historical changelog notes in `README.md`, introducing a modern quick-links navigation table, badge row, and focused release highlights.
- **User Management & Roster Table Interactivity & Verification Column**:
  - Added the missing **VERIFIED** sortable column to [`UserManagementPage.jsx`](frontend/src/modules/admin/pages/UserManagementPage.jsx) with instant sorting and live state reflections.
  - Converted static `Active`/`Inactive` and `Verified`/`Unverified` badges in [`UserManagementPage.jsx`](frontend/src/modules/admin/pages/UserManagementPage.jsx) and [`UserDirectoryPage.jsx`](frontend/src/modules/admin/pages/UserDirectoryPage.jsx) into clickable, animated interactive buttons allowing administrators and staff to toggle account active status and student verification on the fly with optimistic UI updates.
  - Added **Status** and **Verified** indicator columns to [`RosterSyncModal.jsx`](frontend/src/modules/admin/components/RosterSyncModal.jsx) Tab 1 (New Students) and Tab 3 (Unlisted Accounts).
  - Resolved React hook order violation in [`ProgramManagementPage.jsx`](frontend/src/modules/admin/pages/ProgramManagementPage.jsx) and [`PartyManagementPage.jsx`](frontend/src/modules/admin/pages/PartyManagementPage.jsx) ensuring `useTableSort` executes unconditionally before any early returns.
- **Cross-Workspace Parity (`E_Botar-Lite`)**:
  - Synchronized `Modal.jsx`, `SortableHeader.jsx`, and interactive Status/Verified user table buttons to `E_Botar-Lite` with verified 0-error production builds.



## [3.3.0] - 2026-09-02

### Added
- **Modern Unified Admin Dashboard & Table Design System**:
  - Standardized modern dashboard controls across [`UserManagementPage.jsx`](frontend/src/modules/admin/pages/UserManagementPage.jsx) and [`ReceiptAuditPage.jsx`](frontend/src/modules/admin/pages/ReceiptAuditPage.jsx), consolidated under [`frontend/src/modules/admin/admin.css`](frontend/src/modules/admin/admin.css).
  - **Unified Search & Filter Toolbar**: Search pill with instant debounce and clear button, multi-select dropdown pills (`Course ▼`, `Year Level ▼`, `Role ▼`, `Election ▼`, `Vote Status ▼`) featuring live subtext tags (`Selected: ...`), and collapsible advanced filters with active count badge.
  - **5-Card Admin Summary Metric Bar**: Responsive summary stat cards (`Total Users`, `Administrators`, `Staff`, `Students`, `Verified`) with interactive category filtering.
  - **Card Table Layout**: Rounded table containers (`.admin-users-table-container`) with hover highlights, circular avatar cells displaying period-free initials (e.g. `AC`, `PC`, `VA`), soft-tinted status/role pills (`Administrator`, `Staff`, `Student`, `Active`, `Inactive`, `Verified`, `Missing Ballot`, `Hash Mismatch`), and square outline action buttons (Edit, Reset/Lock, Delete/Archive, Reveal Hash/Receipt).
  - **Modular Table Footer & Pagination**: Configurable page-size selector (`Show [ 10/20/50/100 ▼ ] entries`) with numeric pagination (`< Previous [1][2][3] Next >`).
  - **Add User & Multi-Select User Management**: Integrated administrative Add User modal form and multi-row selection with bulk archive/deactivation support.
- **Custom SVG Icons Expansion**: Added `sliders` and `archive` vector icons to [`frontend/src/components/common/Icon.jsx`](frontend/src/components/common/Icon.jsx).

### Fixed & Improved
- **Blockchain Audit Hash Linkage Alignment (`VoteReceiptAuditSerializer`)**:
  - Resolved an audit table mismatch where a student's displayed block hash did not match the next voter's previous hash in multi-position elections.
  - Replaced single-choice block lookup with `_ballot_blocks`, returning the ballot's entry `previous_hash` (the blockchain state immediately prior to ballot casting) and the ballot's terminal `current_hash` (the resulting blockchain state after all positions on the ballot are appended).
  - Ensured seamless 1-to-1 cryptographic linkage across consecutive voter rows in [`ReceiptAuditPage.jsx`](frontend/src/modules/admin/pages/ReceiptAuditPage.jsx) while preserving full zero-knowledge audit integrity.
- **Receipt Audit Blank Page Crash**: Resolved a runtime `ReferenceError: Icon is not defined` in [`frontend/src/modules/admin/pages/ReceiptAuditPage.jsx`](frontend/src/modules/admin/pages/ReceiptAuditPage.jsx) by adding missing component imports and setting valid SVG icon identifiers.
- **CSS Isolation & Lazy-Loaded Route Leaks**:
  - Scoped module stylesheets to their respective root containers to prevent global CSS bleeding under route-level code splitting:
    - Scoped `results.css` under `.results-page`
    - Scoped `elections.css` under `.elections-page` and `.election-details-page`
    - Scoped `candidates.css` under `.candidates-list-page` and `.candidate-profile-page`
    - Scoped `applications.css` under `.applications-page` and `.application-form-page`
  - Resolved candidate grid and card collision bugs when navigating between Elections, Candidates, and Results pages.
- **Election Results Horizontal Card Grid Standardization**:
  - Standardized `.results-page .candidates-list` into a multi-column horizontal responsive grid layout (`repeat(auto-fill, minmax(280px, 1fr))`) in [`frontend/src/modules/results/pages/results.css`](frontend/src/modules/results/pages/results.css).
  - Added golden winner card highlights, emerald runner-up percentage meters, left-aligned `AutoFitText` candidate names, and uppercase total vote metrics.
- **Responsive Navbar Offcanvas Drawer Dual-Display Bug**:
  - Fixed an issue where resizing the browser across the 992px breakpoint caused both the desktop sidebar and mobile offcanvas menu to render simultaneously.
  - Added resize event listener and route change auto-close hooks in [`frontend/src/components/layout/Navbar.jsx`](frontend/src/components/layout/Navbar.jsx).
  - Enforced strict `@media (min-width: 992px) { .offcanvas.offcanvas-end, .offcanvas-backdrop { display: none !important; } }` in [`frontend/src/assets/styles/global/layout.css`](frontend/src/assets/styles/global/layout.css).

## [3.2.0] - 2026-08-31

### Added
- **Unified SVG Icon System & Component Deduplication**: Created [`frontend/src/components/common/Icon.jsx`](frontend/src/components/common/Icon.jsx) and exported `<Icon />` from the common components library. Replaced local duplicate icon dictionaries across **14 separate admin and layout files**, removing **~1,100+ lines of duplicate JSX** and reducing page chunk sizes across all administrative views.
- **Admin Action & Profile Update Scope Throttling**: Added `admin_action` (`60/minute`) and `profile_update` (`20/minute`) scoped rate limits to [`backend/backend/settings.py`](backend/backend/settings.py) and applied `enforce_scope_throttle` on sensitive state mutations (`toggle_active`, `update_role`, `reset_password`, `set_verified`, and `current_user` profile saves) in [`backend/apps/accounts/views.py`](backend/apps/accounts/views.py).
- **Route-Level Lazy Loading & Code Splitting**: Converted all 30+ application pages in [`frontend/src/routes/AppRoutes.jsx`](frontend/src/routes/AppRoutes.jsx) to dynamic `React.lazy()` imports wrapped in `<Suspense>`, reducing initial main bundle size by **68.7%** (from `1,049 kB` down to `328 kB`).
- **Client-Side Request Caching with TTL**: Added transparent in-memory TTL caching (`cachedGet` and `clearApiCache`) to [`frontend/src/services/api.js`](frontend/src/services/api.js). Integrated with [`systemService.js`](frontend/src/services/systemService.js), [`programService.js`](frontend/src/services/programService.js), and [`authService.js`](frontend/src/services/authService.js) so navigating between pages or repeatedly opening user edit modals in the SPA achieves **0 redundant network requests** for static metadata (branding, academic year, departments/courses).
- **Icon System Consolidation & Font Trimming**: Replaced monolithic `@fortawesome/fontawesome-free/css/all.min.css` with modular `fontawesome.min.css` and `solid.min.css` in [`frontend/src/main.jsx`](frontend/src/main.jsx). Replaced FontAwesome brand glyph in [`LoginPage.jsx`](frontend/src/modules/auth/pages/LoginPage.jsx) with crisp multicolor Google SVG, eliminating 140+ kB of binary font downloads (`fa-brands-400.woff2`, `fa-regular-400.woff2`) and shaving 21 kB from CSS.

### Fixed & Improved
- **Accessible Focus Indicators & WCAG Reduced Motion**: Added `:focus-visible` accessible outline rings for keyboard navigation and updated [`frontend/src/assets/styles/foundation/resets.css`](frontend/src/assets/styles/foundation/resets.css) to support smooth micro-interactions while strictly respecting `@media (prefers-reduced-motion: reduce)`.
- **Admin Stat Cards CSS Consolidation**:
  - Consolidated shared `.admin-stats-grid`, `.admin-stat-card`, `.admin-stat-icon`, `.admin-stat-value`, and `.admin-stat-label` styles into [`frontend/src/modules/admin/admin.css`](frontend/src/modules/admin/admin.css).
  - Resolved an issue where stat cards in [`UserManagementPage.jsx`](frontend/src/modules/admin/pages/UserManagementPage.jsx), [`SystemLogsPage.jsx`](frontend/src/modules/admin/pages/SystemLogsPage.jsx), and [`UserDirectoryPage.jsx`](frontend/src/modules/admin/pages/UserDirectoryPage.jsx) rendered vertically unstyled when navigating directly to those sub-routes under route-level code splitting.
- **Student Profile Avatar & Candidate Picture Dynamic Synchronization**:
  - Implemented `resolve_candidate_photo_url` across `CandidateListSerializer`, `CandidateDetailSerializer`, `CandidateCompactSerializer`, and `CandidateApplicationDetailSerializer` in [`backend/apps/candidates/serializers.py`](backend/apps/candidates/serializers.py).
  - Added `photo_url` and `select_related('user__profile')` to `ResultsViewSet.election_results` in [`backend/apps/voting/views.py`](backend/apps/voting/views.py).
  - Automatically falls back to the student's active `UserProfile.avatar` if no separate campaign photo is uploaded, or whenever the student updates their profile avatar.
  - Updated [`backend/apps/voting/views.py`](backend/apps/voting/views.py) (`VoteReceiptViewSet.verify`) so that candidate pictures resolve seamlessly on voter audit receipts.
  - Enhanced frontend candidate avatar rendering with circular thumbnails and fallback initials across [`DashboardPage.jsx`](frontend/src/modules/profile/pages/DashboardPage.jsx) (Current Administration winner cards), [`ElectionDetailsPage.jsx`](frontend/src/modules/elections/pages/ElectionDetailsPage.jsx), [`VotingPage.jsx`](frontend/src/modules/voting/pages/VotingPage.jsx), and [`CandidateListPage.jsx`](frontend/src/modules/candidates/pages/CandidateListPage.jsx).
- **Search Bar Typing Continuity & Input Debounce**:
  - Fixed a critical UI bug where typing into search inputs (`UserManagementPage`, `VotingStatusPage`, `UserDirectoryPage`) triggered full-screen loading states that unmounted the search bar on every keystroke, forcing users to repeatedly re-click the input.
  - Separated `initialLoading` from non-blocking `tableLoading` states, keeping header controls, search bars, and filter toggles permanently mounted and focused.
  - Created a reusable `useDebounce` hook in [`frontend/src/hooks/useDebounce.js`](frontend/src/hooks/useDebounce.js) to debounce fast keystrokes (300ms) and eliminate rapid-fire API request thrashing and race conditions.
- **ViewSet Eager Loading Audit (`apps/accounts`, `apps/candidates`, `apps/elections`)**:
  - Added `select_related('user', 'user__profile', 'position', 'election', 'party')` to `CandidateViewSet` and `CandidateApplicationViewSet` in [`backend/apps/candidates/views.py`](backend/apps/candidates/views.py), eliminating N+1 queries when resolving candidate profiles and academic details.
  - Added `select_related('department')` to `CourseViewSet` and `ProgramViewSet` in [`backend/apps/accounts/views.py`](backend/apps/accounts/views.py).
  - Added `select_related('created_by', 'allowed_department')` to `SchoolElectionViewSet` querysets in [`backend/apps/elections/services.py`](backend/apps/elections/services.py).
- **Audit Trail Serializer Efficiency (`VoteReceiptAuditSerializer`)**:
  - Optimized `_first_vote_block` in [`backend/apps/voting/serializers.py`](backend/apps/voting/serializers.py) to leverage prefetched in-memory collections and memoize lookups on instances, eliminating N+1 database queries across the administrative receipt audit view.
- **Targeted Election Cache Invalidation (`VotingDataService.invalidate_voting_cache`)**:
  - Replaced global nuclear `cache.clear()` with election-scoped key invalidation (`cache.delete_many(...)`) and voter status clearing (`invalidate_user_voting_cache`) in [`backend/apps/voting/services.py`](backend/apps/voting/services.py).
  - Protects active user sessions, auth tokens, rate limiters, and system branding cache from being flushed whenever a single vote is cast.
- **Direct SQL Aggregation for Election Results (`ResultsViewSet.election_results`)**:
  - Replaced loop-based per-position candidate queries with a single database SQL aggregation query (`.values('position_id', 'candidate_id').annotate(count=Count('id'))`) and bulk candidate pre-fetching in [`backend/apps/voting/views.py`](backend/apps/voting/views.py).
  - Slashed database query counts for live results from **20+ queries** down to **2 fast indexed queries**.
- **Ballot Submit Batching & Atomicity (`BallotViewSet.submit`)**:
  - Pre-fetched positions and active candidates in 2 bulk queries before the submission loop in [`backend/apps/voting/views.py`](backend/apps/voting/views.py).
  - Replaced per-vote sequential database lookups, inserts, and updates with `VoteChoice.objects.bulk_create` and `AnonVote.objects.bulk_create` (with pre-computed SHA-256 hashes).
  - Reduced database operations per cast ballot from **~40+ queries** down to **4 fast queries**, maximizing throughput during peak election voting.
- **Zero-Waterfall Font Preconnect & Preload**:
  - Moved Google Fonts discovery to `<link rel="preconnect">` and `<link rel="stylesheet">` tags in [`frontend/index.html`](frontend/index.html) to pre-warm DNS and TLS handshakes.
  - Removed render-blocking `@import url(...)` from [`frontend/src/assets/styles/foundation/typography.css`](frontend/src/assets/styles/foundation/typography.css), eliminating stylesheet waterfalls and repeated font evaluations.
- **Frontend CSS Bundle Reduction**: Reduced initial CSS bundle size by **32%** (from `490 kB` down to `333 kB`) with zero chunk-size build warnings.

---

## [3.1.0] - 2026-08-29

### Added
- **Production Web Deployment Config (`Procfile`)**: Added root-level Gunicorn process definition (`web: gunicorn backend.wsgi:application --chdir backend --bind 0.0.0.0:$PORT`) for zero-friction deployments to modern PaaS platforms (Railway, Render, Fly.io, etc.).
- **Cross-Platform Git Normalization (`.gitattributes`)**: Enforced universal `LF` line-ending normalization across all development OS (Windows / Linux / macOS) to prevent shell script and line ending merge conflicts.

### Fixed & Improved
- **Profile Picture & Avatar Cloudinary 503 Fix**:
  - Removed dangerous remote binary stream reads (`.open('rb')`) in [`apps/accounts/models.py::UserProfile.save`](backend/apps/accounts/models.py) that crashed when saving or updating profiles with Cloudinary storage enabled.
  - Eliminated cascading candidate photo re-upload mutations on profile updates.
  - Removed the custom `_upload` override in [`apps/common/files/storage.py::ResilientMediaCloudinaryStorage`](backend/apps/common/files/storage.py) to allow `django-cloudinary-storage` to handle its upload parameters natively with reliable folder isolation (`E-Botar/`).
  - Safely wrapped old avatar deletion so avatar replacements and removals never crash the database save transaction.
- **Unified & Environment-Driven Django Settings**:
  - Consolidated [`backend/backend/settings.py`](backend/backend/settings.py) to support dynamic `ALLOWED_HOSTS`, granular API throttling rates, configurable JWT token lifetimes, and universal multi-engine `DATABASE_URL` parsing (PostgreSQL, MySQL, SQLite).
  - Modernized `STORAGES` dictionary formatting aligned with Django 5.2+ standards.

---

## [3.0.0] - 2026-06-26

### Added

- **`GET /api/voting/results/breakdown/?election_id=X`** (staff/admin): single endpoint that returns pre-aggregated analytics for the data-export page — `vote_breakdown` grouped by candidate × department × course × year_level, plus a `student_roster` with `total_count` / `voted_count` per (department, course, year_level) bucket, plus `totals` (eligible_voters, actual_voters). All aggregation happens in **one SQL query per dataset** (`VoteChoice.values(...).annotate(Count)` for the breakdown; `UserProfile.annotate(Exists(Ballot))` for the roster), so the export page no longer fetches whole tables to the browser. Counts only — no per-user choices in the response. Implemented in [`apps/voting/views.py::ResultsViewSet.breakdown`](backend/apps/voting/views.py).
- **`GET /api/voting/results/student_roster/?election_id=X&department_code=Y&course_code=Z`** (staff/admin): scoped, audit-logged per-student voting status for one (election, department, course) drilldown. Response carries `full_name`, `section`, `year_level`, and `has_voted` per student — and **never** vote choices. All three query parameters are required (no full-institution dump possible) and a 404 is returned if the course doesn't belong to the given department. Each call writes an `ActivityLog` row (`action=view_student_roster`, captures viewer username, election id, dept/course codes, student count, IP) so the lookup is traceable. Implemented in [`apps/voting/views.py::ResultsViewSet.student_roster`](backend/apps/voting/views.py).
- **"Include student voting status" toggle on the Data Export page**: opt-in checkbox on the Students tab that becomes available once a specific College and Course are selected. When enabled, the exported PDF appends a course-titled section ("Bachelor of Science in Computer Science (BSCS)") with **per-year-level tables** (4th Year, 3rd Year, …) showing **Name / Section / Vote Status** per student. Body text is intentionally smaller (7pt) so more rows fit per page — useful for printing checklists of who has and hasn't voted yet. The roster is fetched lazily via the new `student_roster/` endpoint when the operator opts in (one fetch per scope change), so toggling it off costs nothing. Implemented in [`DataExportPage.jsx`](frontend/src/modules/admin/pages/DataExportPage.jsx) and [`votingService.js`](frontend/src/services/votingService.js).
- **Cloudinary media storage (optional)**: When `CLOUDINARY_URL` (or `CLOUDINARY_CLOUD_NAME` + `CLOUDINARY_API_KEY` + `CLOUDINARY_API_SECRET`) is set, user uploads (`UserProfile.avatar`, `Candidate.photo`, `CandidateApplication.photo`, `CandidateApplication.supporting_documents`, `Party.logo`) are stored on **Cloudinary** instead of the local filesystem. This is the recommended setup for production hosts with ephemeral disks (e.g., Railway) so uploads survive redeploys. Local development with no Cloudinary env keeps the existing `backend/media/` filesystem behavior — **no changes required for local dev**. New deps: `cloudinary`, `django-cloudinary-storage` (added to [`backend/requirements.txt`](backend/requirements.txt)). Configuration documented in [`.env.example`](.env.example).
- **Cloudinary upload folder (`CLOUDINARY_FOLDER`)**: All E-Botar uploads are confined to a configurable folder inside the Cloudinary Media Library — default **`E-Botar`** (matches the project name; can be overridden via the `CLOUDINARY_FOLDER` env var, blank disables prefixing). Implemented in `apps.common.files.storage.ResilientMediaCloudinaryStorage` via `get_available_name()` / `_save()` overrides plus the `apply_media_folder()` helper (idempotent so re-saves never double-prefix). Final public IDs follow the pattern `<folder>/<upload_to>/<filename>` (e.g. `E-Botar/profile_photos/avatar.jpg`).
- **ID-based file naming for avatars and candidate photos**: Uploaded photos are now named after the user's `student_id` instead of the original filename. `UserProfile.avatar` lands at `profile_photos/<student_id>.<ext>`; `Candidate.photo` and `CandidateApplication.photo` land at `candidate_photos/<student_id>.<ext>`. When `student_id` is missing (e.g. staff/superuser accounts), the path falls back to the user's slugified `username` and finally `pk`. Implemented as callables in [`apps.common.files.upload_paths`](backend/apps/common/files/upload_paths.py) and wired through migrations [`accounts/0006_alter_userprofile_avatar.py`](backend/apps/accounts/migrations/0006_alter_userprofile_avatar.py) and [`candidates/0002_alter_candidate_photo_and_more.py`](backend/apps/candidates/migrations/0002_alter_candidate_photo_and_more.py). Re-uploads from the same user overwrite the previous file in storage, so old avatars no longer accumulate as orphans.
- **Files follow the new ID when `student_id` changes**: `UserProfile.save()` detects `student_id` changes and re-feeds each affected file's bytes through Django's normal `FileField` pipeline — a fresh `ContentFile` assignment + `super().save()` for the avatar, plus `obj.photo.delete(save=False)` + `obj.photo.save(...)` for each related `Candidate` / `CandidateApplication`. Because the upload goes through `upload_to` again, the new path automatically uses the new `student_id` (no custom rename plumbing required). Works identically on the local filesystem in development and on Cloudinary (inside the configured `CLOUDINARY_FOLDER`) in production.

### Fixed

- **`/api/voting/ballots/` is now strictly owner-only**: previously this endpoint returned every individual user's ballot (with `prefetch_related('choices')`) to any staff/admin caller — every user's vote selections shipped as JSON to a browser tab. `BallotViewSet` ([`apps/voting/views.py`](backend/apps/voting/views.py)) now applies the same `queryset.filter(user=request.user)` filter to every requester regardless of role; staff and admin no longer have a list/retrieve bypass. A staff user querying `GET /api/voting/ballots/` only sees ballots they themselves cast; `GET /api/voting/ballots/<id>/` for any ballot they don't own returns 404. Per-user vote analytics for staff are now exclusively available through the new aggregated `breakdown` endpoint above (counts per dept × course × year_level — never per-user). Net effect: the only path that ever surfaces a `choices_saved` collection is the user reading their own ballot. The Phase 1 `BallotListSerializer` and the audit-logged staff retrieve override are deleted as no-longer-needed.
- **Dashboard "Current Administration" card rendered empty even when the previous election had clear winners**: the winners section ([`DashboardPage.jsx`](frontend/src/modules/profile/pages/DashboardPage.jsx)) was gated behind an `IntersectionObserver` + `getBoundingClientRect()` check that only flipped `isAdministrationSectionVisible` to `true` once the section crossed a 120-px viewport threshold. If the page mounted already scrolled to that section, or if the observer didn't fire (e.g. the user landed on the dashboard mid-scroll), the visibility flag stayed `false`, the `fetchWinnersForElection` effect never ran, and the card showed the fallback "Winners from the recently concluded election" + `View Winners` button instead of the actual winners. The lazy-load was deferring a single ~2.5 KB request for no real benefit. Removed the visibility gate entirely (along with the observer effect, the visibility state, the supporting `useRef`, and the redundant wrapper `<div>`); winners now fetch as soon as `previousElection` is known. Net change: ~35 fewer lines and the section actually shows winners on first paint. Verified end-to-end by invoking `ResultsViewSet.election_results` directly against the live DB — election 1 ("USC Election AY 2025-2026") returns all 6 positions with their winners flagged (`Aladin John Colong`, `Anthony Macula`, `Cricedine P. Penaranda`, `Dona Jeva Estoque`, `Felipe Gudito`, `Jerette-Jean Baker`).
- **`UserProfile.save()` deleted avatars on every save**: the previous check used `self.avatar is not old.avatar` (Python identity), which is always true for FieldFile instances loaded from different model instances — so the old avatar was deleted from storage even when the user only edited unrelated fields like name or section. The `Profile Image Fallback` (initials placeholder on 404) was masking the bug in the UI. Replaced with a path-based comparison (`current_name != old_avatar_name`) so the avatar file is removed only when it has actually been replaced or cleared. (`apps/accounts/models.py`)
- **Random suffix appended to uploaded filenames** (`2024-12345_ydulyy`): Cloudinary's `use_filename` upload mode auto-appends random characters when `unique_filename` isn't disabled. `apps.common.files.storage.ResilientMediaCloudinaryStorage` now overrides `_upload()` to set `unique_filename=False`, `overwrite=True`, and `invalidate=True`. Files are now stored verbatim under `<student_id>` (e.g. `media/E-Botar/profile_photos/2024-12345.jpg`) and re-uploads cleanly replace the previous asset with CDN invalidation. The `media/` segment is the default `django-cloudinary-storage` `PREFIX` (mirrors `MEDIA_URL`); we keep it so the Cloudinary layout matches the local-filesystem layout and switching back to local storage requires no rename.
- **Cloudinary avatar/photo URLs were double-prefixed by serializers**: `ProfileSerializer.get_avatar_url` and `candidates.serializers.absolute_url_for_uploaded_file` blindly prepended `BACKEND_BASE_URL` to `file_field.url`. With Cloudinary, `file_field.url` is already absolute (`https://res.cloudinary.com/...`), so the result became `http://localhost:8000/https://res.cloudinary.com/...` and the browser 404'd — the profile page rendered initials instead of the uploaded photo. Centralized the resolution in [`apps/common/files/file_urls.py::absolute_file_url`](backend/apps/common/files/file_urls.py), which short-circuits absolute URLs and falls back to `BACKEND_BASE_URL` / `request.build_absolute_uri` only for relative (local-filesystem) paths. Both serializers now delegate to it.
- **Resilient media uploads when Cloudinary is unavailable**: New [`apps/common/files/storage.py`](backend/apps/common/files/storage.py) wraps `MediaCloudinaryStorage` so any upload failure (network outage, auth/credentials error, Cloudinary downtime) raises a stable `MediaUploadUnavailable` exception. A new DRF exception handler [`apps/common/http/exception_handlers.py`](backend/apps/common/http/exception_handlers.py) (wired via `REST_FRAMEWORK['EXCEPTION_HANDLER']`) converts that into a friendly **`HTTP 503`** response — `{"detail": "Unavailable at the moment.", "code": "media_upload_unavailable"}` — instead of leaking a generic 500. Existing frontend forms (`ApplicationFormPage`, `ProfileEditPage`) display the message directly in their alert / inline error UI.

### Changed

- **Data export page no longer pulls every ballot or every profile to the browser**: `DataExportPage.jsx` previously called `getMyBallots()` (which, for staff, returned the entire `Ballot` table with `prefetch_related('choices')` — every individual user's vote selections shipped as JSON to a browser tab) plus two `getAllProfiles()` calls per page session (the entire user directory, including names, emails, and student IDs), then computed candidate × department × course × year_level totals client-side. The whole pass — `fetchVotesByCategory`, `filterStudents()`, `voterUserIds`, the `electionBallots.filter(parseInt …)` coercion paranoia, and ~250 lines of nested JS aggregation/filtering — is gone. Both tabs now fetch only the aggregated `breakdown` endpoint; the page never sees an individual student's record again. A small pure transformer `transformBreakdownToInternalShape()` reshapes the response into the `studentsByDept` / `votesByCategory` structure the PDF generators already understand. Toggling **Categorize vote counts** no longer triggers a re-fetch — the breakdown is already in state and the toggle just gates the PDF section.
- **Students-tab PDF and preview now render aggregated counts only**: each (department, course, year-level) bucket shows `total`, `voted`, and `not voted` counts derived from the breakdown's `student_roster`. No individual names, no user IDs, no per-row voting status — exporting the file can no longer leak user data. The `<SortableHeader>` / `<SearchBar>` and other admin pages are unaffected; this change is scoped to `DataExportPage.jsx`.
- **`apps/common/` reorganized into focused subpackages**: the previously-flat package (16 files at the root) is now grouped by concern — `apps/common/http/` (permissions, throttling, middleware, exception_handlers), `apps/common/files/` (storage, upload_paths, file_urls), and `apps/common/core/` (algorithms, feature_flags, utils). Django-mandated modules (`apps.py`, `admin.py`, `models.py`, `urls.py`, `views.py`, `serializers.py`, `migrations/`, `management/`) stay at the package root so app auto-discovery still works. All ~25 import sites across `accounts/`, `candidates/`, `elections/`, `voting/`, the two relevant migrations, and `backend/settings.py` were updated to the new paths in one pass; no backward-compat shims left behind.
- **Sortable column headers + reusable search bar lifted into `components/common/`**: the click-to-sort table headers added to `User Management` are now powered by a single shared **`useTableSort(rows, getSortValue)`** hook (`frontend/src/hooks/useTableSort.js`) and rendered through a single **`<SortableHeader>`** component (`components/common/SortableHeader.jsx` + `.css`, self-contained inline SVG icons). Pages opt in by mapping their column keys to comparable primitives — no more per-page sort plumbing. The previously-inline search-bar markup that was copy-pasted across `UserManagementPage`, `UserDirectoryPage`, and `VotingStatusPage` is replaced with a single **`<SearchBar value onChange placeholder onAdvancedToggle? advancedOpen? label? />`** component that takes a children slot for trailing actions (Export CSV, etc.). Three near-identical inline `display:flex; gap:0.75rem; flex-wrap:wrap` wrappers gone. Old CSS rules `.admin-search-input` and `.admin-th-sort-*` removed from `admin.css`; their replacements live in component-scoped CSS so the visual contract travels with the component. (`components/common/index.js` exports both new pieces.)
- **Storage backends migrated to Django 5.2 `STORAGES` dict** in [`backend/backend/settings.py`](backend/backend/settings.py); legacy `STATICFILES_STORAGE` setting removed. WhiteNoise still serves static files; `default` storage is now selected based on Cloudinary env presence and points at `apps.common.files.storage.ResilientMediaCloudinaryStorage` (the wrapper above) when Cloudinary is configured.
- **`MEDIA_URL` normalized to `/media/`** (was `media/` without leading slash) so absolute-URL construction in branding/candidate serializers no longer relies on manual slash handling.
- **`GET /api/common/branding/` — institution logo auto-resolves local ↔ Cloudinary**: [`apps/common/views.py`](backend/apps/common/views.py) now picks the source that actually has the file. Order of resolution:
  1. Empty value → `null`.
  2. Absolute URL (`http://` / `https://`) → returned unchanged.
  3. Relative path that exists on the local filesystem → built against `BACKEND_BASE_URL` + `MEDIA_URL`.
  4. Relative path with Cloudinary configured → URL produced by `default_storage` (Cloudinary).
  5. Otherwise → `null` (frontend uses bundled default).
- **`ProfileEditPage` error display**: extracts top-level `detail` / `error` / `non_field_errors` from API responses before falling back to per-field iteration, so a 503 from the media upload handler renders as a clean message (`Unavailable at the moment.`) instead of `detail: Unavailable at the moment.\ncode: media_upload_unavailable`.

### Removed

- **Old "Show Student Names in Export" implementation** (`DataExportPage.jsx`): the previous version of the names toggle relied on `getAllProfiles()` (entire user directory in one shot, ~unbounded), `getMyBallots()` (entire ballots table for staff, with `prefetch_related('choices')`), a `voterUserIds` `Set` with a tri-check workaround for `Set.has(numericId) || Set.has(stringId) || Array.from(...).some(...)`, plus a 110-line client-side aggregator. All of that is gone. The capability itself returns in a stricter form via the new **`student_roster/`** endpoint and the **"Include student voting status"** toggle (see Added) — same outcome (printable per-student checklist) but without the bulk PII fetches and with backend audit logging.

- **No migration required** for the Cloudinary change itself; existing `ImageField` / `FileField` columns are untouched.
- Existing files already on local disk are **not** auto-uploaded to Cloudinary; re-upload through the app (or a one-off script) if you need to migrate historical media.
- Read-side Cloudinary failures (e.g. listing an existing avatar) are **not** wrapped — they only affect URL building and the frontend will fall back to its bundled placeholders. Only the upload path is converted to a 503.

---

## [2.1.0] - 2026-05-07

Major release spanning **Google Sign-In**, **blockchain-inspired vote ledger**, **receipt modernization**, election metrics correctness, admin UI polish, **Maintenance → Feature availability** controls, and documentation handbooks.

### Added

- **Maintenance → Feature availability** (superuser): page at `/admin/maintenance/features` toggles feature flags persisted in **`SystemSettings`** (`feature_flags`) and exposed publicly via **`GET /api/common/branding/`**:
  - **Public registration** (`user_registration`) disables `/register` and removes the register CTA on Login.
  - **Google sign-in** (`google_login`) disables and visually greys out **“Continue with Google”** on Login (also enforced server-side in `POST /api/auth/google/`).
  - **Data export** (`data_export`) mutes export navigation for staff (when preview is enabled) and blocks access accordingly.
  - **Staff preview** (`staff_preview_disabled_features`) shows muted navigation entries for staff when features are off.
  - Username/password sign-in always remains available so administrators can recover the system.
- **Google Sign-In (OAuth 2)**:
  - **Backend**: `POST /api/auth/google/` accepts Google Identity **ID tokens** (`credential`) and **access tokens** (`access_token`). Verifies credentials with Django **django-allauth** `SocialApp` (Sites framework) plus `google-auth` / Google userinfo endpoints. Issues JWT access/refresh on success.
  - **Account lifecycle**: Verified Google email required. New accounts get auto-generated username from email. **Account linking**: if an existing local user matches the verified email, the API returns **`409 Conflict`** with `requires_password`; after password confirmation (`password` body field), creates `SocialAccount` and links JWT session.
  - **Frontend**: `LoginPage` integrates **Google Identity Services** (`VITE_GOOGLE_CLIENT_ID`; OAuth token client primary path). Styled **Continue with Google** control with loading/disable states and link/password modal flows (`AuthContext.loginWithGoogle` → `authService.loginWithGoogle`).
  - **Configuration**: Repository [`.env.example`](.env.example) documents `VITE_GOOGLE_CLIENT_ID` and **`SITE_ID`**. Admin must configure a Google **provider** `SocialApp` in Django admin (sites + client IDs) aligned with frontend env.
  - **`google_auth_submit` throttling**: `POST /api/auth/google/` participates in **`DEFAULT_THROTTLE_RATES['google_auth_submit']`** (**10/minute**) via `enforce_scope_throttle` to limit abuse and brute-force pressure on credential exchange / linking-password attempts.
- **Vote ledger integrity**:
  - Append-only **`VoteBlock`** chain written on ballot submit (`apps.voting.vote_ledger`; migration `0002_voteblock`).
  - Staff/admin **integrity verification** API and Django admin tooling; hash/linkage checks detect tampering.
- **Receipt UX**:
  - Short **`ABCD-EFGH`** receipt format with migration from legacy formats; hashed values recomputed as needed.
  - Verification UX accepts hyphenless/lowercase identifiers through canonical normalization.
- **Operational documentation**:
  - **`Document.md`** — install, env, roles, troubleshooting — and **`Information.md`** updates (documentation map; audience → docs table; stewardship notes for `CHANGELOG.md`, `Phase_Implementation.md`, `README.md`, `Information.md`; monorepo path reference for `backend/`, `frontend/`, **`env/`**).

### Changed

- **Registration domains**: Moved allowlist configuration to **`REGISTRATION_ALLOWED_EMAIL_DOMAINS`** in [`backend/backend/settings.py`](backend/backend/settings.py), optionally overridden via env **`REGISTRATION_ALLOWED_EMAIL_DOMAINS`** (comma/semicolon-separated). [`UserRegistrationSerializer`](backend/apps/accounts/serializers.py) reads **`settings.REGISTRATION_ALLOWED_EMAIL_DOMAINS`**.
- **Election list/detail serializers**: **`total_votes`** and **`total_positions`** computed with **`distinct`** / accurate counting so joins do not inflate metrics.
- **Election serializers**: Tidier helper methods around status and count fields tied to distinct metrics.
- **Frontend profile editing**: **`patchPayload.js`** helpers (`getChangedFields`, etc.) produce **minimal PATCH** bodies from form snapshots (**`ProfileEditPage`**) compared to blasting full payloads.
- **Navbar / shell**: Sidebar **E-Botar** label alignment polish next to sidebar toggle controls.

### Fixed

- **Google auth / duplicate Django users**: if more than one `User` row shares the verified Google email, **`POST /api/auth/google/`** responds with **409** and **`code: ambiguous_email_accounts`** rather than arbitrarily linking via **`QuerySet.first()`**.
- **JWT login by email**: **`CustomTokenObtainPairSerializer`** resolves matches with **`email__iexact`**; rejects no match and rejects **multiple** explicit accounts (drops the old nondeterministic **`.filter(...).first()`** recovery path inside **`MultipleObjectsReturned`**).
- **Registration email duplicate guard**: verifies **case-insensitive** uniqueness and stores email **normalized to lowercase**.
- **Google auth concurrency**: **`IntegrityError`** from racing **`SocialAccount`** creation or signup is recovered when another request already created **`SocialAccount(uid=sub)`**; otherwise clients receive **503** with “retry” wording instead of an unhandled database error.

### Notes

- **Database**: Run migrations after upgrading (includes **`VoteBlock`**).
- Detailed API and workflows: [`Information.md`](Information.md).

---

## [1.1.0] - 2026-04-06

Minor release focused on maintainability, smaller API payloads on list endpoints, and security/configuration review.

### Changed
- **List API payloads**: Narrow nested serializers for candidate/application lists and related voting serializers (minimal election/position/party fields where full nested objects were unnecessary). Candidate list manifesto text is truncated for browse views; detail views unchanged.
- **HTTP compression**: `django.middleware.gzip.GZipMiddleware` added after `SecurityMiddleware` for compressible responses (e.g. JSON) when clients accept gzip.

### Removed
- **DRF default pagination** (reverted): List routes continue to return plain JSON arrays—no `{count, next, results}` wrapper—so the frontend stays simple (no pagination helper layer).

### Security
- Ongoing review of environment variables, secrets handling (`.env.example` / production `SECRET_KEY`), and dependency posture; no change to core JWT/throttle behavior beyond routine checks.

---

## [1.0.0] - 2026-03-23
### Added
- **Admin User Directory (Read-Only)**: Students/staff/admin directory with advanced multi-field filters, summary cards, and client-side pagination.
- **Voting Status (Per Election, Read-Only)**: Per-election voting completion status page with pagination.
- **Admin Dashboard Registered Users Metric**: Total registered users (active/inactive) shown on the admin dashboard.
- **Admin Backend Endpoints**:
  - `GET /api/auth/user-count/` (Staff/Admin)
  - `GET /api/auth/directory/` (Staff/Admin)
  - `GET /api/voting/voting-status/` (Staff/Admin, requires `election_id`)
- **Admin Tables Upgrade**: Pagination and search/filter improvements across admin list pages (User Management, Voting Status, Applications list).
- **Data Export PDF Improvements**: Reorganized categorized election results PDF hierarchy and removed mock-student export loading.
- **Application Pages Upgrade**: Cleaner Application Review layout and consistent avatar/initials fallback.
- **App Version Single Source of Truth**: UI version labeling controlled by `frontend/src/constants.js` (`APP_VERSION`).
- **Unified environment template**: `E_Botar/.env.example` documents Django and Vite-related variables in one place (copy to `E_Botar/.env`; never commit real secrets).
- **Documentation refresh**: `README.md`, `Information.md`, and this changelog updated for repository layout, env loading order, admin UI patterns, and CSS scope fixes.

### Changed
- **User Management Table Columns**: Updated columns to First/Middle/Last name, ID, Course, Year level (numbers only), Role, Status, Joined/Created, and admin-only Actions.
- **Layout + Responsiveness**: Removed boxed centering behavior, fixed admin sidebar submenu clipping, and improved results-details alignment/responsiveness.
- **Django environment loading** (`backend/backend/settings.py`): Loads `E_Botar/.env` first, then `E_Botar/backend/.env` (the latter overrides when both exist).
- **Admin “registry” UI**: Election, party, and position management pages share a consistent layout (eyebrow, icon tile, nav pills, filters, tables); party and position add/edit use shared `Modal` components with `admin-registry-modal` styling and `container={document.body}` where needed for correct centering.
- **Bootstrap modal conflicts**: Global styles in `applications.css` that targeted `.modal-content` were scoped (e.g. under `.modal-overlay`) so React-Bootstrap admin modals are not squeezed or offset; withdraw modal keeps an explicit max-width where appropriate.
- **Application Review layout**: Centered column wrapper (`admin-review-page`) and grid breakpoints for a cleaner transition between list and detail on large screens.
- **Verify Receipt (voter)**: Narrow-column, minimal layout for verify flow (`verify-receipt-page` and related classes in `voting.css`).
- **`.gitignore`**: Root and `frontend/.gitignore` aligned for monorepo use (e.g. allow committing `.env.example`, ignore local env and deploy artifacts such as `frontend/.vercel/`).

### Notes
- **Vite env files**: Development API calls use the Vite proxy (`/api` → backend). For `npm run build`, set `VITE_API_BASE_URL` in `frontend/.env` or in the build environment (Vite reads env from `frontend/` by default; the root `.env.example` documents the variable for the whole stack).

### Technical Details
- **Backend**:
  - Implemented/updated directory and voting status endpoints (`apps/accounts`, `apps/voting`) and added registered users count (`apps/accounts`).
  - Simplified boolean environment variable parsing in `backend/settings.py` (kept existing behavior).
- **Frontend**:
  - Updated pages: `UserDirectoryPage.jsx`, `VotingStatusPage.jsx`, `UserManagementPage.jsx`, `ApplicationsListPage.jsx`, `ApplicationReviewPage.jsx`.
  - Updated admin UI behavior: client-side pagination, advanced search filters, and consistent styling across admin tables.

---

## [0.7.8] - 2025-12-XX
### Added
- **Program Type Badge Labeling**: Program list now shows `College` for department-type programs, keeping `Course` unchanged.
- **API Guide (Frontend)**: Public route `/guide` with React `GuidePage` displaying full API documentation (endpoints, auth, examples). Link added in footer under Quick Links.
- **API Guide (Backend)**: Django-served HTML at `/guide/` so API docs are available when only the backend is accessible (e.g. `https://your-api.com/guide/`). Template: `backend/backend/templates/guide.html`; no frontend required.
- **Configurable Branding**: Multi-school support via public `GET /api/common/branding/` (institution name, logo URL, app name from SystemSettings). Frontend `BrandingContext` and `useBranding()`; branding used in Navbar, Dashboard, Footer, Login, Register, and Data Export. See `backend/BRANDING.md` for configuration.
- **Middle Name Support**: `UserProfile.middle_name` added; serializers and profile update logic updated. Frontend: Register form, Profile/ProfileEdit/EditProfile display and edit, `getFullName(user, profile)` helper for "first middle last" formatting. Migration: `apps/accounts/migrations/0003_add_middle_name.py` — run `python manage.py migrate accounts`.
- **Profile Image Fallback**: When profile or candidate photos fail to load, UI shows initials placeholders instead of broken images. Implemented in ProfilePage, ProfileEditPage, Navbar, CandidateProfilePage via `onError` and local state. Backend: avatar file cleanup on profile save (replace/remove); management command `cleanup_unused_media` for orphaned profile/candidate images.
- **CSS Documentation**: README and `frontend/CSS_STRUCTURE_REVIEW.md` updated for completed CSS architecture (foundation/global/vendors, no `global.css`). README Documentation section now links to `frontend/CSS_ARCHITECTURE_STRATEGY.md` and `frontend/CSS_STRUCTURE_REVIEW.md`.
- **Election Create Spam-Click Prevention**: Frontend uses a ref guard and disables submit immediately after validation; backend returns 429 if the same user creates an election again within 10 seconds.
- **Duplicate Election Prevention**: Backend validation prevents creating (or updating to) an election for the same academic year and category (USC or same department); returns a clear `non_field_errors` message. Frontend displays `non_field_errors` and `detail` in the save error alert.
- **Delete Option on Edit Election**: When editing an election, superusers see a "Delete Election" button (with confirmation); delete is only allowed for superusers (backend `IsSuperUser` on destroy).

### Changed
- **Admin Programs UI Terminology**: Program type dropdown and filter wording updated to use `College` instead of `Department` for department-type programs.
  - Program type dropdown shows "College" option instead of "Department"
  - Table header changed from "Department" to "Colleges"
  - Page subtitle updated to "Manage colleges and courses"
- **Profile Edit Terminology**: Academic info section now labels the department field as `College`, including placeholders and helper text, to stay consistent with the admin Programs module.
  - Field label changed from "Department" to "College"
  - Placeholder text updated to "Select College" instead of "Select Department"
  - Course selector helper text updated to "Select College First" instead of "Select Department First"
- **Data Export Terminology**: Data export pages updated to use "College" terminology consistently.
  - PDF export headers and labels changed from "Department" to "College"
  - Student statistics section titled "Student Statistics by College" instead of "by Department"
  - Vote categorization labels updated to "College, Course, and Year Level"
  - Department election references changed to "College Election"
  - Dropdown options updated to "All Colleges" instead of "All Departments"
  - Unassigned department fallback text changed to "Unassigned College"
- **Sidebar User Pill & Version Labels**: Refined admin navigation layout so the account pill and system version text have dedicated, non-overlapping space on both desktop and mobile.
  - Desktop sidebar buttons now scroll within a constrained area and no longer appear behind the user pill
  - Added `E-Botar v0.7.8` label above the user pill in the desktop sidebar and mobile offcanvas menu
  - Ensured user pill avatar/name/email truncate gracefully and buttons keep a consistent height
- **Global Layout Minimum Width**: Added a minimum viewport width to prevent the layout collapsing on ultra‑narrow screens while still allowing horizontal scrolling when needed.
- **Dashboard Hero Mobile Readability**: Tweaked the profile dashboard hero section so the subtitle has extra horizontal padding and mobile-specific sizing, preventing the text from touching card edges.
- **CSS Architecture**: Foundation/global/vendors structure in place; `global.css` removed. Foundation (variables, resets, typography), Bootstrap, Font Awesome, and global components are loaded once at app level; modules import only module-specific CSS. Layout/sidebar styles live in `assets/styles/global/layout.css` (and related foundation/global files).
- **Academic Year Options (Dashboard)**: Home page academic year dropdown options shortened to 2 years past and 5 years ahead (8 options total) via `systemService.generateAcademicYearOptions()`.

### Notes
- **Database:** Middle name requires running `python manage.py migrate accounts` (migration `0003_add_middle_name`).
- **API:** New endpoints: `GET /api/common/branding/` (public), backend-served `/guide/` (HTML API docs).
- Student/department/course data model and program_type values unchanged (`department`, `course`).
- College terminology, sidebar/version labels, API guide, branding, middle name, profile image fallback, and CSS docs are all part of 0.7.8.

### Technical Details
- **Frontend Changes**:
  - `modules/admin/pages/ProgramManagementPage.jsx`: Updated program type labels, dropdown options, table headers, and page subtitle
  - `modules/profile/pages/ProfileEditPage.jsx`: Updated department field label, placeholders, and course selector helper text; added middle name field
  - `modules/admin/pages/DataExportPage.jsx`: Updated all department references to "College"; uses branding from `useBranding()`
  - `assets/styles/global/layout.css` (and foundation/global): Minimum viewport width, desktop sidebar and mobile offcanvas layout (user pill, version label, truncation). Note: `global.css` removed in favor of foundation/global/vendors.
  - `components/layout/Navbar.jsx`: Sidebar/offcanvas version labels, branding via `useBranding()`, avatar fallback to initials on load error
  - `components/layout/Footer.jsx`: Branding via `useBranding()`, link to `/guide`
  - `modules/profile/dashboard.css`: Hero padding and `.hero-subtitle`; dashboard uses branding
  - `modules/guide/pages/GuidePage.jsx`, `modules/guide/guide.css`: API guide page at `/guide`
  - `contexts/BrandingContext.jsx`, `services/systemService.js`: Branding fetch and provider
  - `auth/pages/LoginPage.jsx`, `auth/pages/RegisterPage.jsx`: Branding and (Register) middle name field
  - `utils/helpers.js`: `getFullName(user, profile)` for display names
  - Profile and candidate pages: image `onError` fallback to initials
  - `modules/admin/pages/ElectionFormPage.jsx`: Ref guard and early `setSubmitting` to prevent spam-create; delete button (superuser only) with `handleDelete`; error display uses `non_field_errors` and `detail`
  - `modules/admin/admin.css`: `.admin-election-submit-actions` for delete/update button grouping
  - `services/systemService.js`: `generateAcademicYearOptions()` now uses 2 years back, 5 years ahead (8 options)
- **Backend Changes**:
  - `apps/accounts/models.py`: `UserProfile.middle_name`; avatar cleanup in `save()`
  - `apps/accounts/serializers.py`, `views.py`: Middle name in serializers and profile update
  - `apps/common/views.py`, `urls.py`: `GET /api/common/branding/` (BrandingView)
  - `backend/urls.py`: `path('guide/', TemplateView.as_view(template_name='guide.html'))`
  - `backend/backend/templates/guide.html`: HTML API documentation
  - `backend/settings.py`: `TEMPLATES['DIRS']` includes `backend/templates`
  - `accounts/management/commands/cleanup_unused_media.py`: Orphaned media cleanup
  - `apps/elections/views.py`: `SchoolElectionViewSet.create()` checks for recent create by same user (10s), returns 429; delete remains superuser-only
  - `apps/elections/serializers.py`: `SchoolElectionCreateUpdateSerializer.validate()` prevents duplicate election for same A.Y. + category (university or department)

---

## [0.7.7] - 2025-12-XX
### Added
- **Result Visibility Controls**: Election results and statistics are hidden for non-admin users while an election is active
  - Results endpoint returns 403 with `available_after`, `results_locked`, and election metadata during the voting period
  - Statistics endpoint follows the same lock behavior until the election end date
  - Frontend results page shows a lock notice with the formatted end date instead of live tallies

- **Profile Completeness Validation System**: Comprehensive validation to ensure users have complete profiles before critical actions
  - **UserProfile Model**: Added `is_profile_complete()` method to check if Student ID, Department, Course, and Year Level are present
  - **Missing Fields Tracking**: Added `get_missing_fields()` method to return list of incomplete fields
  - **Serializer Fields**: Added `is_profile_complete` and `missing_fields` to `UserProfileSerializer` for frontend access
  - **Candidate Application Validation**: Backend validation in `CandidateApplicationCreateSerializer` checks profile completeness before allowing application submission
  - **Voting Validation**: Backend validation in `BallotSubmissionSerializer` checks profile completeness before allowing ballot submission
  - **Frontend Warnings**: Application and voting pages display warnings with missing fields list and link to profile edit page
  - **Button Disabling**: Submit buttons disabled when profile is incomplete to prevent submission attempts

- **Student Count Endpoint**: New API endpoint for accurate student statistics
  - **Endpoint**: `GET /api/auth/student-count/` - Returns total count of non-staff/non-superuser profiles
  - **Accessibility**: Available to all authenticated users (not restricted to admins)
  - **Usage**: Used by dashboard and results pages to display accurate student counts
  - **Frontend Service**: Added `getStudentCount()` method to `authService.js`

- **Election Statistics Enhancement**: Improved election statistics with eligible student counts
  - **Election Service**: `get_election_statistics()` now includes `total_eligible_students` based on election type
  - **Results API**: Election results endpoint includes `total_eligible_students` for accurate turnout calculations
  - **Frontend Integration**: Results page uses backend-provided eligible student count instead of frontend calculation

### Changed
- **Candidates Module Styles**: Centralized styling imports after CSS relocation
  - `candidates.css` and `applications.css` now live at `frontend/src/modules/candidates/`
  - Updated JSX imports to use relative paths to the shared styles directory

- **Position Management Form**: Removed "Display Order" input field from position creation/edit form
  - **Auto-Assignment**: Display order automatically calculated: `max(display_order) + 1` for new positions (starts at 1)
  - **Edit Behavior**: Existing positions preserve their display order when edited
  - **Reordering Logic**: Changed from simple increment/decrement to swap-based mechanism
    - `handleMoveUp()` and `handleMoveDown()` now swap `display_order` values between adjacent positions
    - Ensures unique and contiguous ordering without gaps or duplicates
  - **Boundary Checks**: Added `canMoveUp()` and `canMoveDown()` functions to disable buttons at boundaries
  - **Table Display**: Shows `position.display_order` or `index + 1` as fallback

- **Candidate Directory Display**: Updated candidate profile information display
  - **Course/Year Section**: Replaced "Voting Period" section with "Course/Year" display
    - Format: "BSCS (course code) - 4 (Year level)"
    - Icon changed from `fa-clock` to `fa-graduation-cap`
    - Data sourced from `candidate.user.course_code` and `candidate.user.year_level`
  - **View Election Button**: Updated styling to match green theme color (#0b6e3b)
    - Removed box-shadow and hover effects for simpler appearance
    - Solid green background matching header color
  - **Profile Picture**: Updated to use slight gray gradient
    - Default background: `linear-gradient(135deg, #9ca3af 0%, #6b7280 100%)`
    - Applied `grayscale(0.2) brightness(0.95)` filter when photo exists
    - Removed shimmer animation for cleaner appearance

- **Candidate User Serializer**: Added course code and year level fields
  - **Fields Added**: `course_code` and `year_level` as `SerializerMethodField`
  - **Data Source**: Fetched from `obj.profile.course.code` and `obj.profile.year_level`
  - **Usage**: Used by candidate directory to display academic information

- **Dashboard Student Count**: Changed from filtering all profiles to using dedicated endpoint
  - **Previous**: Fetched all profiles and filtered on frontend (showed only 1 for non-admin users)
  - **Current**: Uses `authService.getStudentCount()` to get accurate count from backend
  - **Fix**: Non-admin users now see correct total student count

- **Results Page Statistics**: Updated to use backend-provided eligible student count
  - **Previous**: Frontend fetched all profiles to count eligible students
  - **Current**: Uses `total_eligible_students` from `resultsData` received from backend
  - **Fallback**: Falls back to `total_voters` if `total_eligible_students` not available

- **Dashboard Statistics Visibility**: Added authentication-based conditional display
  - **Previous**: Statistics cards (Students, Votes Recorded) displayed for all users including guests
  - **Current**: Statistics cards only displayed when user is authenticated (`isAuthenticated === true`)
  - **Implementation**: Conditional rendering wraps statistics cards, data fetching also gated by authentication
  - **Public Access**: Guest users can still view elections, candidates, and winners (public information)
  - **Security**: Prevents unauthorized access to sensitive statistics

### Fixed
- **Student Count Display**: Fixed issue where non-admin users saw only 1 student instead of total count
  - **Root Cause**: `getAllProfiles()` endpoint was restricted to return only current user's profile for non-admin users
  - **Solution**: Created dedicated `/api/auth/student-count/` endpoint accessible to all authenticated users
  - **Impact**: Dashboard and results pages now show accurate student statistics for all users

- **Profile Completeness Validation**: Fixed issue where users could apply as candidates or vote with incomplete profiles
  - **Solution**: Added validation checks on both frontend (UI warnings, button disabling) and backend (serializer validation)
  - **Impact**: Ensures data integrity and better user experience with clear guidance

- **Guest Mode Statistics Display**: Fixed issue where guest/unauthenticated users could see sensitive statistics
  - **Root Cause**: Dashboard was fetching and displaying student count and vote statistics for all users, including guests
  - **Solution**: Added authentication check (`isAuthenticated`) before fetching and displaying statistics cards
  - **Implementation**: 
    - Statistics cards wrapped in conditional rendering: `{isAuthenticated && (...)}`
    - Student count and statistics only fetched when `isAuthenticated === true`
    - Public data (elections, candidates, winners) still accessible to all users
  - **Impact**: Enhanced privacy and security by preventing unauthorized access to sensitive statistics

### Technical Details
- **Backend Changes**:
  - `apps/accounts/models.py`: Added `is_profile_complete()` and `get_missing_fields()` methods to `UserProfile`
  - `apps/accounts/serializers.py`: Added `is_profile_complete` and `missing_fields` fields to `UserProfileSerializer`
  - `apps/accounts/views.py`: Added `student_count` action to `UserProfileViewSet`
  - `apps/accounts/urls.py`: Added URL pattern for `student_count` endpoint
  - `apps/candidates/serializers.py`: Added profile completeness validation to `CandidateApplicationCreateSerializer`
  - `apps/candidates/serializers.py`: Added `course_code` and `year_level` to `CandidateUserSerializer`
  - `apps/voting/serializers.py`: Added profile completeness validation to `BallotSubmissionSerializer.validate()`
  - `apps/elections/services.py`: Updated `get_election_statistics()` to include `total_eligible_students`
  - `apps/voting/views.py`: Added `total_eligible_students` to election results response; locked results/statistics for active elections (non-admin)

- **Frontend Changes**:
  - `modules/admin/pages/PositionManagementPage.jsx`: Removed display_order field, updated reordering logic
  - `modules/candidates/pages/CandidateProfilePage.jsx`: Updated Course/Year display, button styling, profile picture
  - `modules/candidates/pages/candidates.css`: Updated profile avatar styling
  - `modules/candidates/pages/ApplicationFormPage.jsx`: Added profile completeness check and warning
  - `modules/voting/pages/VotingPage.jsx`: Added profile completeness check, warning, and button disabling
  - `modules/profile/pages/DashboardPage.jsx`: Changed to use `authService.getStudentCount()`, added authentication check for statistics display
  - `modules/results/pages/ResultsDetailsPage.jsx`: Updated to use `total_eligible_students` from backend; shows lock notice with election end date when results are hidden during voting
  - `modules/candidates/pages/*`: Updated CSS import paths to shared `candidates.css` / `applications.css` directory
  - `services/authService.js`: Added `getStudentCount()` method

---

## [0.7.6] - 2025-12-XX
### Added
- **General-Purpose Algorithm Library**: Comprehensive suite of efficient algorithms for data processing
  - **Location**: `apps/common/algorithms.py` - Centralized algorithm implementations
  - **Sorting Algorithms**: 
    - `SortingAlgorithm.quicksort()` - O(n log n) average case, O(n²) worst case
    - `SortingAlgorithm.mergesort()` - O(n log n) guaranteed, stable sort
    - `SortingAlgorithm.sort_nested_dict()` - Recursive sorting for hierarchical data
  - **Searching Algorithms**:
    - `SearchingAlgorithm.binary_search()` - O(log n) for sorted data
    - `SearchingAlgorithm.linear_search()` - O(n) for unsorted data
    - `SearchingAlgorithm.binary_search_by_field()` - Binary search in objects/dictionaries
    - `SearchingAlgorithm.find_all()` - Find all items matching predicate
  - **Grouping & Aggregation**:
    - `DataGroupingAlgorithm.group_by()` - Simple hash-based grouping (O(n))
    - `DataGroupingAlgorithm.group_by_hierarchy()` - Multi-level grouping
    - `DataGroupingAlgorithm.group_by_multiple()` - Simultaneous multi-key grouping
    - `AggregationAlgorithm.aggregate()` - Single-pass aggregation (count, sum, avg, min, max, list, set)
    - `AggregationAlgorithm.aggregate_by_category()` - Convenience method for dictionaries/objects
  - **Categorization & Organization**:
    - `CategorizationAlgorithm.categorize_by_hierarchy()` - Flexible hierarchical categorization
    - `OrganizationAlgorithm.organize_by_hierarchy()` - Multi-level data organization
  - **Cryptographic Algorithms**:
    - `CryptographicAlgorithm.sha256_hash()` - SHA-256 hashing for vote receipts
    - `CryptographicAlgorithm.md5_hash()` - MD5 hashing for cache keys
  - **Optimization Algorithms**:
    - `BatchProcessingAlgorithm.process_in_batches()` - Memory-efficient batch processing
    - `MemoizationAlgorithm.memoize_with_key()` - Custom memoization decorator
  - **Convenience Functions**: `group_by()`, `aggregate_by()`, `sort_by()`, `search()`

### Changed
- **Voting Views**: Replaced manual sorting with `SortingAlgorithm.quicksort()` for candidate results
  - **File**: `apps/voting/views.py`
  - **Impact**: More efficient sorting with documented complexity analysis
- **Voting Services**: Replaced manual MD5 hashing with `CryptographicAlgorithm.md5_hash()`
  - **File**: `apps/voting/services.py`
  - **Impact**: Centralized cryptographic operations, easier maintenance
- **Election Services**: Replaced manual MD5 hashing with `CryptographicAlgorithm.md5_hash()`
  - **File**: `apps/elections/services.py`
  - **Impact**: Consistent hash generation across services
- **Voting Models**: Replaced manual SHA-256 hashing with `CryptographicAlgorithm.sha256_hash()`
  - **Files**: `apps/voting/models.py` (VoteReceipt, AnonVote)
  - **Impact**: Centralized cryptographic operations for vote security

### Technical Details
- **Algorithm Design**: All algorithms are type-agnostic and work with any data structure
- **Performance**: All algorithms include time/space complexity documentation
- **Testing**: Comprehensive test suite (`test_algorithms.py`) verifies all implementations
- **Documentation**: Complete algorithm documentation added to Information.md
- **Backward Compatibility**: All changes maintain existing functionality

### Documentation
- **Information.md**: Added comprehensive "Algorithms & Data Structures" section
  - Algorithm categories with detailed explanations
  - Time/space complexity for each algorithm
  - Use cases and selection rationale
  - Real-world applications in E-Botar
  - Complexity summary table

---

## [0.7.5] - 2025-12-XX
### Added
- **Automatic Session Timeout**: Auto-logout after 5 minutes of user inactivity
  - Tracks user activity (mouse movements, keyboard input, clicks, scroll, touch events)
  - Automatically logs out users after 5 minutes of inactivity for enhanced security
  - Handles tab/window visibility changes (pauses timer when tab is hidden)
  - Works seamlessly in both development and production environments
  - Silent operation - no warnings or notifications, just automatic logout
  - Redirects to login page after auto-logout

### Technical Details
- **Frontend Changes**:
  - `hooks/useInactivity.js`: New custom React hook for tracking user activity and managing inactivity timeout
  - `contexts/AuthContext.jsx`: Integrated inactivity detection with authentication state management
  - Activity tracking includes: mousedown, mousemove, keypress, scroll, touchstart, click, keydown events
  - Timer resets on any user activity, ensuring active users remain logged in
  - Handles edge cases: tab switching, window focus changes, and browser visibility API

- **Backend Changes**:
  - `backend/settings.py`: Added documentation about frontend inactivity detection in JWT settings
  - JWT token lifetime remains 30 minutes (frontend handles 5-minute inactivity separately)

### Added
- **Staff Role Permissions**: Configured staff access permissions for administrative functions
  - Staff can access: Dashboard, Elections (create and manage), Applications (review, approve, reject), and Data Export
  - Staff cannot access: Programs, Positions, Parties, User Management, and System Logs (admin-only)
  - Navigation menu automatically adjusts based on user role (staff vs admin)
  - Backend permissions enforce these restrictions at the API level
  - **Frontend Changes**: Updated `components/layout/Navbar.jsx` to show role-appropriate menu items
  - **Backend Changes**: 
    - `apps/elections/views.py`: Staff can now create elections (previously admin-only)
    - `apps/accounts/views.py`: Programs restricted to superusers only (was staff-accessible)
    - `frontend/src/routes/AppRoutes.jsx`: Programs, Positions, and Parties routes require admin access

- **Enhanced Student Data Export**: Added option to show individual student names in PDF export
  - **Show Student Names Option**: Checkbox to display student names in table format
  - **Table Format**: Two-column table showing student name and voting status (Voted/Not Voted)
  - **Course Selection Requirement**: When showing names, a specific course must be selected (prevents overwhelming PDFs)
  - **Voting Status Display**: Each student shows "✓ Voted" (green) or "✗ Not Voted" (red) based on election participation
  - **Organized by Year Level**: Names are grouped by year level within the selected course
  - **Alphabetical Sorting**: Student names are sorted alphabetically for easy reference
  - **Professional Table Styling**: Alternating row colors, proper borders, and clear column headers

### Changed
- **Data Export Student Display**: Improved PDF export formatting for student data
  - Removed student ID from table display (shows only student names for cleaner appearance)
  - Adjusted department label position in PDF header to prevent overlap
  - Better spacing and layout in PDF exports

### Fixed
- **Login/Register Button Resizing**: Fixed issue where signup and login buttons would resize when clicked or during loading state
  - Buttons now maintain consistent size and appearance between normal and loading states
  - Fixed height ensures stable button dimensions when spinner and "Signing in..." / "Creating Account..." text appear
  - Improved user experience with no visual jumps or layout shifts during authentication
  - **Frontend Changes**: Updated `modules/auth/pages/auth.css` with fixed button height and proper flexbox layout for stable button dimensions

- **Load Mock Students Functionality**: Fixed mock student generation to work with selected department and course
  - Now uses selected department and course values as fallback when full lists aren't loaded
  - Generates mock voting data (70-90% voting rate) for realistic testing
  - Properly sets voter IDs for voting status display in tables
  - Improved error handling and user feedback

- **Data Export Access**: Fixed staff access to data export functionality
  - Staff can now access and use all data export features
  - Fixed department and course data fetching to use public endpoints accessible to staff
  - Improved error handling for permission-related issues

---

## [0.7.4] - 2025-12-XX
### Added
- **System Log API & UI Integration**: Added staff-only `/api/common/system-logs/` endpoint and wired the React System Logs page to real data
  - Consolidates `SecurityEvent` and `ActivityLog` entries with severity mapping and summary counts
  - Supports filtering, date window defaults (last 30 days), and optional search query
  - Adds monthly backup reminder banner plus manual refresh button on the admin System Logs view

- **Form Submission Throttling**: Introduced scoped DRF throttles to prevent rapid duplicate submissions
  - Vote submission blocked after 1 request per 5 seconds (`vote_submit`)
  - Registration, profile update, and candidate application endpoints now include per-user limits
  - Admin program create/update and CSV import actions rate-limited to guard against accidental form spam

- **Admin Management Pages**: Complete frontend interfaces for Party and Position Management
  - **Party Management Page**: Full CRUD operations for political parties with active status toggling
  - **Position Management Page**: Full CRUD operations for election positions with reordering functionality
  - Both pages follow the same design pattern as Program Management for consistency
  - Integrated into admin sidebar navigation with appropriate icons

- **Enhanced Data Export System**: Comprehensive PDF export functionality for election results and student data
  - **Unified Data Export Page**: Centralized admin page for exporting different types of data
  - **Election Results Export**: PDF export with formatted results, statistics, and categorized vote counts
  - **Student Data Export**: PDF export organized by department, course, and year level
  - **Vote Categorization**: Optional feature to categorize vote counts by department, course, and year level
    - For university elections: Department → Course → Year Level
    - For department elections: Course → Year Level (department is fixed)
  - **Mock Data Generation**: Frontend-only mock data generation for testing (150 students with 70-90% voting rate)
  - **Statistics-Only Display**: PDF exports show only summary counts (no individual student names/IDs)
  - Automatic cleanup of mock data after export
  - Support for both real election data and mock data testing scenarios

### Changed
- **Dashboard Statistics**: Updated homepage and results page to show "Students" and "Votes Recorded" instead of "Positions", "Candidates", and "Total Votes"
- **Current Administration Display**: Homepage now shows winners from the last finished election as "Current Administration" with proper layout and alignment
- **System Logs Filtering**: Enhanced filtering system with granular options (log type, resource type, action, search) while maintaining consistent summary counts
- **PDF Export Format**: Changed from CSV to PDF format for election results export with professional formatting
- **Student Data Display**: Removed individual student names/IDs from PDF exports, showing only summary counts for privacy and clarity

### Technical Details
- **Backend Changes**:
  - `apps/common/throttling.py`: Added `ScopedUserThrottle` and `enforce_scope_throttle` helper for reusable scoped rate limiting
  - `backend/settings.py`: Configured DRF `DEFAULT_THROTTLE_RATES` for `vote_submit`, `registration_submit`, `profile_update`, `application_submit`, `program_submit`, and `program_import`
  - `apps/voting/views.py`: Applied `vote_submit` throttle to ballot submission endpoint
  - `apps/accounts/views.py`: Applied throttling to registration, profile updates, and program management (create/update/import)
  - `apps/candidates/views.py`: Applied `application_submit` throttle to candidate application creation
  - `apps/common/views.py` / `apps/common/urls.py`: Implemented `/api/common/system-logs/` for consolidated security/activity logs
  - `apps/common/views.py`: Added `resource_type` and `action` fields to activity log API response for enhanced filtering

- **Frontend Changes**:
  - `modules/admin/pages/SystemLogsPage.jsx`: Connected to `/api/common/system-logs/`, added refresh button, monthly backup reminder, summary-based stats, and granular filtering (log type, resource type, action, search)
  - `frontend/src/services/logService.js`: New service wrapper for system logs API
  - `modules/admin/pages/UserManagementPage.jsx`: Added per-user action locks and modal submitting states to prevent double actions
  - `modules/admin/pages/ProgramManagementPage.jsx`: Added `saving` guard to prevent double form submission
  - `modules/candidates/pages/ApplicationFormPage.jsx`: Guarded submit handler with `submitting` flag to ignore repeat clicks
  - `modules/admin/pages/PartyManagementPage.jsx`: New page for managing political parties with CRUD operations
  - `modules/admin/pages/PositionManagementPage.jsx`: New page for managing election positions with CRUD operations and reordering
  - `modules/admin/pages/DataExportPage.jsx`: New unified data export page with PDF export functionality
    - Election results export with vote categorization support
    - Student data export organized by department, course, and year level
    - Mock data generation for testing (frontend-only, no database pollution)
    - Statistics-only display (no individual student names)
  - `modules/profile/pages/DashboardPage.jsx`: Updated to show "Current Administration" and new statistics cards
  - `modules/results/pages/ResultsDetailsPage.jsx`: Updated statistics cards and removed export buttons (moved to admin area)
  - `components/layout/Navbar.jsx`: Added icons for User Management and System Logs, added Party, Position, and Data Export menu items
  - `routes/AppRoutes.jsx`: Added routes for Party Management, Position Management, and Data Export pages

---

## [0.7.3] - 2025-12-XX
### Added
- **Election Type System**: Support for University Student Council (USC) and Department Elections
  - New `election_type` field in `SchoolElection` model with choices: 'university' or 'department'
  - New `allowed_department` field for Department Elections (single department restriction)
  - Auto-generated election titles based on type:
    - USC: "USC Election AY 2025-2026"
    - Department: "[DEPT_CODE] Election AY 2025-2026" (e.g., "CCIS Election AY 2025-2026")
  - Academic Year (AY) format instead of School Year (SY) format
  - Title preview in election creation form
  - Visual badges on election cards showing election type (USC or Department Code)

- **Eligibility System**: Automatic checks for voting and candidate applications
  - `is_user_eligible()` method checks if user can vote in election
  - `is_user_eligible_to_apply()` method checks if user can apply as candidate
  - Department-based eligibility enforcement for Department Elections
  - Eligibility checks in voting serializer (prevents ineligible votes)
  - Eligibility checks in candidate application serializer (prevents ineligible applications)
  - Frontend eligibility warnings on election details page
  - Vote button hidden for ineligible users

- **Admin Profile Flexibility**: Academic information optional for administrators
  - Academic fields (Student ID, Year Level, Department, Course) are optional for staff/admin users
  - Students still require all academic information
  - Clear UI indicators showing "(Optional for Administrators)" label
  - Help text explaining optional nature for admins
  - Profile display conditionally shows academic section based on user role and data availability
  - Backend validation allows empty academic fields for staff/admin users
  - No auto-generated student ID for admin/staff users

### Changed
- **Election Title Format**: Changed from "SY" (School Year) to "AY" (Academic Year)
  - All new elections use AY format: "AY 2025-2026"
  - Existing elections can be migrated using `migrate_sy_to_ay` command
  - Title auto-generation updated to use AY format

- **Election Model**: Enhanced with election type and department restrictions
  - Added `election_type` field (default: 'university')
  - Added `allowed_department` ForeignKey for Department Elections
  - Updated `save()` method to auto-generate titles based on election type
  - Added eligibility checking methods

- **Profile Model**: Updated to handle optional academic info for admins
  - `save()` method skips auto-generating student_id for staff/admin users
  - Added `clean()` method for validation flexibility

- **Profile Serializers**: Enhanced validation for admin users
  - Academic fields validation made conditional based on user role
  - Staff/admin users can submit empty academic fields

- **Profile Views**: Updated to handle empty academic fields for admins
  - Profile update logic allows clearing academic fields for staff/admin
  - Empty strings converted to None for admin users

- **Frontend Election Forms**: Enhanced with election type selection
  - Radio button selection for election type (USC or Department Election)
  - Department dropdown appears when "Department Election" is selected
  - Real-time title preview showing auto-generated title
  - Form validation requires department for Department Election type

- **Frontend Election Display**: Added election type indicators
  - Election list page shows type badges (USC or Department Code)
  - Election details page shows council type and allowed departments
  - Eligibility warnings for ineligible users
  - Admin election management page shows type badges

### Fixed
- **Empty Data Handling**: Comprehensive fixes for handling empty databases and missing data
  - Voting views (`apps/voting/views.py`): Added checks for missing ballots before access
  - Election results: Handle elections with no positions or candidates gracefully
  - Election statistics services: Safe handling of missing elections and empty querysets
  - Serializers: Added null checks before accessing related objects
  - Division by zero protection: All percentage calculations check for zero denominators
  - Export functionality: Handles empty elections without errors
  - All endpoints return empty arrays/zeros instead of errors when data is missing
  - Backend now fully functional with completely empty database

- **SecurityEvent Production Issue**: Fixed production errors when `common_securityevent` table doesn't exist
  - Admin interface (`apps/common/admin.py`): Added error handling in `get_queryset()` for both `SecurityEventAdmin` and `ActivityLogAdmin`
  - Admin now returns empty querysets instead of crashing when tables are missing
  - Middleware (`apps/common/middleware.py`): Added `OperationalError` and `ProgrammingError` handling
  - Security logging gracefully skips when tables don't exist (debug logs only)
  - Signal handlers (`log_user_login`, `log_failed_login`) handle missing tables gracefully
  - Utility functions (`apps/common/utils.py`): `log_security_event()` and `log_activity()` handle missing tables
  - System continues to function normally even if security/activity logging tables are unavailable

### Technical Details
- **Backend Changes**:
  - `apps/elections/models.py`: Added `election_type` and `allowed_department` fields
  - `apps/elections/serializers.py`: Added election type fields to all serializers, added null safety checks
  - `apps/elections/migrations/0003_add_missing_election_fields.py`: Migration to add new fields
  - `apps/elections/services.py`: Added error handling for missing elections and empty data
  - `apps/voting/serializers.py`: Added eligibility check in ballot validation
  - `apps/voting/views.py`: Added comprehensive empty data handling for ballots, votes, and results
  - `apps/voting/services.py`: Added error handling for missing elections and empty statistics
  - `apps/candidates/serializers.py`: Added eligibility check in application validation
  - `apps/accounts/models.py`: Updated profile save logic for admins
  - `apps/accounts/serializers.py`: Added conditional validation for academic fields
  - `apps/accounts/views.py`: Updated profile update to handle empty values for admins
  - `apps/common/admin.py`: Added error handling for missing `SecurityEvent` and `ActivityLog` tables in admin interface
  - `apps/common/middleware.py`: Added graceful handling of missing security/activity logging tables
  - `apps/common/utils.py`: Added error handling for missing tables in security and activity logging functions

- **Frontend Changes**:
  - `modules/admin/pages/ElectionFormPage.jsx`: Added election type selector and department dropdown
  - `modules/elections/pages/ElectionListPage.jsx`: Added election type badges
  - `modules/elections/pages/ElectionDetailsPage.jsx`: Added eligibility checks and warnings
  - `modules/admin/pages/ElectionManagementPage.jsx`: Added type badges to election cards
  - `modules/profile/pages/ProfileEditPage.jsx`: Made academic fields optional for admins
  - `modules/profile/pages/ProfilePage.jsx`: Conditional display of academic information

- **API Endpoints**:
  - All election endpoints now return `election_type` and `allowed_department` fields
  - Election creation/update accepts `election_type` and `allowed_department_id`
  - Profile update accepts empty academic fields for staff/admin users

---

## [0.7.2] - 2025-12-XX
### Added
- **Program Management Module**: Complete CRUD interface for managing departments and courses
  - New admin page at `/admin/programs` for managing programs (departments and courses)
  - Full CRUD operations: Create, Read, Update, Delete programs
  - Filter by program type (All, Departments, Courses)
  - Form validation with error handling
  - Real-time updates and data refresh

- **CSV Import/Export Functionality**: Bulk import and export of programs
  - **CSV Export**: Download programs as CSV file with format: `name, code, program_type, department_id`
  - Exports template (header row) even when no data exists
  - Filtered export by program type (all, department, course)
  - Excel-compatible format with UTF-8 BOM encoding
  
  - **CSV Import**: Upload CSV files to bulk import/update programs
  - Overwrites existing programs (matching code and program_type)
  - Creates new programs if they don't exist
  - Detailed import results showing created vs updated programs
  - Comprehensive error reporting with row numbers and error messages
  - Validates required fields, program types, and department relationships

- **Admin Sidebar Navigation**: Added "Programs" menu item to admin sidebar
  - Accessible to all staff and admin users
  - Integrated with existing admin navigation structure

### Changed
- **CSV Import Behavior**: Changed from skip-duplicates to overwrite-existing
  - Previously: Duplicate programs (same code + program_type) were skipped with error
  - Now: Existing programs are automatically updated/overwritten with CSV data
  - Provides better bulk update capabilities for program management

- **Program Service API**: Updated all endpoints to use `/auth/` prefix
  - Fixed URL paths to match backend routing (`/api/auth/programs/`)
  - All program-related API calls now use correct endpoint structure

### Technical Details
- **Backend Changes**:
  - Added `ProgramViewSet` with full CRUD operations in `apps/accounts/views.py`
  - Implemented `import_csv` action with overwrite logic
  - Implemented `export_csv` action with template support
  - Added `ProgramSerializer` for complete program management
  - Enhanced `CourseSerializer` to handle `department_id` for write operations
  - Permission: `IsStaffOrSuperUser` (staff and admins can manage programs)

- **Frontend Changes**:
  - Created `ProgramManagementPage` component with table view and forms
  - Added `programService` for all program-related API calls
  - Enhanced error handling for CSV import/export operations
  - Improved blob response handling for CSV downloads
  - Added detailed import result display (created vs updated)

- **API Endpoints**:
  - `GET /api/auth/programs/` - List all programs (with optional filtering)
  - `POST /api/auth/programs/` - Create new program
  - `GET /api/auth/programs/{id}/` - Get program details
  - `PUT /api/auth/programs/{id}/` - Update program
  - `DELETE /api/auth/programs/{id}/` - Delete program
  - `POST /api/auth/programs/import-csv/` - Import programs from CSV
  - `GET /api/auth/programs/export-csv/` - Export programs to CSV

---

## [0.7.1] - 2025-12-XX
### Fixed
- **Production API Access**: Fixed `/me` endpoint access issues in production mode
  - Enhanced API service with proper base URL fallback handling
  - Added automatic `/api` suffix normalization for environment variables
  - Improved error messages for network and CORS issues
  - Added 30-second timeout to prevent hanging requests

- **Backend 500 Error on `/me` Endpoint**: Fixed internal server errors when accessing user profile
  - Added comprehensive error handling in `current_user` view with try-except blocks
  - Fixed serializer to properly handle `None` values for `department` and `course` fields
  - Added `allow_null=True` for nested serializers to prevent serialization errors
  - Improved `avatar_url` generation with better error handling and fallback logic
  - Added logging for debugging production issues
  - Enhanced error responses with detailed error messages for troubleshooting

- **Database Table Name Issues**: Fixed "no such table" errors in production
  - Added explicit `db_table` settings to all models across all apps to prevent migration issues
  - **Accounts app**: `accounts_userprofile`, `accounts_program`
  - **Elections app**: `elections_party`, `elections_schoolposition`, `elections_schoolelection`, `elections_electionposition`
  - **Candidates app**: `candidates_candidateapplication`, `candidates_candidate`
  - **Voting app**: `voting_votereceipt`, `voting_anonvote`, `voting_ballot`, `voting_votechoice`
  - **Common app**: `common_securityevent`, `common_activitylog`
  - Ensures consistent table names across all deployment environments
  - Prevents future "no such table" errors when migrations are run

- **CORS Configuration**: Fixed comma-separated `FRONTEND_URL` support in backend
  - Backend now properly handles multiple frontend URLs separated by commas
  - Improved URL normalization for trailing slashes and protocols
  - Better support for production deployments with multiple frontend instances

### Added
- **Automatic Token Refresh**: Implemented automatic JWT token refresh on 401 errors
  - API service now automatically refreshes expired access tokens
  - Seamless user experience without manual re-authentication
  - Automatic redirect to login if refresh token is invalid

- **Enhanced Error Handling**: Improved API error handling and user feedback
  - Better network error detection and messaging
  - CORS error detection with helpful error messages
  - More informative error responses for debugging

### Changed
- **API Service Architecture**: Enhanced `frontend/src/services/api.js`
  - Added `getBaseURL()` helper function with intelligent URL handling
  - Added response interceptor for automatic token refresh
  - Improved request interceptor with better error handling
  - Added timeout configuration (30 seconds)

- **Backend CORS Logic**: Updated `backend/backend/settings.py`
  - Enhanced `get_cors_origins()` to support comma-separated frontend URLs
  - Improved URL parsing and normalization
  - Better handling of multiple frontend domains

### Technical Details
- Frontend API service now handles missing `VITE_API_BASE_URL` gracefully
- Token refresh uses refresh token from localStorage automatically
- CORS configuration supports multiple frontend URLs for staging/production
- Backend `/me` endpoint now handles edge cases (missing profiles, None values, avatar URL generation)
- Error logging added to help diagnose production issues
- Serializer improvements ensure proper handling of optional related fields
- **All models now have explicit `db_table` settings** to ensure consistent table naming
- Database migrations will now create tables with predictable names regardless of app structure
- Prevents "no such table" errors when deploying to production
- All changes are backward compatible with existing deployments
- **Important**: Run `python manage.py migrate` in production after deploying these changes

---

## [0.7.0] - 2025-12-XX
### Added
- **Production Deployment Configuration**: 
  - Vercel deployment configuration (`vercel.json`)
  - Environment variable documentation for production setup
  - Frontend build optimization for production

- **Frontend Production Readiness**:
  - Production build configuration in `vite.config.js`
  - Optimized build output with sourcemap control
  - Production-ready static file serving

### Changed
- **Frontend Architecture**: 
  - Enhanced API service with production-ready error handling
  - Improved environment variable handling for different deployment environments
  - Better separation of development and production configurations

- **Backend Production Settings**:
  - Enhanced CORS configuration for production environments
  - Improved environment detection for various hosting platforms
  - Better handling of production security settings

### Technical Details
- Frontend configured for Vercel deployment with proper routing
- Backend ready for Railway, Heroku, Render, and other platforms
- Environment variable system supports multiple deployment scenarios
- Production builds optimized for performance

---

## [0.6.4] - 2025-11-25
### Fixed
- **Staff Access to Admin Panels**: Fixed issue where staff users could not see admin panels they're allowed to access. Staff can now properly access election management and application review interfaces.
- **Permission System**: Replaced Django's `IsAdminUser` (which checks `is_staff`) with custom permission classes to properly distinguish between staff and admin roles.
  - Created `IsSuperUser` permission class that checks `is_superuser` for admin-only operations
  - Created `IsStaffOrSuperUser` permission class for operations accessible to both staff and admins
  - Updated all views to use appropriate permission classes

- **Frontend Role Detection**: Fixed frontend to check `is_superuser` instead of `is_staff` for admin access, ensuring proper role-based UI rendering.

- **Sensitive Data Exposure**: Fixed issue where staff users could see sensitive fields (`is_staff`, `is_superuser`) of other users. These fields are now properly hidden from non-admin users.
- **Election Results Coverage**: Results API and UI now include every candidate (even with zero votes) for both active and completed elections.

### Changed
- **Backend Permission Classes**:
  - All admin-only endpoints now use `IsSuperUser` (requires `is_superuser=True`)
  - Staff-accessible endpoints use `IsStaffOrSuperUser` (allows both staff and admin)
  - Updated views in accounts, elections, candidates, and voting modules

- **Frontend Auth Context**:
  - `isAdmin()` now checks `is_superuser` instead of `is_staff`
  - Added `isStaff()` function to check staff status
  - Added `isStaffOrAdmin()` function for staff-accessible features

- **Protected Routes**:
  - Added `requireStaff` prop to `ProtectedRoute` component
  - Staff-accessible routes (dashboard, elections, applications) use `requireStaff`
  - Admin-only routes (user management, system logs) use `requireAdmin`

- **Navbar Menu**:
  - Shows "Admin" menu for staff and admins
  - Displays "Staff" label for staff users, "Admin" for superusers
  - Conditionally shows admin-only menu items (User Management, System Logs) only for superusers

- **User Serializer**:
  - Users can see their own `is_staff` and `is_superuser` fields (needed for frontend role checks)
  - Admins can see all users' sensitive fields
  - Non-admins viewing other users' profiles cannot see sensitive fields

### Technical Details
- Created `apps/common/permissions.py` with custom permission classes
- Updated all ViewSets and API views to use new permission classes
- Frontend routes properly distinguish between staff and admin access
- API responses now filter sensitive fields based on requester's role
- Staff users can access: Admin Dashboard, Election Management, Application Review
- Staff users cannot access: User Management, System Logs, Role Management, Password Reset

---

## [0.6.3] - 2025-11-25
### Added
- **Role-Based Access Control System**:
  - Implemented three-tier role system: Student, Staff, and Admin
  - Added role computation in UserSerializer based on `is_staff` and `is_superuser` flags
  - Created `update_role` API endpoint for role management (admin only)
  - Added role change logging in ActivityLog for audit trail
  - Role management prevents self-role changes for security

- **User Management Interface Enhancements**:
  - Added "Change Role" button in user management table actions
  - Created Role Management Modal with role selection dropdown
  - Added Staff filter tab and statistics display
  - Updated role badges to visually distinguish Admin, Staff, and Student roles
  - Added role permission descriptions in role change modal

### Changed
- **User Management Page**:
  - Updated filtering logic to distinguish Admin (`is_superuser`) from Staff (`is_staff` only)
  - Added Staff count in statistics dashboard
  - Updated role display to show three distinct roles with color-coded badges
  - Enhanced user table to include role management functionality

- **Backend Serializers**:
  - Added `role` computed field to UserSerializer
  - Role automatically determined: Admin (is_superuser), Staff (is_staff only), Student (neither)

- **API Endpoints**:
  - Added `POST /api/auth/profiles/{id}/update_role/` endpoint for role management
  - Endpoint validates role changes and prevents self-modification
  - Returns updated profile with new role information

### Technical Details
- Role system uses Django's built-in `is_staff` and `is_superuser` flags
- Admin role: `is_superuser=True`, `is_staff=True` (full access)
- Staff role: `is_staff=True`, `is_superuser=False` (limited admin access)
- Student role: `is_staff=False`, `is_superuser=False` (standard user)
- All role changes are logged in ActivityLog with metadata
- Frontend service method `updateUserRole()` added to authService

---

## [0.6.2] - 2025-11-25
### Changed
- **Candidate Application Restrictions**:
  - Enforced one application per user per election (regardless of position)
  - Changed unique constraint from `(user, position, election)` to `(user, election)`
  - Users must withdraw their existing application before applying for a different position in the same election
  - Updated validation logic in both model `clean()` method and serializer to check for existing active applications
  - Improved error messages to guide users on withdrawing existing applications

- **Frontend Application Form**:
  - Enhanced error handling to properly display validation errors from backend
  - Added support for field-specific errors (election field) and non-field errors
  - Improved error message extraction and display for better user experience

### Fixed
- Users can no longer submit multiple applications for different positions in the same election
- Database constraint now properly enforces one application per election at the database level
- Existing duplicate applications were automatically cleaned up during migration (kept most recent, marked others as withdrawn)

### Technical Details
- Created migration to clean up existing duplicate applications before applying new constraint
- Updated `CandidateApplication.clean()` to validate against any active application (pending/approved) in the same election
- Serializer validation now provides clear error messages when duplicate application is detected
- Migration process safely handles existing data by preserving the most recent application per user+election combination

---

## [0.6.1] - 2025-11-24
### Changed
- **Election Position Model**:
  - Removed `position_type` field from `SchoolPosition` model
  - Positions are now identified solely by their name and display order
  - Simplified position management without predefined type categories
  - Updated admin, serializers, and views to reflect removal of position_type

- **Program Model Structure**:
  - Replaced generic `parent` self-reference with explicit `department` foreign key
  - Course-type programs now directly reference their department via `department` field
  - Improved query clarity and admin interface for department-course relationships
  - Updated serializers and views to use `department_id` instead of `parent_id`

- **Registration System**:
  - Added email domain validation (snsu.edu.ph, ssct.edu.ph)
  - Fixed password confirmation field name (`password_confirm` instead of `password2`)
  - Added optional first_name and last_name fields to registration form
  - Enhanced frontend validation with domain-specific email checks
  - Improved error messaging for registration failures

- **Admin Privacy**:
  - Masked ballot identifiers in VoteChoice admin list view
  - Improved privacy protection for vote tracking in admin interface

### Fixed
- Registration form now correctly sends `password_confirm` field matching backend expectations
- Email validation now enforces institution-specific domains on both frontend and backend
- Course filtering by department now uses correct `department_id` field

---

## [0.6.0] - 2025-11-25
### Added
- **Caching Optimization System**:
  - Created `ElectionDataService` with caching for election queries
  - Created `VotingDataService` with caching for voting results and statistics
  - Implemented `@cache_result` decorator for function-level caching
  - Added cache invalidation methods for data consistency
  - Cached election data with related candidates (60 seconds)
  - Cached live voting results (30 seconds for real-time updates)
  - Cached election statistics (30-120 seconds based on update frequency)
  - Cached user voting status (120 seconds)
  - Cached position-specific results (60 seconds)
  - Cached winners data (30 seconds)
  - Created comprehensive usage examples and integration guide

- **Performance Improvements**:
  - Optimized database queries with `select_related()` and `prefetch_related()`
  - Reduced database hits for frequently accessed data
  - Implemented hash-based cache key generation for consistency
  - Added configurable cache timeouts for different data types

### Changed
- **Backend Architecture**:
  - Introduced service layer pattern for data access
  - Separated caching logic from view logic
  - Enhanced query optimization with strategic prefetching
  - Improved code maintainability and testability
- **Frontend UX**:
  - Collapsed desktop sidebar now renders an avatar-only profile pill to avoid clipped user details
  - Candidate application form clears stale selections and disables the position dropdown until fresh data loads
  - Application form messaging now surfaces when an election has no available positions
- **Accounts Data Model**:
  - Merged `Department` and `Course` into a unified `Program` model with `program_type` and parent-child relations
  - Updated profile serializers/views/admin to surface programs as departments/courses for API compatibility
  - Simplified admin workflows to manage academic structures from a single Program interface
- **Dev Experience**:
  - Added `python manage.py superuser` command for quick super-admin setup with CLI flags or environment defaults

### Fixed
- Candidate application form now sources positions via the new `election_positions` relation so choices always render after the database update
- MyApplications cards and withdraw modal fall back to `position_name` / `party_name` so positions keep showing even when nested objects are absent

### Technical Details
- Cache timeouts optimized by data volatility:
  - Live results: 30 seconds (high volatility)
  - Statistics: 45-60 seconds (moderate volatility)
  - Election data: 60-120 seconds (low volatility)
  - Static data: 180-300 seconds (very low volatility)
- Cache keys use MD5 hashing for consistency and collision avoidance
- Service methods use `@wraps` to preserve function metadata
- Ready for Redis integration in production environment

---

## [0.5.4] - 2025-11-18
### Changed
- **UI/UX Refinements**:
  - Dashboard candidate party badges now wrap text properly for long party names
  - Results page header now has consistent border-radius (20px) for visual polish
  - Election "Ended" badge updated to solid green color (#078612) for better consistency
  - Removed unnecessary box-shadow from ended badge for cleaner appearance

### Fixed
- Long political party names no longer overflow in dashboard candidate cards
- Results header visual alignment and styling consistency

---

## [0.5.3] - 2025-11-13
### Changed
- **UI/UX Improvements**:
  - Updated auth pages (login/register) to use E-Botar brand colors (green and yellow)
  - Changed auth page background from purple gradient to green gradient (#0b6e3b to #075a30)
  - Submit buttons now use yellow gradient (#f4cc5c to #e6b93e) with dark text
  - Auth page links changed to yellow theme color
  - Updated all form focus states to use green theme color
  - Auth pages now display within normal layout with navbar and footer visible
  - Removed full-screen auth page layout for consistency with site design

- **Layout & Spacing**:
  - Fixed content alignment issues with sidebar
  - Centered all page content properly with sidebar spacing
  - Main content now uses flexbox centering with max-width constraint (1400px)
  - Fixed footer positioning to stay at bottom of page
  - Adjusted main-content width to account for sidebar (calc(100% - 300px))
  - Content no longer pushed to the right when sidebar is visible

- **Election Pages Theme Update**:
  - Updated page title icon to green gradient
  - Filter tabs now use green for active state and hover
  - Election card hover border changed to green
  - Status badges updated: Active (green), Upcoming (yellow), Finished (gray)
  - Info card icon changed from blue to green
  - Info item icons: Start (green), End (emerald), Votes (yellow), Candidates (purple)
  - Action buttons updated to theme colors
  - Candidate avatars changed from blue to green gradient

- **Performance & Polish**:
  - Disabled all CSS animations and transitions sitewide for professional appearance
  - Removed all animation keyframes (float, pulse, spin, shimmer, etc.)
  - Instant UI interactions instead of animated effects
  - Removed text underlines from all links and buttons (hover, focus, active states)
  - Cleaner, more business-like interface

### Fixed
- Auth pages no longer cover entire viewport
- Content properly centered accounting for left sidebar
- Footer sticks to bottom on all pages
- Login and register pages maintain consistent layout with other pages
- Auth container properly centered with equal spacing

---

## [0.5.2] - 2025-11-11
### Added
- **Activity Logging System**:
  - Comprehensive activity logging for all critical actions
  - Vote submission logging with student ID and masked receipt
  - User management actions (activate/deactivate, password reset)
  - Election CRUD operations (create, update, delete)
  - Candidate application review (approve, reject, bulk operations)
  - IP address tracking for security audit
  - Student ID preference in all logs (fallback to username)

### Changed
- **UI/UX Improvements**:
  - Profile picture now displays in navigation circular button
  - Removed duplicate "Profile" menu item from sidebar
  - Profile button shows full name instead of "My Account"
  - Increased profile picture size (48px desktop, 44px mobile)
  - Enhanced avatar styling with 3px border and shadow
  - Bigger brand logo (64px) with increased topbar height (88px)
  - Fixed topbar and sidebar alignment (sidebar now starts at 88px)
  - Profile picture shows in both expanded and collapsed sidebar states

- **Backend API**:
  - Fixed 403 error on `/api/voting/results/statistics/` endpoint
  - Statistics endpoint now allows public access (AllowAny)
  - Real-time statistics available to all users
  - User profile context properly updated after profile edits

### Fixed
- Profile picture not showing in navigation button
- User data structure in AuthContext (nested user/profile objects)
- Full name display in sidebar (was showing "My Account")
- Topbar and sidebar height mismatch
- ProfileEditPage now updates AuthContext after successful save
- Avatar display in both desktop sidebar and mobile offcanvas

---

## [0.5.1] - 2025-11-11
### Added
- **Profile Management Features**:
  - Profile picture upload functionality with image preview
  - File validation (type and 5MB size limit)
  - Avatar remove functionality
  - Username display on profile page (non-editable)
  - Conditional email editing (only if not set)
  
### Changed
- **UI/UX Improvements**:
  - Redesigned profile page with modern, clean layout
  - Redesigned profile edit page with simple form design
  - Redesigned logout button in sidebar with red color scheme
  - Fixed sidebar icon visibility when collapsed
  - Removed white background from brand logo (transparent PNG support)
  - Profile and edit pages now use custom CSS (profile.css)
  - All profile sections use card-based layout with proper spacing
  
- **My Applications Page**:
  - Fixed alignment issues in application cards
  - Improved responsive behavior for mobile devices
  - Better text wrapping for long titles and descriptions
  - Fixed status badge positioning
  - Fixed action button layout and sizing

### Fixed
- Username field made non-editable in profile edit
- Email field made conditional (editable only if empty)
- Sidebar collapsed state now properly shows icons
- Brand logo no longer has white background box
- Application card header alignment on mobile
- Button wrapping issues in application cards

---

## [0.5.0] - 2025-11-11
### Added - Real-Time Voting & Enhanced Features 🚀
- **Real-Time Election Results**:
  - Live vote counting visible to all users during active elections
  - Auto-refresh every 10 seconds with pause/resume controls
  - "Live" badge indicator with green pulse animation
  - Real-time statistics (total voters, votes cast, positions)
- **Automatic Winner Highlighting**:
  - Winners automatically highlighted when election ends
  - Gold trophy icon (🏆) and "WINNER" badge
  - Golden border with glow effect (3px border + shadow)
  - Yellow progress bar for winning candidates
  - Rank tracking (1st, 2nd, 3rd place)
- **Vote Counting System**:
  - Total votes now counts unique voters (not sum of all position votes)
  - Fixed percentage calculations per position
  - VoteReceipt-based counting for accuracy
  - Backend serializers include `total_votes` field
- **Auto-Rejection System**:
  - Candidates not approved before election starts are auto-rejected
  - Three implementation methods: signals, cron job, manual API
  - Rejection memo: "Application automatically rejected due to election commencement"
- **Admin Panel Enhancements**:
  - Complete redesign of 6 admin pages with modern UI
  - ElectionFormPage with preset positions dropdown (President, VP, Secretary, etc.)
  - UserManagementPage as table with search, filters, action buttons
  - SystemLogsPage with activity viewer
  - Updated sidebar navigation with new admin sections
- **Profile Module**:
  - Fixed ProfilePage API integration
  - Created EditProfilePage with form validation
  - Profile picture upload support
- **Receipt Verification**:
  - VerifyReceiptPage for users to verify their votes
  - Receipt code input with validation
  - Displays election info and timestamp
- **UI/UX Improvements**:
  - "View Live Results" button during active elections
  - "View Final Results" button after elections end
  - Enhanced election details page with vote statistics
  - Logo implementation in header (rounded corners, white background)
  - Browser favicon updated to use logo
  - Page title updated to "E-Botar - SNSU Online Voting System"

### Fixed
- Import paths in admin pages (../../ → ../../../)
- Button component underlines removed
- ProfilePage authentication service call
- UserManagementPage API endpoint
- VoteReceipt serializer field names
- Results endpoint access restrictions removed
- Election details page vote count display (was showing 0)

### Changed
- **Backend** (`apps/voting/views.py`):
  - Removed access restrictions for results endpoint
  - Added `election_ended` and `is_active` flags to API response
  - Added `is_winner` and `rank` fields to candidate results
  - Vote counting logic uses VoteReceipt for unique voters
- **Backend** (`apps/elections/serializers.py`):
  - Added `total_votes` field to SchoolElectionListSerializer
  - Added `total_votes` field to SchoolElectionDetailSerializer
  - Imported VoteReceipt model for vote counting
- **Frontend** (`ResultsDetailsPage.jsx`):
  - Added auto-refresh functionality (10-second intervals)
  - Added winner highlighting with conditional styling
  - Added live status indicators and notifications
  - Enhanced UI with badges and animations
- **Frontend** (`ElectionDetailsPage.jsx`):
  - Added "View Live Results" button for active elections
  - Separated live vs final results navigation
- **CSS** (`elections.css`):
  - Added `.action-btn-success` style for live results button
- **CSS** (`global.css`):
  - Updated `.brand-logo` styling (rounded square, white background, padding)
- **HTML** (`index.html`):
  - Updated favicon from vite.svg to logo.png
  - Updated page title for better branding

### Technical Details
- **Real-Time Architecture**:
  - Client-side polling every 10 seconds during active elections
  - Server returns winner flags only after election ends
  - Stateful auto-refresh with user controls
- **Winner Detection**:
  - Backend calculates winners: `is_winner = election_ended and idx == 0 and vote_count > 0`
  - First place (highest votes) marked as winner per position
- **Vote Privacy Maintained**:
  - Anonymized votes (VoteReceipt → Ballot → VoteChoice → AnonVote)
  - Live results show aggregate counts only
  - Individual vote choices remain anonymous

### Statistics
- **Files Modified**: 12
- **New Features**: 8 major features
- **Bug Fixes**: 7
- **Lines Added**: ~1,500+
- **User Experience**: Significantly enhanced with real-time capabilities

---

## [0.4.0] - 2025-11-10 (Phase 3 COMPLETE!)
### Added - ALL MODULES COMPLETE! 🎉
- **Elections Module** (100%):
  - ElectionListPage with filtering (All, Active, Upcoming, Finished)
  - ElectionDetailsPage with candidates display by position
- **Candidates Module** (100%):
  - CandidateListPage - Browse all candidates with election filter
  - CandidateProfilePage - View candidate manifesto and details
  - ApplicationFormPage - Apply as candidate with photo upload
  - MyApplicationsPage - Track application status, withdraw pending apps
- **Voting Module** (100%):
  - VotingPage - Complete ballot submission with position-by-position voting
  - Vote validation and confirmation modal
  - Receipt generation and double-vote prevention
  - MyVotesPage - Voting history with receipts
- **Results Module** (100%):
  - ResultsDetailsPage - Results by position with rankings
  - Winner display (1st, 2nd, 3rd) with trophies
  - Vote counts, percentages, and progress bars
  - Statistics overview
- **Profile Module** (100%):
  - DashboardPage - Home/dashboard with election overview
  - ProfilePage - View user profile and academic info
- **Admin Module** (100%):
  - AdminDashboardPage - Overview with statistics cards
  - ApplicationsListPage - View/filter all applications
  - ApplicationReviewPage - Review applications (approve/reject)
  - ElectionManagementPage - Manage all elections
- **Complete Integration**:
  - All 16 pages fully functional
  - 70+ files created
  - 15,000+ lines of production-ready code
  - All API endpoints integrated
  - 25+ routes configured

### Documentation
- `PHASE3_COMPLETE_SUMMARY.md` - Complete achievement summary
- `FRONTEND_MODULE_PROGRESS.md` - Module completion tracker
- `PHASE3_SESSION_SUMMARY.md` - Detailed session log
- Updated `AppRoutes.jsx` with all module routes

### Statistics
- **Total Pages**: 16 (all functional)
- **Total Components**: 14
- **Total Services**: 4
- **Total Routes**: 25+
- **Total Files**: 70+
- **Lines of Code**: ~15,000+
- **Completion**: 95% (design polish pending)

---

## [0.3.0-alpha] - 2025-11-10 (Phase 3 Started)
### Added
- **Complete Frontend Restructure**:
  - Modular architecture with 7 feature modules (auth, elections, candidates, voting, results, profile, admin)
  - 50+ new files, ~7,000+ lines of React code
- **Service Layer** (4 complete modules):
  - `authService.js` - Authentication APIs
  - `electionService.js` - Elections, positions, parties APIs
  - `candidateService.js` - Candidates and applications APIs
  - `votingService.js` - Voting, receipts, results APIs
- **Component Library**:
  - 7 common components (Button, Card, Badge, Alert, LoadingSpinner, Modal, EmptyState)
  - 3 layout components (Navbar, Footer, Container)
  - ProtectedRoute for route authentication
- **Auth Module** (Complete):
  - LoginPage with form validation
  - RegisterPage with department/course selection
  - AuthContext for global state management
  - useAuth custom hook
- **Design System**:
  - CSS variables system (`variables.css`)
  - Global styles with E-Botar branding (`global.css`)
  - Brand colors: Green (#0b6e3b), Yellow (#f4cc5c)
  - Typography, spacing, shadow systems
- **Utility Functions**:
  - formatters.js (9 functions)
  - validators.js (10 functions)
  - helpers.js (16 functions)
  - constants.js (application constants)
- **Routing System**:
  - AppRoutes with 20+ routes
  - Public, protected, and admin routes
- **Documentation**:
  - `FRONTEND_STRUCTURE.md` - Architecture guide
  - `IMPLEMENTATION_PROGRESS.md` - Progress tracker
  - `PHASE3_PROGRESS_SUMMARY.md` - Session summary

### Changed
- Moved `api.js` to `services/` folder
- Updated `App.jsx` and `main.jsx` for new architecture
- Created placeholder pages for all modules

### Status
- ✅ Phase 3 Foundation Complete
- 🚧 Module Implementation In Progress
- 📊 Foundation: 50+ files, 46+ API endpoints integrated

## [0.2.0] - 2025-11-10

### Added - Backend API (Phase 1 Complete)
- **Accounts Module** (`apps.accounts`)
  - User registration and JWT authentication
  - User profile management with auto-generated student IDs
  - Department and Course hierarchical management
  - 8 REST API endpoints for authentication and profile operations
  
- **Elections Module** (`apps.elections`)
  - Election lifecycle management (create, active, upcoming, finished)
  - School positions and parties management
  - Election-position mapping with ordering
  - 9 REST API endpoints with role-based access control
  
- **Candidates Module** (`apps.candidates`)
  - Candidate application submission workflow
  - Application review system (approve/reject/withdraw)
  - Bulk review operations for admins
  - File upload support for photos and documents
  - Business rules enforcement (no consecutive terms, party restrictions)
  - 9 REST API endpoints with permission controls
  
- **Voting Module** (`apps.voting`)
  - Privacy-preserving ballot submission with immediate anonymization
  - Vote receipt generation and verification
  - Election results computation and statistics
  - CSV and JSON export functionality for results
  - Voter turnout analytics
  - 12 REST API endpoints with comprehensive features
  
- **Common Services** (`apps.common`)
  - Security event logging (login attempts, suspicious activity, etc.)
  - Activity audit trails for all user actions
  - Access attempt tracking with IP logging
  - Security middleware for automatic event capture
  - Signal handlers for authentication events
  - Utility functions for logging and security

### Added - Documentation
- `Phase_Implementation.md` - Complete implementation roadmap and progress tracking
- `ADMIN_DASHBOARD_SPEC.md` - Comprehensive React admin dashboard specification
- `PHASE1_COMPLETION_SUMMARY.md` - Detailed Phase 1 completion summary
- Code documentation with docstrings throughout all modules
- Django admin interfaces for all 18 custom models

### Added - Security Features
- JWT-based stateless authentication
- Role-based access control (public, authenticated, admin)
- Security event logging middleware
- Failed login attempt tracking
- IP address and user agent logging
- Privacy-preserving vote anonymization
- SHA-256 hashed vote receipts

### Changed
- Project architecture migrated from monolithic Django to DRF + React split-stack
- Authentication changed from session-based to JWT tokens
- Vote storage redesigned for privacy (immediate anonymization)
- Admin interface specification changed from Django templates to React dashboard
- Enhanced .gitignore for Django + React monorepo structure

### Removed
- `apps.api` placeholder app (replaced with domain-specific apps)
- Legacy monolithic structure dependencies

### Technical Details
- **Total API Endpoints**: 50+ RESTful endpoints
- **Database Models**: 18 custom models across 5 apps
- **Migrations**: All applied successfully
- **Django Version**: 5.2.8
- **DRF Version**: 3.16.1
- **JWT Library**: djangorestframework-simplejwt 5.5.1
- **Database**: SQLite (development), PostgreSQL-ready
- **File Storage**: Local media with Pillow support

### Architecture
- Backend: Django REST Framework with JWT authentication
- Frontend: React + Vite (existing scaffold)
- Middleware: Security logging, CORS enabled
- Database: Relational with proper foreign keys and indexes

### API Summary by Module
- **Accounts**: 8 endpoints (auth, profiles, departments, courses)
- **Elections**: 9 endpoints (elections, positions, parties, status filters)
- **Candidates**: 9 endpoints (applications, reviews, bulk operations)
- **Voting**: 12 endpoints (ballots, receipts, results, exports, statistics)
- **Common**: Middleware + utilities (security logging, audit trails)

---

## [0.1.0] - 2025-11-10

### Added - Initial Setup
- Initial Django backend setup with JWT authentication
- React frontend with Vite
- Protected route component for authenticated pages
- User registration and login pages
- API integration with axios interceptors
- CORS configuration for frontend-backend communication

### Fixed
- React Router import paths and component exports
- ProtectedRoute component missing React hooks imports
- jwt-decode v4 API compatibility (named export)
- Typo in localStorage clearing function
- File path case sensitivity (NotFound vs Notfound)

### Security
- Environment variables properly ignored from version control
- JWT token storage in localStorage with refresh mechanism

---

## How to Use This Changelog

- **Added** for new features.
- **Changed** for changes in existing functionality.
- **Deprecated** for soon-to-be removed features.
- **Removed** for now removed features.
- **Fixed** for any bug fixes.
- **Security** in case of vulnerabilities.

When releasing a new version, move items from `[Unreleased]` to a new version section.
