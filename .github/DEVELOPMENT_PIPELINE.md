# Development pipeline

Sprint 1 T4 runs on every push and pull request, and can also be started manually from GitHub Actions. It discovers tracked npm packages with a build script, requires a committed npm lockfile, and checks each package independently on Node.js 24. New partner packages are picked up when their package.json and package-lock.json are committed.

Each package runs `npm ci`, `npm run lint` when defined, `npm run type-check` or `npm run check` when defined, `npm test` when defined, and `npm run build`. These same commands can be run locally in the package directory. A failure stops that package's job and fails the workflow while the other packages finish their checks.

The starter car, authentication and gateway packages currently provide `test:api`, which requires running services. The pipeline reports a warning for packages still missing an independent `test` script. Each service owner adds their Vitest suite under T6 so those tests run automatically. API integration and end-to-end tests are separate sprint work.

Inspect discovered packages with `node .github/scripts/discover-packages.mjs` from the repository root. Discovery uses tracked files, so stage new manifests and lockfiles before running it locally.

Superseded runs on the same branch or pull request are cancelled. The workflow only needs read access to repository contents. Build-failure notifications belong to T5 and deployment or release automation belongs to the relevant release tasks.
