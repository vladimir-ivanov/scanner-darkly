---
"@darkly/core": patch
"@darkly/adapters": patch
"@darkly/cli": patch
---

Render placeholders for undefined MDX components instead of failing page rendering, including components inside MDX expressions and exported helpers, and report `mdx/missing-component` warnings in `scan` and the generated Audit page. Remote MDX component fallbacks now support member component references such as `<Icons.Warning />`.
