/**
 * YLClip Web SDK
 * 账号：YLACSS 邮箱 + 密码（服务端 /api/login 校验）
 * 加密：AES-256-GCM，密钥由 PBKDF2(密码, 邮箱) 派生；服务端只拿到 iv + 密文
 */
const API_BASE = 'https://cloudlink.xylplay.top';

const b64 = {
  from: (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))),
  to: (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)),
};

async function deriveKey(password, email) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: new TextEncoder().encode('ylclip:' + email.toLowerCase()), iterations: 120000, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

export function deviceId() {
  let id = localStorage.getItem('ylclip.device');
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem('ylclip.device', id);
  }
  return id;
}

export class YLClip {
  constructor() { this.token = localStorage.getItem('ylclip.token') || ''; this.key = null; }

  async login(email, password) {
    const res = await fetch(`${API_BASE}/api/login`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.error || '登录失败');
    this.token = data.token;
    this.email = email.toLowerCase();
    localStorage.setItem('ylclip.token', data.token);
    this.key = await deriveKey(password, email);
    await this.register(navigator.platform || 'Web');
    return data;
  }

  headers() {
    return { 'authorization': `Bearer ${this.token}`, 'x-device-id': deviceId(), 'content-type': 'application/json' };
  }

  async register(name) {
    return fetch(`${API_BASE}/api/device/register`, {
      method: 'POST', headers: this.headers(), body: JSON.stringify({ name }),
    }).then((r) => r.json());
  }

  async devices() {
    return fetch(`${API_BASE}/api/devices`, { headers: this.headers() }).then((r) => r.json());
  }

  async kick(id) {
    return fetch(`${API_BASE}/api/device/kick`, {
      method: 'POST', headers: this.headers(), body: JSON.stringify({ deviceId: id }),
    }).then((r) => r.json());
  }

  async push(text) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const enc = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, this.key, new TextEncoder().encode(text));
    return fetch(`${API_BASE}/api/clip`, {
      method: 'POST', headers: this.headers(),
      body: JSON.stringify({ iv: b64.from(iv), data: b64.from(enc) }),
    }).then((r) => r.json());
  }

  async pull(since = 0) {
    const res = await fetch(`${API_BASE}/api/clip?since=${since}`, { headers: this.headers() });
    const data = await res.json();
    if (!data.clip) return null;
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: b64.to(data.clip.iv) }, this.key, b64.to(data.clip.data),
    );
    return { text: new TextDecoder().decode(plain), createdAt: data.clip.createdAt, from: data.clip.from };
  }
}

window.YLClip = YLClip;
