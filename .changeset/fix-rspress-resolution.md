---
"@darkly/adapters": patch
---

Resolve `@rspress/core` from Scanner Darkly's installation when loading generated Rspress configs, so `npx` and other installs outside the package directory can build sites without a local Rspress dependency.
