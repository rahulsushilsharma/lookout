// Live agents view: listens to /events (SSE) and redraws sessions, the rail badge and project cards.
const S=new Map(),E=s=>String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"})[c]);
let got=false;
// Inline Markdown only (code, links, bold, italic); escapes first, links limited to http(s). Mirrors md() in render.go.
const M=s=>E(s)
  .replace(/`([^`]+)`/g,"<code>$1</code>")
  .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g,'<a href="$2" target="_blank" rel="noopener">$1</a>')
  .replace(/\*\*([^*]+)\*\*/g,"<b>$1</b>")
  .replace(/(^|[^\w*])\*([^*\s][^*]*)\*(?!\w)/g,"$1<i>$2</i>");
const ago=t=>{const s=(Date.now()-t)/1000;return s<60?Math.round(s)+"s ago":s<3600?Math.round(s/60)+"m ago":Math.round(s/3600)+"h ago"};
const K=n=>n>=1e6?(n/1e6).toFixed(1)+"M":n>=1e3?Math.round(n/1e3)+"k":String(n);
// tokens from the agent's own log: in = uncached + cache writes, cached = cache reads
const tok=s=>{const t=s.tokens||{},i=(t.in||0)+(t.cacheWrite||0);return i||t.out||t.cacheRead?'<div class="tok">'+(s.model?'<span>'+E(s.model)+'</span>':'')+'<span>in '+K(i)+'</span><span>cached '+K(t.cacheRead||0)+'</span><span>out '+K(t.out||0)+'</span></div>':''};
const state=s=>{const a=Date.now()-s.last;return a<60000?"working":a<1800000?"idle":"ended"};
// working sessions first, then newest first
const recent=()=>[...S.values()].filter(s=>Date.now()-s.last<86400000).sort((a,b)=>(state(b)==="working")-(state(a)==="working")||b.last-a.last);
const sess=(s,open)=>{const st=state(s),cur=s.actions[s.actions.length-1];return '<article class="sess '+st+'"><div class="row"><span class="dot '+st+'" aria-hidden="true"></span><a class="proj" href="#p/'+encodeURIComponent(s.project)+'">'+E(s.project)+'</a><span class="b s">'+E(s.agent)+'</span><span class="ago">'+st+', '+ago(s.last)+'</span></div>'+(s.prompt?'<p class="p">“'+E(s.prompt)+'”</p>':'')+tok(s)+(cur?'<div class="cur">'+M(cur.a)+'</div>':'')+'<details data-id="'+E(s.id)+'"'+(open?' open':'')+'><summary>Last '+s.actions.length+' steps'+(s.files.length?', '+s.files.length+' files edited':'')+'</summary><ol>'+s.actions.slice().reverse().map(a=>'<li>'+E(a.a)+'</li>').join("")+'</ol>'+(s.files.length?'<p class="p">Edited: '+s.files.map(E).join(", ")+'</p>':'')+'</details></article>'};
window.sessFor=n=>{const l=recent().filter(s=>s.project===n);return l.length?'<h4>Agent sessions</h4><div class="list">'+l.map(s=>sess(s,false)).join("")+'</div>':""};
function draw(){if(!got)return;const list=recent();const open=new Set([...document.querySelectorAll("#sessions details[open]")].map(d=>d.dataset.id));
document.getElementById("sessions").innerHTML=list.length?[["working","Working"],["idle","Idle"],["ended","Ended"]].map(([k,t])=>{const g=list.filter(s=>state(s)===k);return g.length?'<section class="group"><h2>'+t+' <span class="num">'+g.length+'</span></h2><div class="list">'+g.map(s=>sess(s,open.has(s.id))).join("")+'</div></section>':""}).join(""):'<div class="empty"><i class="ic" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="7" width="16" height="12" rx="3"/><path d="M12 3v4"/><circle cx="12" cy="2.5" r="1"/><circle cx="9" cy="12.5" r="1" fill="currentColor" stroke="none"/><circle cx="15" cy="12.5" r="1" fill="currentColor" stroke="none"/><path d="M9 16h6"/></svg></i><h3>No agent activity</h3><p>Claude Code and Antigravity sessions from the last 24 hours show up here.</p></div>';
const w=list.filter(s=>state(s)==="working").length,nb=document.getElementById("nb");nb.hidden=!w;nb.textContent=w;const wa=document.getElementById("wa");if(wa)wa.textContent=w;
document.querySelectorAll("#cards article").forEach(a=>{a.classList.remove("busy");a.querySelector(".busyline")?.remove()});
for(const s of list){if(state(s)!=="working")continue;const h=[...document.querySelectorAll("#cards article h3")].find(h=>h.textContent===s.project);if(!h)continue;const art=h.closest("article");art.classList.add("busy");const cur=s.actions[s.actions.length-1];if(cur&&!art.querySelector(".busyline")){const task=JSON.parse(art.dataset.doing||"{}")[s.agent];art.querySelector("header").insertAdjacentHTML("afterend",'<div class="busyline">'+E(s.agent)+(task?' on '+E(task):'')+': '+E(cur.a)+'</div>')}}}
function connect(){const es=new EventSource("/events");es.onopen=()=>{conn.textContent="live";conn.className="conn on"};es.onerror=()=>{conn.textContent="reconnecting";conn.className="conn"};
es.addEventListener("sessions",e=>{got=true;for(const s of JSON.parse(e.data))S.set(s.id,s);draw()});
es.addEventListener("cards",e=>{const d=JSON.parse(e.data);document.getElementById("cards").innerHTML=d.sections;document.getElementById("counts").innerHTML=d.counts;applyFilter();draw()})}
connect();setInterval(draw,5000);
