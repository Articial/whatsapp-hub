import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountManager } from '../src/main/account-manager';
import {
  inspectPartitionStorageMetadata,
  sanitizeLocalPath,
  sanitizeNavigationUrl,
  SessionDiagnostics
} from '../src/main/diagnostics';
import { WHATSAPP_WEB_URL } from '../src/shared/types';

interface MockSessionInstance {
  partition: string;
  isPersistent: ReturnType<typeof vi.fn>;
  getStoragePath: ReturnType<typeof vi.fn>;
  setUserAgent: ReturnType<typeof vi.fn>;
  setPermissionRequestHandler: ReturnType<typeof vi.fn>;
  setPermissionCheckHandler: ReturnType<typeof vi.fn>;
  flushStorageData: ReturnType<typeof vi.fn>;
  clearStorageData: ReturnType<typeof vi.fn>;
  clearCache: ReturnType<typeof vi.fn>;
  clearAuthCache: ReturnType<typeof vi.fn>;
  cookies: {
    flushStore: ReturnType<typeof vi.fn>;
  };
}

interface MockWebContentsInstance extends EventEmitter {
  partition: string;
  loadURL: ReturnType<typeof vi.fn>;
  reload: ReturnType<typeof vi.fn>;
  setUserAgent: ReturnType<typeof vi.fn>;
  setWindowOpenHandler: ReturnType<typeof vi.fn>;
  getURL: ReturnType<typeof vi.fn>;
  getTitle: ReturnType<typeof vi.fn>;
  isDestroyed: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
}

const mockSessions = new Map<string, MockSessionInstance>();
const createdViews: Array<{
  partition: string;
  bounds: { x: number; y: number; width: number; height: number };
  webContents: MockWebContentsInstance;
  setBounds: ReturnType<typeof vi.fn>;
}> = [];
const operationLog: string[] = [];

function getOrCreateMockSession(partition: string): MockSessionInstance {
  const existing = mockSessions.get(partition);
  if (existing) {
    return existing;
  }
  const instance: MockSessionInstance = {
    partition,
    isPersistent: vi.fn(() => partition.startsWith('persist:')),
    getStoragePath: vi.fn(
      () => `/Users/test/Library/Application Support/whatsapp-hub/Partitions/${partition.replace(/^persist:/, '')}`
    ),
    setUserAgent: vi.fn(),
    setPermissionRequestHandler: vi.fn(),
    setPermissionCheckHandler: vi.fn(),
    flushStorageData: vi.fn(() => {
      operationLog.push(`flushStorageData:${partition}`);
    }),
    clearStorageData: vi.fn(async () => {
      operationLog.push(`clearStorageData:${partition}`);
    }),
    clearCache: vi.fn(async () => {
      operationLog.push(`clearCache:${partition}`);
    }),
    clearAuthCache: vi.fn(async () => {
      operationLog.push(`clearAuthCache:${partition}`);
    }),
    cookies: {
      flushStore: vi.fn(async () => {
        operationLog.push(`cookies.flushStore:${partition}`);
      })
    }
  };
  mockSessions.set(partition, instance);
  return instance;
}

vi.mock('electron', () => {
  class MockWebContentsView {
    public readonly partition: string;
    public readonly webContents: MockWebContentsInstance;
    public bounds = { x: 0, y: 0, width: 0, height: 0 };
    public setBounds = vi.fn((newBounds: { x: number; y: number; width: number; height: number }) => {
      this.bounds = newBounds;
      operationLog.push(`setBounds:${this.webContents.partition}:${newBounds.width}x${newBounds.height}`);
    });

    constructor(options: { webPreferences: { partition: string } }) {
      const partition = options.webPreferences.partition;
      this.partition = partition;
      const emitter = new EventEmitter() as MockWebContentsInstance;
      let destroyed = false;
      emitter.partition = partition;
      emitter.loadURL = vi.fn(async (url: string) => {
        operationLog.push(`loadURL:${partition}:${url}`);
      });
      emitter.reload = vi.fn(() => {
        operationLog.push(`reload:${partition}`);
      });
      emitter.setUserAgent = vi.fn();
      emitter.setWindowOpenHandler = vi.fn();
      emitter.getURL = vi.fn(() => WHATSAPP_WEB_URL);
      emitter.getTitle = vi.fn(() => 'WhatsApp');
      emitter.isDestroyed = vi.fn(() => destroyed);
      emitter.close = vi.fn(() => {
        destroyed = true;
        operationLog.push(`webContents.close:${partition}`);
      });

      this.webContents = emitter;
      createdViews.push(this);
    }
  }

  return {
    session: {
      fromPartition: vi.fn((partition: string) => getOrCreateMockSession(partition))
    },
    WebContentsView: MockWebContentsView,
    shell: {
      openExternal: vi.fn()
    }
  };
});

import { ViewManager } from '../src/main/view-manager';

function createMockBaseWindow() {
  const emitter = new EventEmitter();
  const children: unknown[] = [];
  let destroyed = false;

  return Object.assign(emitter, {
    contentView: {
      children,
      addChildView: vi.fn((view: { webContents: { partition: string } }) => {
        if (!children.includes(view)) {
          children.push(view);
        }
        operationLog.push(`addChildView:${view.webContents.partition}`);
      }),
      removeChildView: vi.fn((view: { webContents: { partition: string } }) => {
        const idx = children.indexOf(view);
        if (idx !== -1) {
          children.splice(idx, 1);
        }
        operationLog.push(`removeChildView:${view.webContents.partition}`);
      })
    },
    getContentBounds: vi.fn(() => ({ x: 0, y: 0, width: 1240, height: 820 })),
    isDestroyed: vi.fn(() => destroyed),
    markDestroyed: () => {
      destroyed = true;
    }
  });
}

describe('Phase 1.1 Regression Suite — Session Persistence & Partition Isolation', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatsapp-hub-persistence-'));
    mockSessions.clear();
    createdViews.length = 0;
    operationLog.length = 0;
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('1 & 2 & 4. preserves existing Personal and Work UUIDs and partition names across multiple restarts without regenerating defaults', () => {
    const existingRegistry = {
      version: 1,
      accounts: [
        {
          id: 'bfd60ebf-d129-459c-91a1-9cc1d0a06ee0',
          name: 'Personal',
          color: '#25D366',
          partition: 'persist:whatsapp-bfd60ebf-d129-459c-91a1-9cc1d0a06ee0',
          createdAt: '2026-10-24T05:40:28.999Z',
          order: 0
        },
        {
          id: '51a825d0-dae0-4a23-b688-df4ad16ca9fa',
          name: 'Work',
          color: '#007AFF',
          partition: 'persist:whatsapp-51a825d0-dae0-4a23-b688-df4ad16ca9fa',
          createdAt: '2026-10-24T05:40:28.999Z',
          order: 1
        }
      ],
      activeAccountId: 'bfd60ebf-d129-459c-91a1-9cc1d0a06ee0',
      settings: {
        theme: 'system',
        sidebarCollapsed: false
      }
    };

    const registryPath = path.join(tempDir, 'accounts-registry.json');
    fs.writeFileSync(registryPath, JSON.stringify(existingRegistry, null, 2), 'utf-8');

    // Restart 1 with seedDefaultAccounts = true
    const managerRun1 = new AccountManager(tempDir, true);
    const accountsRun1 = managerRun1.getAccounts();
    expect(accountsRun1).toHaveLength(2);
    expect(accountsRun1[0].id).toBe('bfd60ebf-d129-459c-91a1-9cc1d0a06ee0');
    expect(accountsRun1[0].partition).toBe(
      'persist:whatsapp-bfd60ebf-d129-459c-91a1-9cc1d0a06ee0'
    );
    expect(accountsRun1[1].id).toBe('51a825d0-dae0-4a23-b688-df4ad16ca9fa');
    expect(accountsRun1[1].partition).toBe(
      'persist:whatsapp-51a825d0-dae0-4a23-b688-df4ad16ca9fa'
    );

    // Switch to Work, then back to Personal, then simulate Restart 2
    managerRun1.switchAccount('51a825d0-dae0-4a23-b688-df4ad16ca9fa');
    managerRun1.switchAccount('bfd60ebf-d129-459c-91a1-9cc1d0a06ee0');

    const managerRun2 = new AccountManager(tempDir, true);
    const accountsRun2 = managerRun2.getAccounts();
    expect(accountsRun2).toEqual(accountsRun1);
    expect(managerRun2.getActiveAccountId()).toBe('bfd60ebf-d129-459c-91a1-9cc1d0a06ee0');
  });

  it('3 & 5 & 6. initializes Personal and Work with symmetric attachment-before-load, keeps views attached during load events, and flushes without clearing on switch', () => {
    const manager = new AccountManager(tempDir, true);
    const [personal, work] = manager.getAccounts();
    const mockWin = createMockBaseWindow();
    const viewManager = new ViewManager(mockWin as unknown as Electron.BaseWindow, () => {});

    // Activate Personal on startup
    viewManager.activateAccount(personal);

    const personalSession = mockSessions.get(personal.partition);
    expect(personalSession).toBeDefined();
    expect(personalSession?.isPersistent).toHaveBeenCalled();

    // Verify Personal view was attached and sized BEFORE loadURL was invoked
    expect(operationLog).toEqual([
      `addChildView:${personal.partition}`,
      `setBounds:${personal.partition}:1000x820`,
      `loadURL:${personal.partition}:${WHATSAPP_WEB_URL}`
    ]);

    // Simulate did-start-loading and did-finish-load on Personal:
    // Verify it NEVER detaches and re-attaches the active view during normal loading
    operationLog.length = 0;
    const personalView = createdViews[0];
    personalView.webContents.emit('did-start-loading');
    personalView.webContents.emit('did-finish-load');
    expect(operationLog.filter((entry) => entry.startsWith('removeChildView:'))).toHaveLength(0);

    // Switch from Personal to Work
    operationLog.length = 0;
    viewManager.activateAccount(work);

    const workSession = mockSessions.get(work.partition);
    expect(workSession).toBeDefined();
    expect(workSession?.partition).not.toBe(personalSession?.partition);

    // Switching away from Personal must flush Personal's storage and cookies, detach Personal,
    // attach and size Work, and then loadURL on Work — with ZERO storage clearing calls!
    expect(operationLog).toContain(`flushStorageData:${personal.partition}`);
    expect(operationLog).toContain(`cookies.flushStore:${personal.partition}`);
    expect(operationLog).toContain(`removeChildView:${personal.partition}`);
    expect(operationLog).toContain(`addChildView:${work.partition}`);
    expect(operationLog).toContain(`setBounds:${work.partition}:1000x820`);
    expect(operationLog).toContain(`loadURL:${work.partition}:${WHATSAPP_WEB_URL}`);

    // Verify Work attachment happened before Work's loadURL
    const workAttachIdx = operationLog.indexOf(`addChildView:${work.partition}`);
    const workBoundsIdx = operationLog.indexOf(`setBounds:${work.partition}:1000x820`);
    const workLoadIdx = operationLog.indexOf(`loadURL:${work.partition}:${WHATSAPP_WEB_URL}`);
    expect(workAttachIdx).toBeGreaterThanOrEqual(0);
    expect(workBoundsIdx).toBeGreaterThan(workAttachIdx);
    expect(workLoadIdx).toBeGreaterThan(workBoundsIdx);

    // Switch back to Personal: should NOT reload Personal or clear any storage
    operationLog.length = 0;
    viewManager.activateAccount(personal);
    expect(operationLog).toContain(`flushStorageData:${work.partition}`);
    expect(operationLog).toContain(`removeChildView:${work.partition}`);
    expect(operationLog).toContain(`addChildView:${personal.partition}`);
    expect(operationLog).not.toContain(`loadURL:${personal.partition}:${WHATSAPP_WEB_URL}`);

    // Confirm zero calls to clearStorageData, clearCache, or clearAuthCache on either partition
    expect(personalSession?.clearStorageData).not.toHaveBeenCalled();
    expect(personalSession?.clearCache).not.toHaveBeenCalled();
    expect(personalSession?.clearAuthCache).not.toHaveBeenCalled();
    expect(workSession?.clearStorageData).not.toHaveBeenCalled();
    expect(workSession?.clearCache).not.toHaveBeenCalled();
    expect(workSession?.clearAuthCache).not.toHaveBeenCalled();
  });

  it('reloadAccount navigates explicitly to the canonical top-level https://web.whatsapp.com/ origin rather than raw webContents.reload()', () => {
    const manager = new AccountManager(tempDir, true);
    const [personal] = manager.getAccounts();
    const mockWin = createMockBaseWindow();
    const viewManager = new ViewManager(mockWin as unknown as Electron.BaseWindow, () => {});

    viewManager.activateAccount(personal);
    operationLog.length = 0;

    viewManager.reloadAccount(personal.id);

    const personalView = createdViews[0];
    expect(personalView.webContents.reload).not.toHaveBeenCalled();
    expect(personalView.webContents.loadURL).toHaveBeenCalledTimes(2);
    expect(operationLog).toEqual([
      `setBounds:${personal.partition}:1000x820`,
      `loadURL:${personal.partition}:${WHATSAPP_WEB_URL}`
    ]);
  });

  it('7. flushes all sessions on application shutdown and closes views without clearing persistent storage', async () => {
    const manager = new AccountManager(tempDir, true);
    const [personal, work] = manager.getAccounts();
    const mockWin = createMockBaseWindow();
    const viewManager = new ViewManager(mockWin as unknown as Electron.BaseWindow, () => {});

    viewManager.activateAccount(personal);
    viewManager.activateAccount(work);
    operationLog.length = 0;

    // Simulate before-quit session flush followed by window-closed destroyAll()
    await viewManager.flushAllSessions('before-quit');
    viewManager.destroyAll();

    const personalSession = mockSessions.get(personal.partition)!;
    const workSession = mockSessions.get(work.partition)!;

    expect(personalSession.flushStorageData).toHaveBeenCalled();
    expect(personalSession.cookies.flushStore).toHaveBeenCalled();
    expect(workSession.flushStorageData).toHaveBeenCalled();
    expect(workSession.cookies.flushStore).toHaveBeenCalled();

    // Never clear storage during shutdown
    expect(personalSession.clearStorageData).not.toHaveBeenCalled();
    expect(personalSession.clearCache).not.toHaveBeenCalled();
    expect(personalSession.clearAuthCache).not.toHaveBeenCalled();
    expect(workSession.clearStorageData).not.toHaveBeenCalled();
    expect(workSession.clearCache).not.toHaveBeenCalled();
    expect(workSession.clearAuthCache).not.toHaveBeenCalled();
  });

  it('8. clears storage ONLY for the explicitly removed account while leaving other accounts untouched', async () => {
    const manager = new AccountManager(tempDir, true);
    const [personal, work] = manager.getAccounts();
    const mockWin = createMockBaseWindow();
    const viewManager = new ViewManager(mockWin as unknown as Electron.BaseWindow, () => {});

    viewManager.activateAccount(personal);
    viewManager.activateAccount(work);

    // Explicitly remove Personal only
    const { removed, nextActiveAccountId } = manager.removeAccount(personal.id);
    await viewManager.destroyAccountViewAndStorage(removed);
    const nextAccount = nextActiveAccountId ? (manager.getAccountById(nextActiveAccountId) ?? null) : null;
    viewManager.activateAccount(nextAccount);

    const personalSession = mockSessions.get(personal.partition)!;
    const workSession = mockSessions.get(work.partition)!;

    // Personal storage was explicitly wiped
    expect(personalSession.clearStorageData).toHaveBeenCalledTimes(1);
    expect(personalSession.clearCache).toHaveBeenCalledTimes(1);
    expect(personalSession.clearAuthCache).toHaveBeenCalledTimes(1);

    // Work storage was NEVER touched or cleared
    expect(workSession.clearStorageData).not.toHaveBeenCalled();
    expect(workSession.clearCache).not.toHaveBeenCalled();
    expect(workSession.clearAuthCache).not.toHaveBeenCalled();
  });

  it('privacy-safe diagnostics sanitize paths and URLs and report directory metadata without reading sensitive files', () => {
    const partitionDir = path.join(tempDir, 'Partitions', 'whatsapp-test-id');
    fs.mkdirSync(path.join(partitionDir, 'Local Storage', 'leveldb'), { recursive: true });
    fs.mkdirSync(
      path.join(partitionDir, 'IndexedDB', 'https_web.whatsapp.com_0.indexeddb.leveldb'),
      { recursive: true }
    );
    fs.mkdirSync(path.join(partitionDir, 'WebStorage', '1'), { recursive: true });
    fs.mkdirSync(path.join(partitionDir, 'WebStorage', '2'), { recursive: true });
    fs.writeFileSync(path.join(partitionDir, 'Cookies'), 'secret-cookie-bytes');

    const metadata = inspectPartitionStorageMetadata(tempDir, 'persist:whatsapp-test-id');
    expect(metadata.exists).toBe(true);
    expect(metadata.hasCookiesFile).toBe(true);
    expect(metadata.hasLocalStorageDir).toBe(true);
    expect(metadata.hasDefaultIndexedDbDir).toBe(true);
    expect(metadata.webStorageBucketCount).toBe(2);
    expect(JSON.stringify(metadata)).not.toContain('secret-cookie-bytes');

    expect(
      sanitizeNavigationUrl('https://web.whatsapp.com/?code=SECRET_PAIRING_TOKEN#hash_secret')
    ).toBe('https://web.whatsapp.com/');
    expect(sanitizeLocalPath(path.join(os.homedir(), 'Library/Application Support/whatsapp-hub'))).toBe(
      '~/Library/Application Support/whatsapp-hub'
    );

    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    const diag = new SessionDiagnostics({ enabled: true, userDataPath: tempDir });
    diag.logStartup(
      [
        {
          id: 'test-id',
          name: 'Personal',
          color: '#25D366',
          partition: 'persist:whatsapp-test-id',
          createdAt: '2026-10-24T00:00:00.000Z',
          order: 0
        }
      ],
      'test-id'
    );
    expect(infoSpy).toHaveBeenCalledTimes(1);
    expect(infoSpy.mock.calls[0][0]).toContain('[WhatsAppHub:Diagnostics]');
    expect(infoSpy.mock.calls[0][0]).not.toContain('secret-cookie-bytes');
    infoSpy.mockRestore();
  });
});
