import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
// Runs the migrations on an in-memory Postgres with stand-ins for Supabase's auth and storage, then tries to break the rules.

const OWN='11111111-1111-1111-1111-111111111111',MGR='22222222-2222-2222-2222-222222222222',MGR2='44444444-4444-4444-4444-444444444444',NOBODY='33333333-3333-3333-3333-333333333333';
let pass=0,fail=0;
const db=new PGlite();
async function as(uid){await db.exec('reset role');if(uid){await db.query("select set_config('request.jwt.claim.sub',$1,false)",[uid]);await db.exec('set role authenticated');}else{await db.query("select set_config('request.jwt.claim.sub','',false)");await db.exec('set role anon');}}
async function ok(name,fn){try{await fn();pass++;console.log('  ok  ',name)}catch(e){fail++;console.log('  FAIL',name,'-',e.message)}}
async function rejects(name,sql,params,re){await ok(name,async()=>{let err=null;try{await db.query(sql,params||[])}catch(e){err=e}if(!err)throw new Error('expected an error');if(re&&!re.test(err.message))throw new Error('wrong error: '+err.message)})}
async function zero(name,sql,params){await ok(name,async()=>{const r=await db.query(sql,params||[]);if((r.affectedRows??r.rows.length)!==0)throw new Error('expected 0 rows, got '+(r.affectedRows??r.rows.length))})}
(async()=>{
await db.exec(`
create role anon nologin; create role authenticated nologin;
grant usage on schema public to anon, authenticated;
create schema auth; create schema storage;
grant usage on schema auth, storage to anon, authenticated;
create table auth.users(id uuid primary key, email text, raw_user_meta_data jsonb default '{}');
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;
grant execute on function auth.uid() to anon, authenticated;
create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint);
create table storage.objects(id uuid default gen_random_uuid() primary key, bucket_id text, name text, owner uuid);
alter table storage.objects enable row level security;
grant select, insert on storage.objects to authenticated;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name,'/'))[1:array_length(string_to_array(name,'/'),1)-1] $$;
grant execute on function storage.foldername(text) to authenticated;
`);
for (const f of ['0001_profiles.sql', '0002_procurement.sql', '0001_profiles.sql']) await db.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
await db.exec(`insert into auth.users(id,email) values ('${OWN}','owner@x.co'),('${MGR}','mgr@x.co'),('${MGR2}','mgr2@x.co'),('${NOBODY}','none@x.co');`);
await db.exec(`delete from public.profiles where id='${NOBODY}'; update public.profiles set role='Owner' where id='${OWN}';`);
console.log('profiles:',(await db.query('select email,role from public.profiles order by email')).rows.map(r=>r.email+':'+r.role).join(' '));

console.log('\nprofiles');
await as(MGR);
await zero('manager cannot promote self',`update public.profiles set role='Owner' where id='${MGR}'`);
await as(NOBODY);
await ok('user without profile sees no profiles',async()=>{if((await db.query('select * from public.profiles')).rows.length)throw new Error('saw rows')});


console.log('\nprocurement');
const q=async(sql,p)=>(await db.query(sql,p)).rows;
let sup,req,small,ord;
await as(MGR);
await ok('manager adds supplier',async()=>{sup=(await q("insert into public.proc_suppliers(name,terms_days) values ('Acme',30) returning id"))[0].id});
await rejects('duplicate supplier name rejected',"insert into public.proc_suppliers(name) values (' acme ')",[],/duplicate|unique/);
await as(NOBODY);
await rejects('non-staff cannot add supplier',"insert into public.proc_suppliers(name) values ('x')",[],/row-level security/);
await as(MGR);
await ok('requisition: server sets requester, status and total',async()=>{
 req=(await q("insert into public.proc_requisitions(supplier_id,description,qty,unit_cost,justification,status,total,requester_id) values ($1,'Laptops',10,2000,'need','Approved',1,$2) returning *",[sup,OWN]))[0];
 if(req.status!=='Pending')throw new Error('status');if(Number(req.total)!==20000)throw new Error('total '+req.total);if(req.requester_id!==MGR)throw new Error('requester spoofed')});
await rejects('cannot decide your own requisition',`update public.proc_requisitions set status='Approved' where id='${req.id}'`,[],/own requisition/);
await as(MGR2);
await rejects('manager cannot approve above R10,000',`update public.proc_requisitions set status='Approved' where id='${req.id}'`,[],/need the Owner/);
await rejects('reject needs a reason',`update public.proc_requisitions set status='Rejected' where id='${req.id}'`,[],/reason/);
await rejects('cannot raise order from pending requisition',`insert into public.proc_orders(requisition_id) values ('${req.id}')`,[],/approved requisition/);
await ok('cannot edit the amount while deciding',async()=>{await as(OWN);const r=(await q(`update public.proc_requisitions set status='Approved', total=1, qty=1 where id='${req.id}' returning total, qty, decided_by`))[0];if(Number(r.total)!==20000||r.qty!==10||r.decided_by!==OWN)throw new Error(JSON.stringify(r))});
await rejects('decided requisition is final',`update public.proc_requisitions set status='Rejected', decision_note='x' where id='${req.id}'`,[],/already been decided/);
await as(MGR);
await ok('order copies details from the requisition',async()=>{
 ord=(await q(`insert into public.proc_orders(requisition_id,qty,total,status,paid,received) values ('${req.id}',1,1,'Received',true,99) returning *`))[0];
 if(ord.qty!==10||Number(ord.total)!==20000||ord.status!=='Issued'||ord.paid||ord.received!==0)throw new Error(JSON.stringify(ord));
 const d=(new Date(ord.due_on)-new Date(ord.issued_on))/864e5;if(Math.round(d)!==30)throw new Error('due '+d);
 if((await q(`select status from public.proc_requisitions where id='${req.id}'`))[0].status!=='Ordered')throw new Error('requisition not Ordered')});
await rejects('second order from same requisition rejected',`insert into public.proc_orders(requisition_id) values ('${req.id}')`,[],/approved requisition|unique|duplicate/);
await rejects('cannot mark paid before received',`update public.proc_orders set paid=true where id='${ord.id}'`,[],/after all goods/);
await rejects('cannot edit received directly',`update public.proc_orders set received=10, status='Received' where id='${ord.id}'`,[],/can be cancelled/);
await rejects('cannot receive more than ordered',`insert into public.proc_receipts(order_id,qty) values ('${ord.id}',11)`,[],/Only 10 still/);
await ok('part receipt updates the order',async()=>{await db.query(`insert into public.proc_receipts(order_id,qty,by_id) values ('${ord.id}',4,'${OWN}')`);const o=(await q(`select received,status from public.proc_orders where id='${ord.id}'`))[0];if(o.received!==4||o.status!=='Part received')throw new Error(JSON.stringify(o));const r=(await q('select by_id from public.proc_receipts'))[0];if(r.by_id!==MGR)throw new Error('by spoofed')});
await rejects('part-received order cannot be cancelled',`update public.proc_orders set status='Cancelled' where id='${ord.id}'`,[],/can be cancelled/);
await rejects('supplier with open order cannot be deactivated',`update public.proc_suppliers set active=false where id='${sup}'`,[],/open purchase orders/);
await ok('finish receiving then pay',async()=>{await db.query(`insert into public.proc_receipts(order_id,qty) values ('${ord.id}',6)`);const o=(await q(`select status from public.proc_orders where id='${ord.id}'`))[0];if(o.status!=='Received')throw new Error(o.status);await db.query(`update public.proc_orders set paid=true where id='${ord.id}'`)});
await rejects('cannot unpay',`update public.proc_orders set paid=false where id='${ord.id}'`,[],/already paid/);
await rejects('receipts cannot be edited',`update public.proc_receipts set qty=1`,[],/permission denied/);
await rejects('orders cannot be deleted',`delete from public.proc_orders`,[],/permission denied/);
await ok('manager approves a small requisition from someone else',async()=>{
 await as(OWN);small=(await q("insert into public.proc_requisitions(supplier_id,description,qty,unit_cost,justification) values ($1,'Pens',10,100,'need') returning id",[sup]))[0].id;
 await as(MGR);const r=(await q(`update public.proc_requisitions set status='Approved' where id='${small}' returning status`))[0];if(r.status!=='Approved')throw new Error('not approved')});
await ok('cancel an order with nothing received',async()=>{const o=(await q(`insert into public.proc_orders(requisition_id) values ('${small}') returning id`))[0].id;await db.query(`update public.proc_orders set status='Cancelled' where id='${o}'`)});
await as(NOBODY);
await ok('non-staff sees no orders',async()=>{if((await q('select * from public.proc_orders')).length)throw new Error('saw orders')});
await as(null);
await rejects('anonymous cannot read suppliers','select * from public.proc_suppliers',[],/permission denied/);
console.log('\n'+pass+' passed, '+fail+' failed');
process.exit(fail?1:0);
})();
