export type AccountViewStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface AccountProfile {
  id: string;
  name: string;
  color: string;
  partition: `persist:whatsapp-${string}`;
  createdAt: string;
  order: number;
}

export interface AccountRuntimeState {
  accountId: string;
  status: AccountViewStatus;
  url: string;
  title: string;
  errorCode?: number;
  errorDescription?: string;
}

export interface AppSettings {
  theme: 'system' | 'light' | 'dark';
  sidebarCollapsed: boolean;
}

export interface AppStateSnapshot {
  accounts: AccountProfile[];
  activeAccountId: string | null;
  runtimeStates: Record<string, AccountRuntimeState>;
  settings: AppSettings;
}

export interface CreateAccountInput {
  name: string;
  color?: string;
}

export interface UpdateAccountInput {
  id: string;
  name?: string;
  color?: string;
}

export const SIDEBAR_WIDTH_EXPANDED = 240;
export const SIDEBAR_WIDTH_COLLAPSED = 68;
export const WHATSAPP_WEB_URL = 'https://web.whatsapp.com/';

export const ACCOUNT_COLORS = [
  '#25D366', // WhatsApp Green
  '#007AFF', // macOS Blue
  '#5856D6', // macOS Indigo
  '#FF9500', // macOS Orange
  '#FF2D55', // macOS Pink
  '#AF52DE', // macOS Purple
  '#34C759', // macOS Green
  '#00C7BE'  // macOS Teal
] as const;

export const IPC_CHANNELS = {
  GET_STATE: 'hub:get-state',
  CREATE_ACCOUNT: 'hub:create-account',
  SWITCH_ACCOUNT: 'hub:switch-account',
  RENAME_ACCOUNT: 'hub:rename-account',
  REMOVE_ACCOUNT: 'hub:remove-account',
  RELOAD_ACCOUNT: 'hub:reload-account',
  SET_OVERLAY_OPEN: 'hub:set-overlay-open',
  UPDATE_SETTINGS: 'hub:update-settings',
  STATE_UPDATED: 'hub:state-updated',
  SHORTCUT_TRIGGERED: 'hub:shortcut-triggered'
} as const;
