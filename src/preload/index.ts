import { contextBridge, ipcRenderer } from 'electron';
import {
  AppSettings,
  AppStateSnapshot,
  CreateAccountInput,
  IPC_CHANNELS,
  UpdateAccountInput
} from '../shared/types';

export interface WhatsAppHubBridge {
  getState: () => Promise<AppStateSnapshot>;
  createAccount: (input: CreateAccountInput) => Promise<AppStateSnapshot>;
  switchAccount: (accountId: string) => Promise<AppStateSnapshot>;
  renameAccount: (input: UpdateAccountInput) => Promise<AppStateSnapshot>;
  removeAccount: (accountId: string) => Promise<AppStateSnapshot>;
  reloadAccount: (accountId: string) => Promise<AppStateSnapshot>;
  setOverlayOpen: (open: boolean) => Promise<void>;
  updateSettings: (partial: Partial<AppSettings>) => Promise<AppStateSnapshot>;
  onStateUpdated: (callback: (state: AppStateSnapshot) => void) => () => void;
  onShortcutTriggered: (callback: (action: string) => void) => () => void;
}

const api: WhatsAppHubBridge = {
  getState: () => ipcRenderer.invoke(IPC_CHANNELS.GET_STATE),
  createAccount: (input: CreateAccountInput) => ipcRenderer.invoke(IPC_CHANNELS.CREATE_ACCOUNT, input),
  switchAccount: (accountId: string) => ipcRenderer.invoke(IPC_CHANNELS.SWITCH_ACCOUNT, accountId),
  renameAccount: (input: UpdateAccountInput) => ipcRenderer.invoke(IPC_CHANNELS.RENAME_ACCOUNT, input),
  removeAccount: (accountId: string) => ipcRenderer.invoke(IPC_CHANNELS.REMOVE_ACCOUNT, accountId),
  reloadAccount: (accountId: string) => ipcRenderer.invoke(IPC_CHANNELS.RELOAD_ACCOUNT, accountId),
  setOverlayOpen: (open: boolean) => ipcRenderer.invoke(IPC_CHANNELS.SET_OVERLAY_OPEN, open),
  updateSettings: (partial: Partial<AppSettings>) =>
    ipcRenderer.invoke(IPC_CHANNELS.UPDATE_SETTINGS, partial),
  onStateUpdated: (callback: (state: AppStateSnapshot) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, state: AppStateSnapshot): void => {
      callback(state);
    };
    ipcRenderer.on(IPC_CHANNELS.STATE_UPDATED, listener);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.STATE_UPDATED, listener);
    };
  },
  onShortcutTriggered: (callback: (action: string) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, action: string): void => {
      callback(action);
    };
    ipcRenderer.on(IPC_CHANNELS.SHORTCUT_TRIGGERED, listener);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.SHORTCUT_TRIGGERED, listener);
    };
  }
};

contextBridge.exposeInMainWorld('whatsappHub', api);
