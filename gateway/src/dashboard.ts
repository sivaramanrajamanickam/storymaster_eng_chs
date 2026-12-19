// Teacher / owner web dashboard, served by the gateway at "/". Plain JS, no external libraries.
export const dashboardHtml = String.raw`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>StoryMaster - AI Command Centre</title>
<style>
:root{--bg:#f6f7fb;--card:#fff;--ink:#1d2433;--mut:#667;--pri:#4f46e5;--ok:#16a34a;--warn:#d97706;--bad:#dc2626;--line:#e5e7ef}
*{box-sizing:border-box}body{margin:0;font:15px system-ui,sans-serif;background:var(--bg);color:var(--ink)}
header{background:var(--pri);color:#fff;padding:14px 18px;display:flex;justify-content:space-between;align-items:center}
main{max-width:980px;margin:0 auto;padding:14px}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px;margin:12px 0}
h2{margin:0 0 10px;font-size:17px}.row{display:flex;gap:10px;flex-wrap:wrap}
.stat{flex:1;min-width:130px;background:var(--bg);border-radius:10px;padding:10px}.stat b{display:block;font-size:20px}
.bar{height:12px;border-radius:6px;background:var(--line);overflow:hidden}.bar i{display:block;height:100%;background:var(--ok)}
button{background:var(--pri);color:#fff;border:0;border-radius:9px;padding:8px 12px;font:inherit;cursor:pointer}
button.alt{background:#e8e9f7;color:var(--pri)}button.danger{background:var(--bad)}
input,select,textarea{font:inherit;padding:8px;border:1px solid var(--line);border-radius:8px;max-width:100%}
table{border-collapse:collapse;width:100%;font-size:13px}td,th{border-bottom:1px solid var(--line);padding:5px;text-align:left}
.tag{padding:2px 8px;border-radius:99px;font-size:12px;background:var(--bg)}.OPERATIONAL{color:var(--ok)}.ALERT,.WARNING{color:var(--warn)}.STOPPED,.EMERGENCY_STOP{color:var(--bad)}
small{color:var(--mut)}#msg{position:fixed;bottom:10px;left:10px;right:10px;background:#111;color:#fff;padding:10px;border-radius:10px;display:none}
</style></head><body>
<header><b>StoryMaster · AI Command Centre</b><span id="who"></span></header>
<main>
<div id="login" class="card"><h2>Teacher sign-in</h2><input id="pw" type="password" placeholder="Admin password"> <button onclick="login()">Sign in</button></div>
<div id="app" style="display:none">
<div class="card"><h2>Budget <span id="state" class="tag"></span></h2>
<div class="row" id="stats"></div><br><div class="bar"><i id="barfill" style="width:0"></i></div><small id="barlbl"></small>
<p id="split"></p>
<div class="row"><button class="danger" onclick="emergency(true)">Emergency stop</button><button class="alt" onclick="emergency(false)">Resume</button></div></div>
<div class="card"><h2>Spending rules</h2><div class="row" id="rules"></div><br><button onclick="saveSettings()">Save rules</button>
<p><small>Prices below are placeholders until you check them on the provider's pricing page and tick "verified".</small></p><div id="prices"></div></div>
<div class="card"><h2>Novels &amp; episodes</h2>
<div class="row"><input id="nt" placeholder="Novel title"><input id="ntopic" placeholder="Curriculum topic" size="30"><select id="nf"><option>1</option><option>2</option><option>3</option><option>4</option><option>5</option></select> Form
<input id="nc" type="number" value="40" style="width:70px" title="Class minutes"> class min
<input id="nm" type="number" value="15" style="width:70px" title="Material minutes"> material min<button onclick="newNovel()">Add novel</button></div>
<div id="novels"></div></div>
<div class="card"><h2>Classes</h2><div class="row"><input id="cn" placeholder="Class name"><button onclick="newClass()">Create class</button></div><div id="classes"></div></div>
<div class="card"><h2>Recent AI requests</h2><div id="ledger"></div></div>
</div></main><div id="msg"></div>
<script>
let T=localStorage.getItem('sm_t')||'';
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
function note(t){const m=$('msg');m.textContent=t;m.style.display='block';clearTimeout(note.t);note.t=setTimeout(()=>m.style.display='none',6000)}
async function api(p,method='GET',b){const r=await fetch(p,{method,headers:{authorization:'Bearer '+T,'content-type':'application/json'},body:b===undefined?undefined:JSON.stringify(b)});
 const d=await r.json().catch(()=>({}));if(!r.ok){if(r.status===401){logout()}throw new Error(d.error||r.status)}return d}
async function login(){try{const r=await fetch('/v1/teacher/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({password:$('pw').value})});
 const d=await r.json();if(!r.ok)throw new Error(d.error);T=d.token;localStorage.setItem('sm_t',T);start()}catch(e){note(e.message)}}
function logout(){T='';localStorage.removeItem('sm_t');$('login').style.display='';$('app').style.display='none'}
async function start(){if(!T)return;$('login').style.display='none';$('app').style.display='';await refresh()}
async function refresh(){try{await Promise.all([budget(),settings(),prices(),novels(),classes(),ledger()])}catch(e){note(e.message)}}
async function budget(){const b=await api('/v1/admin/budget');$('state').textContent=b.state;$('state').className='tag '+b.state;
 const S=(l,v)=>'<div class="stat"><small>'+l+'</small><b>'+v+'</b></div>';
 $('stats').innerHTML=S('Monthly budget','RM'+b.monthly_cap_rm.toFixed(2))+S('Spent','RM'+b.spent_rm.toFixed(2))+S('Reserved','RM'+b.reserved_rm.toFixed(2))+S('Available','RM'+b.available_rm.toFixed(2))+S('Today','RM'+b.today_rm.toFixed(2));
 $('barfill').style.width=Math.min(100,b.consumed_pct)+'%';$('barfill').style.background=b.consumed_pct>=b.rules.stop_pct?'var(--bad)':b.consumed_pct>=b.rules.warn_pct?'var(--warn)':'var(--ok)';
 $('barlbl').textContent=b.consumed_pct+'% of budget used or reserved ('+b.month+')';
 $('split').innerHTML='By provider: '+(Object.entries(b.by_provider_rm).map(([k,v])=>esc(k)+' RM'+v.toFixed(2)).join(' · ')||'none yet')+'<br>By tier: '+(Object.entries(b.by_project_rm).map(([k,v])=>esc(k)+' RM'+v.toFixed(2)).join(' · ')||'none yet')}
const FIELDS=[['monthly_cap_rm','Monthly cap RM'],['daily_cap_rm','Daily cap RM'],['per_request_cap_rm','Per-request cap RM'],['per_student_daily_cap_rm','Per-student daily RM'],['stop_pct','Stop new requests at %'],['usd_myr','USD→MYR rate'],['max_retries','Max retries'],['base_minutes','Base daily minutes']];
let CFG={};
async function settings(){CFG=await api('/v1/admin/settings');$('rules').innerHTML=FIELDS.map(([k,l])=>'<label class="stat"><small>'+l+'</small><input id="f_'+k+'" type="number" step="any" value="'+CFG[k]+'" style="width:100%"></label>').join('')+
 '<label class="stat"><small>Allow video (Veo)</small><select id="f_video"><option value="false">Off</option><option value="true"'+(CFG.video_enabled?' selected':'')+'>On</option></select></label>'}
async function saveSettings(){const p={};FIELDS.forEach(([k])=>p[k]=Number($('f_'+k).value));p.video_enabled=$('f_video').value==='true';
 try{await api('/v1/admin/settings','PUT',p);note('Saved');refresh()}catch(e){note(e.message)}}
async function emergency(on){try{await api('/v1/admin/emergency','POST',{on});note(on?'All AI calls stopped':'AI calls resumed');budget()}catch(e){note(e.message)}}
async function prices(){const d=await api('/v1/admin/pricing');$('prices').innerHTML='<table><tr><th>Model</th><th>Kind</th><th>In $/Mtok</th><th>Out $/Mtok</th><th>$/item</th><th>$/sec</th><th>Verified</th><th></th></tr>'+
 d.prices.map((p,i)=>'<tr><td>'+esc(p.model)+'</td><td>'+p.kind+'</td>'+['in_usd_per_mtok','out_usd_per_mtok','usd_per_item','usd_per_second'].map(k=>'<td><input size="6" id="p'+i+k+'" value="'+(p[k]??'')+'"></td>').join('')+
 '<td><input type="checkbox" id="p'+i+'v" '+(p.verified?'checked':'')+'></td><td><button class="alt" onclick="savePrice('+i+',\''+esc(p.model)+'\')">Save</button></td></tr>').join('')+'</table>'}
async function savePrice(i,model){const g=k=>{const v=$('p'+i+k).value;return v===''?null:Number(v)};
 try{await api('/v1/admin/pricing','PUT',{model,in_usd_per_mtok:g('in_usd_per_mtok'),out_usd_per_mtok:g('out_usd_per_mtok'),usd_per_item:g('usd_per_item'),usd_per_second:g('usd_per_second'),version:'v'+Date.now(),verified:$('p'+i+'v').checked});note('Price saved')}catch(e){note(e.message)}}
async function novels(){const d=await api('/v1/novels');const cnt={};d.assets.forEach(a=>cnt[a.episode_id+a.kind]=a.c);
 $('novels').innerHTML=d.novels.map(n=>'<h3>'+esc(n.title)+' <small>'+esc(n.topic)+' · '+esc(n.level)+'</small> <button class="alt" onclick="newEp(\''+n.id+'\')">+ Episode</button></h3>'+
 d.episodes.filter(e=>e.novel_id===n.id).map(e=>{const im=cnt[e.id+'image']||0,au=cnt[e.id+'audio']||0;
 return '<div class="row" style="align-items:center;margin:4px 0"><span style="min-width:200px">'+e.n+'. '+esc(e.title)+' <span class="tag">'+e.status+'</span></span>'+
 '<button onclick="gen(\''+e.id+'\',\'story\')">'+(e.has_story?'Redo story':'1 Story')+'</button>'+
 '<button '+(e.has_story?'':'disabled ')+'onclick="genAll(\''+e.id+'\',\'comic\')">2 Comic ('+im+')</button>'+
 '<button '+(e.has_story?'':'disabled ')+'onclick="genAll(\''+e.id+'\',\'voice\')">3 Voice ('+au+')</button>'+
 '<button class="alt" '+(e.has_story?'':'disabled ')+'onclick="approve(\''+e.id+'\','+(e.status!=='approved')+')">'+(e.status==='approved'?'Hide':'Approve')+'</button></div>'}).join('')).join('')||'<p><small>No novels yet.</small></p>'}
async function newNovel(){try{await api('/v1/novels','POST',{title:$('nt').value,topic:$('ntopic').value,form:Number($('nf').value),class_minutes:Number($('nc').value),material_minutes:Number($('nm').value)});refresh()}catch(e){note(e.message)}}
async function newEp(id){try{await api('/v1/novels/'+id+'/episodes','POST',{});refresh()}catch(e){note(e.message)}}
async function gen(id,what){note('Generating '+what+'… this can take a minute');try{const r=await api('/v1/episodes/'+id+'/'+what,'POST',{});note('Done · cost RM'+r.cost_rm.toFixed(3));refresh()}catch(e){note(e.message)}}
async function genAll(id,what){try{const d=await api('/v1/episodes/'+id);const n=d.story.panels.length;
 for(let i=0;i<n;i++){note(what+' panel '+(i+1)+'/'+n+'…');await api('/v1/episodes/'+id+'/'+what+'/'+i,'POST',{})}note('All '+n+' '+what+' panels done');refresh()}catch(e){note(e.message);refresh()}}
async function approve(id,yes){try{await api('/v1/episodes/'+id+'/approve','POST',{approved:yes});refresh()}catch(e){note(e.message)}}
async function newClass(){try{const r=await api('/v1/classes','POST',{name:$('cn').value});note('Class code: '+r.code);refresh()}catch(e){note(e.message)}}
async function classes(){const d=await api('/v1/classes');$('classes').innerHTML='<table><tr><th>Class</th><th>Join code</th><th>Points</th><th>Unlocked</th><th>Teacher cap</th><th></th></tr>'+d.classes.map(c=>
 '<tr><td>'+esc(c.name)+'</td><td><b>'+c.code+'</b></td><td>'+c.points+'</td><td>Tier '+c.tier+' · '+esc(c.tier_name)+'</td><td><select onchange="lock(\''+c.id+'\',this.value)">'+[1,2,3,4].map(t=>'<option '+(t===c.tier_lock?'selected':'')+'>'+t+'</option>').join('')+'</select></td><td><button class="alt" onclick="roster(\''+c.id+'\')">Students</button></td></tr>').join('')+'</table><div id="roster"></div>'}
async function lock(id,v){try{await api('/v1/classes/'+id,'PUT',{tier_lock:Number(v)});refresh()}catch(e){note(e.message)}}
async function roster(id){const d=await api('/v1/classes/'+id);$('roster').innerHTML='<h3>Students</h3><table><tr><th>Name</th><th>Points</th><th>Daily minutes (override)</th><th>Award</th></tr>'+d.students.map(s=>
 '<tr><td>'+esc(s.name)+'</td><td>'+s.points+'</td><td><input size="3" value="'+(s.allowance_override_min??'')+'" onchange="allow(\''+s.id+'\',this.value)"></td><td><button class="alt" onclick="pts(\''+s.id+'\',5)">+5</button> <button class="alt" onclick="pts(\''+s.id+'\',-5)">-5</button></td></tr>').join('')+'</table>'}
async function pts(id,p){try{await api('/v1/points','POST',{student_id:id,points:p});refresh()}catch(e){note(e.message)}}
async function allow(id,v){try{await api('/v1/students/'+id+'/allowance','PUT',{minutes:v===''?null:Number(v)});note('Saved')}catch(e){note(e.message)}}
async function ledger(){const d=await api('/v1/admin/ledger');$('ledger').innerHTML='<table><tr><th>Time</th><th>Tier</th><th>Model</th><th>Est RM</th><th>Actual RM</th><th>Status</th></tr>'+d.entries.map(e=>
 '<tr><td>'+new Date(e.ts).toLocaleString()+'</td><td>'+esc(e.project)+'</td><td>'+esc(e.model)+'</td><td>'+(e.est_micro/1e6).toFixed(3)+'</td><td>'+(e.actual_micro==null?'':(e.actual_micro/1e6).toFixed(3))+'</td><td>'+esc(e.status)+'</td></tr>').join('')+'</table>'}
start();
</script></body></html>`;
