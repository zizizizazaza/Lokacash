// Email OTP flow adapted from Lokacash/ui AuthModal, using the same Privy tenant.
import Privy from '@privy-io/js-sdk-core';
const cache=new Map();
const client=new Privy({appId:'cmmn4pr2v05400cjmn7csjfoc',storage:{get:k=>cache.get(k)??null,put:(k,v)=>cache.set(k,v),del:k=>cache.delete(k),getKeys:()=>[...cache.keys()]},sessions:{cookieWriteBehavior:'never'}});
export async function send(email){await client.initialize();await client.auth.email.sendCode(email)}
export async function verify(email,code){await client.auth.email.loginWithCode(email,code);return client.getAccessToken()}
