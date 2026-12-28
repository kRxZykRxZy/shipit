import { createHmac,timingSafeEqual,randomUUID } from 'node:crypto';
import type { Config } from '../config.js';
import { Store,type PlanId,type Subscription } from '../db/store.js';

type WhopEvent={id?:string;type?:string;data?:Record<string,unknown>;};
const isoNow=()=>new Date().toISOString();
const safeEqual=(a:Buffer,b:Buffer)=>a.length===b.length&&timingSafeEqual(a,b);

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
    if(!secret.startsWith('ws_'))throw new Error('WHOP_WEBHOOK_SECRET must be the ws_ value supplied by Whop.');
    const key=Buffer.from(secret.slice(3),'hex');
    if(key.length===0)throw new Error('WHOP_WEBHOOK_SECRET is malformed.');
    const signed=id+'.'+timestamp+'.'+rawBody;
    const expected=createHmac('sha256',key).update(signed).digest();
    const signatures=signature.split(/\s+/).flatMap(part=>{
      const [version,value]=part.split(',',2);
      return version==='v1'&&value?[Buffer.from(value,'base64')]:[];
    });
    if(!signatures.some(candidate=>safeEqual(candidate,expected)))throw new Error('Invalid Whop webhook signature.');
    let event:WhopEvent;
    try{event=JSON.parse(rawBody) as WhopEvent;}catch{throw new Error('Invalid Whop webhook JSON.');}
    if(!event.id||!event.type||!event.data)throw new Error('Whop webhook payload is incomplete.');
    return event;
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
    const subscription:Subscription={
      userId,membershipId,planId,status,currentPeriodEnd,updatedAt:isoNow()
    };
    await store.saveSubscription(subscription);
  }
  await store.recordWebhook('whop',eventId,type);
  return {duplicate:false,type};
}
