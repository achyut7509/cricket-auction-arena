# Quick bid cards and timer correction

## Visible quick-bid cards
The open-bidding console now always renders three explicit cards for bidders and spectators. Each card contains three values calculated from the current accepted bid (or the lot base price before the first bid) and the configured room increment:

- Card 1: reference + 0, 1, 2 increments
- Card 2: reference + 1, 2, 3 increments
- Card 3: reference + 2, 3, 4 increments

Spectators see the same values in read-only mode. Bidder buttons submit the exact displayed value and remain disabled when the value is no longer valid or exceeds the bidder's affordability cap. The UI does not optimistically change the card state; the existing server response and room broadcast supply the accepted state.

## Timer correction
The server deadline helper now requires a positive remaining time and remaining time <= 15 seconds before applying an extension. A bid at 48 seconds, 20 seconds, or any time above 15 seconds leaves the original deadline unchanged. An accepted bid in the final 15 seconds sets the deadline to server acceptance time + 15 seconds. Existing server-side bid validation rejects expired bids before calling this helper.

## Deployment
Replace the repository with this project version and push the commit to the GitHub branch connected to the Cloudflare Worker. Confirm the deployed commit/build is the latest one. The screenshot provided showed the previous `Suggested bids`/`+5x` interface, which is not the updated three-card UI. A hard refresh after deployment may be needed to clear cached assets.

No D1 migration or new API/table is required.
