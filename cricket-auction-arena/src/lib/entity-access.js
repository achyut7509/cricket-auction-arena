const READ_ACTIONS = new Set(["get", "filter", "list", "count"]);
const WRITE_ACTIONS = new Set(["create", "update", "delete", "deleteMany", "bulkCreate", "bulkUpdate"]);

/**
 * The generic entity endpoint is intentionally narrow. Auction data must be read
 * and mutated through room-scoped server functions that perform membership and
 * role checks; exposing raw entityStore methods would bypass private-room ACLs.
 */
export function canUseGenericEntityApi(user, entity, action) {
    const role = String(user?.role || "").toUpperCase();
    if (entity === "PlayerMaster" && READ_ACTIONS.has(action)) return true;
    if (!user) return false;
    if (entity === "AuctionRoom" && action === "count") return role === "GLOBAL_SUPER_ADMIN";
    if (entity === "PlayerMaster" && WRITE_ACTIONS.has(action)) {
        return role === "ADMIN" || role === "GLOBAL_SUPER_ADMIN";
    }
    return false;
}
