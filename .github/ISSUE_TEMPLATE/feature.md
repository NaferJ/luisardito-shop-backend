---
name: Feature request
about: Describe a feature and the problem it would solve.
---

## What

<!-- What needs to be built? Name the endpoint, service, model, or feature
     concretely (e.g. expose subscription_duration_months in the leaderboard
     response, add a /api/promociones/:id/restore endpoint, new Kick webhook
     handler). -->

## Why

<!-- The motivation / user need. Link the Linear issue, related PR, frontend
     consumer, or context if relevant. If this unblocks a frontend issue,
     note it here (e.g. "Unblocks luisardito-shop-frontend#NN"). -->

## Scope

<!-- Bullet list of what is included in this issue. Be concrete about
     endpoints, services, models, migrations, and response shapes. -->

-
-
-

## Non-goals

<!-- What is explicitly NOT included. Call out endpoints, services, models,
     migrations, or frontend changes that will not be touched. -->

-
-

## Blocked on

<!-- Optional. Dependencies, frontend changes, Kick/Discord API access,
     database migrations, or decisions that must land before this can start.
     Remove this section if nothing is blocking. -->

-

## Verification (local gates — all must be green)

- `npm ci`
- `npm run format:check`
- `npm run lint`
- `npm run typecheck`
- `npm run build`
- `npm test`
