## Branching model

### Branches

| Branch | Purpose | Created from | Merges into | Lifetime |
|---|---|---|---|---|
| `main` | Released versions only. Every merge is a release or a hotfix and gets a version tag. | – | – | Permanent |
| `dev` | Integration branch. All finished features come together here. | `main` | `release/*` | Permanent |
| `feature/*` | One task or user story. | `develop` | `develop` | Until merged |
| `release/*` | Prepares a release: only the version number is changed. | `develop` | `main` and `develop` | Until merged |
| `hotfix/*` | Urgent fix on a released version. | `main` | `main` and `develop` | Until merged |
| `chore/*` | Small fix in structure that is neither a doc or code. | `main` | `main` and `develop` | Until merged |

### Branch names

| Type | Format | Example |
|---|---|---|
| Feature | `feature/<service>-<short-description>` | `feature/webshop-place-order` |
| Release | `release/<version>` | `release/0.1.0` |
| Hotfix | `hotfix/<version>` | `hotfix/0.1.1` |

`<service>` is one of `webshop`, `warehouse`, `hongkong`, `printing`, `dhl`, `controltower`, or `repo` for changes that affect the whole repository (pipeline, Docker Compose).

### Branch rules

| Branch | Rule |
|---|---|
| `main` | No direct pushes. Every change goes through a pull request with at least **2 approvals**. |
| `develop` | No direct pushes. Every change goes through a pull request with at least **1 approval**. |
| Both | The rules apply to everyone, including repository admins (bypassing is disabled). |

The pipeline runs on every push and every pull request, so reviewers can see whether a change builds and its tests pass before they approve.

### Flow

```mermaid
gitGraph
  commit id: "initial"
  branch develop
  checkout develop
  branch feature/webshop-skeleton
  commit id: "web shop skeleton"
  checkout develop
  branch feature/warehouse-skeleton
  commit id: "warehouse skeleton"
  checkout develop
  merge feature/webshop-skeleton
  merge feature/warehouse-skeleton
  branch release/0.1.0
  commit id: "version 0.1.0"
  checkout main
  merge release/0.1.0 tag: "v0.1.0"
  checkout develop
  merge release/0.1.0
  checkout main
  branch hotfix/0.1.1
  commit id: "fix + version 0.1.1"
  checkout main
  merge hotfix/0.1.1 tag: "v0.1.1"
  checkout develop
  merge hotfix/0.1.1
```

### Working on a feature

1. Update `develop`: `git checkout develop && git pull`
2. Create your branch: `git checkout -b feature/<service>-<short-description>`
3. Commit and push your work: `git push -u origin feature/<service>-<short-description>`
4. Open a pull request to `develop` using the pull request template.
5. After 1 approval, merge it and delete the branch.

Several feature branches are worked on at the same time, one per team member or task. Each is merged into `develop` separately through its own pull request.

### Making a release

1. Create the release branch from `develop`: `git checkout develop && git pull && git checkout -b release/<version>`
2. Set `"version": "<version>"` in each service's `package.json`. No other changes.
3. Open a pull request `release/<version>` → `main` (2 approvals) and merge it.
4. Tag the release on `main`: `git checkout main && git pull && git tag v<version> && git push origin v<version>`
5. Open a pull request `release/<version>` → `develop` (1 approval) and merge it, so `develop` has the same version number.

### Making a hotfix

A hotfix fixes a problem in a released version without including unfinished work from `develop`.

1. Create the hotfix branch from `main`: `git checkout main && git pull && git checkout -b hotfix/<version>`
2. Fix the problem and set `"version": "<version>"` in the affected `package.json` files.
3. Open a pull request `hotfix/<version>` → `main` (2 approvals) and merge it.
4. Tag the hotfix on `main`: `git checkout main && git pull && git tag v<version> && git push origin v<version>`
5. Open a pull request `hotfix/<version>` → `develop` (1 approval) and merge it, so the fix is also in the next release.

