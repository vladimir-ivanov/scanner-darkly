---
"@darkly/cli": minor
---

Store cached Git source checkouts in the platform per-user cache directory instead of the project `.darkly` directory, add `source_cache_dir` and `DARKLY_SOURCE_CACHE_DIR` overrides, coordinate concurrent cache updates with per-entry locks, and add `darkly clean --sources` for removing cached checkouts.
