(function(){"use strict";var host=document.getElementById("inbox");var me=null;
function esc(v){return String(v==null?"":v).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");}
function money(v){return "$"+Number(v||0).toFixed(2);}
async function post(a,b){var r=await fetch("/api/auth?action="+a,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(b)});var d=await r.json().catch(function(){return{};});if(!r.ok)throw new Error(d.error||"Failed");return d;}
async function load(){var r=await fetch("/api/auth?action=inbox");var d=await r.json().catch(function(){return{};});
 if(r.status===401){host.innerHTML='<p class="hint">Log in first.</p><a class="soc-btn" style="display:block;text-align:center;text-decoration:none" href="/profile">Create profile / Log in</a>';return;}
 var ts=d.threads||[];
 host.innerHTML='<h1 style="text-align:center">✉️ Inbox '+(d.unread?'<span class="badge">'+d.unread+' new</span>':"")+'</h1>'+
 (ts.length?ts.map(function(t,i){var last=t.messages[t.messages.length-1]||{};return '<button class="thread" data-i="'+i+'"><b>'+esc(t.other.name)+'</b> '+(t.unread?'<span class="badge">'+t.unread+'</span>':"")+'<br>'+(t.item?esc(t.item.name)+" · ":"")+(t.offer?'<span class="soc-price">Offer '+money(t.offer.amount)+' · '+esc(t.offer.status)+'</span><br>':"")+'<small>'+esc(last.text||"")+'</small></button>';}).join("")
 :'<p class="hint" style="text-align:center">No offers or messages yet. Tap a trader on the leaderboard to see their binder.</p>');
 host.querySelectorAll(".thread").forEach(function(b){b.onclick=function(){open(ts[+b.dataset.i]);};});}
function open(t){post("thread-read",{threadId:t.id}).catch(function(){});
 host.innerHTML='<button class="soc-chip" id="back">‹ Inbox</button><h2>'+esc(t.other.name)+'</h2>'+
 (t.item?'<p>'+esc(t.item.name+" "+(t.item.number||"")+" · "+t.item.condition)+'</p>':"")+
 (t.offer?'<p class="soc-price">Offer '+money(t.offer.amount)+' — '+esc(t.offer.status)+'</p>':"")+
 '<div>'+t.messages.map(function(m){return '<div class="msg'+(m.fromId!==t.other.id?" me":"")+'">'+esc(m.text)+'</div>';}).join("")+'</div>'+
 (t.role==="seller"&&t.offer&&t.offer.status==="pending"?'<div class="soc-row"><button class="soc-btn" id="acc">✅ Accept offer</button><button class="soc-btn danger" id="dec">Decline</button></div>':"")+
 '<textarea class="soc-input" id="reply" rows="2" placeholder="Write a message…"></textarea><button class="soc-btn" id="send" style="width:100%">Send</button><p id="imsg"></p>';
 document.getElementById("back").onclick=load;
 document.getElementById("send").onclick=async function(){try{await post("message",{threadId:t.id,text:document.getElementById("reply").value});load();}catch(e){document.getElementById("imsg").textContent=e.message;}};
 var a=document.getElementById("acc"),dc=document.getElementById("dec");
 if(a)a.onclick=async function(){await post("offer-status",{threadId:t.id,status:"accepted"});load();};
 if(dc)dc.onclick=async function(){await post("offer-status",{threadId:t.id,status:"declined"});load();};}
load();
})();
