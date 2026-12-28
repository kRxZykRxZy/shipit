import { randomUUID } from 'node:crypto';
import { unwrapWebhook } from '@whop/sdk/helpers';
import type { Config } from '../config.js';
import { Store,type PlanId,type Subscription } from '../db/store.js';

type WhopEvent={id?:string;type?:string;timestamp?:string;data?:Record<string,unknown>;};
const isoNow=()=>new Date().toISOString();

export class WhopClient {
  constructor(private readonly config:Config){}
  private async request<T>(path:string,init:RequestInit={}):Promise<T>{
    if(!this.config.whopApiKey)throw new Error('WHOP_API_KEY is not configured.');
    const base=this.config.whopApiBase.replace(/\/+$/,'');
    const response=await fetch(base+'/'+path.replace(/^\/+/,''),{
      ...init,
      headers:{
        Authorization:'Bearer '+this.config.whopApiKey,
        'Api-Version-Date':this.config.whopApiVersionDate,
        Accept:'application/json',
        ...(init.body?{'Content-Type':'application/json'}:{}),
        ...init.headers
      },
      signal:AbortSignal.timeout(20_000)
    });
    const text=await response.text();let result:unknown={};
    try{result=text?JSON.parse(text):{};}catch{result={raw:text};}
    if(!response.ok)throw new Error('Whop API '+response.status+': '+JSON.stringify(result).slice(0,1000));
    return result as T;
  }
  async createCheckout(userId:string,planId:Exclude<PlanId,'free'>):Promise<string>{
    const variantId=planId==='pro'?this.config.whopVariantPro:this.config.whopVariantStudio;
    if(!variantId||!this.config.whopAccountId)throw new Error('Whop account or plan variant is not configured.');
    const result=await this.request<{purchase_url?:string}>('/checkout_configurations',{
      method:'POST',
      headers:{'Idempotency-Key':'shipit-'+userId+'-'+planId+'-'+randomUUID()},
      body:JSON.stringify({
        account_id:this.config.whopAccountId,
        variant_id:variantId,
        metadata:{user_id:userId,plan_id:planId,shipit_user_id:userId,shipit_plan_id:planId},
        redirect_url:this.config.appUrl.replace(/\/+$/,'')+'/?billing=complete'
      })
    });
    if(!result.purchase_url)throw new Error('Whop did not return a purchase URL.');
    return result.purchase_url;
  }
  async getManageUrl(membershipId:string):Promise<string|null>{
    const result=await this.request<{manage_url?:string|null}>('/memberships/'+encodeURIComponent(membershipId));
    return result.manage_url??null;
  }
  async cancel(membershipId:string,cancelAtPeriodEnd=true):Promise<void>{
    await this.request('/memberships/'+encodeURIComponent(membershipId),{
      method:'PATCH',
      headers:{'Idempotency-Key':'shipit-cancel-'+membershipId+'-'+randomUUID()},
      body:JSON.stringify({cancel_at_period_end:cancelAtPeriodEnd})
    });
  }
  verifyWebhook(rawBody:string,headers:Headers):WhopEvent{
    const id=headers.get('webhook-id');
    const timestamp=headers.get('webhook-timestamp');
    const signature=headers.get('webhook-signature');
    const secret=this.config.whopWebhookSecret;
    if(!id||!timestamp||!signature||!secret)throw new Error('Missing Whop webhook headers or secret.');
    const seconds=Number(timestamp);
    if(!Number.isFinite(seconds)||Math.abs(Date.now()/1000-seconds)>300)throw new Error('Whop webhook timestamp is outside the 5-minute window.');
    try{
      const event=unwrapWebhook<WhopEvent>(rawBody,{headers:Object.fromEntries(headers.entries()),key:secret});
      if(!event.type||!event.data)throw new Error('Whop webhook payload is incomplete.');
      return {...event,id};
    }catch(error){
      if(error instanceof Error&&error.message==='Whop webhook payload is incomplete.')throw error;
      throw new Error('Invalid Whop webhook signature or payload.');
    }
  }
}

export async function applyWhopEvent(store:Store,event:WhopEvent,config:Config):Promise<{duplicate:boolean;type:string}>{
  const eventId=String(event.id??'');
  const type=String(event.type??'');
  if(await store.hasWebhook('whop',eventId))return {duplicate:true,type};
  const data=event.data??{};
  if(type==='membership.updated'||type==='membership.activated'){
    const metadata=(data.metadata&&typeof data.metadata==='object'?data.metadata:{}) as Record<string,unknown>;
    const userId=typeof metadata.shipit_user_id==='string'?metadata.shipit_user_id:typeof metadata.user_id==='string'?metadata.user_id:null;
    const membershipId=typeof data.id==='string'?data.id:null;
    const variantId=typeof data.variant_id==='string'?data.variant_id:'';
    const requestedPlan=metadata.shipit_plan_id??metadata.plan_id;
    const planId:PlanId=requestedPlan==='pro'||requestedPlan==='studio'
      ?requestedPlan
      :variantId&&variantId===config.whopVariantPro?'pro'
      :variantId&&variantId===config.whopVariantStudio?'studio':'free';
    if(!userId||!membershipId)throw new Error('Membership webhook is missing shipit_user_id metadata or membership ID.');
    const status=String(data.status??'inactive');
    const currentPeriodEnd=typeof data.current_period_end==='string'?data.current_period_end:
      typeof data.expires_at==='string'?data.expires_at:null;
    const eventUpdatedAt=typeof data.updated_at==='string'?data.updated_at:
      typeof event.timestamp==='string'?event.timestamp:isoNow();
    const eventTime=Date.parse(eventUpdatedAt);
    const current=await store.getSubscription(userId);
    const currentTime=current?Date.parse(current.updatedAt):Number.NEGATIVE_INFINITY;
    if(!Number.isFinite(eventTime)||!Number.isFinite(currentTime)||eventTime>=currentTime){
      const subscription:Subscription={
        userId,membershipId,planId,status,currentPeriodEnd,
        updatedAt:Number.isFinite(eventTime)?new Date(eventTime).toISOString():isoNow()
      };
      await store.saveSubscription(subscription);
    }
  }
  await store.recordWebhook('whop',eventId,type);
  return {duplicate:false,type};
}
