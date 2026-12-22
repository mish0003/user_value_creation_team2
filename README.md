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
