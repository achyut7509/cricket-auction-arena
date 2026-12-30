# Live Auction Intelligence Drawer Implementation

## Changes
- Replaced the inline expandable LiveAnalytics section with a compact fixed LIVE INTELLIGENCE trigger.
- Added a right-side, viewport-bounded drawer with a dimmed backdrop, animated slide-in/out, close button, Escape handling, outside-tap close, and background scroll lock.
- Added mobile safe-area padding, dynamic viewport height, independent drawer scrolling, swipe-to-close, and right-edge swipe-to-open.
- Added Overview, Teams, Picks, and Recommendations in-drawer navigation.
- Reused the existing `LiveAnalytics` calculations and the existing `room`, `participants`, `poolStats`, `events`, and `analyticsData` props. No auction mutation, bid validation, purse deduction, or realtime subscription code was changed.

## Data and refresh behaviour
The existing room state and analytics data remain the source of truth. Since this component continues to receive those props from the existing live room state, new confirmed room/participant/analytics updates cause React to recalculate and render the drawer content without a new realtime connection.

## Verification limitation
A full production build and browser interaction tests could not be completed in this environment: dependency installation did not finish before the execution timeout, and the environment Node version is 22.16.0 while the project declares Node >=22.19.0. Please run `npm install`, `npm run build`, and the existing test suite under Node 22.19+ before deployment.
