# WhatsApp Hub — Development Progress & Verification Log

## Current Milestone: Phase 1.1 — Session Persistence Diagnosis & Fix (Completed & Ready for Manual macOS Verification)

### 1. Environment & Feasibility Assessment
- **Host Platform:** macOS 27.0 (Darwin Kernel 27.0.0, Apple Silicon `arm64`).
- **Runtime:** Node.js `v22.23.2`, npm `10.9.8`, Electron `v35.7.5` (Chromium 134).
- **WhatsApp Web Embedding Feasibility (Verified Live on macOS):**
  - WhatsApp Web (`https://web.whatsapp.com/`) loads, displays distinct QR codes per partition, authenticates, and renders chat interfaces across multiple accounts (`Personal` and `Work`).
  - Each account uses an isolated persistent partition (`persist:whatsapp-<uuid>`) mounted in an independent `WebContentsView` (`nodeIntegration: false`, `contextIsolation: true`, `sandbox: true`).

---

### 2. Phase 1.1 Root-Cause Diagnosis (Asymmetric Session Persistence)

Read-only forensic inspection of `/Users/abay/Library/Application Support/whatsapp-hub/` (`Partitions/whatsapp-bfd60ebf-d129-459c-91a1-9cc1d0a06ee0` for `Personal` and `Partitions/whatsapp-51a825d0-dae0-4a23-b688-df4ad16ca9fa` for `Work`) revealed why `Work` survived restarts while `Personal` booted back to a QR code:

1. **On-Disk Forensic Finding — Transient Opaque-Nonce `StorageKey` Bucket Split in `Personal`:**
   - In `Personal` (`whatsapp-bfd60ebf-d129-459c-91a1-9cc1d0a06ee0`), `WebStorage/QuotaManager` (`buckets` table), `Local Storage/leveldb/000003.log`, `Session Storage/000003.log`, and `Service Worker/Database/000003.log` showed **two** storage buckets for `https://web.whatsapp.com/`:
     - **Bucket 1 (12:40:30 initial startup):** Default first-party `StorageKey` `https://web.whatsapp.com/` (`IndexedDB/https_web.whatsapp.com_0.indexeddb.leveldb`, 728 KB pre-login state, no `last-wid-md` or `WALid` in unpartitioned LocalStorage).
     - **Bucket 2 (12:42:18 reload before QR scan):** Transient nonce-partitioned `StorageKey` `https://web.whatsapp.com/^12623928401640828506^25390941935982484715` (`WebStorage/2/`).
   - When `Personal`'s QR code was scanned at `12:42:57`, all authenticated Multi-Device keys (`last-wid-md`, `WALid`, `WANoiseInfo` with recovery token, `WAWebEncKeySalt`, and 11.6 MB of `model-storage` IndexedDB data) were written into **Bucket 2** (`_https://web.whatsapp.com/^12623928401640828506^25390941935982484715` and `WebStorage/2/IndexedDB/`).
   - On application restart (`12:43:36`), `wc.loadURL('https://web.whatsapp.com/')` committed under the canonical unpartitioned `StorageKey` `https://web.whatsapp.com/` (**Bucket 1**). Because `WAWebUserPrefsMultiDevice.isRegistered()` reads `last-wid-md` and `WANoiseInfo` from Bucket 1, WhatsApp Web saw `last-wid-md === null` and immediately booted into `Stream.mode = QR`.
   - In contrast, `Work` (`whatsapp-51a825d0-dae0-4a23-b688-df4ad16ca9fa`) was paired at `12:42:10` directly inside **Bucket 1** (`https://web.whatsapp.com/`, 97 unpartitioned LocalStorage keys including `last-wid-md` and `WALid`, and 114 MB in `IndexedDB/https_web.whatsapp.com_0.indexeddb.leveldb`), so it restored cleanly on every restart.

2. **Application Lifecycle & View Management Causes Fixed in Code:**
   - **Mid-Navigation `removeChildView` / `addChildView` Thrashing in `ViewManager.syncAttachedView()`:**
     Previously, `syncAttachedView()` unconditionally detached all child views (`removeChildView`) and re-attached the active view (`addChildView`) whenever `updateRuntimeState()` updated `status` (`did-start-loading` and `did-finish-load`). Furthermore, `ensureAccountView()` called `wc.loadURL()` *before* attaching the `WebContentsView` or setting non-zero bounds.
   - **Raw `webContents.reload()` in `ViewManager.reloadAccount()`:**
     Calling `wc.reload()` reused the current `NavigationEntry` frame state instead of initiating a clean browser-initiated top-level navigation to `https://web.whatsapp.com/`.
   - **Unflushed Session Storage & Cookie Stores on Account Switch and Quit:**
     Previously, `destroyAll()` closed `webContents` immediately on window close without calling `session.flushStorageData()` or `session.cookies.flushStore()`, risking truncation of recently written LevelDB/SQLite WAL entries on shutdown.
   - **Canonical `userData` Path Pinning:**
     Pinned `app.setPath('userData', path.join(app.getPath('appData'), 'whatsapp-hub'))` at startup in `src/main/index.ts` and removed the late `app.setName('WhatsApp Hub')` mutation inside `app.whenReady()`.

---

### 3. Completed Work (Phase 1 & Phase 1.1)
- [x] **Electron Main Process ([`src/main/index.ts`](file:///Users/abay/Documents/projects/personal/whatsapp%20hub/src/main/index.ts))**: Canonical `userData` path pinning, `before-quit` / `will-quit` storage flushing, `SessionDiagnostics` integration, native macOS menu, keyboard shortcuts, and validated IPC handlers.
- [x] **Privacy-Safe Diagnostics ([`src/main/diagnostics.ts`](file:///Users/abay/Documents/projects/personal/whatsapp%20hub/src/main/diagnostics.ts))**: Development-only structured diagnostics reporting account labels, stable IDs, partition names, `isPersistent()` verification, sanitized storage metadata (including `webStorageBucketCount`), view lifecycle events, account switches, storage flush timings, and navigation commitments/failures without reading or logging any sensitive data.
- [x] **WebContentsView Manager ([`src/main/view-manager.ts`](file:///Users/abay/Documents/projects/personal/whatsapp%20hub/src/main/view-manager.ts))**: Symmetric view attachment and bounds initialization *before* initial `loadURL`, idempotent `syncAttachedView()` (no mid-navigation view detachment), canonical `loadURL` on account reload, non-destructive `flushPartitionStorage()` on account switch and shutdown, and strict isolation of `clearStorageData()` to explicit account removal.
- [x] **Account Manager ([`src/main/account-manager.ts`](file:///Users/abay/Documents/projects/personal/whatsapp%20hub/src/main/account-manager.ts))**: Atomic JSON persistence (`accounts-registry.json`), preservation of existing account UUIDs and partitions across restarts, and automatic backup copy creation if a corrupt registry file is ever encountered.
- [x] **Security Policy ([`src/main/security.ts`](file:///Users/abay/Documents/projects/personal/whatsapp%20hub/src/main/security.ts))**: Standard Chrome User-Agent generation, navigation allowlist, external link routing, and origin-checked permissions.
- [x] **Regression Test Suite ([`tests/session-persistence.test.ts`](file:///Users/abay/Documents/projects/personal/whatsapp%20hub/tests/session-persistence.test.ts), [`tests/account-manager.test.ts`](file:///Users/abay/Documents/projects/personal/whatsapp%20hub/tests/account-manager.test.ts), [`tests/security.test.ts`](file:///Users/abay/Documents/projects/personal/whatsapp%20hub/tests/security.test.ts))**: 14 automated tests covering all 8 session persistence and lifecycle invariants.

---

### 4. Verification Status Matrix

| Requirement / Acceptance Criterion | Status | Evidence / Notes |
| :--- | :--- | :--- |
| TypeScript strict compilation (`npm run typecheck`) | **Automated test passed** | Zero errors across `main`, `preload`, `renderer`, and `tests`. |
| Unit & regression test suite (`npm test`) | **Automated test passed** | 3 test files, 14 passed tests (`tests/session-persistence.test.ts`, `tests/account-manager.test.ts`, `tests/security.test.ts`). |
| Production bundle build (`npm run build`) | **Automated test passed** | Built `dist-electron/{main,preload,renderer}` cleanly. |
| Stable `Personal` and `Work` UUIDs & partitions across restarts | **Automated test passed** | Verified in `tests/session-persistence.test.ts`. |
| Symmetric attachment-before-load & no mid-load view detachment | **Automated test passed** | Verified in `tests/session-persistence.test.ts`. |
| Non-destructive storage flush on account switch & shutdown | **Automated test passed** | Verified in `tests/session-persistence.test.ts`. |
| Storage clearing restricted exclusively to `REMOVE_ACCOUNT` | **Automated test passed** | Verified in `tests/session-persistence.test.ts`. |
| Re-authentication of `Personal` & multi-restart persistence | **Ready for manual test** | Requires scanning QR once in `Personal` so credentials are written into canonical Bucket 1 (`https://web.whatsapp.com/`). |
