const $ = id => document.getElementById(id);
const money = cents => '$'+(cents/100).toFixed(2);
const form = $('checkout-form');
const submit = form.querySelector('[type=submit]');
const statusLine = $('order-status');
let openForOrders=false,menu=[], cart={}, pending=false, lastAttempt;

function add(parent,tag,text,style='') {
  const node=document.createElement(tag);
  node.className=style;
  node.textContent=text;
  parent.append(node);
  return node;
}
function change(id,delta) {
  if (pending) return;
  const qty=(cart[id]||0)+delta;
  if (qty>99) return;
  if (qty>0) cart[id]=qty;
  else delete cart[id];
  statusLine.textContent='';
  renderCart();
}
function renderMenu() {
  const grid=$('menu-grid');
  grid.replaceChildren();
  if (!menu.length) grid.textContent='The menu is closed for now. Check back soon!';
  for (const item of menu) {
    const card=add(grid,'article','','card');
    if (item.image) {
      const img=add(card,'img','','menu-img');
      img.loading='lazy';
      img.alt='';
      img.onerror=()=>img.remove();
      img.src=item.image;
    }
    const title=add(card,'div','','item-title');
    add(title,'h3',item.name);
    add(title,'span',money(item.cents),'price');
    add(card,'p',item.description,'muted');
    const button=add(card,'button','Add to order','btn');
    button.dataset.id=item.id;
    button.onclick=()=>change(item.id,1);
  }
}
function renderCart() {
  try { localStorage.setItem('bakery-cart',JSON.stringify(cart)); } catch {}
  const list=$('cart-items');
  list.replaceChildren();
  let count=0,total=0;
  for (const item of menu) {
    const qty=cart[item.id];
    const buy=document.querySelector('[data-id="'+item.id+'"]');
    buy.disabled=!openForOrders || pending || qty>=99;
    buy.textContent=!openForOrders?'Ordering closed':qty?'Add another · '+qty+' in cart':'Add to order';
    if (!qty) continue;
    total+=qty*item.cents;
    count+=qty;
    const row=add(list,'div','','item-title');
    add(row,'strong',qty+' × '+item.name);
    const controls=add(row,'div','','quantity');
    add(controls,'span',money(item.cents*qty),'price');
    for (const delta of [-1,1]) {
      const button=add(controls,'button',delta>0?'+':'−','btn btn-remove');
      button.setAttribute('aria-label',(delta>0?'Add':'Remove')+' one '+item.name);
      button.disabled=pending || (delta>0 && qty>=99);
      button.onclick=()=>change(item.id,delta);
    }
  }
  if (!count) add(list,'p','Your cart is empty. Choose an item from the menu.','muted');
  $('cart-total').textContent='Total: '+money(total);
  $('cart-link').hidden=!openForOrders || !count;
  $('cart-link').textContent='View order · '+count+(count===1?' item':' items')+' · '+money(total);
  $('clear-cart-btn').disabled=pending || !count;
  submit.disabled=!openForOrders || pending || !count;
}
$('clear-cart-btn').onclick=()=>{
  cart={};
  renderCart();
  statusLine.textContent='Cart cleared.';
};
form.onsubmit=async event=>{
  event.preventDefault();
  if (!openForOrders || pending || !Object.keys(cart).length) return;
  const data=Object.fromEntries(new FormData(form));
  data.items=menu.filter(x=>cart[x.id]).map(x=>({id:x.id,qty:cart[x.id],revision:x.revision}));
  const signature=JSON.stringify(data);
  if (lastAttempt?.signature!==signature) lastAttempt={signature,id:crypto.randomUUID()};
  pending=true;
  submit.textContent='Sending…';
  statusLine.textContent='Saving your request…';
  for (const field of form.elements) field.disabled=true;
  renderCart();
  try {
    const response=await fetch('/api/orders',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({...data,id:lastAttempt.id}),signal:AbortSignal.timeout(18000)
    });
    const result=await response.json();
    if (!response.ok || !result.reference) {
      statusLine.textContent=result.error || 'Unable to confirm receipt. Your cart is saved.';
      return;
    }
    cart={};
    lastAttempt=null;
    form.reset();
    statusLine.textContent='Request #'+result.reference+' received. We’ll contact you to confirm availability.';
  } catch {
    statusLine.textContent='Could not confirm receipt. Retry without changing the order to avoid duplicates.';
  } finally {
    pending=false;
    for (const field of form.elements) field.disabled=false;
    submit.textContent='Submit Order';
    renderCart();
  }
};
async function init() {
  const grid=$('menu-grid');
  grid.setAttribute('aria-busy','true');
  grid.textContent='Loading the menu…';
  $('clear-cart-btn').disabled=true;
  try {
    const response=await fetch('/api/menu',{cache:'no-store'});
    if (!response.ok) throw Error();
    const catalog=await response.json();
    menu=catalog.items;
    openForOrders=catalog.open;
    $('order').hidden=!openForOrders;
    if (!openForOrders) {
      $('availability').textContent='Browse the menu below. Online orders are currently closed.';
    }
    let saved;
    try { saved=JSON.parse(localStorage.getItem('bakery-cart')); } catch {}
    for (const x of menu) {
      const qty=saved?.[x.id];
      if (Number.isInteger(qty) && qty>0 && qty<=99) cart[x.id]=qty;
    }
    renderMenu();
    renderCart();
  } catch {
    grid.textContent='The menu could not load. Check your connection.';
    add(grid,'button','Retry menu','btn').onclick=init;
  } finally { grid.setAttribute('aria-busy','false'); }
}
$('year').textContent=new Date().getFullYear();
init();
