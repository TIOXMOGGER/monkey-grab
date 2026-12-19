import type { StoreId } from './types';

const EXACT_TRUSTED_HOSTS: Record<StoreId, readonly string[]> = {
  epic: [
    'store.epicgames.com',
    'www.epicgames.com',
    'store-site-backend-static-ipv4.ak.epicgames.com',
    'egs-platform-service.store.epicgames.com',
  ],
  steam: ['store.steampowered.com'],
  gog: ['www.gog.com', 'gog.com'],
  indiegala: ['freebies.indiegala.com', 'www.indiegala.com'],
  prime: [
    'gaming.amazon.com',
    'luna.amazon.com',
    'luna.amazon.com.br',
    'luna.amazon.co.uk',
    'luna.amazon.de',
    'luna.amazon.fr',
    'luna.amazon.es',
    'luna.amazon.it',
    'luna.amazon.ca',
    'luna.amazon.nl',
    'luna.amazon.pl',
    'luna.amazon.se',
  ],
  alienware: ['www.alienwarearena.com', 'alienwarearena.com'],
  amdgaming: ['www.amdgaming.com', 'amdgaming.com', 'www.amdgaming.gg', 'amdgaming.gg'],
};

const WILDCARD_SUFFIX_HOSTS: Partial<Record<StoreId, readonly string[]>> = {
  alienware: ['.alienwarearena.com'],
  amdgaming: ['.amdgaming.com', '.amdgaming.gg'],
};

function isLocalLoopbackTestPermitted(): boolean {
  try {
    const perms = chrome?.runtime?.getManifest?.()?.host_permissions ?? [];
    return perms.includes('http://127.0.0.1/*');
  } catch {
    return false;
  }
}

function hostMatchesStore(hostname: string, store: StoreId): boolean {
  const lower = hostname.toLowerCase();
  if (EXACT_TRUSTED_HOSTS[store].includes(lower)) {
    return true;
  }
  const suffixes = WILDCARD_SUFFIX_HOSTS[store];
  if (suffixes && suffixes.some((sfx) => lower.endsWith(sfx) && lower.length > sfx.length)) {
    return true;
  }
  return false;
}

export function isTrustedStoreUrl(rawUrl: string | undefined | null, expectedStore?: StoreId): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }

  // Bloqueia credenciais embutidas na URL (ex.: https://store.steampowered.com@atacante.com)
  if (parsed.username || parsed.password) {
    return false;
  }

  if (parsed.protocol !== 'https:') {
    if (
      parsed.protocol === 'http:' &&
      parsed.hostname === '127.0.0.1' &&
      isLocalLoopbackTestPermitted()
    ) {
      return true;
    }
    return false;
  }

  if (expectedStore) {
    return hostMatchesStore(parsed.hostname, expectedStore);
  }

  const allStores = Object.keys(EXACT_TRUSTED_HOSTS) as StoreId[];
  return allStores.some((s) => hostMatchesStore(parsed.hostname, s));
}

/**
 * Impede vazamento/sequestro de cookies ou tokens CSRF caso um fetch autenticado
 * (credentials: 'include') sofra redirecionamento HTTP para domínio externo ou HTTP inseguro.
 */
export function assertTrustedCookieResponse(res: Response, expectedStore: StoreId): void {
  if (res.url && !isTrustedStoreUrl(res.url, expectedStore)) {
    throw new Error(`Redirecionamento bloqueado por segurança em ${expectedStore}`);
  }
}

export function sanitizeStoreExternalUrl(
  rawUrl: string | undefined | null,
  expectedStore?: StoreId,
  fallbackUrl = '',
): string {
  if (!rawUrl || typeof rawUrl !== 'string') return fallbackUrl;
  const trimmed = rawUrl.trim();
  if (!isTrustedStoreUrl(trimmed, expectedStore)) {
    return fallbackUrl;
  }
  try {
    const parsed = new URL(trimmed);
    parsed.username = '';
    parsed.password = '';
    return parsed.toString();
  } catch {
    return fallbackUrl;
  }
}

export function sanitizeHttpsImageUrl(rawUrl: string | undefined | null): string {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
      return '';
    }
    return parsed.toString();
  } catch {
    return '';
  }
}

/**
 * Verifica que a mensagem veio exclusivamente da própria extensão e de uma página interna (popup),
 * bloqueando abas de terceiros comprometidas (XSS) de invocar ações administrativas.
 */
export function isPrivilegedUiSender(sender: chrome.runtime.MessageSender): boolean {
  if (!chrome?.runtime?.id || sender.id !== chrome.runtime.id) {
    return false;
  }
  const popupPrefix = chrome.runtime.getURL('popup/');
  const senderUrl = sender.url ?? sender.tab?.url ?? '';
  return senderUrl.startsWith(popupPrefix);
}

/**
 * Verifica que a mensagem de content script veio da própria extensão e de uma aba cujo domínio HTTPS
 * pertence estritamente à loja declarada (impede que uma aba XSS falsifique estado/chaves de outra loja).
 */
export function isAuthorizedContentSender(
  sender: chrome.runtime.MessageSender,
  expectedStore?: StoreId,
): boolean {
  if (!chrome?.runtime?.id || sender.id !== chrome.runtime.id) {
    return false;
  }
  const tabUrl = sender.tab?.url ?? sender.url ?? '';
  return isTrustedStoreUrl(tabUrl, expectedStore);
}

export function maskSerialCode(rawCode: string): string {
  const code = rawCode.trim();
  if (!code) return '';
  if (code.includes('-')) {
    const parts = code.split('-');
    if (parts.length >= 3) {
      return parts
        .map((seg, idx) =>
          idx === 0 || idx === parts.length - 1 ? seg : '•'.repeat(Math.min(seg.length, 5)),
        )
        .join('-');
    }
  }
  if (code.length >= 10) {
    return `${code.slice(0, 4)}${'•'.repeat(Math.min(code.length - 8, 10))}${code.slice(-4)}`;
  }
  return '••••••••';
}

const SERIAL_REDACT_REGEX =
  /\b([A-Z0-9]{4,5}(?:-[A-Z0-9]{4,5}){2,4}|(?=[A-Z0-9]*[A-Z])(?=[A-Z0-9]*[0-9])[A-Z0-9]{16,22})\b/g;

export function redactKeysInText(text: string): string {
  if (!text) return text;
  return text.replace(SERIAL_REDACT_REGEX, (match) => {
    if (/[0-9]/.test(match) || match.split('-').every((s) => s.length === 5)) {
      return maskSerialCode(match);
    }
    return match;
  });
}

// ============================================================================
// Cofre AES-256-GCM em repouso (CryptoKey não-exportável via IndexedDB)
// ============================================================================

const VAULT_DB_NAME = 'fgc_security_vault_v1';
const VAULT_STORE_NAME = 'keys';
const VAULT_KEY_ID = 'master_aes_gcm_256';
const ENC_PREFIX = 'enc:v1:';

let cachedVaultKeyPromise: Promise<CryptoKey | null> | null = null;

function hasWebCryptoAndIdb(): boolean {
  return (
    typeof globalThis.crypto?.subtle?.generateKey === 'function' &&
    typeof globalThis.indexedDB?.open === 'function'
  );
}

function openVaultKey(): Promise<CryptoKey | null> {
  if (!hasWebCryptoAndIdb()) {
    return Promise.resolve(null);
  }
  if (cachedVaultKeyPromise) {
    return cachedVaultKeyPromise;
  }

  cachedVaultKeyPromise = new Promise<CryptoKey | null>((resolve) => {
    try {
      const req = indexedDB.open(VAULT_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(VAULT_STORE_NAME)) {
          db.createObjectStore(VAULT_STORE_NAME);
        }
      };
      req.onerror = () => resolve(null);
      req.onsuccess = () => {
        const db = req.result;
        try {
          const tx = db.transaction(VAULT_STORE_NAME, 'readonly');
          const getReq = tx.objectStore(VAULT_STORE_NAME).get(VAULT_KEY_ID);
          getReq.onerror = () => {
            db.close();
            resolve(null);
          };
          getReq.onsuccess = () => {
            const existing = getReq.result as CryptoKey | undefined;
            if (existing) {
              db.close();
              resolve(existing);
              return;
            }
            crypto.subtle
              .generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
              .then((generated) => {
                try {
                  const wtx = db.transaction(VAULT_STORE_NAME, 'readwrite');
                  wtx.objectStore(VAULT_STORE_NAME).put(generated, VAULT_KEY_ID);
                  wtx.oncomplete = () => {
                    db.close();
                    resolve(generated);
                  };
                  wtx.onerror = () => {
                    db.close();
                    resolve(generated);
                  };
                } catch {
                  db.close();
                  resolve(generated);
                }
              })
              .catch(() => {
                db.close();
                resolve(null);
              });
          };
        } catch {
          db.close();
          resolve(null);
        }
      };
    } catch {
      resolve(null);
    }
  });

  return cachedVaultKeyPromise;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]!);
  }
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export function isEncryptedVaultValue(val: string): boolean {
  return val.startsWith(ENC_PREFIX);
}

export async function encryptSecretAtRest(plaintext: string): Promise<string> {
  if (!plaintext || isEncryptedVaultValue(plaintext)) return plaintext;
  const key = await openVaultKey();
  if (!key) return plaintext;

  try {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encoded = new TextEncoder().encode(plaintext);
    const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);
    return `${ENC_PREFIX}${bytesToBase64(iv)}:${bytesToBase64(new Uint8Array(cipherBuf))}`;
  } catch {
    return plaintext;
  }
}

export async function decryptSecretAtRest(stored: string): Promise<string> {
  if (!stored || !isEncryptedVaultValue(stored)) return stored;
  const key = await openVaultKey();
  if (!key) return '';

  try {
    const payload = stored.slice(ENC_PREFIX.length);
    const sep = payload.indexOf(':');
    if (sep <= 0) return '';
    const iv = base64ToBytes(payload.slice(0, sep));
    const cipher = base64ToBytes(payload.slice(sep + 1));
    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      key,
      cipher as BufferSource,
    );
    return new TextDecoder().decode(plainBuf);
  } catch {
    return '';
  }
}
