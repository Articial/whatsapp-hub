import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  AccountProfile,
  ACCOUNT_COLORS,
  AppSettings,
  CreateAccountInput,
  UpdateAccountInput
} from '../shared/types';

export interface PersistedRegistryData {
  version: 1;
  accounts: AccountProfile[];
  activeAccountId: string | null;
  settings: AppSettings;
}

const DEFAULT_SETTINGS: AppSettings = {
  theme: 'system',
  sidebarCollapsed: false
};

export class AccountManager {
  private readonly storageFilePath: string;
  private data: PersistedRegistryData;

  constructor(storageDirPath: string, seedDefaultAccounts = true) {
    this.storageFilePath = path.join(storageDirPath, 'accounts-registry.json');
    this.data = this.loadFromDisk(seedDefaultAccounts);
  }

  public getStorageFilePath(): string {
    return this.storageFilePath;
  }

  private loadFromDisk(seedDefaultAccounts: boolean): PersistedRegistryData {
    if (fs.existsSync(this.storageFilePath)) {
      try {
        const raw = fs.readFileSync(this.storageFilePath, 'utf-8');
        const parsed = JSON.parse(raw) as Partial<PersistedRegistryData>;
        if (parsed && Array.isArray(parsed.accounts)) {
          const validAccounts = parsed.accounts.filter((acc): acc is AccountProfile => {
            return (
              typeof acc === 'object' &&
              acc !== null &&
              typeof acc.id === 'string' &&
              acc.id.length > 0 &&
              typeof acc.name === 'string' &&
              typeof acc.partition === 'string' &&
              acc.partition === `persist:whatsapp-${acc.id}`
            );
          });

          const settings: AppSettings = {
            theme:
              parsed.settings?.theme === 'light' ||
              parsed.settings?.theme === 'dark' ||
              parsed.settings?.theme === 'system'
                ? parsed.settings.theme
                : DEFAULT_SETTINGS.theme,
            sidebarCollapsed: Boolean(parsed.settings?.sidebarCollapsed)
          };

          const activeExists = validAccounts.some((a) => a.id === parsed.activeAccountId);
          return {
            version: 1,
            accounts: validAccounts.sort((a, b) => a.order - b.order),
            activeAccountId: activeExists
              ? (parsed.activeAccountId ?? null)
              : (validAccounts[0]?.id ?? null),
            settings
          };
        }
      } catch (error) {
        console.error(
          '[AccountManager] Failed to parse existing account registry; preserving backup copy before recovery:',
          error
        );
        try {
          const backupPath = `${this.storageFilePath}.corrupt-${Date.now()}.bak`;
          fs.copyFileSync(this.storageFilePath, backupPath);
        } catch {
          // Ignore backup copy errors
        }
      }
    }

    const initialData: PersistedRegistryData = {
      version: 1,
      accounts: [],
      activeAccountId: null,
      settings: { ...DEFAULT_SETTINGS }
    };

    if (seedDefaultAccounts) {
      const primary = this.buildAccountProfile('Personal', ACCOUNT_COLORS[0], 0);
      const secondary = this.buildAccountProfile('Work', ACCOUNT_COLORS[1], 1);
      initialData.accounts = [primary, secondary];
      initialData.activeAccountId = primary.id;
      this.saveToDisk(initialData);
    }

    return initialData;
  }

  private saveToDisk(data: PersistedRegistryData = this.data): void {
    const dir = path.dirname(this.storageFilePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const tempPath = `${this.storageFilePath}.tmp`;
    fs.writeFileSync(tempPath, JSON.stringify(data, null, 2), 'utf-8');
    fs.renameSync(tempPath, this.storageFilePath);
  }

  private buildAccountProfile(name: string, color: string, order: number): AccountProfile {
    const id = crypto.randomUUID();
    const sanitizedName = name.trim() || `Account ${order + 1}`;
    return {
      id,
      name: sanitizedName,
      color,
      partition: `persist:whatsapp-${id}`,
      createdAt: new Date().toISOString(),
      order
    };
  }

  public getAccounts(): AccountProfile[] {
    return [...this.data.accounts].sort((a, b) => a.order - b.order);
  }

  public getAccountById(id: string): AccountProfile | undefined {
    return this.data.accounts.find((acc) => acc.id === id);
  }

  public getActiveAccountId(): string | null {
    return this.data.activeAccountId;
  }

  public getSettings(): AppSettings {
    return { ...this.data.settings };
  }

  public updateSettings(partial: Partial<AppSettings>): AppSettings {
    if (partial.theme && ['system', 'light', 'dark'].includes(partial.theme)) {
      this.data.settings.theme = partial.theme;
    }
    if (typeof partial.sidebarCollapsed === 'boolean') {
      this.data.settings.sidebarCollapsed = partial.sidebarCollapsed;
    }
    this.saveToDisk();
    return this.getSettings();
  }

  public createAccount(input: CreateAccountInput): AccountProfile {
    const trimmedName = input.name.trim();
    if (!trimmedName) {
      throw new Error('Account name cannot be empty.');
    }
    if (trimmedName.length > 48) {
      throw new Error('Account name must be 48 characters or fewer.');
    }

    const nextOrder =
      this.data.accounts.length > 0
        ? Math.max(...this.data.accounts.map((a) => a.order)) + 1
        : 0;

    const assignedColor =
      input.color && /^#[0-9A-Fa-f]{6}$/.test(input.color)
        ? input.color
        : ACCOUNT_COLORS[this.data.accounts.length % ACCOUNT_COLORS.length];

    const profile = this.buildAccountProfile(trimmedName, assignedColor, nextOrder);
    this.data.accounts.push(profile);
    this.data.activeAccountId = profile.id;
    this.saveToDisk();
    return profile;
  }

  public switchAccount(accountId: string): AccountProfile {
    const target = this.getAccountById(accountId);
    if (!target) {
      throw new Error(`Account not found: ${accountId}`);
    }
    this.data.activeAccountId = target.id;
    this.saveToDisk();
    return target;
  }

  public renameAccount(input: UpdateAccountInput): AccountProfile {
    const target = this.getAccountById(input.id);
    if (!target) {
      throw new Error(`Account not found: ${input.id}`);
    }

    if (input.name !== undefined) {
      const trimmed = input.name.trim();
      if (!trimmed) {
        throw new Error('Account name cannot be empty.');
      }
      if (trimmed.length > 48) {
        throw new Error('Account name must be 48 characters or fewer.');
      }
      target.name = trimmed;
    }

    if (input.color !== undefined && /^#[0-9A-Fa-f]{6}$/.test(input.color)) {
      target.color = input.color;
    }

    this.saveToDisk();
    return { ...target };
  }

  public removeAccount(accountId: string): {
    removed: AccountProfile;
    nextActiveAccountId: string | null;
  } {
    const index = this.data.accounts.findIndex((a) => a.id === accountId);
    if (index === -1) {
      throw new Error(`Account not found: ${accountId}`);
    }

    const [removed] = this.data.accounts.splice(index, 1);

    if (this.data.activeAccountId === accountId) {
      const fallback = this.data.accounts[index] ?? this.data.accounts[index - 1] ?? null;
      this.data.activeAccountId = fallback ? fallback.id : null;
    }

    this.saveToDisk();
    return {
      removed,
      nextActiveAccountId: this.data.activeAccountId
    };
  }
}
