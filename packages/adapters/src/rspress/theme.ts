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
  --rp-c-brand: #5de0dc;
  --rp-c-brand-light: #8af0eb;
  --rp-c-brand-lighter: #163b43;
  --rp-c-brand-dark: #35c2c3;
  --rp-c-brand-darker: #26a5aa;
  --rp-c-brand-tint: rgba(93, 224, 220, 0.13);
  --rp-c-bg: #0b111b;
  --rp-c-bg-soft: #111a27;
  --rp-c-bg-mute: #182333;
  --rp-c-bg-alt: #0e1622;
  --rp-c-divider-light: rgba(184, 207, 224, 0.11);
  --rp-c-text-0: #f4f7fb;
  --rp-c-text-1: #e4ebf3;
  --rp-c-text-2: #a6b5c6;
  --rp-home-hero-secondary-color: #a99cff;
  --rp-home-hero-title-bg: linear-gradient(115deg, #5de0dc 8%, #a99cff 92%);
  --rp-home-background-bg:
    radial-gradient(42% 38% at 90% 4%, rgba(41, 151, 157, 0.2), transparent 74%),
    radial-gradient(38% 36% at 8% 16%, rgba(108, 99, 255, 0.16), transparent 72%),
    linear-gradient(180deg, #0b111b 0%, #0d1420 58%, #101824 100%);
  --rp-home-feature-bg: linear-gradient(145deg, rgba(20, 32, 47, 0.96), rgba(16, 25, 38, 0.9));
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

.rp-doc-layout__sidebar {
  background: color-mix(in srgb, var(--rp-c-bg) 94%, transparent);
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
}

.rp-home-hero__tagline {
  max-width: 42rem;
  line-height: 1.75;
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
  box-shadow: var(--rp-shadow-3);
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

@media (prefers-reduced-motion: reduce) {
  .rp-home-feature__card {
    transition: none;
  }

  .rp-home-feature__card:hover {
    transform: none;
  }
}
`;
