type RuntimeClientConfig = {
  baseUrl?: string;
};

export function createClientConfig<T extends RuntimeClientConfig>(config: T) {
  return {
    ...config,
    baseUrl: import.meta.env.VITE_API_URL ?? "",
  };
}
