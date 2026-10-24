import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AccountManager } from '../src/main/account-manager';

describe('AccountManager', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatsapp-hub-test-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('seeds two independent default accounts with isolated persistent partitions on first launch', () => {
    const manager = new AccountManager(tempDir, true);
    const accounts = manager.getAccounts();

    expect(accounts).toHaveLength(2);
    expect(accounts[0].name).toBe('Personal');
    expect(accounts[1].name).toBe('Work');
    expect(accounts[0].id).not.toBe(accounts[1].id);
    expect(accounts[0].partition).toBe(`persist:whatsapp-${accounts[0].id}`);
    expect(accounts[1].partition).toBe(`persist:whatsapp-${accounts[1].id}`);
    expect(manager.getActiveAccountId()).toBe(accounts[0].id);
  });

  it('persists created, renamed, switched, and removed accounts across restarts', () => {
    const manager1 = new AccountManager(tempDir, false);
    expect(manager1.getAccounts()).toHaveLength(0);

    const accA = manager1.createAccount({ name: 'Account Alpha', color: '#25D366' });
    const accB = manager1.createAccount({ name: 'Account Beta', color: '#007AFF' });

    expect(manager1.getActiveAccountId()).toBe(accB.id);

    manager1.switchAccount(accA.id);
    expect(manager1.getActiveAccountId()).toBe(accA.id);

    manager1.renameAccount({ id: accA.id, name: 'Alpha Renamed', color: '#FF9500' });

    // Simulate application restart by instantiating a new AccountManager reading the same directory
    const manager2 = new AccountManager(tempDir, true);
    const restored = manager2.getAccounts();

    expect(restored).toHaveLength(2);
    expect(restored[0].id).toBe(accA.id);
    expect(restored[0].name).toBe('Alpha Renamed');
    expect(restored[0].color).toBe('#FF9500');
    expect(restored[0].partition).toBe(`persist:whatsapp-${accA.id}`);
    expect(manager2.getActiveAccountId()).toBe(accA.id);

    // Remove active account and verify fallback to remaining account
    const removal = manager2.removeAccount(accA.id);
    expect(removal.removed.id).toBe(accA.id);
    expect(removal.nextActiveAccountId).toBe(accB.id);
    expect(manager2.getAccounts()).toHaveLength(1);
  });

  it('rejects empty or overly long account names', () => {
    const manager = new AccountManager(tempDir, false);
    expect(() => manager.createAccount({ name: '   ' })).toThrow('Account name cannot be empty.');
    expect(() => manager.createAccount({ name: 'x'.repeat(50) })).toThrow(
      'Account name must be 48 characters or fewer.'
    );
  });

  it('persists appearance and sidebar settings across restarts', () => {
    const manager1 = new AccountManager(tempDir, false);
    manager1.updateSettings({ theme: 'dark', sidebarCollapsed: true });

    const manager2 = new AccountManager(tempDir, false);
    expect(manager2.getSettings()).toEqual({
      theme: 'dark',
      sidebarCollapsed: true
    });
  });
});
