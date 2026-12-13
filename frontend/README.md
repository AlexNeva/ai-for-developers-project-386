# React + TypeScript + Vite

This template provides a minimal setup to get React working in Vite with HMR and Biome lint/format rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is enabled on this template. See [this documentation](https://react.dev/learn/react-compiler) for more information.

Note: This will impact Vite dev & build performances.
You can also try [the experimental native React Compiler support in plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react/README.md#rust-react-compiler) by using `compiler: true` in the plugin options instead of using the Babel plugin.

## Lint and format

This project uses [Biome](https://biomejs.dev/) (the same setup as in `../backend/`) for linting and formatting. Configuration lives in `biome.json`; it covers `src/**` and `vite.config.ts`, uses the `recommended` preset with the React domain enabled (`useHookAtTopLevel` and `useExhaustiveDependencies` are errors).

```bash
pnpm lint    # biome lint src vite.config.ts
pnpm format  # biome format --write src vite.config.ts
pnpm check   # biome check src vite.config.ts (lint + format + import order)
```

See the [Biome rules documentation](https://biomejs.dev/linter/rules/) for the full list of rules and categories.

## Testing

Unit and component tests use [Vitest](https://vitest.dev/) with jsdom and
[Testing Library](https://testing-library.com/). Configuration lives in
`vitest.config.ts` (separate from `vite.config.ts`: tests run only with
`@vitejs/plugin-react`, without the React Compiler babel plugin) and
`src/test/setup.ts` (registers `@testing-library/jest-dom` matchers).
Tests are colocated with the code they cover, e.g. `src/App.test.tsx`.

```bash
pnpm test           # vitest in watch mode
pnpm test:run       # single run (CI)
pnpm test:coverage  # single run with v8 coverage report into coverage/
```
