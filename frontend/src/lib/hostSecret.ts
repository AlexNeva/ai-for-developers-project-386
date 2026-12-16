export const HOST_SECRET_STORAGE_KEY = "callme.hostSecret";

export function getStoredHostSecret(): string {
  try {
    return sessionStorage.getItem(HOST_SECRET_STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

export function storeHostSecret(secret: string): void {
  try {
    sessionStorage.setItem(HOST_SECRET_STORAGE_KEY, secret);
  } catch {
    // Storage can be unavailable (private mode/quota); keep the secret in memory.
  }
}

export function clearHostSecret(): void {
  try {
    sessionStorage.removeItem(HOST_SECRET_STORAGE_KEY);
  } catch {
    // Ignore unavailable storage.
  }
}
