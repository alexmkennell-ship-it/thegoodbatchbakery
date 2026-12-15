const $ = id => document.getElementById(id);
let editing, photo, photoVersion=0;
const usd = cents => '$'+(cents/100).toFixed(2);
function signedIn(on) {
  $('login').hidden=on;
  $('dashboard').hidden=$('logout').hidden=!on;
  if (!on) {
    $('editor').close();
    $('items').replaceChildren();
    $('orders').replaceChildren();
  }
}
async function api(path, data) {
  const response=await fetch('/api/'+path,data ? {
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)
  } : {cache:'no-store'});
  if (response.status===401) signedIn(false);
  const body=await response.json();
  if (!response.ok) throw new Error(body.error || 'Please try again.');
  return body;
}
function action(fn) {
  return async event=>{
    event.preventDefault();
    const button=event.submitter || event.currentTarget;
    button.disabled=true;
    $('message').textContent='';
    try { await fn(); }
    catch (error) { ($('editor').open ? $('editError') : $('message')).textContent=error.message; }
    finally { button.disabled=false; }
  };
}
function element(parent,tag,text) {
  const node=document.createElement(tag);
  node.textContent=text;
  parent.append(node);
  return node;
}
function card(parent) {
  const article=element(parent,'article','');
  article.className='card';
  return article;
}
async function refresh() {
  const {items,orders,mail}=await api('manage');
  signedIn(true);
  $('mail').textContent=mail?'Email status reflects provider acceptance.':'Email setup pending. Orders are saved here.';
  $('ordersTab').textContent='Orders ('+orders.filter(o=>!o.done).length+')';
  $('orders').replaceChildren();
  if (!orders.length) element($('orders'),'p','New requests will appear here.');
  for (const o of orders) {
    const row=card($('orders'));
    element(row,'small',(o.done?'Completed':'New')+' · #'+o.id.slice(0,8).toUpperCase()+' · '+new Date(o.created).toLocaleString());
    element(row,'h3',o.name+' · '+usd(o.total));
    element(row,'p',o.lines.join(' • '));
    if (o.notes) element(row,'p',o.notes);
    element(row,'p',o.phone+' · '+o.email);
    element(row,'p',o.sent?'Email accepted':o.tries>=5?'Email failed':'Email pending');
    const controls=element(row,'div','');
    controls.className='tools';
    element(controls,'button',o.done?'Reopen':'Mark complete').onclick=action(async()=>{
      await api('status',{id:o.id,done:!o.done});await refresh();
    });
    if (!o.sent && mail) element(controls,'button','Retry email').onclick=action(async()=>{
      await api('retry',{id:o.id});await refresh();$('message').textContent='Email queued. Refresh to check its status.';
    });
  }
  $('items').replaceChildren();
  for (const x of items) {
    const row=card($('items'));
    if (x.image) element(row,'img','').src=x.image;
    element(row,'h3',x.name+' · '+usd(x.cents));
    element(row,'p',x.active?x.description:'Hidden from the menu');
    element(row,'button','Edit item').onclick=()=>edit(x);
  }
}
$('login').onsubmit=action(async()=>{
  await api('login',Object.fromEntries(new FormData($('login'))));
  $('login').reset();
  await refresh();
});
$('logout').onclick=action(async()=>{await api('logout',{});signedIn(false);});
$('refresh').onclick=action(refresh);
function menuTab(active) {
  $('products').hidden=!active;
  $('inbox').hidden=active;
  $('menuTab').setAttribute('aria-pressed',active);
  $('ordersTab').setAttribute('aria-pressed',!active);
}
$('menuTab').onclick=()=>menuTab(true);
$('ordersTab').onclick=()=>menuTab(false);
menuTab(false);
function showPhoto(url) {
  if (url) $('preview').src=url;
  else $('preview').removeAttribute('src');
  $('preview').hidden=$('remove').hidden=!url;
}
function edit(x) {
  editing=x;
  photo=undefined;
  photoVersion++;
  $('edit').reset();
  const fields=$('edit').elements;
  fields.namedItem('name').value=x?.name || '';
  fields.price.value=x ? (x.cents/100).toFixed(2) : '';
  fields.description.value=x?.description || '';
  fields.active.checked=x?!!x.active:true;
  $('heading').textContent=x?'Edit item':'Add item';
  $('editError').textContent='';
  $('save').disabled=false;
  showPhoto(x?.image);
  $('editor').showModal();
}
$('add').onclick=()=>edit(null);
$('cancel').onclick=()=>$('editor').close();
$('remove').onclick=()=>{
  photoVersion++;
  photo=null;
  $('photo').value='';
  $('save').disabled=false;
  showPhoto(null);
};
$('photo').onchange=async()=>{
  const file=$('photo').files[0];
  if (!file) return;
  const version=++photoVersion;
  $('save').disabled=true;
  $('editError').textContent='Preparing photo…';
  const url=URL.createObjectURL(file);
  try {
    const img=new Image();
    img.src=url;
    await img.decode();
    if (version!==photoVersion) return;
    const ratio=Math.min(1,1200/Math.max(img.width,img.height));
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(img.width*ratio));
    canvas.height=Math.max(1,Math.round(img.height*ratio));
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(img,0,0,canvas.width,canvas.height);
    const jpeg=canvas.toDataURL('image/jpeg',0.82);
    if (jpeg.length>1333300 || !jpeg.startsWith('data:image/jpeg')) throw Error();
    photo=jpeg;
    showPhoto(photo);
    $('editError').textContent='';
  } catch {
    if (version===photoVersion) $('editError').textContent='Could not read that photo. Try a smaller JPEG or PNG.';
  } finally {
    URL.revokeObjectURL(url);
    if (version===photoVersion) $('save').disabled=false;
  }
};
$('edit').onsubmit=action(async()=>{
  const fields=$('edit').elements;
  await api('item',{id:editing?.id,revision:editing?.revision,name:fields.namedItem('name').value.trim(),
    description:fields.description.value.trim(),active:fields.active.checked,cents:Math.round(Number(fields.price.value)*100),photo});
  $('editor').close();
  await refresh();
  $('message').textContent='Menu saved.';
});
window.addEventListener('pageshow',event=>{if(event.persisted) location.reload();});
refresh().catch(error=>{if ($('login').hidden) $('message').textContent=error.message;});
