# Room render runtime error fix — 29 December 2026

## Root cause found and fixed
`src/components/auction/BidConsole.jsx` derived `closed` from `holdActive` before
the `const holdActive` declaration. JavaScript's temporal dead zone causes a
runtime ReferenceError (`Cannot access 'oe' before initialization` after
production minification).

The hold state is now initialized before `closed` and `disabled` are derived.
Auction rules, bid validation, hold duration, and server-side bidding operations
were not changed.

## Regression protection
Added `tests/room-render-regression.test.js`, which verifies the initialization
order to prevent this exact regression.

## Verification
- `npm test`: PASS — 49 tests, 0 failures.
- Full Vite production build: NOT RUN. Dependencies are not installed in this
  environment, and the available Node.js runtime is 22.16.0 while this project
  requires Node.js >=22.19.0.
- Live Cloudflare deployment/browser verification: NOT RUN. No production
  credentials or live browser session were supplied.

## Deployment
Use Node.js 22.19 or newer, install dependencies with `npm ci`, run `npm run
build`, then deploy through the project's normal Cloudflare release process.
The ZIP contains source changes only; it does not deploy to the live website.
