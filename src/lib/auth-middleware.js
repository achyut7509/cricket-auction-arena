import { createMiddleware } from '@tanstack/react-start';
import { getRequest, setResponseStatus } from '@tanstack/react-start/server';
// Database modules are loaded only inside server middleware callbacks. This
// module is also imported by client-facing server-function declarations.
const withDatabase=async(next,request=getRequest())=>{
  const { entityStore } = await import('./db.server');
  return next({context:{getDB:()=>entityStore(),request}});
};
export const authMiddleware=createMiddleware({type:'function'}).client(async({next})=>{const token=typeof window!=='undefined'?localStorage.getItem('arena_access_token'):null;return next({headers:token?{Authorization:`Bearer ${token}`}:{}});}).server(async({next,request})=>withDatabase(next,request));
export const databaseRequestMiddleware=createMiddleware({type:'request'}).server(async({next,request})=>withDatabase(next,request));
const currentUser=async(context)=>{
  const { getCurrentUser } = await import('./db.server');
  return getCurrentUser(context.request||getRequest());
};
export const requireUser=createMiddleware({type:'function'}).server(async({next,context})=>{const user=await currentUser(context);if(!user){setResponseStatus(401);throw Object.assign(new Error('Unauthorized'),{status:401,code:'UNAUTHORIZED'});}return next({context:{user}});});
export const requireUserRoute=createMiddleware({type:'request'}).server(async({next,context})=>{const user=await currentUser(context);if(!user)return Response.json({error:'Unauthorized'},{status:401});return next({context:{user}});});
export const verifyCaller=()=>createMiddleware({type:'request'}).server(({next})=>next());
