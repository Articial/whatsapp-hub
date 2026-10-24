import React, { useEffect, useState } from 'react';
import {
  ACCOUNT_COLORS,
  AccountProfile,
  AppSettings,
  AppStateSnapshot,
  SIDEBAR_WIDTH_COLLAPSED,
  SIDEBAR_WIDTH_EXPANDED
} from '../shared/types';

type ModalMode =
  | { type: 'none' }
  | { type: 'create' }
  | { type: 'edit'; account: AccountProfile }
  | { type: 'delete'; account: AccountProfile }
  | { type: 'settings' };

export function App(): React.ReactElement {
  const [state, setState] = useState<AppStateSnapshot>({
    accounts: [],
    activeAccountId: null,
    runtimeStates: {},
    settings: { theme: 'system', sidebarCollapsed: false }
  });
  const [modal, setModal] = useState<ModalMode>({ type: 'none' });
  const [nameInput, setNameInput] = useState('');
  const [colorInput, setColorInput] = useState<string>(ACCOUNT_COLORS[0]);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    void window.whatsappHub.getState().then(setState);

    const unsubState = window.whatsappHub.onStateUpdated((nextState) => {
      setState(nextState);
    });

    const unsubShortcuts = window.whatsappHub.onShortcutTriggered((action) => {
      if (action === 'new-account') {
        openCreateModal();
      } else if (action === 'open-settings') {
        setModal({ type: 'settings' });
      }
    });

    return () => {
      unsubState();
      unsubShortcuts();
    };
  }, []);

  useEffect(() => {
    const isOverlay = modal.type !== 'none';
    void window.whatsappHub.setOverlayOpen(isOverlay);
  }, [modal.type]);

  useEffect(() => {
    const root = document.documentElement;
    if (state.settings.theme === 'system') {
      root.removeAttribute('data-theme');
    } else {
      root.setAttribute('data-theme', state.settings.theme);
    }
  }, [state.settings.theme]);

  const openCreateModal = (): void => {
    const nextDefaultIndex = state.accounts.length % ACCOUNT_COLORS.length;
    setNameInput('');
    setColorInput(ACCOUNT_COLORS[nextDefaultIndex]);
    setFormError(null);
    setModal({ type: 'create' });
  };

  const openEditModal = (account: AccountProfile, e: React.MouseEvent): void => {
    e.stopPropagation();
    setNameInput(account.name);
    setColorInput(account.color);
    setFormError(null);
    setModal({ type: 'edit', account });
  };

  const handleCreateSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    try {
      const updated = await window.whatsappHub.createAccount({
        name: nameInput,
        color: colorInput
      });
      setState(updated);
      setModal({ type: 'none' });
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to create account');
    }
  };

  const handleEditSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (modal.type !== 'edit') return;
    try {
      const updated = await window.whatsappHub.renameAccount({
        id: modal.account.id,
        name: nameInput,
        color: colorInput
      });
      setState(updated);
      setModal({ type: 'none' });
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to update account');
    }
  };

  const handleDeleteConfirm = async (): Promise<void> => {
    if (modal.type !== 'delete') return;
    const updated = await window.whatsappHub.removeAccount(modal.account.id);
    setState(updated);
    setModal({ type: 'none' });
  };

  const handleToggleSidebar = async (): Promise<void> => {
    const updated = await window.whatsappHub.updateSettings({
      sidebarCollapsed: !state.settings.sidebarCollapsed
    });
    setState(updated);
  };

  const handleThemeChange = async (theme: AppSettings['theme']): Promise<void> => {
    const updated = await window.whatsappHub.updateSettings({ theme });
    setState(updated);
  };

  const activeAccount = state.accounts.find((a) => a.id === state.activeAccountId) ?? null;
  const activeRuntime = activeAccount ? state.runtimeStates[activeAccount.id] : undefined;
  const collapsed = state.settings.sidebarCollapsed;

  return (
    <div className="app-layout">
      <aside
        className="sidebar"
        style={{ width: collapsed ? SIDEBAR_WIDTH_COLLAPSED : SIDEBAR_WIDTH_EXPANDED }}
      >
        <div
          className="sidebar-titlebar"
          style={{ paddingLeft: collapsed ? 12 : 78, justifyContent: 'space-between' }}
        >
          {!collapsed && <span className="app-identity">WhatsApp Hub</span>}
          <button
            type="button"
            className="icon-btn"
            onClick={handleToggleSidebar}
            title="Toggle Sidebar (⌘B)"
          >
            ⇤
          </button>
        </div>

        <div className="accounts-list" role="navigation" aria-label="WhatsApp Accounts">
          {state.accounts.map((acc, idx) => {
            const isActive = acc.id === state.activeAccountId;
            const runtime = state.runtimeStates[acc.id];
            const statusClass = runtime?.status ?? 'idle';
            const initials = acc.name.slice(0, 2).toUpperCase();

            return (
              <div
                key={acc.id}
                role="button"
                tabIndex={0}
                className={`account-item ${isActive ? 'active' : ''}`}
                onClick={() => void window.whatsappHub.switchAccount(acc.id).then(setState)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    void window.whatsappHub.switchAccount(acc.id).then(setState);
                  }
                }}
                title={`${acc.name} (${acc.partition})`}
              >
                {isActive && <span className="active-pill" />}
                <div className="account-avatar" style={{ backgroundColor: acc.color }}>
                  {initials}
                  {statusClass !== 'idle' && <span className={`status-dot ${statusClass}`} />}
                </div>
                {!collapsed && (
                  <>
                    <div className="account-meta">
                      <span className="account-name">{acc.name}</span>
                      <span className="account-sub">
                        {runtime?.status === 'error'
                          ? 'Connection error'
                          : runtime?.status === 'loading'
                            ? 'Loading session…'
                            : 'Isolated session'}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={(e) => openEditModal(acc, e)}
                      title="Account Options"
                    >
                      ⋯
                    </button>
                    {idx < 9 && <span className="shortcut-hint">⌘{idx + 1}</span>}
                  </>
                )}
              </div>
            );
          })}
        </div>

        <div className="sidebar-footer">
          <button type="button" className="footer-btn" onClick={openCreateModal} title="Add Account (⌘N)">
            <span>＋</span>
            {!collapsed && <span>Add Account</span>}
          </button>
          {activeAccount && (
            <button
              type="button"
              className="footer-btn"
              onClick={() => void window.whatsappHub.reloadAccount(activeAccount.id).then(setState)}
              title="Reload Active Account (⌘R)"
            >
              <span>↻</span>
              {!collapsed && <span>Reload View</span>}
            </button>
          )}
          <button
            type="button"
            className="footer-btn"
            onClick={() => setModal({ type: 'settings' })}
            title="Settings (⌘,)"
          >
            <span>⚙</span>
            {!collapsed && <span>Settings</span>}
          </button>
        </div>
      </aside>

      <main className="workspace-area">
        {!activeAccount && (
          <div className="state-panel">
            <h2 className="state-title">No Active WhatsApp Account</h2>
            <p className="state-desc">
              Create an isolated account profile to launch an independent WhatsApp Web session with its
              own persistent storage partition.
            </p>
            <div className="btn-row">
              <button type="button" className="btn btn-primary" onClick={openCreateModal}>
                Create Account
              </button>
            </div>
          </div>
        )}

        {activeAccount && activeRuntime?.status === 'error' && (
          <div className="state-panel">
            <h2 className="state-title">Unable to Load WhatsApp Web</h2>
            <p className="state-desc">
              Account <strong>{activeAccount.name}</strong> encountered a network or navigation error (
              {activeRuntime.errorDescription || `Code ${activeRuntime.errorCode ?? 'unknown'}`}).
            </p>
            <div className="btn-row">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void window.whatsappHub.reloadAccount(activeAccount.id).then(setState)}
              >
                Retry Connection
              </button>
            </div>
          </div>
        )}

        {activeAccount && activeRuntime?.status !== 'error' && (
          <div className="state-panel">
            <h2 className="state-title">{activeAccount.name}</h2>
            <p className="state-desc">
              Partition: <code>{activeAccount.partition}</code>
              <br />
              {activeRuntime?.status === 'loading'
                ? 'Initializing isolated Chromium WebContentsView…'
                : 'Session active in attached WebContentsView.'}
            </p>
          </div>
        )}
      </main>

      {(modal.type === 'create' || modal.type === 'edit') && (
        <div className="modal-backdrop" onClick={() => setModal({ type: 'none' })}>
          <div className="modal-dialog" onClick={(e) => e.stopPropagation()}>
            <h3 className="modal-header">
              {modal.type === 'create' ? 'New WhatsApp Account' : 'Account Settings'}
            </h3>
            <form onSubmit={modal.type === 'create' ? handleCreateSubmit : handleEditSubmit}>
              <div className="form-field">
                <label className="form-label">Account Label</label>
                <input
                  type="text"
                  className="form-input"
                  value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                  placeholder="e.g. Personal, Work, Support"
                  autoFocus
                  maxLength={48}
                />
              </div>
              <div className="form-field">
                <label className="form-label">Badge Color</label>
                <div className="color-swatches">
                  {ACCOUNT_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      className={`color-swatch ${colorInput === c ? 'selected' : ''}`}
                      style={{ backgroundColor: c }}
                      onClick={() => setColorInput(c)}
                    />
                  ))}
                </div>
              </div>
              {formError && (
                <p style={{ color: 'var(--danger)', fontSize: 12, marginBottom: 12 }}>{formError}</p>
              )}
              <div className="btn-row" style={{ justifyContent: 'space-between', marginTop: 18 }}>
                {modal.type === 'edit' ? (
                  <button
                    type="button"
                    className="btn btn-danger"
                    onClick={() => setModal({ type: 'delete', account: modal.account })}
                  >
                    Remove…
                  </button>
                ) : (
                  <span />
                )}
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => setModal({ type: 'none' })}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-primary">
                    {modal.type === 'create' ? 'Create' : 'Save'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {modal.type === 'delete' && (
        <div className="modal-backdrop" onClick={() => setModal({ type: 'none' })}>
          <div className="modal-dialog" onClick={(e) => e.stopPropagation()}>
            <h3 className="modal-header">Remove “{modal.account.name}”?</h3>
            <p className="state-desc" style={{ textAlign: 'left' }}>
              This will permanently remove the account profile and wipe its isolated Chromium session
              storage (<code>{modal.account.partition}</code>), including IndexedDB and Service Worker
              data. Other accounts will not be affected.
            </p>
            <div className="btn-row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn" onClick={() => setModal({ type: 'none' })}>
                Cancel
              </button>
              <button type="button" className="btn btn-danger" onClick={handleDeleteConfirm}>
                Remove Account & Storage
              </button>
            </div>
          </div>
        </div>
      )}

      {modal.type === 'settings' && (
        <div className="modal-backdrop" onClick={() => setModal({ type: 'none' })}>
          <div className="modal-dialog" onClick={(e) => e.stopPropagation()}>
            <h3 className="modal-header">Application Settings</h3>
            <div className="form-field">
              <label className="form-label">Appearance</label>
              <select
                className="form-select"
                value={state.settings.theme}
                onChange={(e) => void handleThemeChange(e.target.value as AppSettings['theme'])}
              >
                <option value="system">System Default</option>
                <option value="light">Light</option>
                <option value="dark">Dark</option>
              </select>
            </div>
            <div className="form-field">
              <label className="form-label">Keyboard Shortcuts</label>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.7 }}>
                <div>⌘1 … ⌘9 — Switch Account</div>
                <div>⌘N — New Account</div>
                <div>⌘R — Reload Active Account</div>
                <div>⌘B — Toggle Compact Sidebar</div>
                <div>⌘, — Settings</div>
              </div>
            </div>
            <div className="btn-row" style={{ justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setModal({ type: 'none' })}
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
