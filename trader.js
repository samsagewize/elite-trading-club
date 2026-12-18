(function(){"use strict";
var id=new URLSearchParams(location.search).get("id")||"";
var host=document.getElementById("trader");var data=null,sel=null,amt=null;
function esc(v){return String(v==null?"":v).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");}
function money(v){return v==null?"":"$"+Number(v).toFixed(2);}
async function post(action,body){var r=await fetch("/api/auth?action="+action,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});var d=await r.json().catch(function(){return{};});if(!r.ok)throw new Error(d.error||"Something went wrong.");return d;}
fetch("/api/auth?action=public-profile&id="+encodeURIComponent(id)).then(function(r){return r.json().then(function(d){if(!r.ok)throw new Error(d.error);return d;});})
.then(function(d){data=d;var p=d.profile;
 host.innerHTML='<div class="soc-head"><img src="'+esc(p.avatar||"/img/ghost.png")+'" alt=""><h1>'+esc(p.name)+(p.me?" (you)":"")+'</h1><p>'+esc(p.bio||"")+'</p><p><b>'+p.cards+' cards</b> · '+money(p.value)+' · '+esc(p.tier)+' tier</p>'+
 (p.me?'<p class="hint">This is your public binder. Hidden cards never show.</p><div class="soc-row"><button class="soc-btn" id="shareBtn">🔗 Share my binder</button><a class="soc-btn alt" style="text-align:center;text-decoration:none" href="/inbox">✉️ My inbox</a></div>'
      :'<div class="soc-row"><button class="soc-btn" id="msgSeller">✉️ Message seller</button></div>')+'</div>'+
 '<h2 style="text-align:center">Binder</h2><div class="soc-grid">'+
 (d.binder.length?d.binder.map(function(c,i){return '<button class="soc-card" data-i="'+i+'"><img src="'+esc(c.image||"/img/ghost.png")+'" alt=""><b>'+esc(c.name)+'</b><small>'+esc(c.number+" · "+c.condition)+'</small><small>'+esc(c.section)+(c.quantity>1?" · ×"+c.quantity:"")+'</small>'+(c.askPrice!=null?'<span class="soc-price">Selling '+money(c.askPrice)+'</span>':c.value!=null?'<span class="soc-price">Market '+money(c.value)+'</span>':"")+'</button>';}).join("")
 :'<p class="hint">No public cards yet.</p>')+'</div><p id="socMsg" role="status"></p>';
 host.querySelectorAll(".soc-card").forEach(function(b){b.onclick=function(){openCard(d.binder[+b.dataset.i]);};});
 var ms=document.getElementById("msgSeller");if(ms)ms.onclick=function(){openCard(null);};
 var sh=document.getElementById("shareBtn");if(sh)sh.onclick=function(){navigator.clipboard&&navigator.clipboard.writeText(location.href);sh.textContent="✅ Link copied";};
}).catch(function(e){host.innerHTML='<p class="hint">'+esc(e.message||"Binder not found.")+'</p>';});
function openCard(c){sel=c;amt=null;var base=c?(c.askPrice!=null?c.askPrice:c.value):null;
 var old=document.querySelector(".soc-sheet");if(old)old.remove();
 var s=document.createElement("div");s.className="soc-sheet";
 s.innerHTML='<button class="soc-chip" id="socClose">‹ Back to binder</button>'+
 (c?'<img src="'+esc(c.image||"/img/ghost.png")+'" alt=""><h2 style="text-align:center">'+esc(c.name)+'</h2><p style="text-align:center">'+esc(c.set+" "+c.number+" · "+c.condition)+'</p><p style="text-align:center" class="soc-price">'+(c.askPrice!=null?"Selling "+money(c.askPrice):c.value!=null?"Market "+money(c.value):"Make an offer")+'</p>'
   :'<h2 style="text-align:center">Message '+esc(data.profile.name)+'</h2>')+
 (data.profile.me?'<p class="hint" style="text-align:center">Your card — other traders see Make offer + Message here.</p>'
 : (c&&base?'<p>Tap an offer:</p><div class="soc-row">'+[70,80,90,100].map(function(p){return '<button class="soc-chip" data-p="'+p+'">'+p+'% · '+money(base*p/100)+'</button>';}).join("")+'</div>':"")+
   (c?'<input class="soc-input" id="socAmt" type="number" min="1" step="0.01" inputmode="decimal" placeholder="Or type your offer $">':"")+
   '<textarea class="soc-input" id="socText" rows="2" placeholder="'+(c?"I want to buy it…":"Hey, I saw your binder…")+'"></textarea>'+
   '<div class="soc-row">'+(c?'<button class="soc-btn" id="socOffer">💵 Make offer</button>':"")+'<button class="soc-btn alt" id="socSend">✉️ Message seller</button></div>')+
 '<p id="socSheetMsg" role="status"></p>';
 document.body.appendChild(s);
 s.querySelector("#socClose").onclick=function(){s.remove();};
 s.querySelectorAll("[data-p]").forEach(function(b){b.onclick=function(){amt=Math.round(base*+b.dataset.p)/100;s.querySelector("#socAmt").value=amt;s.querySelectorAll("[data-p]").forEach(function(x){x.classList.toggle("on",x===b);});};});
 function done(m){s.querySelector("#socSheetMsg").innerHTML=m+' <a href="/inbox" style="color:#b6f09c">Open inbox ›</a>';}
 function fail(e){if(/profile|log in/i.test(e.message)){location.href="/profile";}s.querySelector("#socSheetMsg").textContent=e.message;}
 var ob=s.querySelector("#socOffer");if(ob)ob.onclick=async function(){try{await post("offer",{toId:id,itemId:c.id,amount:Number(s.querySelector("#socAmt").value||amt),text:s.querySelector("#socText").value});done("✅ Offer sent!");}catch(e){fail(e);}};
 var sb=s.querySelector("#socSend");if(sb)sb.onclick=async function(){try{await post("message",{toId:id,itemId:c?c.id:null,text:s.querySelector("#socText").value||"I want to buy it"});done("✅ Message sent!");}catch(e){fail(e);}};
}
})();
