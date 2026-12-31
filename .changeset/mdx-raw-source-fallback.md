---
"@darkly/adapters": patch
---

Fall back to rendering failing MDX pages as plain Markdown instead of aborting the Rspress build, and replace unresolved MDX imports in any source with safe string placeholders that preserve children in JSX, template literals, and named calls.
