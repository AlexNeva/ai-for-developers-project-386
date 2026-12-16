import { createApp } from "./app";
import { systemClock } from "./clock";
import { ConfigError, loadConfig } from "./config";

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

const app = createApp({
  config: loadedConfig.config,
  clock: systemClock,
  databasePath: loadedConfig.databasePath,
});

app.listen(3000);

console.log(
  `🦊 Elysia is running at ${app.server?.hostname}:${app.server?.port}`,
);
