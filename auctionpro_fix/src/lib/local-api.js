import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { getRequest } from '@tanstack/react-start/server';
import { canUseGenericEntityApi } from './entity-access';

export const entityCall = createServerFn({method:'POST'}).validator(z.object({entity:z.string(),action:z.string(),args:z.array(z.any()).default([])})).handler(async ({data})=>{
  const { entityStore, getCurrentUser } = await import('./db.server');
  const user=await getCurrentUser(getRequest());
  const store=entityStore().entities; const target=store[data.entity];
  if(!target) throw new Error('Unknown data entity');
  if(!canUseGenericEntityApi(user,data.entity,data.action)) throw Object.assign(new Error('This database operation is not available through the generic entity API.'),{status:user?403:401});
  if(typeof target[data.action]!=='function') throw new Error('Unsupported database operation');
  return await target[data.action](...data.args);
});
export const authMe = createServerFn({method:'GET'}).handler(async()=>{const {getCurrentUser}=await import('./db.server');return {user:await getCurrentUser(getRequest())};});
export const authLogin = createServerFn({method:'POST'}).validator(z.object({identifier:z.string().min(1).max(254),password:z.string()})).handler(async({data})=>{const {loginUser}=await import('./db.server');return loginUser(data.identifier,data.password);});
export const authRegister = createServerFn({method:'POST'}).validator(z.object({email:z.string(),password:z.string(),displayName:z.string().optional()})).handler(async({data})=>{const {registerUser}=await import('./db.server');return registerUser(data.email,data.password,data.displayName);});
export const authLogout = createServerFn({method:'POST'}).handler(async()=>{const {revokeSession}=await import('./db.server');await revokeSession(getRequest());return {success:true};});
