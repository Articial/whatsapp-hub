import type { WhatsAppHubBridge } from '../preload/index';

declare global {
  interface Window {
    whatsappHub: WhatsAppHubBridge;
  }
}

export {};
