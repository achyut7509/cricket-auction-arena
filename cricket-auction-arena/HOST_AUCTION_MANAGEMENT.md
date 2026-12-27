# Host-wide auction administration and creator-only deletion

## Changes
- Added `listAllAuctionsForHost`, a server function restricted to `host` and `admin` roles. It returns all non-deleted rooms regardless of public/private visibility or auction status, with summary counts.
- Updated Host > Auction Administration to use the server function instead of a client-side entity listing. Added public/private filters, status filters, search by auction name/creator/room code, and counts.
- Kept deletion available to Host/Admin on every auction in the administration list.
- Updated the delete authorization check so the auction creator is recognized from either `created_by` or `host_user_id`. Non-host users can delete only when their user ID matches one of those creator fields.
- Updated the normal Auctions page's delete visibility check to use the same creator identity rule.
- Deletion remains a logical deletion: the auction is marked `DELETED`, bidding is stopped, and an audit record is retained. It disappears from normal room lists while preserving the deletion history.

## Authorization rules
| User | Permission |
|---|---|
| Host | View and delete any public or private auction |
| Admin | View and delete any public or private auction |
| Creator | View their own auction and delete only their own auction |
| Other participant | Cannot delete another user's auction |

The server performs the permission check. Hiding the Delete button is only a UI convenience and is not the security boundary.

## Deployment
Replace the project files from this ZIP in the GitHub repository and push the commit. No D1 migration is required; the existing `AuctionDeletionAudit` entity is reused.

## Verification
- `node --check src/lib/server-fns.js`: passed.
- `npm test`: 14/14 tests passed.
- A full Vite build and live Cloudflare permission test were not run in this environment.
