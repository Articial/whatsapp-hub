import { app, BrowserWindow, ipcMain, Menu, nativeTheme } from 'electron';
import path from 'node:path';
import {
  AppSettings,
  AppStateSnapshot,
  CreateAccountInput,
  IPC_CHANNELS,
  UpdateAccountInput
} from '../shared/types';
import { AccountManager } from './account-manager';
import { SessionDiagnostics } from './diagnostics';
import { ViewManager } from './view-manager';

// Pin userData to the canonical 'whatsapp-hub' directory so session partitions and
// the account registry remain invariant across development and packaged builds.
const CANONICAL_USER_DATA_DIR_NAME = 'whatsapp-hub';
const pinnedUserDataPath = path.join(app.getPath('appData'), CANONICAL_USER_DATA_DIR_NAME);
app.setPath('userData', pinnedUserDataPath);

let mainWindow: BrowserWindow | null = null;
let accountManager: AccountManager | null = null;
let viewManager: ViewManager | null = null;
let diagnostics: SessionDiagnostics | null = null;

function buildStateSnapshot(): AppStateSnapshot {
  if (!accountManager || !viewManager) {
    return {
      accounts: [],
      activeAccountId: null,
      runtimeStates: {},
      settings: { theme: 'system', sidebarCollapsed: false }
    };
  }
  return {
    accounts: accountManager.getAccounts(),
    activeAccountId: accountManager.getActiveAccountId(),
    runtimeStates: viewManager.getRuntimeStates(),
    settings: accountManager.getSettings()
  };
}

function broadcastState(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }
  const snapshot = buildStateSnapshot();
  mainWindow.webContents.send(IPC_CHANNELS.STATE_UPDATED, snapshot);
}

function applyNativeTheme(theme: AppSettings['theme']): void {
  nativeTheme.themeSource = theme;
}

function setupApplicationMenu(): void {
  const isMac = process.platform === 'darwin';

  const switchByIndex = (index: number): void => {
    if (!accountManager || !viewManager) return;
    const accounts = accountManager.getAccounts();
    const target = accounts[index];
    if (target) {
      accountManager.switchAccount(target.id);
      viewManager.activateAccount(target);
      broadcastState();
    }
  };

  const template: Electron.MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: 'WhatsApp Hub',
            submenu: [
              { role: 'about' as const },
              { type: 'separator' as const },
              {
                label: 'Settings…',
                accelerator: 'CmdOrCtrl+,',
                click: (): void => {
                  mainWindow?.webContents.send(IPC_CHANNELS.SHORTCUT_TRIGGERED, 'open-settings');
                }
              },
              { type: 'separator' as const },
              { role: 'services' as const },
              { type: 'separator' as const },
              { role: 'hide' as const },
              { role: 'hideOthers' as const },
              { role: 'unhide' as const },
              { type: 'separator' as const },
              { role: 'quit' as const }
            ]
          }
        ]
      : []),
    {
      label: 'Accounts',
      submenu: [
        {
          label: 'New Account…',
          accelerator: 'CmdOrCtrl+N',
          click: (): void => {
            mainWindow?.webContents.send(IPC_CHANNELS.SHORTCUT_TRIGGERED, 'new-account');
          }
        },
        {
          label: 'Reload Active Account',
          accelerator: 'CmdOrCtrl+R',
          click: (): void => {
            const activeId = accountManager?.getActiveAccountId();
            if (activeId && viewManager) {
              viewManager.reloadAccount(activeId);
            }
          }
        },
        { type: 'separator' },
        ...Array.from({ length: 9 }, (_, i) => ({
          label: `Switch to Account ${i + 1}`,
          accelerator: `CmdOrCtrl+${i + 1}`,
          click: (): void => switchByIndex(i)
        }))
      ]
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' }
      ]
    },
    {
      label: 'View',
      submenu: [
        {
          label: 'Toggle Sidebar',
          accelerator: 'CmdOrCtrl+B',
          click: (): void => {
            if (!accountManager || !viewManager) return;
            const current = accountManager.getSettings();
            const updated = accountManager.updateSettings({
              sidebarCollapsed: !current.sidebarCollapsed
            });
            viewManager.setSidebarCollapsed(updated.sidebarCollapsed);
            broadcastState();
          }
        },
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        ...(isMac
          ? [{ type: 'separator' as const }, { role: 'front' as const }]
          : [{ role: 'close' as const }])
      ]
    }
  ];

  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
}

function registerIpcHandlers(): void {
  ipcMain.handle(IPC_CHANNELS.GET_STATE, () => {
    return buildStateSnapshot();
  });

  ipcMain.handle(IPC_CHANNELS.CREATE_ACCOUNT, (_event, input: CreateAccountInput) => {
    if (!accountManager || !viewManager) {
      throw new Error('Application not initialized');
    }
    if (!input || typeof input.name !== 'string') {
      throw new Error('Invalid account creation payload');
    }
    const created = accountManager.createAccount(input);
    viewManager.activateAccount(created);
    return buildStateSnapshot();
  });

  ipcMain.handle(IPC_CHANNELS.SWITCH_ACCOUNT, (_event, accountId: string) => {
    if (!accountManager || !viewManager) {
      throw new Error('Application not initialized');
    }
    if (typeof accountId !== 'string' || !accountId) {
      throw new Error('Invalid account ID');
    }
    const target = accountManager.switchAccount(accountId);
    viewManager.activateAccount(target);
    return buildStateSnapshot();
  });

  ipcMain.handle(IPC_CHANNELS.RENAME_ACCOUNT, (_event, input: UpdateAccountInput) => {
    if (!accountManager || !viewManager) {
      throw new Error('Application not initialized');
    }
    if (!input || typeof input.id !== 'string') {
      throw new Error('Invalid account update payload');
    }
    accountManager.renameAccount(input);
    broadcastState();
    return buildStateSnapshot();
  });

  ipcMain.handle(IPC_CHANNELS.REMOVE_ACCOUNT, async (_event, accountId: string) => {
    if (!accountManager || !viewManager) {
      throw new Error('Application not initialized');
    }
    if (typeof accountId !== 'string' || !accountId) {
      throw new Error('Invalid account ID');
    }
    const { removed, nextActiveAccountId } = accountManager.removeAccount(accountId);
    await viewManager.destroyAccountViewAndStorage(removed);
    const nextAccount = nextActiveAccountId
      ? (accountManager.getAccountById(nextActiveAccountId) ?? null)
      : null;
    viewManager.activateAccount(nextAccount);
    return buildStateSnapshot();
  });

  ipcMain.handle(IPC_CHANNELS.RELOAD_ACCOUNT, (_event, accountId: string) => {
    if (!viewManager || typeof accountId !== 'string') {
      throw new Error('Invalid reload request');
    }
    viewManager.reloadAccount(accountId);
    return buildStateSnapshot();
  });

  ipcMain.handle(IPC_CHANNELS.SET_OVERLAY_OPEN, (_event, open: boolean) => {
    if (!viewManager) return;
    viewManager.setOverlayOpen(Boolean(open));
  });

  ipcMain.handle(IPC_CHANNELS.UPDATE_SETTINGS, (_event, partial: Partial<AppSettings>) => {
    if (!accountManager || !viewManager) {
      throw new Error('Application not initialized');
    }
    const updated = accountManager.updateSettings(partial);
    applyNativeTheme(updated.theme);
    viewManager.setSidebarCollapsed(updated.sidebarCollapsed);
    broadcastState();
    return buildStateSnapshot();
  });
}

function createMainWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1240,
    height: 820,
    minWidth: 860,
    minHeight: 560,
    title: 'WhatsApp Hub',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 16, y: 16 },
    backgroundColor: '#111315',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      spellcheck: false
    }
  });

  viewManager = new ViewManager(
    mainWindow,
    () => {
      broadcastState();
    },
    diagnostics ?? undefined
  );

  if (accountManager) {
    const settings = accountManager.getSettings();
    applyNativeTheme(settings.theme);
    viewManager.setSidebarCollapsed(settings.sidebarCollapsed);

    const activeId = accountManager.getActiveAccountId();
    const activeAccount = activeId ? (accountManager.getAccountById(activeId) ?? null) : null;
    if (activeAccount) {
      viewManager.activateAccount(activeAccount);
    }
  }

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
    viewManager?.updateActiveViewBounds();
  });

  mainWindow.on('closed', () => {
    diagnostics?.logShutdown('window-closed');
    viewManager?.destroyAll();
    viewManager = null;
    mainWindow = null;
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
  }
}

app.whenReady().then(() => {
  const userDataPath = app.getPath('userData');
  const isDevDiagnosticsEnabled =
    !app.isPackaged || process.env.WHATSAPP_HUB_DEBUG === '1';

  diagnostics = new SessionDiagnostics({
    enabled: isDevDiagnosticsEnabled,
    userDataPath
  });

  const storageDir = path.join(userDataPath, 'registry');
  accountManager = new AccountManager(storageDir, true);

  diagnostics.logStartup(
    accountManager.getAccounts(),
    accountManager.getActiveAccountId()
  );

  registerIpcHandlers();
  setupApplicationMenu();
  createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on('before-quit', () => {
  diagnostics?.logShutdown('before-quit', {
    configuredPartitions: viewManager?.getConfiguredPartitions() ?? []
  });
  if (viewManager) {
    void viewManager.flushAllSessions('before-quit');
  }
});

app.on('will-quit', () => {
  diagnostics?.logShutdown('will-quit');
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
