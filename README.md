# Project Template

This repository is a starting point for a project. Fill in your own case, produce the analysis/design products, and build the implementation — all tracked through GitHub issues and pull requests.

## Folders

1. [assignment/](assignment/) — the case brief and interview material (templates to fill in)
2. [products/](products/) — your analysis/design deliverables (persona, diagrams, specs, prototype, test plan)
3. [code/](code/) — the implementation

## Process

All work — analysis/design products and code alike — must be tracked through GitHub issues and resolved through pull requests. This is not optional: it's how you and your teammates stay able to follow what changed, why, and who reviewed it.

1. **Every piece of work starts as an issue.** Before you touch `products/` or `code/`, open an issue using one of the templates under **Issues → New issue**:
   - **Product Issue** — for analysis/design work (persona, diagrams, specs, prototype, UXD test plan, ...). One issue per deliverable, or per slice of a deliverable — see [ISSUES_CREATION.md](ISSUES_CREATION.md), Part A.
   - **Coding Issue** — for implementation work. One issue per acceptance criterion (vertical slice), or per sequence-diagram step/branch for cross-cutting concerns — see [ISSUES_CREATION.md](ISSUES_CREATION.md), Part B.

   Read [ISSUES_CREATION.md](ISSUES_CREATION.md) before opening issues — it explains how to split a story or product into issues that are small enough to review in one PR, and the size checks both templates ask you to confirm.

2. **No direct commits to the main branch.** All changes — product documents and code — are made on a branch and merged via a pull request. Never push straight to the main branch, even for "small" fixes.

3. **One issue → one branch → one pull request.** Name the branch after the issue, and reference the issue in the PR description with `Closes #<issue-number>` so the link shows up automatically and the issue closes on merge.

4. **Every pull request gets reviewed before merging.** A teammate (or, for product PRs, the reviewing pair using the **Peer Feedback** template) reviews the diff and leaves feedback on the issue/PR before it's merged. Don't merge your own PR without a review.

5. **Traceability is the point.** Because every change is: issue → branch → PR → review → merge, anyone (a teammate or us) can look at the issue tracker and reconstruct what was built, in what order, and who signed off on it. Skipping the process breaks that chain — it's the first thing we check when a milestone looks unclear.

## Branching model

### Branches

| Branch | Purpose | Created from | Merges into | Lifetime |
|---|---|---|---|---|
| `main` | Released versions only. Every merge is a release or a hotfix and gets a version tag. | – | – | Permanent |
| `dev` | Integration branch. All finished features and chores come together here. | `main` | `release/*` | Permanent |
| `feature/*` | One task or user story. | `dev` | `dev` | Until merged |
| `chore/*` | Maintenance that adds no feature: configuration, folder structure, dependencies, `.gitignore`. | `dev` | `dev` | Until merged |
| `release/*` | Prepares a release: only the version number is changed. | `dev` | `main` and `dev` | Until merged |
| `hotfix/*` | Urgent fix on a released version. | `main` | `main` and `dev` | Until merged |

### Branch names

| Type | Format | Example |
|---|---|---|
| Feature | `feature/<service>-<short-description>` | `feature/webshop-place-order` |
| Chore | `chore/<service>-<short-description>` | `chore/repo-update-gitignore` |
| Release | `release/<version>` | `release/0.1.0` |
| Hotfix | `hotfix/<version>` | `hotfix/0.1.1` |

`<service>` is one of `webshop`, `warehouse`, `hongkong`, `printing`, `dhl`, `controltower`, or `repo` for changes that affect the whole repository (pipeline, Docker Compose).

### Branch rules

| Branch | Rule |
|---|---|
| `main` | No direct pushes. Every change goes through a pull request with at least **2 approvals**. Only `release/*` and `hotfix/*` branches are merged into `main`. |
| `dev` | No direct pushes. Every change goes through a pull request with at least **1 approval**. |
| Both | The rules apply to everyone, including repository admins (bypassing is disabled). |

The pipeline runs on every push and every pull request, so reviewers can see whether a change builds and its tests pass before they approve.

### Flow

```mermaid
gitGraph
  commit id: "initial"
  branch dev
  checkout dev
  branch feature/webshop-skeleton
  commit id: "web shop skeleton"
  checkout dev
  branch chore/repo-update-gitignore
  commit id: "update .gitignore"
  checkout dev
  merge feature/webshop-skeleton
  merge chore/repo-update-gitignore
  branch release/0.1.0
  commit id: "version 0.1.0"
  checkout main
  merge release/0.1.0 tag: "v0.1.0"
  checkout dev
  merge release/0.1.0
  checkout main
  branch hotfix/0.1.1
  commit id: "fix + version 0.1.1"
  checkout main
  merge hotfix/0.1.1 tag: "v0.1.1"
  checkout dev
  merge hotfix/0.1.1
```

### Working on a feature or chore

1. Update `dev`: `git checkout dev && git pull`
2. Create your branch: `git checkout -b feature/<service>-<short-description>` (or `chore/<service>-<short-description>`)
3. Commit and push your work: `git push -u origin <branch-name>`
4. Open a pull request to `dev` using the pull request template.
5. After 1 approval, merge it and delete the branch.

Several feature and chore branches are worked on at the same time, one per team member or task. Each is merged into `dev` separately through its own pull request.

### Making a release

1. Create the release branch from `dev`: `git checkout dev && git pull && git checkout -b release/<version>`
2. Set `"version": "<version>"` in each service's `package.json`. No other changes.
3. Open a pull request `release/<version>` → `main` (2 approvals) and merge it.
4. Tag the release on `main`: `git checkout main && git pull && git tag v<version> && git push origin v<version>`
5. Open a pull request `release/<version>` → `dev` (1 approval) and merge it, so `dev` has the same version number.

### Making a hotfix

A hotfix fixes a problem in a released version without including unfinished work from `dev`.

1. Create the hotfix branch from `main`: `git checkout main && git pull && git checkout -b hotfix/<version>`
2. Fix the problem and set `"version": "<version>"` in the affected `package.json` files.
3. Open a pull request `hotfix/<version>` → `main` (2 approvals) and merge it.
4. Tag the hotfix on `main`: `git checkout main && git pull && git tag v<version> && git push origin v<version>`
5. Open a pull request `hotfix/<version>` → `dev` (1 approval) and merge it, so the fix is also in the next release.

## Case

See [assignment/assignment.md](assignment/assignment.md) for the case brief and [assignment/interviews.md](assignment/interviews.md) for the interview material it's based on.

## Products

See [products/products.md](products/products.md) for the list of analysis/design deliverables you need to produce, and [ISSUES_CREATION.md](ISSUES_CREATION.md) for how to turn each one into issues.

## Code

- [code/backend/](code/backend/) — an **example** microservice backend (auth service, catalog service and API gateway). It shows the expected setup and conventions; adapt, rename or replace the services to fit your own case. See [code/backend/README.md](code/backend/README.md) for how to run it.
- [code/frontend/](code/frontend/) — empty; add your frontend here.

## Linter

ESLint checks our coding standards in every backend and frontend. The rules are in [eslint.config.js](eslint.config.js). Run this from the root folder:

```bash
npm install        # only the first time
npm run lint       # shows what is wrong
npm run lint:fix   # fixes the simple things by itself
```

The pipeline runs the same check, and a pull request with a lint error cannot be merged.

## Running with Docker

Make sure Docker Desktop is running, then from the root folder run:

```bash
docker compose up --build
```

This starts all 6 partner services (`3001`-`3006`), the API gateway (`http://localhost:3000`), and the 6 partner frontends (also reachable via Caddy on `*.localhost`):
- Web shop: `http://webshop.localhost` (or `http://localhost:5171`)
- Warehouse: `http://warehouse.localhost` (or `http://localhost:5172`)
- Hong Kong supplier: `http://hongkong.localhost` (or `http://localhost:5173`)
- Printing: `http://printing.localhost` (or `http://localhost:5174`)
- DHL: `http://dhl.localhost` (or `http://localhost:5175`)
- Control tower: `http://controltower.localhost` (or `http://localhost:5176`)

Useful commands:
- Run in the background: `docker compose up --build -d`
- Stop everything: `docker compose down`
- Reset the SQLite databases: `docker compose down -v`
- Start only one service with its frontend (e.g. DHL): `docker compose up --build dhl api-gateway frontend-dhl`
