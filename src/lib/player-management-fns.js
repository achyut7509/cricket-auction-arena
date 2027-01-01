import { createServerFn } from "@tanstack/react-start";
import { createServerOnlyFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "@/lib/auth-middleware";
import { isRefreshableSnapshotStatus, projectPlayerSnapshotAttributes } from "@/lib/player-attributes";

const dbServer = createServerOnlyFn(async () => import("@/lib/db.server"));
const publishRoomUpdate = async (...args) => (await dbServer()).publishRoomUpdate(...args);
const activeAuctionStatuses = ["WAITING", "READY", "AUCTION_LIVE", "AUCTION_PAUSED", "AUCTION_HELD"];

const nullableNumber = z.number().finite().nullable().optional();
const nullableInteger = z.number().finite().int().nullable().optional();
const importedValue = z.union([z.string(), z.number().finite(), z.boolean(), z.null()]);
const playerSchema = z.object({
  full_name: z.string().trim().min(1).max(120),
  not_outs: nullableInteger, runs: nullableInteger, highest: nullableInteger,
  batting_avg: nullableNumber, batting_sr: nullableNumber, thirties: nullableInteger,
  fifties: nullableInteger, hundreds: nullableInteger, fours: nullableInteger, sixes: nullableInteger, ducks: nullableInteger,
  wickets: nullableInteger, bowling_best: z.string().max(40).nullable().optional(),
  three_wickets: nullableInteger, five_wickets: nullableInteger, economy: nullableNumber,
  bowling_sr: nullableNumber, bowling_avg: nullableNumber, captaincy_matches: nullableInteger,
  captaincy_win_percentage: nullableNumber, base_price: z.number().finite().min(0),
  catches: nullableInteger, stumpings: nullableInteger, run_outs: nullableInteger,
  balls_faced: nullableInteger, innings: nullableInteger, seasons_played_count: nullableInteger,
  recent_performance_score: nullableNumber, recent_form_score: nullableNumber, last_5_matches_score: nullableNumber,
  nationality: z.string().max(120).nullable().optional(),
  playing_role: z.string().max(120).nullable().optional(),
  batting_style: z.string().max(120).nullable().optional(),
  bowling_style: z.string().max(120).nullable().optional(),
  previous_team: z.string().max(160).nullable().optional(),
  matches: nullableInteger,
  experience: nullableNumber,
  player_of_match_awards: nullableInteger,
  custom_attributes: z.record(z.string(), importedValue).optional(),
});

async function requireHost(context) {
  if (context.user?.role !== "GLOBAL_SUPER_ADMIN") {
    throw Object.assign(new Error("Host access required."), { status: 403 });
  }
  return context.user;
}
function keyFor(name) {
  return String(name).normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}
function cleanPlayer(input) {
  const parsed = playerSchema.parse(input);
  const result = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (value !== undefined) result[key] = value;
  }
  return result;
}

async function refreshOpenAuctionPlayerSnapshots(db, players, user) {
  const byPlayerKey = new Map((players || []).filter((player) => player.player_key).map((player) => [player.player_key, player]));
  if (!byPlayerKey.size) return { roomsRefreshed: 0, playersRefreshed: 0, errors: [] };
  const roomPages = await Promise.all(activeAuctionStatuses.map((status) =>
    db.entities.AuctionRoom.filter({ status }, { limit: 500 }),
  ));
  const rooms = [...new Map(roomPages.flatMap((page) => page.items || page).map((room) => [room.id, room])).values()];
  let roomsRefreshed = 0;
  let playersRefreshed = 0;
  const errors = [];

  for (const room of rooms) {
    try {
      const poolPage = await db.entities.AuctionPlayerPool.filter({ room_id: room.id }, { limit: 10000 });
      const updates = (poolPage.items || poolPage)
        .filter((poolPlayer) =>
          isRefreshableSnapshotStatus(poolPlayer.status)
          && byPlayerKey.has(poolPlayer.player_key),
        )
        .map((poolPlayer) => ({
          id: poolPlayer.id,
          ...projectPlayerSnapshotAttributes(byPlayerKey.get(poolPlayer.player_key)),
        }));
      if (!updates.length) continue;

      for (let i = 0; i < updates.length; i += 100) {
        await db.entities.AuctionPlayerPool.bulkUpdate(updates.slice(i, i + 100));
      }

      const latestRoom = await db.entities.AuctionRoom.get(room.id);
      const eventSequence = Number(latestRoom?.event_sequence || 0) + 1;
      const timestamp = Date.now();
      await db.entities.AuctionRoom.update(room.id, {
        event_sequence: eventSequence,
        last_event_at: timestamp,
      });
      await db.entities.AuctionEvent.create({
        room_id: room.id,
        event_type: "player_data_updated",
        message: "Imported player attributes refreshed for unsold lots",
        actor_name: user.full_name || user.email,
        event_id: crypto.randomUUID(),
        event_sequence: eventSequence,
        auction_version: Number(latestRoom?.auction_version || 0),
        server_timestamp: timestamp,
      });
      const published = await publishRoomUpdate(room.room_code, {
        type: "player_data_updated",
        refresh: true,
        serverNow: timestamp,
      });
      if (!published) throw new Error("Room refresh notification could not be published.");
      roomsRefreshed++;
      playersRefreshed += updates.length;
    } catch (error) {
      errors.push({ roomCode: room.room_code, message: error.message || "Could not refresh the active auction snapshot." });
    }
  }
  return { roomsRefreshed, playersRefreshed, errors };
}

export const listManagedPlayers = createServerFn({method:"GET"})
  .middleware([requireUser]).handler(async ({context}) => {
    await requireHost(context);
    const db=context.getDB().asServiceRole;
    const page=await db.entities.PlayerMaster.list({sort:"full_name",limit:10000});
    const historyPage=await db.entities.ImportHistory.list({sort:"-created_date",limit:100});
    return {
      players:(page.items||page).filter(p=>p.is_archived!==true),
      history:historyPage.items||historyPage
    };
  });

export const saveManagedPlayer = createServerFn({method:"POST"})
  .middleware([requireUser]).validator(z.object({id:z.string().optional(), player:playerSchema}))
  .handler(async ({data,context}) => {
    const user=await requireHost(context); const db=context.getDB().asServiceRole;
    const player=cleanPlayer(data.player);
    if(data.id) {
      const old=await db.entities.PlayerMaster.get(data.id);
      if(!old || old.is_archived) return {ok:false,error:"Player not found."};
      const history=await db.entities.ImportHistory.create({
        import_type:"player_edit", mode:"update", file_name:"Manual player edit",
        administrator_id:user.id, administrator_email:user.email, successful_rows:1,
        rejected_rows:0, duplicate_rows:0, previous_values:playerSchema.partial().parse(Object.fromEntries(Object.keys(player).map(k=>[k,old[k]??null]))),
        updated_values:player, created_by:user.email, imported_at:new Date().toISOString()
      });
      await db.entities.PlayerMaster.update(data.id,{...player,updated_by:user.email,updated_at:new Date().toISOString()});
      const snapshotRefresh = await refreshOpenAuctionPlayerSnapshots(db, [{ ...old, ...player }], user);
      if(snapshotRefresh.errors.length) {
        await db.entities.ImportHistory.update(history.id,{status:"partial",snapshot_refresh_errors:snapshotRefresh.errors});
      } else {
        await db.entities.ImportHistory.update(history.id,{rooms_refreshed:snapshotRefresh.roomsRefreshed,players_refreshed:snapshotRefresh.playersRefreshed});
      }
      return {ok:true,id:data.id,auditId:history.id,...snapshotRefresh};
    }
    const all=await db.entities.PlayerMaster.filter({full_name:player.full_name},{limit:100});
    const duplicate=(all.items||all).find(p=>p.is_archived!==true);
    if(duplicate) return {ok:false,error:"A player with this name already exists. Edit the existing record instead."};
    const id=crypto.randomUUID();
    await db.entities.PlayerMaster.create({
      ...player,id,player_key:`${keyFor(player.full_name)}-${id.slice(0,8)}`,
      player_id:id,is_active:true,is_archived:false,statistics_source:"host-managed",
      created_by:user.email,updated_by:user.email,updated_at:new Date().toISOString()
    });
    return {ok:true,id};
  });

export const importManagedPlayers = createServerFn({method:"POST"})
  .middleware([requireUser]).validator(z.object({
    fileName:z.string().max(200).default("players.csv"),
    rows:z.array(z.object({row:z.number().int().positive(),values:playerSchema})).max(5000),
    duplicates:z.enum(["skip","update"]).default("skip")
  })).handler(async ({data,context})=>{
    const user=await requireHost(context); const db=context.getDB().asServiceRole;
    const all=await db.entities.PlayerMaster.list({limit:10000});
    const byName=new Map((all.items||all).filter(p=>p.is_archived!==true).map(p=>[String(p.full_name||"").trim().toLowerCase(),p]));
    let created=0,updated=0,skipped=0; const rejected=[],updatedMasters=[];
    for(let i=0;i<data.rows.length;i+=100){
      const creates=[], updates=[];
      for(const entry of data.rows.slice(i,i+100)){
        try {
          const p=cleanPlayer(entry.values); const name=p.full_name.toLowerCase(); const old=byName.get(name);
          if(old){
            if(data.duplicates==="skip"){skipped++;continue;}
            const updatedMaster={
              ...old,...p,
              custom_attributes:{...(old.custom_attributes||{}),...(p.custom_attributes||{})},
              updated_by:user.email,updated_at:new Date().toISOString()
            };
            updates.push({
              id:old.id,...updatedMaster
            });
            updatedMasters.push(updatedMaster);
            byName.set(name,updatedMaster);
            updated++; continue;
          }
          const id=crypto.randomUUID();
          const fresh={...p,id,player_key:`${keyFor(p.full_name)}-${id.slice(0,8)}`,player_id:id,
            is_active:true,is_archived:false,statistics_source:"host-managed",created_by:user.email,updated_by:user.email};
          creates.push(fresh); byName.set(name,fresh); created++;
        } catch(e){rejected.push({row:entry.row,reason:e.message});}
      }
      if(creates.length) await db.entities.PlayerMaster.bulkCreate(creates);
      if(updates.length) await db.entities.PlayerMaster.bulkUpdate(updates);
    }
    const snapshotRefresh=await refreshOpenAuctionPlayerSnapshots(db,updatedMasters,user);
    await db.entities.ImportHistory.create({
      administrator_id:user.id,administrator_email:user.email,file_name:data.fileName,
      import_type:"host_player_master",mode:data.duplicates,successful_rows:created+updated,
      updated_rows:updated,rejected_rows:rejected.length,duplicate_rows:skipped,
      rejected_preview:rejected.slice(0,100).map(r=>`Row ${r.row}: ${r.reason}`),
      rooms_refreshed:snapshotRefresh.roomsRefreshed,
      players_refreshed:snapshotRefresh.playersRefreshed,
      snapshot_refresh_errors:snapshotRefresh.errors,
      imported_at:new Date().toISOString(),status:rejected.length||snapshotRefresh.errors.length?"partial":"success"
    });
    return {ok:true,created,updated,skipped,rejected,...snapshotRefresh};
  });

export const archiveManagedPlayer = createServerFn({method:"POST"})
 .middleware([requireUser]).validator(z.object({id:z.string()}))
 .handler(async({data,context})=>{
   const user=await requireHost(context); const db=context.getDB().asServiceRole;
   const p=await db.entities.PlayerMaster.get(data.id); if(!p)return {ok:false,error:"Player not found."};
   const pool=await db.entities.AuctionPlayerPool.filter({player_key:p.player_key},{limit:1000});
   if((pool.items||pool).some(x=>["available","nominated","sold"].includes(x.status))) {
     await db.entities.PlayerMaster.update(p.id,{is_archived:true,is_active:false,updated_by:user.email});
     return {ok:true,archived:true,message:"Player archived to preserve auction history."};
   }
   await db.entities.PlayerMaster.update(p.id,{is_archived:true,is_active:false,updated_by:user.email});
   return {ok:true,archived:true};
 });

export const bulkSetBasePrice = createServerFn({method:"POST"})
 .middleware([requireUser]).validator(z.object({ids:z.array(z.string()).min(1).max(500),base_price:z.number().finite().min(0)}))
 .handler(async({data,context})=>{
   const user=await requireHost(context); const db=context.getDB().asServiceRole;
   const rows=await Promise.all(data.ids.map(id=>db.entities.PlayerMaster.get(id)));
   const updates=rows.filter(Boolean).map(p=>({id:p.id,base_price:data.base_price,updated_by:user.email,updated_at:new Date().toISOString()}));
   await db.entities.PlayerMaster.bulkUpdate(updates);
   await db.entities.ImportHistory.create({
     administrator_id:user.id,administrator_email:user.email,file_name:"Bulk Base Price Update",
     import_type:"player_bulk_edit",mode:"update",successful_rows:updates.length,rejected_rows:0,
     duplicate_rows:0,updated_values:{base_price:data.base_price,player_ids:updates.map(x=>x.id)},
     imported_at:new Date().toISOString(),status:"success"
   });
   return {ok:true,updated:updates.length};
 });

export const bulkArchiveManagedPlayers = createServerFn({method:"POST"})
 .middleware([requireUser]).validator(z.object({ids:z.array(z.string()).min(1).max(500)}))
 .handler(async({data,context})=>{
   const user=await requireHost(context); const db=context.getDB().asServiceRole;
   let archived=0;
   for(const id of data.ids){
     const p=await db.entities.PlayerMaster.get(id); if(!p)continue;
     await db.entities.PlayerMaster.update(id,{is_archived:true,is_active:false,updated_by:user.email,updated_at:new Date().toISOString()});
     archived++;
   }
   await db.entities.ImportHistory.create({
     administrator_id:user.id,administrator_email:user.email,file_name:"Bulk player archive",
     import_type:"player_bulk_archive",mode:"archive",successful_rows:archived,rejected_rows:0,
     duplicate_rows:0,imported_at:new Date().toISOString(),status:"success"
   });
   return {ok:true,archived};
 });

// Permanently removes selected player-master rows from the bound Cloudflare D1 database.
// Auction room/pool/bid history is intentionally retained so completed and active
// auction records are not silently destroyed.
export const bulkDeleteManagedPlayers = createServerFn({method:"POST"})
 .middleware([requireUser]).validator(z.object({ids:z.array(z.string().min(1)).min(1).max(500)}))
 .handler(async({data,context})=>{
   const user=await requireHost(context); const db=context.getDB().asServiceRole;
   const uniqueIds=[...new Set(data.ids)];
   const players=await Promise.all(uniqueIds.map(id=>db.entities.PlayerMaster.get(id)));
   const existing=players.filter(Boolean);
   let deleted=0;
   for(const player of existing){
     await db.entities.PlayerMaster.delete(player.id);
     deleted++;
   }
   await db.entities.ImportHistory.create({
     administrator_id:user.id,administrator_email:user.email,
     file_name:"Permanent bulk player deletion",import_type:"player_bulk_delete",
     mode:"hard_delete",successful_rows:deleted,rejected_rows:uniqueIds.length-deleted,
     duplicate_rows:0,deleted_player_ids:existing.map(p=>p.id),
     deleted_player_names:existing.map(p=>p.full_name),
     imported_at:new Date().toISOString(),status:"success"
   });
   return {ok:true,deleted,notFound:uniqueIds.length-deleted};
 });
