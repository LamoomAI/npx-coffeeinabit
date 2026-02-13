import fs from 'fs';
import path from 'path';
import { safeGoto } from './navigation.js';
import { getContextDirectory } from './context_paths.js';

export class CookieManager {
  constructor() {
    this.contextDir = getContextDirectory();
  }

  ensureContextDir() {
    if (!fs.existsSync(this.contextDir)) {
      fs.mkdirSync(this.contextDir, { recursive: true });
    }
  }

  getCookieFilePath(userEmail) {
    const sanitizedEmail = userEmail.replace(/[^a-zA-Z0-9]/g, '_');
    return path.join(this.contextDir, `linkedin_cookies_${sanitizedEmail}.json`);
  }

  async saveCookies(userEmail, cookies) {
    try {
      const cookieFilePath = this.getCookieFilePath(userEmail);
      const cookieData = {
        userEmail: userEmail,
        cookies: cookies,
        savedAt: new Date().toISOString(),
        expiresAt: this.calculateExpiryTime()
      };

      fs.writeFileSync(cookieFilePath, JSON.stringify(cookieData, null, 2));
      console.log('[CookieManager] Cookies saved for:', userEmail);
      return true;
    } catch (error) {
      console.error('[CookieManager] Error saving cookies:', error.message);
      return false;
    }
  }

  async loadCookies(userEmail) {
    try {
      const cookieFilePath = this.getCookieFilePath(userEmail);
      
      if (!fs.existsSync(cookieFilePath)) {
        return null;
      }

      const cookieData = JSON.parse(fs.readFileSync(cookieFilePath, 'utf8'));
      
      if (this.isCookieDataExpired(cookieData)) {
        this.deleteCookies(userEmail);
        return null;
      }

      console.log('[CookieManager] Loaded cookies for:', userEmail);
      return cookieData.cookies;
    } catch (error) {
      console.error('[CookieManager] Error loading cookies:', error.message);
      return null;
    }
  }

  async deleteCookies(userEmail) {
    try {
      const cookieFilePath = this.getCookieFilePath(userEmail);
      if (fs.existsSync(cookieFilePath)) {
        fs.unlinkSync(cookieFilePath);
      }
      return true;
    } catch (error) {
      console.error('[CookieManager] Error deleting cookies:', error.message);
      return false;
    }
  }

  async setCookiesInContext(context, cookies) {
    try {
      if (!cookies || cookies.length === 0) {
        return false;
      }

      await context.addCookies(cookies);
      return true;
    } catch (error) {
      console.error('[CookieManager] Error setting cookies in context:', error.message);
      return false;
    }
  }

  async verifyAuthentication(context) {
    try {
      const page = await context.newPage();
      
      await safeGoto(page, 'https://www.linkedin.com/feed/', {
        waitUntil: 'domcontentloaded',
        timeout: 60000
      });

      const currentUrl = page.url();
      const isAuthenticated = currentUrl.includes('/feed') && !currentUrl.includes('/login');
      
      return { isAuthenticated, page };
    } catch (error) {
      console.error('[CookieManager] Error verifying authentication:', error.message);
      return { isAuthenticated: false, page: null };
    }
  }

  calculateExpiryTime() {
    const now = new Date();
    const expiryTime = new Date(now.getTime() + (7 * 24 * 60 * 60 * 1000));
    return expiryTime.toISOString();
  }

  isCookieDataExpired(cookieData) {
    if (!cookieData.expiresAt) {
      return true;
    }
    
    const now = new Date();
    const expiryTime = new Date(cookieData.expiresAt);
    return now > expiryTime;
  }

  async getCookieInfo(userEmail) {
    try {
      const cookieFilePath = this.getCookieFilePath(userEmail);
      
      if (!fs.existsSync(cookieFilePath)) {
        return null;
      }

      const cookieData = JSON.parse(fs.readFileSync(cookieFilePath, 'utf8'));
      return {
        userEmail: cookieData.userEmail,
        savedAt: cookieData.savedAt,
        expiresAt: cookieData.expiresAt,
        isExpired: this.isCookieDataExpired(cookieData),
        cookieCount: cookieData.cookies ? cookieData.cookies.length : 0
      };
    } catch (error) {
      console.error('[CookieManager] Error getting cookie info:', error.message);
      return null;
    }
  }
}

export default CookieManager;
