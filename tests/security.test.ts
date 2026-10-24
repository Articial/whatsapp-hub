import { describe, expect, it } from 'vitest';
import {
  buildStandardChromeUserAgent,
  isAllowedPermissionRequest,
  isAllowedWhatsAppNavigationUrl,
  isSafeExternalUrl
} from '../src/main/security';

describe('Security policy helpers', () => {
  it('builds a clean macOS Chrome User-Agent without Electron tokens', () => {
    const ua = buildStandardChromeUserAgent('134.0.6998.45');
    expect(ua).toContain('Macintosh; Intel Mac OS X 10_15_7');
    expect(ua).toContain('Chrome/134.0.6998.45');
    expect(ua).not.toContain('Electron');
  });

  it('allows legitimate WhatsApp Web navigation URLs and blocks external/insecure URLs', () => {
    expect(isAllowedWhatsAppNavigationUrl('https://web.whatsapp.com/')).toBe(true);
    expect(isAllowedWhatsAppNavigationUrl('https://faq.whatsapp.com/general')).toBe(true);
    expect(isAllowedWhatsAppNavigationUrl('blob:https://web.whatsapp.com/1234-5678')).toBe(true);

    expect(isAllowedWhatsAppNavigationUrl('http://web.whatsapp.com/')).toBe(false);
    expect(isAllowedWhatsAppNavigationUrl('https://evil-whatsapp.com/')).toBe(false);
    expect(isAllowedWhatsAppNavigationUrl('file:///etc/passwd')).toBe(false);
  });

  it('validates safe external URLs for opening in the default system browser', () => {
    expect(isSafeExternalUrl('https://example.com/article')).toBe(true);
    expect(isSafeExternalUrl('mailto:test@example.com')).toBe(true);
    expect(isSafeExternalUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeExternalUrl('file:///Applications/Calculator.app')).toBe(false);
  });

  it('grants only approved permissions exclusively to https://web.whatsapp.com', () => {
    expect(isAllowedPermissionRequest('notifications', 'https://web.whatsapp.com/')).toBe(true);
    expect(isAllowedPermissionRequest('media', 'https://web.whatsapp.com/')).toBe(true);
    expect(isAllowedPermissionRequest('geolocation', 'https://web.whatsapp.com/')).toBe(false);
    expect(isAllowedPermissionRequest('notifications', 'https://malicious.example.com/')).toBe(false);
  });
});
