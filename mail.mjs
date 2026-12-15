export async function sendAlert(row, {RESEND_API_KEY,MAIL_FROM,OWNER_EMAIL}, request=fetch) {
  const order=JSON.parse(row.details);
  const result=await request('https://api.resend.com/emails',{
    method:'POST',signal:AbortSignal.timeout(10000),
    headers:{Authorization:'Bearer '+RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':'bakery/'+row.id},
    body:JSON.stringify({from:MAIL_FROM,to:[OWNER_EMAIL],subject:'Good Batch order #'+row.id.slice(0,8).toUpperCase(),
      text:[...order.lines,'Total $'+(order.total/100).toFixed(2),'Open the bakery manager to review contact details and notes.'].join('\n')})
  });
  return result.ok && !!(await result.json()).id;
}
