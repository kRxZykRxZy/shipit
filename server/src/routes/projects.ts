import { Hono } from 'hono';
import type { AppEnv } from '../auth.js';

export const projectsRoutes=new Hono<AppEnv>();
projectsRoutes.get('/',async c=>{
  const user=c.get('user');if(!user)return c.json({error:'Sign in required.'},401);
  return c.json({projects:await c.get('runtime').listProjects(user.id)});
});
projectsRoutes.post('/',async c=>{
  const user=c.get('user');if(!user)return c.json({error:'Sign in required.'},401);
  const body=await c.req.json().catch(()=>null) as {name?:unknown;description?:unknown}|null;
  const name=typeof body?.name==='string'?body.name.trim():'';
  const description=typeof body?.description==='string'?body.description.trim().slice(0,2000):null;
  if(!name||name.length>80)return c.json({error:'Project name must be 1–80 characters.'},400);
  try{
    const project=await c.get('runtime').createProject(user.id,name,description||null);
    return c.json({project},201);
  }catch(e){return c.json({error:e instanceof Error?e.message:'Could not create project.'},403);}
});
projectsRoutes.get('/:id/files',async c=>{
  const user=c.get('user');if(!user)return c.json({error:'Sign in required.'},401);
  try{return c.json(await c.get('runtime').getProjectFiles(user.id,c.req.param('id')));}
  catch(e){return c.json({error:e instanceof Error?e.message:'Project not found.'},404);}
});
projectsRoutes.put('/:id/files',async c=>{
  const user=c.get('user');if(!user)return c.json({error:'Sign in required.'},401);
  const body=await c.req.json().catch(()=>null) as {files?:unknown}|null;
  if(!Array.isArray(body?.files))return c.json({error:'files must be an array.'},400);
  try{
    await c.get('runtime').saveProjectFiles(user.id,c.req.param('id'),body.files as {path:string;content:string}[]);
    return c.json({ok:true,count:body.files.length});
  }catch(e){return c.json({error:e instanceof Error?e.message:'Could not save files.'},400);}
});
projectsRoutes.delete('/:id',async c=>{
  const user=c.get('user');if(!user)return c.json({error:'Sign in required.'},401);
  try{await c.get('runtime').deleteProject(user.id,c.req.param('id'));return c.json({ok:true});}
  catch(e){return c.json({error:e instanceof Error?e.message:'Could not delete project.'},404);}
});
