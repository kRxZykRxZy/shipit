import { getAccessToken } from './supabase.js';

export class ApiError extends Error {
  constructor(public readonly status:number,message:string){super(message);this.name='ApiError';}
}
export async function api<T>(path:string,options:{method?:string;body?:unknown}={}):Promise<T>{
  const token=await getAccessToken();
  const headers=new Headers();
  if(options.body!==undefined)headers.set('Content-Type','application/json');
  if(token)headers.set('Authorization','Bearer '+token);
  const response=await fetch(path,{
    method:options.method??'GET',headers,
    body:options.body===undefined?undefined:JSON.stringify(options.body),
    credentials:'same-origin'
  });
  const text=await response.text();let payload:unknown={};
  try{payload=text?JSON.parse(text):{};}catch{payload={message:text};}
  if(!response.ok){
    const p=payload as {error?:unknown;message?:unknown};
    const message=typeof p.error==='string'?p.error:
      p.error&&typeof p.error==='object'&&'message' in p.error?String((p.error as {message:unknown}).message):
      typeof p.message==='string'?p.message:'Request failed ('+response.status+').';
    throw new ApiError(response.status,message);
  }
  return payload as T;
}
