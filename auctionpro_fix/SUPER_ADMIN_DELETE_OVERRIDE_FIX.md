# AuctionPro — Super Admin delete override fix

## Problem addressed
The application had a mismatch between the reserved `Host@123` identity and the backend's global administrator check. The check required the user's email to remain exactly `host@local.invalid` in addition to the reserved username and role. If the contact email changed, the authenticated account could be downgraded to a normal user in request context, causing the normal creator/status deletion restrictions to fire.

## Changes
- Super Admin identity is now verified server-side using the authenticated session user ID, the reserved username `host@123` (case-insensitive), and the persisted `GLOBAL_SUPER_ADMIN` role.
- The backend role bootstrap promotes only the reserved `host@123` username. Normal registration cannot claim this username because it requires a valid email address.
- Login and session role projection no longer depend on the mutable contact email.
- The delete server function constructs its authorization actor from the D1-verified Super Admin result, not from client-supplied role data.
- Super Admin can delete auctions in any lifecycle state and regardless of creator.
- Normal users remain restricted to deleting their own completed auctions.
- Super Admin active-room deletion still closes the room, broadcasts termination, then deletes auction-scoped records and writes the deletion audit record.
- Added regression tests for all lifecycle states, non-admin denial, email-change identity stability, and backend authorization flow.

## Verification
`node --test tests/*.test.js`

Result: 80 tests passed, 0 failed.

## Deployment note
Deploy the updated application code to the same environment as the existing AuctionPro app. The runtime D1 schema bootstrap also applies the reserved-role promotion. After deployment, sign out of `Host@123`, sign back in, and retry deletion. Existing sessions should be refreshed so the updated server-side identity projection is used.

No production D1 database was available in this local source-code task, so live deletion against production data has not been performed.
