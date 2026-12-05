/**
 * auth.ts：前端 token 存取与当前用户解析。
 * 主要函数/类型：
 *   - CurrentUser：当前用户展示用结构
 *   - auth：getToken/setToken/clearToken/getCurrentUser 的命名空间对象
 */
const TOKEN_KEY = "alkaid_token";
// 旧版本用 artex_token。品牌切换后保留一次性迁移：读旧键、写新键、删旧键 +
// 旧 cookie，用户不会因为改名被踢回登录页。
const LEGACY_TOKEN_KEY = "artex_token";
const COOKIE_MAX_AGE = 7 * 24 * 60 * 60; // 7 天（秒）

function migrateLegacyAuth(): void {
  if (typeof window === "undefined") return;
  try {
    const legacy = localStorage.getItem(LEGACY_TOKEN_KEY);
    if (!legacy) return;
    if (!localStorage.getItem(TOKEN_KEY)) {
      localStorage.setItem(TOKEN_KEY, legacy);
      document.cookie = `${TOKEN_KEY}=${encodeURIComponent(legacy)}; path=/; max-age=${COOKIE_MAX_AGE}; SameSite=Lax`;
    }
    localStorage.removeItem(LEGACY_TOKEN_KEY);
    document.cookie = `${LEGACY_TOKEN_KEY}=; path=/; max-age=0`;
  } catch {
    // 隐私模式/配额满：读不到就按未登录处理，不影响正常流程。
  }
}
migrateLegacyAuth();

export interface CurrentUser {
  id: string;
  name: string;
  username: string;
  email: string;
  avatar: string;
  role: string;
}

export const auth = {
  getToken(): string | null {
    if (typeof window === "undefined") return null;
    // Mock demo：无真实登录，返回一个假 token 让路由守卫放行、直接进主界面。
    return localStorage.getItem(TOKEN_KEY) ?? (process.env.NEXT_PUBLIC_MOCK === "1" ? "mock-demo" : null);
  },

  setToken(token: string): void {
    localStorage.setItem(TOKEN_KEY, token);
    // 同步写 cookie，供 Next.js middleware 服务端读取
    document.cookie = `${TOKEN_KEY}=${encodeURIComponent(token)}; path=/; max-age=${COOKIE_MAX_AGE}; SameSite=Lax`;
  },

  clearToken(): void {
    localStorage.removeItem(TOKEN_KEY);
    document.cookie = `${TOKEN_KEY}=; path=/; max-age=0`;
  },

  // 从 JWT payload 的 sub 字段解析当前用户，仅用于展示，不做签名验证。
  getCurrentUser(): CurrentUser | null {
    const token = this.getToken();
    if (!token) return null;
    try {
      const parts = token.split(".");
      if (parts.length !== 3) return null;
      // base64url → base64
      const payload = JSON.parse(atob(parts[1].replace(/-/g, "+").replace(/_/g, "/")));
      const username: string = payload.sub ?? "ALKAID";
      return { id: "1", name: "ALKAID", username, email: "", avatar: "", role: "operator" };
    } catch {
      return null;
    }
  },
};
