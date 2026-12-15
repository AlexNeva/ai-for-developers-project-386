import { writeFile } from "node:fs/promises";
import { app } from "../app";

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
