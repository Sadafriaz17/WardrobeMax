# AGENTS.md — WardrobeMax frontend

## Ownership
- I own `/frontend` only. Never modify `/backend`, `/ml`, or `/shared/contracts`.
- `/shared/mock-data` and `/shared/contracts` are read-only references.

## Stack
- React + Vite, mobile-first (must render correctly down to 375px width).
- All data access goes through `src/services/api.js` — no component calls mock JSON directly.

## Data contract rule
- Every function in `api.js` must match the schema in `/shared/contracts` exactly.
- Each function returns mock data now, with the real `fetch()` call commented out directly beneath it, so switching to the live backend later is: delete mock line → uncomment fetch → set `VITE_API_BASE_URL`.

## Design system
- Palette: cream/ivory (#f4eee4, #ece2d2), glass surfaces (rgba(255,252,246,0.72) + backdrop-blur), ink text (#2a2118 / #7c6c5b / #a89b8a), camel/umber accents (#9c7a50 / #6b4b2e / #e7d9c4).
- Type: Fraunces (serif, italic accents) for wordmark/titles, Inter for body/UI, uppercase tracked-out eyebrow labels above section titles.
- Shape language: pill buttons/chips, 14–28px rounded corners, floating glass bottom nav (lucide-react icons: Shirt/MessageCircle/Sparkles), camel FAB with Plus icon.
- Brand name is "WardrobeMax" — do not use "Stylora" (that belongs to the Dribbble reference, not this product).

## Testing
- After scaffolding each screen, run the dev build and confirm no console errors before moving to the next screen.

---
description: WardrobeMax frontend rules
alwaysApply: true
---

# WardrobeMax frontend

## Ownership
- Only modify files under /frontend. Never touch /backend, /ml, or /shared/contracts.
- /shared/mock-data and /shared/contracts are read-only references.

## Stack
- React + Vite, mobile-first (must render correctly down to 375px width).
- All data access goes through src/services/api.js — no component calls mock JSON directly.
- Routing: react-router-dom. "/" = LandingPage, "/closet" "/stylist" "/try-on" = app shell with bottom nav.

## Data contract rule
- Every function in api.js must match the schema in /shared/contracts exactly.
- Each function returns mock data now, with the real fetch() call commented out
  directly beneath it, so switching to live backend later is: delete mock line →
  uncomment fetch → set VITE_API_BASE_URL.

## Design system
- Palette: cream/ivory (#f4eee4, #ece2d2), glass surfaces (rgba(255,252,246,0.72) + backdrop-blur),
  ink text (#2a2118 / #7c6c5b / #a89b8a), camel/umber accents (#9c7a50 / #6b4b2e / #e7d9c4).
- Type: Fraunces (serif, italic accents) for wordmark/titles, Inter for body/UI,
  uppercase tracked-out eyebrow labels above section titles.
- Shape: pill buttons/chips, 14–28px rounded corners, floating glass bottom nav
  (lucide-react icons: Shirt/MessageCircle/Sparkles), camel FAB with Plus icon.
- Brand name is "WardrobeMax" — never "Stylora" (that's a different product's identity).

## Testing
- After scaffolding or editing any screen, run the dev server and confirm no
  console errors before moving on.