import { BaseWindow, session, WebContentsView } from 'electron';
import {
  AccountProfile,
  AccountRuntimeState,
  SIDEBAR_WIDTH_COLLAPSED,
  SIDEBAR_WIDTH_EXPANDED,
  WHATSAPP_WEB_URL
} from '../shared/types';
import { SessionDiagnostics, sanitizeNavigationUrl } from './diagnostics';
import {
  buildStandardChromeUserAgent,
  hardenAccountSession,
  hardenAccountWebContents
} from './security';

interface ManagedAccountView {
  account: AccountProfile;
  accountId: string;
  partition: string;
  view: WebContentsView;
  hasLoadedInitialUrl: boolean;
  cleanupListeners: () => void;
}

const STORAGE_FLUSH_TIMEOUT_MS = 1500;

export class ViewManager {
  private readonly mainWindow: BaseWindow;
  private readonly views = new Map<string, ManagedAccountView>();
  private readonly runtimeStates = new Map<string, AccountRuntimeState>();
  private readonly configuredPartitions = new Set<string>();
  private activeAccountId: string | null = null;
  private sidebarWidth: number = SIDEBAR_WIDTH_EXPANDED;
  private overlayOpen = false;
  private readonly onStateChange: () => void;
  private readonly diagnostics?: SessionDiagnostics;

  constructor(
    mainWindow: BaseWindow,
    onStateChange: () => void,
    diagnostics?: SessionDiagnostics
  ) {
    this.mainWindow = mainWindow;
    this.onStateChange = onStateChange;
    this.diagnostics = diagnostics;

    this.mainWindow.on('resize', () => {
      this.updateActiveViewBounds();
    });
  }

  public setSidebarCollapsed(collapsed: boolean): void {
    this.sidebarWidth = collapsed ? SIDEBAR_WIDTH_COLLAPSED : SIDEBAR_WIDTH_EXPANDED;
    this.updateActiveViewBounds();
  }

  public setOverlayOpen(open: boolean): void {
    if (this.overlayOpen === open) {
      return;
    }
    this.overlayOpen = open;
    this.syncAttachedView();
  }

  public getRuntimeStates(): Record<string, AccountRuntimeState> {
    const record: Record<string, AccountRuntimeState> = {};
    for (const [id, state] of this.runtimeStates.entries()) {
      record[id] = { ...state };
    }
    return record;
  }

  public getActiveAccountId(): string | null {
    return this.activeAccountId;
  }

  public getConfiguredPartitions(): string[] {
    return Array.from(this.configuredPartitions);
  }

  public ensureAccountView(
    account: AccountProfile,
    options: { deferInitialLoad?: boolean } = {}
  ): ManagedAccountView {
    const existing = this.views.get(account.id);
    if (existing) {
      existing.account = account;
      return existing;
    }

    if (!account.partition.startsWith('persist:whatsapp-')) {
      throw new Error(
        `Refusing to initialize non-persistent partition "${account.partition}" for account ${account.id}`
      );
    }

    const accountSession = session.fromPartition(account.partition, { cache: true });
    const isPersistent =
      typeof accountSession.isPersistent === 'function' ? accountSession.isPersistent() : true;
    const sessionStoragePath =
      typeof accountSession.getStoragePath === 'function'
        ? accountSession.getStoragePath()
        : null;

    if (!this.configuredPartitions.has(account.partition)) {
      hardenAccountSession(accountSession);
      this.configuredPartitions.add(account.partition);
      this.diagnostics?.logSessionInitialized(account, isPersistent, sessionStoragePath);
    }

    const view = new WebContentsView({
      webPreferences: {
        partition: account.partition,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        spellcheck: true,
        backgroundThrottling: false
      }
    });

    const wc = view.webContents;
    wc.setUserAgent(buildStandardChromeUserAgent());
    hardenAccountWebContents(wc);

    this.runtimeStates.set(account.id, {
      accountId: account.id,
      status: 'loading',
      url: WHATSAPP_WEB_URL,
      title: account.name
    });

    const onDidStartLoading = (): void => {
      const current = this.runtimeStates.get(account.id);
      if (current && current.status !== 'ready') {
        this.updateRuntimeState(account.id, {
          status: 'loading',
          errorCode: undefined,
          errorDescription: undefined
        });
      }
    };

    const onDidNavigate = (_event: Electron.Event, url: string): void => {
      this.diagnostics?.logEvent('navigation:committed', {
        label: account.name,
        accountId: account.id,
        partition: account.partition,
        url: sanitizeNavigationUrl(url)
      });
    };

    const onDidFinishLoad = (): void => {
      const current = this.runtimeStates.get(account.id);
      if (current?.status !== 'error') {
        this.updateRuntimeState(account.id, {
          status: 'ready',
          url: wc.getURL() || WHATSAPP_WEB_URL,
          title: wc.getTitle() || account.name
        });
      }
    };

    const onDidFailLoad = (
      _event: Electron.Event,
      errorCode: number,
      errorDescription: string,
      validatedURL: string,
      isMainFrame: boolean
    ): void => {
      this.diagnostics?.logNavigationFailure(
        account,
        errorCode,
        errorDescription,
        validatedURL,
        isMainFrame
      );
      // Ignore benign aborted loads (-3) or subframe failures
      if (!isMainFrame || errorCode === -3) {
        return;
      }
      this.updateRuntimeState(account.id, {
        status: 'error',
        url: validatedURL || WHATSAPP_WEB_URL,
        errorCode,
        errorDescription
      });
    };

    const onPageTitleUpdated = (_event: Electron.Event, title: string): void => {
      this.updateRuntimeState(account.id, { title });
    };

    wc.on('did-start-loading', onDidStartLoading);
    wc.on('did-navigate', onDidNavigate);
    wc.on('did-finish-load', onDidFinishLoad);
    wc.on('did-fail-load', onDidFailLoad);
    wc.on('page-title-updated', onPageTitleUpdated);

    const cleanupListeners = (): void => {
      wc.removeListener('did-start-loading', onDidStartLoading);
      wc.removeListener('did-navigate', onDidNavigate);
      wc.removeListener('did-finish-load', onDidFinishLoad);
      wc.removeListener('did-fail-load', onDidFailLoad);
      wc.removeListener('page-title-updated', onPageTitleUpdated);
    };

    const managed: ManagedAccountView = {
      account,
      accountId: account.id,
      partition: account.partition,
      view,
      hasLoadedInitialUrl: false,
      cleanupListeners
    };

    this.views.set(account.id, managed);
    this.diagnostics?.logViewLifecycle('view-created', account);

    if (!options.deferInitialLoad) {
      this.loadCanonicalWhatsAppUrl(managed);
    }

    return managed;
  }

  private loadCanonicalWhatsAppUrl(managed: ManagedAccountView): void {
    managed.hasLoadedInitialUrl = true;
    void managed.view.webContents.loadURL(WHATSAPP_WEB_URL, {
      userAgent: buildStandardChromeUserAgent()
    });
  }

  public activateAccount(account: AccountProfile | null): void {
    const previousAccountId = this.activeAccountId;
    const nextId = account ? account.id : null;

    if (previousAccountId && previousAccountId !== nextId) {
      const previousManaged = this.views.get(previousAccountId);
      if (previousManaged) {
        void this.flushPartitionStorage(previousManaged.partition, 'account-switch');
      }
    }

    this.diagnostics?.logAccountSwitch(previousAccountId, account);

    let targetManaged: ManagedAccountView | null = null;
    if (account) {
      targetManaged = this.ensureAccountView(account, { deferInitialLoad: true });
    }

    this.activeAccountId = nextId;
    // Attach view to the window's contentView and apply non-zero bounds BEFORE initial navigation
    // so Chromium commits the top-level origin in an attached, visible frame tree.
    this.syncAttachedView();

    if (targetManaged && !targetManaged.hasLoadedInitialUrl) {
      this.loadCanonicalWhatsAppUrl(targetManaged);
    }

    this.onStateChange();
  }

  public reloadAccount(accountId: string): void {
    const managed = this.views.get(accountId);
    if (!managed) {
      return;
    }
    this.updateRuntimeState(accountId, {
      status: 'loading',
      errorCode: undefined,
      errorDescription: undefined
    });
    this.diagnostics?.logViewLifecycle('view-reloaded', managed.account, {
      strategy: 'canonical-loadURL'
    });
    // Always navigate explicitly to the canonical top-level https://web.whatsapp.com/ origin
    // rather than calling raw webContents.reload(), preventing Chromium from re-committing a
    // transient or opaque-nonce NavigationEntry.
    this.loadCanonicalWhatsAppUrl(managed);
  }

  public async flushPartitionStorage(
    partition: string,
    trigger: 'account-switch' | 'before-quit' | 'window-closed' | 'manual' = 'manual'
  ): Promise<void> {
    const startTime = Date.now();
    try {
      const accountSession = session.fromPartition(partition, { cache: true });
      if (typeof accountSession.flushStorageData === 'function') {
        accountSession.flushStorageData();
      }
      if (accountSession.cookies && typeof accountSession.cookies.flushStore === 'function') {
        await Promise.race([
          accountSession.cookies.flushStore(),
          new Promise<void>((resolve) => setTimeout(resolve, STORAGE_FLUSH_TIMEOUT_MS))
        ]);
      }
      this.diagnostics?.logStorageFlush(partition, trigger, Date.now() - startTime, 'ok');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.diagnostics?.logStorageFlush(
        partition,
        trigger,
        Date.now() - startTime,
        'error',
        message
      );
    }
  }

  public async flushAllSessions(
    trigger: 'before-quit' | 'window-closed' | 'manual' = 'manual'
  ): Promise<void> {
    const partitions = new Set<string>(this.configuredPartitions);
    for (const managed of this.views.values()) {
      partitions.add(managed.partition);
    }
    await Promise.allSettled(
      Array.from(partitions).map((partition) => this.flushPartitionStorage(partition, trigger))
    );
  }

  /**
   * Explicitly destroys an account's WebContentsView AND clears its persistent partition storage.
   * MUST ONLY be called when the user explicitly confirms removing an account.
   */
  public async destroyAccountViewAndStorage(account: AccountProfile): Promise<void> {
    const managed = this.views.get(account.id);
    if (managed) {
      if (
        !this.mainWindow.isDestroyed() &&
        this.mainWindow.contentView.children.includes(managed.view)
      ) {
        this.mainWindow.contentView.removeChildView(managed.view);
        this.diagnostics?.logViewLifecycle('view-detached', account, { reason: 'account-removed' });
      }
      managed.cleanupListeners();
      // Safely close underlying webContents to release memory and background workers
      if (!managed.view.webContents.isDestroyed()) {
        managed.view.webContents.close();
        this.diagnostics?.logViewLifecycle('view-closed', account, { reason: 'account-removed' });
      }
      this.views.delete(account.id);
    }

    this.runtimeStates.delete(account.id);
    this.configuredPartitions.delete(account.partition);

    try {
      const accountSession = session.fromPartition(account.partition);
      await accountSession.clearStorageData();
      await accountSession.clearCache();
      await accountSession.clearAuthCache();
      this.diagnostics?.logEvent('session:storage-cleared-on-remove', {
        label: account.name,
        accountId: account.id,
        partition: account.partition
      });
    } catch (error) {
      console.error(`[ViewManager] Failed to clear storage for partition ${account.partition}:`, error);
    }
  }

  /**
   * Safely detaches and closes all active WebContentsViews on window close or app shutdown
   * WITHOUT clearing or resetting any persistent partition storage.
   */
  public destroyAll(): void {
    for (const managed of this.views.values()) {
      try {
        const accountSession = session.fromPartition(managed.partition, { cache: true });
        if (typeof accountSession.flushStorageData === 'function') {
          accountSession.flushStorageData();
        }
      } catch {
        // Ignore session lookup errors during shutdown
      }

      if (
        !this.mainWindow.isDestroyed() &&
        this.mainWindow.contentView.children.includes(managed.view)
      ) {
        this.mainWindow.contentView.removeChildView(managed.view);
        this.diagnostics?.logViewLifecycle('view-detached', managed.account, {
          reason: 'window-closed'
        });
      }
      managed.cleanupListeners();
      if (!managed.view.webContents.isDestroyed()) {
        managed.view.webContents.close();
        this.diagnostics?.logViewLifecycle('view-closed', managed.account, {
          reason: 'window-closed'
        });
      }
    }
    this.views.clear();
  }

  private syncAttachedView(): void {
    if (this.mainWindow.isDestroyed()) {
      return;
    }

    // Detach any currently attached account WebContentsViews that should no longer be visible
    for (const managed of this.views.values()) {
      const shouldRemainAttached =
        !this.overlayOpen &&
        this.activeAccountId === managed.accountId &&
        this.runtimeStates.get(managed.accountId)?.status !== 'error';

      if (
        !shouldRemainAttached &&
        this.mainWindow.contentView.children.includes(managed.view)
      ) {
        this.mainWindow.contentView.removeChildView(managed.view);
        this.diagnostics?.logViewLifecycle('view-detached', managed.account);
      }
    }

    if (!this.activeAccountId || this.overlayOpen) {
      return;
    }

    const activeManaged = this.views.get(this.activeAccountId);
    if (!activeManaged) {
      return;
    }

    const runtime = this.runtimeStates.get(this.activeAccountId);
    // Keep the WebContentsView detached when in error state so the React error recovery view in the main window is visible
    if (runtime?.status === 'error') {
      return;
    }

    if (!this.mainWindow.contentView.children.includes(activeManaged.view)) {
      this.mainWindow.contentView.addChildView(activeManaged.view);
      this.diagnostics?.logViewLifecycle('view-attached', activeManaged.account);
    }
    this.updateActiveViewBounds();
  }

  public updateActiveViewBounds(): void {
    if (this.mainWindow.isDestroyed() || !this.activeAccountId || this.overlayOpen) {
      return;
    }

    const activeManaged = this.views.get(this.activeAccountId);
    if (!activeManaged) {
      return;
    }

    const contentBounds = this.mainWindow.getContentBounds();
    const x = this.sidebarWidth;
    const width = Math.max(0, contentBounds.width - x);
    const height = Math.max(0, contentBounds.height);

    activeManaged.view.setBounds({
      x,
      y: 0,
      width,
      height
    });
  }

  private updateRuntimeState(accountId: string, patch: Partial<AccountRuntimeState>): void {
    const existing = this.runtimeStates.get(accountId);
    if (!existing) {
      return;
    }
    const updated: AccountRuntimeState = {
      ...existing,
      ...patch
    };
    this.runtimeStates.set(accountId, updated);
    if (accountId === this.activeAccountId && patch.status !== undefined) {
      this.syncAttachedView();
    }
    this.onStateChange();
  }
}
