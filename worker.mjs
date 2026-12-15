import { sendAlert } from './mail.mjs';
import { DurableObject } from 'cloudflare:workers';
import initial from './menu.json';

const reply = (body, status = 200) => Response.json(body, {
  status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
});
const error = (message, status = 400) => reply({ error: message }, status);
const uuid = /^[a-f0-9-]{36}$/;
const clean = (v, max) => typeof v === 'string' && v.trim().length <= max ? v.trim() : '';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return error('Not found', 404);
    if (request.method !== 'GET' && request.headers.get('Origin') !== url.origin)
      return error('Open the bakery site to continue.', 403);
    const shop = env.SHOP.getByName('store');
    return shop.fetch(request);
  }
};

export class Bakery extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.db = ctx.storage.sql;
    this.db.exec(`CREATE TABLE IF NOT EXISTS menu (id TEXT PRIMARY KEY, name TEXT, description TEXT, cents INTEGER, active INTEGER, revision INTEGER, photo BLOB);
      CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, created INTEGER, details TEXT, done INTEGER DEFAULT 0, sent INTEGER DEFAULT 0, tries INTEGER DEFAULT 0, due INTEGER);
      CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, expires INTEGER);
      CREATE TABLE IF NOT EXISTS limits (key TEXT PRIMARY KEY, hits INTEGER, expires INTEGER);`);
    if (!this.first('SELECT 1 FROM menu LIMIT 1')) {
      for (const x of initial) this.db.exec('INSERT INTO menu VALUES (?,?,?,?,1,1,NULL)',x.id,x.name,x.description,Math.round(x.price*100));
    }
  }
  first(...args) { return this.db.exec(...args).toArray()[0]; }
  allowed(key, limit) {
    const now = Date.now();
    this.db.exec('DELETE FROM limits WHERE expires <= ?', now);
    this.db.exec('INSERT INTO limits VALUES (?,1,?) ON CONFLICT(key) DO UPDATE SET hits=hits+1',key,now+600000);
    return this.first('SELECT hits FROM limits WHERE key=?',key).hits <= limit;
  }
  menu(all=false) {
    return this.db.exec('SELECT id,name,description,cents,active,revision,photo IS NOT NULL AS hasPhoto FROM menu WHERE active=1 OR ? ORDER BY rowid',Number(all)).toArray()
      .map(x=>({...x,price:x.cents/100,image:x.hasPhoto?'/api/photo/'+x.id+'?v='+x.revision:''}));
  }
  async fetch(req) {
    const path = new URL(req.url).pathname;
    const post = req.method==='POST';
    const ip = req.headers.get('CF-Connecting-IP') || 'local';
    const sid = req.headers.get('Cookie')?.match(/(?:^|; *)bakery_session=([a-f0-9-]+)/)?.[1] || '';
    const admin = !!this.first('SELECT 1 FROM sessions WHERE id=? AND expires>?',sid,Date.now());
    if (req.method==='GET') {
      if (path==='/api/menu') return reply({
        items:this.menu(),open:!!(this.env.OWNER_EMAIL && this.env.ADMIN_PASSWORD?.length>=16)
      });
      if (path.startsWith('/api/photo/')) {
        const item=this.first('SELECT photo FROM menu WHERE id=? AND (active=1 OR ?)',path.slice(11),Number(admin));
        return item?.photo ? new Response(item.photo,{headers:{'Content-Type':'image/jpeg','X-Content-Type-Options':'nosniff','Cache-Control':'private, no-cache'}}) : error('No photo',404);
      }
      if (!admin) return error('Sign in again.',401);
      if (path==='/api/manage') {
        const orders=this.db.exec('SELECT id,created,details,done,sent,tries FROM orders ORDER BY done,created DESC LIMIT 200').toArray();
        return reply({items:this.menu(true),orders:orders.map(o=>({...o,...JSON.parse(o.details)})),mail:!!(this.env.RESEND_API_KEY&&this.env.MAIL_FROM)});
      }
      return error('Not found',404);
    }
    if (!post) return error('Unsupported method',405);
    if (!['/api/orders','/api/login'].includes(path) && !admin) return error('Please sign in.',401);
    const max=path==='/api/item'?1600000:12000;
    if (Number(req.headers.get('Content-Length'))>max) return error('Request too large',413);
    const text=await req.text();
    if (text.length>max) return error('Request too large',413);
    let input;
    try { input=JSON.parse(text); } catch { return error('Invalid request'); }
    if (!input || typeof input!=='object') return error('Invalid request');
    if (path==='/api/login') {
      if (!this.allowed('login:'+ip,10)) return error('Wait ten minutes before trying again.',429);
      const {OWNER_EMAIL,ADMIN_PASSWORD}=this.env;
      if (!OWNER_EMAIL || !ADMIN_PASSWORD || ADMIN_PASSWORD.length<16) return error('Owner setup is incomplete.',503);
      const digest = v=>crypto.subtle.digest('SHA-256',new TextEncoder().encode(v));
      const [a,b]=await Promise.all([digest(ADMIN_PASSWORD),digest(String(input.password))]);
      if (!crypto.subtle.timingSafeEqual(a,b) || clean(input.email,254).toLowerCase()!==OWNER_EMAIL.toLowerCase())
        return error('Check the email and bakery password.',401);
      const token=crypto.randomUUID();
      this.db.exec('DELETE FROM sessions WHERE expires<=?',Date.now());
      this.db.exec('INSERT INTO sessions VALUES (?,?)',token,Date.now()+43200000);
      const result=reply({ok:true});
      result.headers.set('Set-Cookie','bakery_session='+token+'; Secure; HttpOnly; SameSite=Strict; Path=/api; Max-Age=43200');
      return result;
    }
    if (path==='/api/logout') {
      this.db.exec('DELETE FROM sessions WHERE id=?',sid);
      return reply({ok:true});
    }
    if (path==='/api/item') return this.item(input);
    if (path==='/api/orders') return this.order(input,ip);
    if (path==='/api/status' && typeof input.done==='boolean') {
      this.db.exec('UPDATE orders SET done=? WHERE id=?',Number(input.done),input.id);
      return reply({ok:true});
    }
    if (path==='/api/retry') {
      this.db.exec('UPDATE orders SET tries=0,due=? WHERE id=? AND sent=0',Date.now(),input.id);
      await this.ctx.storage.setAlarm(Date.now()+500);
      return reply({ok:true});
    }
    return error('Not found',404);
  }
  item(input) {
    const name=clean(input.name,80),description=clean(input.description,400);
    const {cents,active}=input;
    if (!name || !Number.isInteger(cents) || cents<1 || cents>999999 || typeof active!=='boolean' || (input.description && !description))
      return error('Check the item name, description and price.');
    const id=input.id || crypto.randomUUID();
    const old=this.first('SELECT revision,photo FROM menu WHERE id=?',id);
    if (input.id && (!old || old.revision!==input.revision)) return error('This item changed. Reload before saving.',409);
    let photo=old?.photo ?? null;
    if (input.photo===null) photo=null;
    else if (input.photo!==undefined) {
      if (typeof input.photo!=='string' || !input.photo.startsWith('data:image/jpeg;base64,/9j/')) return error('Select a JPEG photo.');
      try { photo=Uint8Array.from(atob(input.photo.split(',')[1]),c=>c.charCodeAt(0)).buffer; }
      catch { return error('Invalid photo'); }
      if (photo.byteLength>1000000) return error('Choose a smaller photo.');
    }
    this.db.exec(`INSERT INTO menu VALUES (?,?,?,?,?,1,?) ON CONFLICT(id) DO UPDATE SET
      name=excluded.name,description=excluded.description,cents=excluded.cents,active=excluded.active,revision=menu.revision+1,photo=excluded.photo`,
      id,name,description,cents,Number(active),photo);
    return reply({ok:true});
  }
  async order(input,ip) {
    if (!this.env.OWNER_EMAIL || !this.env.ADMIN_PASSWORD || this.env.ADMIN_PASSWORD.length<16) return error('Ordering is not open yet.',503);
    const {id,items}=input;
    if (typeof id!=='string' || !uuid.test(id) || !Array.isArray(items) || !items.length || items.length>50 || input._gotcha) return error('Check your order.');
    const receipt=()=>reply({reference:id.slice(0,8).toUpperCase()});
    if (this.first('SELECT id FROM orders WHERE id=?',id)) return receipt();
    if (!this.allowed('order:'+ip,8)) return error('Please wait before placing another request.',429);
    const name=clean(input.name,100),email=clean(input.email,254),phone=clean(input.phone,40),notes=clean(input.notes,1000);
    if (!name || !/^\S+@\S+\.\S+$/.test(email) || !phone || (input.notes && (typeof input.notes!=='string' || (input.notes.trim() && !notes)))) return error('Check your contact information and notes.');
    const menu=this.menu(),lines=[];
    let total=0;
    for (const line of items) {
      const item=menu.find(x=>x.id===line?.id);
      if (!item || line.revision!==item.revision) return error('The menu changed. Refresh and check your cart.',409);
      if (!Number.isInteger(line.qty) || line.qty<1 || line.qty>99) return error('Order between 1 and 99 of each item.');
      lines.push(line.qty+' × '+item.name);
      total+=item.cents*line.qty;
    }
    const now=Date.now();
    this.db.exec('INSERT INTO orders(id,created,details,due) VALUES (?,?,?,?)',id,now,JSON.stringify({name,email,phone,notes,lines,total}),now);
    await this.ctx.storage.setAlarm(now+500);
    return receipt();
  }
  async alarm() {
    const row=this.first('SELECT * FROM orders WHERE sent=0 AND tries<5 AND due<=? ORDER BY due LIMIT 1',Date.now());
    if (row) {
      let sent=false;
      try {
        const {RESEND_API_KEY,MAIL_FROM}=this.env;
        if (RESEND_API_KEY && MAIL_FROM) {
          sent=await sendAlert(row,this.env);
        }
      } catch { /* Keep the order in the inbox and retry with the same mail key. */ }
      this.db.exec('UPDATE orders SET sent=?,tries=tries+1,due=? WHERE id=?',Number(sent),Date.now()+60000*3**row.tries,row.id);
    }
    const next=this.first('SELECT MIN(due) AS due FROM orders WHERE sent=0 AND tries<5');
    if (next?.due!=null) await this.ctx.storage.setAlarm(Math.max(Date.now()+500,next.due));
  }
}
