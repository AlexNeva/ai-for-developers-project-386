import { resolve } from "node:path";
import { createApp } from "./app";
import { systemClock } from "./clock";
import { ConfigError, loadConfig } from "./config";
import { createStaticFiles } from "./staticFiles";

let loadedConfig: ReturnType<typeof loadConfig>;

try {
  loadedConfig = loadConfig(process.env);
} catch (error) {
  if (error instanceof ConfigError) {
    console.error(error.message);
    process.exit(1);
  }
  throw error;
}

const defaultFrontendDist = resolve(import.meta.dir, "../../frontend/dist");
const frontendDist =
  process.env.FRONTEND_DIST ??
  (process.env.NODE_ENV === "production" ? defaultFrontendDist : undefined);
const staticFiles = frontendDist ? createStaticFiles(frontendDist) : null;

const app = createApp({
  config: loadedConfig.config,
  clock: systemClock,
  databasePath: loadedConfig.databasePath,
  staticFiles,
});

app.listen({ port: loadedConfig.port, hostname: "0.0.0.0" });

console.log(
  `🦊 Elysia is running at ${app.server?.hostname}:${app.server?.port}`,
);
