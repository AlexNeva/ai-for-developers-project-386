import { writeFile } from "node:fs/promises";
import { createApp } from "../app";
import { systemClock } from "../clock";
import { defaultWorkingHours } from "../config";

const app = createApp({
  config: {
    timezone: "UTC",
    workingHours: defaultWorkingHours(),
    secret: "openapi-export-placeholder-secret",
  },
  clock: systemClock,
  databasePath: ":memory:",
});

const response = await app.handle(new Request("http://localhost/openapi/json"));

if (!response.ok) {
  throw new Error(
    `Failed to export OpenAPI spec: ${response.status} ${response.statusText}`,
  );
}

const spec = await response.json();
const outputUrl = new URL("../../openapi.json", import.meta.url);

await writeFile(outputUrl, `${JSON.stringify(spec, null, 2)}\n`);

console.log(`Wrote ${outputUrl.pathname}`);
