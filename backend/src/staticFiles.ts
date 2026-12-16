import { statSync } from "node:fs";
import { basename, extname, resolve, sep } from "node:path";

export interface StaticFiles {
  serve(pathname: string): Promise<Response | null>;
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

export function createStaticFiles(rootDir: string): StaticFiles | null {
  const root = resolve(rootDir);
  const indexFile = resolve(root, "index.html");
  if (!isFile(indexFile)) {
    return null;
  }

  return {
    async serve(pathname: string): Promise<Response | null> {
      let decoded: string;
      try {
        decoded = decodeURIComponent(pathname);
      } catch {
        return null;
      }

      if (decoded.includes("\0")) {
        return null;
      }

      const relative = decoded.replace(/^\/+/, "");
      const candidate = resolve(root, relative);
      const insideRoot =
        candidate === root || candidate.startsWith(`${root}${sep}`);

      if (insideRoot && relative !== "" && isFile(candidate)) {
        return new Response(Bun.file(candidate));
      }

      // Unknown assets should not fall back to the SPA shell; extension-less
      // paths are client-side routes handled by the frontend router.
      if (extname(basename(decoded)) !== "") {
        return null;
      }

      return new Response(Bun.file(indexFile), {
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    },
  };
}
