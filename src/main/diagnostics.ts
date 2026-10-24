import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AccountProfile } from '../shared/types';

export interface PartitionStorageSummary {
  partitionDirName: string;
  sanitizedPartitionPath: string;
  exists: boolean;
  hasCookiesFile: boolean;
  hasLocalStorageDir: boolean;
  hasDefaultIndexedDbDir: boolean;
  hasServiceWorkerDir: boolean;
  webStorageBucketCount: number;
}

/**
 * Replaces the user's home directory prefix with `~` so diagnostic logs never leak system usernames
 * while keeping paths unambiguous for local debugging.
 */
export function sanitizeLocalPath(targetPath: string): string {
  if (!targetPath) {
    return '';
  }
  const home = os.homedir();
  if (home && targetPath.startsWith(home)) {
    return `~${targetPath.slice(home.length)}`;
  }
  return targetPath;
}

/**
 * Strips query parameters and hashes from URLs so diagnostic logs never record tokens or pairing payloads.
 */
export function sanitizeNavigationUrl(rawUrl: string): string {
  if (!rawUrl) {
    return '';
  }
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return '<invalid-url>';
  }
}

/**
 * Inspects only directory/file existence metadata for an account partition without opening or reading
 * any database, cookie, LocalStorage, or IndexedDB contents.
 */
export function inspectPartitionStorageMetadata(
  userDataPath: string,
  partition: string
): PartitionStorageSummary {
  const partitionDirName = partition.replace(/^persist:/, '');
  const fullPartitionPath = path.join(userDataPath, 'Partitions', partitionDirName);
  const sanitizedPartitionPath = sanitizeLocalPath(fullPartitionPath);

  if (!fs.existsSync(fullPartitionPath)) {
    return {
      partitionDirName,
      sanitizedPartitionPath,
      exists: false,
      hasCookiesFile: false,
      hasLocalStorageDir: false,
      hasDefaultIndexedDbDir: false,
      hasServiceWorkerDir: false,
      webStorageBucketCount: 0
    };
  }

  let webStorageBucketCount = 0;
  const webStoragePath = path.join(fullPartitionPath, 'WebStorage');
  try {
    if (fs.existsSync(webStoragePath)) {
      const entries = fs.readdirSync(webStoragePath, { withFileTypes: true });
      webStorageBucketCount = entries.filter(
        (entry) => entry.isDirectory() && /^\d+$/.test(entry.name)
      ).length;
    }
  } catch {
    webStorageBucketCount = 0;
  }

  return {
    partitionDirName,
    sanitizedPartitionPath,
    exists: true,
    hasCookiesFile: fs.existsSync(path.join(fullPartitionPath, 'Cookies')),
    hasLocalStorageDir: fs.existsSync(path.join(fullPartitionPath, 'Local Storage', 'leveldb')),
    hasDefaultIndexedDbDir: fs.existsSync(
      path.join(fullPartitionPath, 'IndexedDB', 'https_web.whatsapp.com_0.indexeddb.leveldb')
    ),
    hasServiceWorkerDir: fs.existsSync(path.join(fullPartitionPath, 'Service Worker')),
    webStorageBucketCount
  };
}

export class SessionDiagnostics {
  private readonly enabled: boolean;
  private readonly userDataPath: string;

  constructor(options: { enabled: boolean; userDataPath: string }) {
    this.enabled = options.enabled;
    this.userDataPath = options.userDataPath;
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public logEvent(event: string, metadata: Record<string, unknown> = {}): void {
    if (!this.enabled) {
      return;
    }
    const payload = {
      timestamp: new Date().toISOString(),
      event,
      ...metadata
    };
    console.info(`[WhatsAppHub:Diagnostics] ${JSON.stringify(payload)}`);
  }

  public logStartup(accounts: AccountProfile[], activeAccountId: string | null): void {
    if (!this.enabled) {
      return;
    }
    this.logEvent('app:startup', {
      userDataPath: sanitizeLocalPath(this.userDataPath),
      activeAccountId,
      accountCount: accounts.length,
      accounts: accounts.map((acc) => ({
        label: acc.name,
        id: acc.id,
        partition: acc.partition,
        storage: inspectPartitionStorageMetadata(this.userDataPath, acc.partition)
      }))
    });
  }

  public logSessionInitialized(
    account: AccountProfile,
    isPersistent: boolean,
    storagePath: string | null
  ): void {
    if (!this.enabled) {
      return;
    }
    this.logEvent('session:initialized', {
      label: account.name,
      accountId: account.id,
      partition: account.partition,
      isPersistent,
      sessionStoragePath: storagePath ? sanitizeLocalPath(storagePath) : null,
      storage: inspectPartitionStorageMetadata(this.userDataPath, account.partition)
    });
  }

  public logViewLifecycle(
    action: 'view-created' | 'view-attached' | 'view-detached' | 'view-reloaded' | 'view-closed',
    account: { id: string; name?: string; partition: string },
    extra: Record<string, unknown> = {}
  ): void {
    if (!this.enabled) {
      return;
    }
    this.logEvent(`view:${action}`, {
      label: account.name ?? account.id,
      accountId: account.id,
      partition: account.partition,
      ...extra
    });
  }

  public logAccountSwitch(
    fromAccountId: string | null,
    toAccount: AccountProfile | null
  ): void {
    if (!this.enabled) {
      return;
    }
    this.logEvent('account:switch', {
      fromAccountId,
      toAccountId: toAccount?.id ?? null,
      toLabel: toAccount?.name ?? null,
      toPartition: toAccount?.partition ?? null
    });
  }

  public logStorageFlush(
    partition: string,
    trigger: 'account-switch' | 'before-quit' | 'window-closed' | 'manual',
    durationMs: number,
    status: 'ok' | 'error',
    errorMessage?: string
  ): void {
    if (!this.enabled) {
      return;
    }
    this.logEvent('session:storage-flush', {
      partition,
      trigger,
      durationMs,
      status,
      ...(errorMessage ? { errorMessage } : {}),
      storage: inspectPartitionStorageMetadata(this.userDataPath, partition)
    });
  }

  public logNavigationFailure(
    account: AccountProfile,
    errorCode: number,
    errorDescription: string,
    validatedURL: string,
    isMainFrame: boolean
  ): void {
    if (!this.enabled) {
      return;
    }
    this.logEvent('navigation:failed', {
      label: account.name,
      accountId: account.id,
      partition: account.partition,
      errorCode,
      errorDescription,
      url: sanitizeNavigationUrl(validatedURL),
      isMainFrame
    });
  }

  public logShutdown(stage: 'before-quit' | 'will-quit' | 'window-closed', details: Record<string, unknown> = {}): void {
    if (!this.enabled) {
      return;
    }
    this.logEvent(`app:shutdown:${stage}`, details);
  }
}
