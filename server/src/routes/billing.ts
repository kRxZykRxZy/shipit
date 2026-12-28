import { Hono } from 'hono';
import type { AppEnv } from '../auth.js';
import { WhopClient,applyWhopEvent } from '../billing/whop.js';

export const billingRoutes=new Hono<AppEnv>();
billingRoutes.get('/subscription',async c=>{
  const user=c.get('user');if(!user)return c.json({error:'Sign in required.'},401);
  const subscription=await c.get('db').getSubscription(user.id);
  return c.json({plan:await c.get('db').getPlan(user.id),subscription});
});
billingRoutes.post('/checkout',async c=>{
  const user=c.get('user');if(!user)return c.json({error:'Sign in required.'},401);
  const input=await c.req.json().catch(()=>null) as {planId?:unknown}|null;
  if(input?.planId!=='pro'&&input?.planId!=='studio')return c.json({error:'Choose pro or studio.'},400);
  try{
    const url=await new WhopClient(c.get('config')).createCheckout(user.id,input.planId);
    return c.json({purchaseUrl:url});
  }catch(e){return c.json({error:e instanceof Error?e.message:'Whop checkout failed.'},502);}
});
billingRoutes.post('/cancel',async c=>{
  const user=c.get('user');if(!user)return c.json({error:'Sign in required.'},401);
  const sub=await c.get('db').getSubscription(user.id);
  if(!sub?.membershipId)return c.json({error:'No membership found.'},404);
  try{await new WhopClient(c.get('config')).cancel(sub.membershipId,true);return c.json({ok:true,cancelAtPeriodEnd:true});}
  catch(e){return c.json({error:e instanceof Error?e.message:'Could not cancel membership.'},502);}
});
billingRoutes.get('/manage',async c=>{
  const user=c.get('user');if(!user)return c.json({error:'Sign in required.'},401);
  const sub=await c.get('db').getSubscription(user.id);
  if(!sub?.membershipId)return c.json({error:'No membership found.'},404);
  try{return c.json({url:await new WhopClient(c.get('config')).getManageUrl(sub.membershipId)});}
  catch(e){return c.json({error:e instanceof Error?e.message:'Could not get membership URL.'},502);}
});
billingRoutes.post('/webhook',async c=>{
  const raw=await c.req.text();
  try{
    const event=new WhopClient(c.get('config')).verifyWebhook(raw,c.req.raw.headers);
    const result=await applyWhopEvent(c.get('db'),event,c.get('config'));
    return c.json({received:true,...result});
  }catch(e){
    const message=e instanceof Error?e.message:'Webhook rejected';
    const status=/signature|timestamp|secret|header/i.test(message)?401:400;
    return c.json({error:message},status);
  }
});
