export const darklyThemeCss = String.raw`
:root {
  --rp-c-brand: #087e8b;
  --rp-c-brand-light: #22a6b3;
  --rp-c-brand-lighter: #bdebf0;
  --rp-c-brand-dark: #086b78;
  --rp-c-brand-darker: #075660;
  --rp-c-brand-tint: rgba(8, 126, 139, 0.11);
  --rp-c-bg: #f6f8fb;
  --rp-c-bg-soft: #ffffff;
  --rp-c-bg-mute: #edf2f7;
  --rp-c-bg-alt: #f8fafc;
  --rp-c-divider-light: rgba(15, 23, 42, 0.09);
  --rp-c-text-0: #111827;
  --rp-c-text-1: #1f2937;
  --rp-c-text-2: #526174;
  --rp-home-hero-secondary-color: #6c63ff;
  --rp-home-hero-title-bg: linear-gradient(115deg, #087e8b 8%, #5865d8 92%);
  --rp-home-background-bg:
    radial-gradient(42% 38% at 90% 4%, rgba(34, 166, 179, 0.14), transparent 74%),
    radial-gradient(38% 36% at 8% 16%, rgba(108, 99, 255, 0.1), transparent 72%),
    linear-gradient(180deg, #f7fbfd 0%, #f6f8fb 58%, #ffffff 100%);
  --rp-home-feature-bg: linear-gradient(145deg, #ffffff 0%, rgba(248, 250, 252, 0.86) 100%);
  --rp-radius: 1rem;
  --rp-radius-small: 0.65rem;
  --rp-radius-large: 1.35rem;
  --rp-font-family-base: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont,
    "Segoe UI", sans-serif;
}

.dark {
  --rp-c-brand: #66f0df;
  --rp-c-brand-light: #a1fff2;
  --rp-c-brand-lighter: #204c59;
  --rp-c-brand-dark: #47d8d7;
  --rp-c-brand-darker: #32b8c0;
  --rp-c-brand-tint: rgba(102, 240, 223, 0.14);
  --rp-c-bg: #121b35;
  --rp-c-bg-soft: #192541;
  --rp-c-bg-mute: #243354;
  --rp-c-bg-alt: #151f3a;
  --rp-c-divider-light: rgba(164, 186, 255, 0.16);
  --rp-c-text-0: #f7f7ff;
  --rp-c-text-1: #e8edff;
  --rp-c-text-2: #b2bfdc;
  --rp-home-hero-secondary-color: #c09bff;
  --rp-home-hero-title-bg: linear-gradient(112deg, #66f0df 4%, #8b8dff 58%, #ff78bd 100%);
  --rp-home-background-bg:
    radial-gradient(42% 38% at 88% 6%, rgba(57, 225, 213, 0.25), transparent 74%),
    radial-gradient(39% 40% at 8% 18%, rgba(143, 104, 255, 0.26), transparent 72%),
    radial-gradient(35% 34% at 78% 82%, rgba(255, 91, 174, 0.11), transparent 76%),
    linear-gradient(135deg, #121b35 0%, #1a2346 48%, #173748 100%);
  --rp-home-feature-bg: linear-gradient(145deg, rgba(30, 43, 73, 0.96), rgba(23, 36, 63, 0.9));
  --rp-code-block-bg: rgba(20, 31, 57, 0.94);
  --rp-code-title-bg: rgba(36, 51, 84, 0.94);
  --rp-code-block-border: 1px solid rgba(164, 186, 255, 0.16);
  --rp-code-block-shadow: 0 16px 42px rgba(4, 10, 30, 0.24);
}

.dark body {
  background-color: var(--rp-c-bg);
  background-image:
    linear-gradient(rgba(157, 176, 255, 0.035) 1px, transparent 1px),
    linear-gradient(90deg, rgba(157, 176, 255, 0.035) 1px, transparent 1px),
    radial-gradient(ellipse at 8% 8%, rgba(137, 99, 255, 0.16), transparent 34rem),
    radial-gradient(ellipse at 94% 12%, rgba(53, 218, 205, 0.14), transparent 32rem),
    radial-gradient(ellipse at 84% 88%, rgba(255, 91, 174, 0.07), transparent 38rem),
    linear-gradient(135deg, #121b35 0%, #192342 52%, #15313f 100%);
  background-attachment: fixed;
  background-size:
    52px 52px,
    52px 52px,
    auto,
    auto,
    auto,
    auto;
}

body {
  font-family: var(--rp-font-family-base);
}

.rp-nav {
  background: color-mix(in srgb, var(--rp-c-bg) 84%, transparent) !important;
  border-bottom-color: var(--rp-c-divider-light);
  backdrop-filter: blur(18px);
}

.rp-nav__title__link {
  font-weight: 700;
  letter-spacing: -0.035em;
}

.rp-nav__title__link > span {
  color: var(--rp-c-brand);
  font-family: var(--rp-font-family-mono);
  font-size: 0.76rem;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.rp-doc-layout__sidebar {
  background: color-mix(in srgb, var(--rp-c-bg) 86%, transparent);
  backdrop-filter: blur(16px);
}

.rp-sidebar-item--active,
.rp-sidebar-item--active:hover {
  border-radius: var(--rp-radius-small);
}

.rp-home-hero {
  margin-block: clamp(3rem, 8vw, 6rem) 3rem;
}

.rp-home-hero__container {
  gap: 1.35rem;
}

.rp-home-hero__badge {
  color: var(--rp-c-brand);
  font-family: var(--rp-font-family-mono);
  text-transform: uppercase;
  letter-spacing: 0.1em;
  font-size: 0.72rem;
}

.rp-home-hero__title {
  font-size: clamp(3rem, 8vw, 5.5rem);
  font-weight: 750;
  letter-spacing: -0.065em;
}

.rp-home-hero__title-brand {
  width: auto;
  text-transform: uppercase;
}

.rp-home-hero__tagline {
  max-width: 42rem;
  line-height: 1.75;
}

.rp-home-hero__action {
  padding-inline: 1.75rem;
}

.rp-home-feature {
  gap: 1rem;
  padding: 1.25rem;
}

.rp-home-feature__card {
  border-radius: var(--rp-radius-large);
  box-shadow: var(--rp-shadow-2);
  padding: 1.6rem;
}

.rp-home-feature__card:hover {
  transform: translateY(-3px);
  border-color: var(--rp-c-brand);
  box-shadow: var(--rp-shadow-3);
}

.dark .rp-home-feature__card:hover {
  border-color: rgba(102, 240, 223, 0.58);
  box-shadow: 0 18px 48px rgba(4, 10, 30, 0.3), 0 0 28px rgba(102, 240, 223, 0.12);
}

.rp-home-feature__icon {
  color: var(--rp-c-brand);
  border-color: var(--rp-c-divider-light);
  border-radius: var(--rp-radius);
}

.rp-doc :where(h1, h2, h3) {
  letter-spacing: -0.035em;
}

.rp-doc .rp-codeblock {
  box-shadow: var(--rp-shadow-2);
}

.darkly-missing-mdx-component {
  margin-block: 1rem;
  padding: 0.85rem 1rem;
  border: 1px dashed color-mix(in srgb, var(--rp-c-brand) 55%, var(--rp-c-divider-light));
  border-radius: var(--rp-radius);
  background: color-mix(in srgb, var(--rp-c-brand) 7%, var(--rp-c-bg-soft));
}

.darkly-missing-mdx-component__label {
  color: var(--rp-c-brand-dark);
  font-family: var(--rp-font-family-mono);
  font-size: 0.72rem;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.dark .darkly-missing-mdx-component__label {
  color: var(--rp-c-brand-light);
}

.darkly-missing-mdx-component__content {
  margin-top: 0.55rem;
}

.darkly-audience {
  display: inline-flex;
  align-items: center;
  gap: 0.2rem;
  padding: 0.22rem;
  border: 1px solid var(--rp-c-divider-light);
  border-radius: 999px;
  background: color-mix(in srgb, var(--rp-c-bg-soft) 88%, transparent);
  box-shadow: var(--rp-shadow-1);
  white-space: nowrap;
}

.rp-nav .darkly-audience {
  margin-inline: 0.25rem 0.75rem;
}

.rp-nav-screen .darkly-audience {
  flex-wrap: wrap;
  justify-content: center;
  margin: 0 0 0.75rem;
  white-space: normal;
}

.darkly-audience__label {
  padding-inline: 0.45rem 0.25rem;
  color: var(--rp-c-text-2);
  font-family: var(--rp-font-family-mono);
  font-size: 0.62rem;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.darkly-audience__button {
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--rp-c-text-2);
  cursor: pointer;
  font: inherit;
  font-size: 0.72rem;
  font-weight: 600;
  padding: 0.28rem 0.6rem;
  transition:
    background-color 0.15s ease,
    color 0.15s ease;
}

.darkly-audience__button:hover {
  color: var(--rp-c-text-0);
}

.darkly-audience__button--active {
  background: var(--rp-c-brand);
  color: #ffffff;
}

.dark .darkly-audience__button--active {
  color: #10233a;
}

[data-darkly-audience-hidden="true"] {
  display: none !important;
}

.darkly-audience-empty {
  margin: 0.5rem 0;
  padding: 0.75rem 0.85rem;
  border: 1px dashed var(--rp-c-divider-light);
  border-radius: var(--rp-radius-small);
  background: var(--rp-c-bg-soft);
  color: var(--rp-c-text-2);
  font-size: 0.8rem;
}

.darkly-page-meta {
  display: flex;
  justify-content: flex-end;
  padding: 0.65rem 0 0;
}

.darkly-page-meta__details {
  position: relative;
  max-width: 100%;
}

.darkly-page-meta__summary {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  max-width: 100%;
  padding: 0.32rem 0.65rem;
  border: 1px solid var(--rp-c-divider-light);
  border-radius: 999px;
  background: color-mix(in srgb, var(--rp-c-bg-soft) 90%, transparent);
  box-shadow: var(--rp-shadow-1);
  color: var(--rp-c-text-2);
  cursor: pointer;
  font-size: 0.74rem;
  list-style: none;
  white-space: nowrap;
}

.darkly-page-meta__summary::-webkit-details-marker {
  display: none;
}

.darkly-page-meta__summary::after {
  content: "▾";
  color: var(--rp-c-brand);
  font-size: 0.68rem;
}

.darkly-page-meta__details[open] .darkly-page-meta__summary::after {
  content: "▴";
}

.darkly-page-meta__summary:hover {
  border-color: var(--rp-c-brand);
  color: var(--rp-c-text-0);
}

.darkly-page-meta__label {
  color: var(--rp-c-brand-dark);
  font-family: var(--rp-font-family-mono);
  font-size: 0.62rem;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.dark .darkly-page-meta__label {
  color: var(--rp-c-brand-light);
}

.darkly-page-meta__path {
  overflow: hidden;
  max-width: 20rem;
  text-overflow: ellipsis;
}

.darkly-page-meta__commit {
  color: var(--rp-c-text-1);
  font-family: var(--rp-font-family-mono);
  font-size: 0.68rem;
}

.darkly-page-meta__panel {
  position: absolute;
  top: calc(100% + 0.4rem);
  right: 0;
  z-index: 30;
  width: min(28rem, calc(100vw - 2rem));
  padding: 0.85rem;
  border: 1px solid var(--rp-c-divider-light);
  border-radius: var(--rp-radius);
  background: var(--rp-c-bg-soft);
  box-shadow: var(--rp-shadow-3);
  color: var(--rp-c-text-1);
  font-size: 0.78rem;
}

.darkly-page-meta__facts {
  display: grid;
  gap: 0.45rem;
  margin: 0;
}

.darkly-page-meta__fact {
  display: grid;
  grid-template-columns: 4.5rem minmax(0, 1fr);
  gap: 0.5rem;
  align-items: baseline;
}

.darkly-page-meta__fact dt {
  color: var(--rp-c-text-2);
  font-family: var(--rp-font-family-mono);
  font-size: 0.62rem;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}

.darkly-page-meta__fact dd {
  margin: 0;
  overflow-wrap: anywhere;
}

.darkly-page-meta__fact a {
  color: var(--rp-c-brand-dark);
  text-decoration: none;
}

.darkly-page-meta__fact a:hover {
  text-decoration: underline;
}

.dark .darkly-page-meta__fact a {
  color: var(--rp-c-brand-light);
}

.darkly-page-meta__fact code {
  font-family: var(--rp-font-family-mono);
  font-size: 0.72rem;
}

.darkly-page-meta__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
  margin-top: 0.75rem;
  padding-top: 0.7rem;
  border-top: 1px solid var(--rp-c-divider-light);
}

.darkly-page-meta__action {
  display: inline-flex;
  align-items: center;
  padding: 0.28rem 0.58rem;
  border: 1px solid var(--rp-c-divider-light);
  border-radius: 999px;
  background: var(--rp-c-bg-alt);
  color: var(--rp-c-text-1);
  cursor: pointer;
  font-family: inherit;
  font-size: 0.7rem;
  font-weight: 600;
  line-height: inherit;
  text-decoration: none;
  transition:
    border-color 0.15s ease,
    color 0.15s ease;
}

.darkly-page-meta__action:hover {
  border-color: var(--rp-c-brand);
  color: var(--rp-c-brand-dark);
}

.dark .darkly-page-meta__action:hover {
  color: var(--rp-c-brand-light);
}

@media (max-width: 640px) {
  .rp-nav-screen .darkly-audience {
    max-width: 100%;
  }

  .darkly-audience__label {
    display: none;
  }

  .darkly-page-meta__path {
    max-width: 11rem;
  }
}

@media (prefers-reduced-motion: reduce) {
  .rp-home-feature__card {
    transition: none;
  }

  .rp-home-feature__card:hover {
    transform: none;
  }
}
`;
