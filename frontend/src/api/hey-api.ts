type RuntimeClientConfig = {
  baseUrl?: string;
};

export function createClientConfig<T extends RuntimeClientConfig>(config: T) {
  const fallbackBaseUrl =
    typeof window !== "undefined" ? window.location.origin : "";
  return {
    ...config,
    baseUrl: import.meta.env.VITE_API_URL ?? fallbackBaseUrl,
  };
}
