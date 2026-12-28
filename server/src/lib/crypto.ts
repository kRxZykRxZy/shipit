import { createCipheriv,createDecipheriv,createHash,randomBytes } from 'node:crypto';
export const randomToken=(bytes=32)=>randomBytes(bytes).toString('base64url');
export const sha256=(value:string)=>createHash('sha256').update(value).digest('hex');
export function encrypt(key:Uint8Array,plain:string):string {
  const iv=randomBytes(12);const cipher=createCipheriv('aes-256-gcm',key,iv);
  const body=Buffer.concat([cipher.update(plain,'utf8'),cipher.final()]);
  return [iv.toString('base64'),cipher.getAuthTag().toString('base64'),body.toString('base64')].join('.');
}
export function decrypt(key:Uint8Array,value:string):string {
  const [ivB64,tagB64,bodyB64]=value.split('.');
  if(!ivB64||!tagB64||!bodyB64)throw new Error('Invalid encrypted value');
  const decipher=createDecipheriv('aes-256-gcm',key,Buffer.from(ivB64,'base64'));
  decipher.setAuthTag(Buffer.from(tagB64,'base64'));
  return Buffer.concat([decipher.update(Buffer.from(bodyB64,'base64')),decipher.final()]).toString('utf8');
}
export const shellQuote=(value:string)=>"'"+value.replace(/'/g,"'\\''")+"'";
