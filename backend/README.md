# Elysia with Bun runtime

## Getting Started
To get started with this template, simply paste this command into your terminal:
```bash
bun create elysia ./elysia-example
```

## Development
To start the development server run:
```bash
bun run dev
```

Open http://localhost:3000/ with your browser to see the result.

Run without watch mode:
```bash
bun run start
```

## Lint, types and tests
```bash
bun run lint       # Biome lint
bun run format     # Biome format (write)
bun run check      # Biome lint + format check
bun run typecheck  # tsc --noEmit
bun test           # tests (bun:test, src/app.test.ts)
```
