import { Session, shell, WebContents } from 'electron';

/**
 * Generates a standard macOS Chrome User-Agent matching the embedded Chromium major version.
 * Removes "Electron/x.y.z" and the custom application identifier so WhatsApp Web treats the
 * embedded Chromium engine identically to standard desktop Chrome without spoofing browser capabilities.
 */
export function buildStandardChromeUserAgent(chromeVersion: string = process.versions.chrome): string {
  const majorMinor = chromeVersion || '134.0.0.0';
  return `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${majorMinor} Safari/537.36`;
}

/**
 * Evaluates whether a URL is an allowed internal WhatsApp Web navigation target.
 */
export function isAllowedWhatsAppNavigationUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'blob:') {
      return true;
    }
    if (parsed.protocol !== 'https:') {
      return false;
    }
    const allowedHosts = new Set([
      'web.whatsapp.com',
      'www.whatsapp.com',
      'whatsapp.com',
      'faq.whatsapp.com'
    ]);
    return (
      allowedHosts.has(parsed.hostname) ||
      parsed.hostname.endsWith('.whatsapp.com') ||
      parsed.hostname.endsWith('.whatsapp.net')
    );
  } catch {
    return false;
  }
}

/**
 * Evaluates whether an external URL is safe to open in the macOS default browser.
 */
export function isSafeExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:';
  } catch {
    return false;
  }
}

const ALLOWED_WHATSAPP_PERMISSIONS = new Set([
  'notifications',
  'media',
  'clipboard-read',
  'clipboard-sanitized-write',
  'fullscreen'
]);

/**
 * Evaluates whether a permission request from a given origin should be granted.
 */
export function isAllowedPermissionRequest(permission: string, requestingOrigin: string): boolean {
  try {
    const parsed = new URL(requestingOrigin);
    if (parsed.protocol !== 'https:' || parsed.hostname !== 'web.whatsapp.com') {
      return false;
    }
    return ALLOWED_WHATSAPP_PERMISSIONS.has(permission);
  } catch {
    return false;
  }
}

/**
 * Applies strict permission and user-agent policies to an account's isolated Electron Session.
 */
export function hardenAccountSession(accountSession: Session): void {
  const cleanUserAgent = buildStandardChromeUserAgent();
  accountSession.setUserAgent(cleanUserAgent);

  accountSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const origin = details.requestingUrl || webContents.getURL();
    const granted = isAllowedPermissionRequest(permission, origin);
    callback(granted);
  });

  accountSession.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
    const origin = requestingOrigin || (webContents ? webContents.getURL() : '');
    return isAllowedPermissionRequest(permission, origin);
  });
}

/**
 * Applies navigation and popup restrictions to a WhatsApp WebContents instance.
 */
export function hardenAccountWebContents(webContents: WebContents): void {
  webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  webContents.on('will-navigate', (event, navigationUrl) => {
    if (!isAllowedWhatsAppNavigationUrl(navigationUrl)) {
      event.preventDefault();
      if (isSafeExternalUrl(navigationUrl)) {
        void shell.openExternal(navigationUrl);
      }
    }
  });
}
