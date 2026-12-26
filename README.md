# WhatsApp Hub

A native-feeling, local-first macOS multi-account WhatsApp desktop client built with **Electron**, **TypeScript**, **React**, and **Vite**, powered by Electron's modern `WebContentsView` architecture.

## What it does

WhatsApp Hub is designed for people who manage multiple WhatsApp identities on one Mac and want a single desktop workspace rather than several browser windows. It provides an account sidebar, persistent account profiles and quick switching between separate official WhatsApp Web sessions.

This is an independent desktop wrapper, not an official WhatsApp product. It does not implement the WhatsApp messaging protocol or promise availability beyond what the official web application supports. See [PROGRESS.md](PROGRESS.md) for verified milestones and limitations.

## Architecture Overview

- **Multi-Account Isolation (`WebContentsView` + Persistent Partitions):**
  Each WhatsApp account runs inside an isolated `WebContentsView` backed by a dedicated persistent Chromium partition (`persist:whatsapp-<account-id>`). Cookies, IndexedDB, LocalStorage, CacheStorage, and Service Workers are strictly segregated per account.
- **No Unofficial Protocol or Scraping:**
  Loads official `https://web.whatsapp.com/` directly without DOM injection, message scraping, or unofficial protocol reverse-engineering.
- **Security Hardening:**
  - `nodeIntegration: false`, `contextIsolation: true`, `sandbox: true` on both the main renderer window and every account `WebContentsView`.
  - Navigation restricted to official WhatsApp domains (`*.whatsapp.com`, `*.whatsapp.net`); external links safely open in the default macOS browser via `shell.openExternal`.
  - Origin-verified permission handler restricting permissions (`notifications`, `media`, clipboard, fullscreen) exclusively to `https://web.whatsapp.com`.

## Project Structure

```text
whatsapp hub/
├── electron.vite.config.ts      # Electron-Vite build configuration (main, preload, renderer)
├── package.json                 # Scripts and dependencies
├── tsconfig.json                # Strict TypeScript configuration
├── vitest.config.ts             # Unit test runner configuration
├── PROGRESS.md                  # Milestone tracking and verification matrix
├── src/
│   ├── shared/
│   │   └── types.ts             # Shared TypeScript interfaces, constants, and IPC channels
│   ├── main/
│   │   ├── index.ts             # Main process entry, window lifecycle, menu, IPC handlers
│   │   ├── account-manager.ts   # Persistent account profile & settings registry
│   │   ├── view-manager.ts      # WebContentsView lifecycle, bounds, and storage cleanup
│   │   └── security.ts          # User-Agent normalization, URL allowlist, permission guards
│   ├── preload/
│   │   └── index.ts             # Minimal contextBridge API exposed at window.whatsappHub
│   └── renderer/
│       ├── index.html           # Renderer entry HTML with strict CSP
│       ├── main.tsx             # React root mount
│       ├── App.tsx              # macOS sidebar, account switcher, modals, and error states
│       ├── styles.css           # Native macOS light/dark adaptive stylesheet
│       └── env.d.ts             # Window bridge TypeScript declarations
└── tests/
    ├── account-manager.test.ts  # Unit tests for account persistence, switching, and removal
    └── security.test.ts         # Unit tests for URL allowlist, UA, and permission rules
```

## Getting Started on macOS (Apple Silicon)

### 1. Install Dependencies
```bash
npm install
```

### 2. Run in Development Mode
```bash
npm run dev
```

### 3. Run Automated Checks & Tests
```bash
npm run typecheck
npm test
```

### 4. Build for Production
```bash
npm run build
npm run preview
```

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `⌘1` – `⌘9` | Switch directly to Account 1–9 |
| `⌘N` | Add a new WhatsApp account |
| `⌘R` | Reload the active WhatsApp Web view |
| `⌘B` | Collapse / expand the account sidebar |
| `⌘,` | Open Application Settings |
