'use strict';
const $=id=>document.getElementById(id), cv=$('cloud'), ctx=cv.getContext('2d');
const api=async(path,data)=>{
  const r=await fetch('/api/mid360/'+path,{headers:{'X-Station':'mid360'},method:data?'POST':'GET',body:data&&JSON.stringify(data),signal:AbortSignal.timeout(4000)});
  if(!r.ok)throw Error(await r.text());
  return r;
};
const palette=Array.from({length:256},(_,i)=>{
  const colors=[[71,122,255],[38,217,206],[255,220,89],[255,100,87]];
  const t=i/85,k=Math.min(2,Math.floor(t));
  return 'rgb('+colors[k].map((v,j)=>Math.round(v+(t-k)*(colors[k+1][j]-v))).join(',')+')';
});
let points=[],selected=null,yaw=.56,tilt=.65,zoom=1,frozen=false,connected=false,loopback=false,busy=false,revision=0,last=-1;
let showMap=false,trail=[],previewFrame=-1,recording=false;
function draw(){
  const W=cv.clientWidth,H=cv.clientHeight,dpr=Math.min(2,devicePixelRatio||1);
  if(cv.width!==Math.round(W*dpr)||cv.height!==Math.round(H*dpr)){cv.width=Math.round(W*dpr);cv.height=Math.round(H*dpr)}
  ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,W,H);
  const a=Math.cos(yaw),b=Math.sin(yaw),c=Math.cos(tilt),d=Math.sin(tilt),s=Math.min(W,H)/16*zoom;
  const project=(x,y,z)=>[W/2+s*(x*b-y*a),H/2-s*((x*a+y*b)*d+z*c)];
  function line(p,q,col){ctx.strokeStyle=col;ctx.beginPath();ctx.moveTo(...p);ctx.lineTo(...q);ctx.stroke()}
  for(let i=-10;i<=10;i++){
    line(project(i,-10,0),project(i,10,0),'#294059');
    line(project(-10,i,0),project(10,i,0),'#294059');
  }
  for(const [x,y,z,label,color] of [[2,0,0,'X','#ff8980'],[0,2,0,'Y','#61dbaa'],[0,0,2,'Z','#70b7ff']]){
    const q=project(x,y,z);line(project(0,0,0),q,color);ctx.fillStyle=color;ctx.font='bold 14px monospace';ctx.fillText(label,q[0]+4,q[1]-4);
  }
  const mode=$('color').selectedIndex;
  $('legend').textContent=['−2 m       高度       4 m','0 m       距离       20 m','0      反射率原值      255'][mode];
  for(const p of points){
    p.u=W/2+s*(p.x*b-p.y*a);p.v=H/2-s*((p.x*a+p.y*b)*d+p.z*c);
    if(p.u<0||p.u>=W||p.v<0||p.v>=H)continue;
    const value=mode===0?(p.z+2)*42.5:mode===1?p.r*12.75:p.ref;
    ctx.fillStyle=palette[Math.max(0,Math.min(255,Math.round(value)))];ctx.fillRect(p.u-1,p.v-1,2,2);
  }
  if(showMap&&trail.length){
    ctx.save();ctx.strokeStyle='#ffcb48';ctx.lineWidth=3;ctx.beginPath();
    for(const p of trail)ctx.lineTo(...project(...p));
    ctx.stroke();ctx.beginPath();ctx.arc(...project(...trail.at(-1)),5,0,2*Math.PI);
    ctx.fillStyle='#ffcb48';ctx.fill();ctx.restore();
  }
  if(selected){
    line(project(0,0,0),[selected.u,selected.v],'#ffcf66');
    ctx.beginPath();ctx.arc(selected.u,selected.v,7,0,Math.PI*2);ctx.strokeStyle='white';ctx.stroke();
  }
  $('countLabel').textContent=showMap?'地图预览点数':'有效点 / 约 100 ms';
  $('count').textContent=points.length.toLocaleString();
  $('empty').hidden=points.length>0;
  $('hold').disabled=!points.length;$('save').disabled=showMap||!points.length;
}
function freeze(on){
  frozen=on;$('hold').textContent=on?'恢复实时':'冻结画面';
  if(!on){selected=null;last=-1;$('picked').textContent='点击点云查看坐标、斜距和反射率。'}
  draw();
}
function setConnected(on){
  connected=on;revision++;loopback=$('host').value.startsWith('127.');
  for(const id of ['host','device','active','start'])$(id).disabled=on;
  $('stop').disabled=!on;
  $('state').textContent=on?'等待点云':'未连接';
  $('empty').textContent=on?'正在监听 UDP 56301':'连接雷达后显示点云';
  for(const id of ['packets','bad','age'])$(id).textContent='—';
  if(!showMap){points=[];freeze(false)}
}
async function init(){
  $('start').disabled=true;
  try{
    const info=await (await api('info')).json();
    for(const ip of info.ips.sort((a,b)=>Number(a.startsWith('127.'))-Number(b.startsWith('127.')))){
      $('host').add(new Option(ip+' · '+(ip.startsWith('127.')?'本机测试':info.names[ip]||'网卡'),ip));
    }
    const cfg=info.config;
    if(cfg.Host)$('host').value=cfg.Host;
    $('device').value=cfg.Device||'';$('active').checked=info.connected && cfg.Active;
    $('active').onchange();
    setConnected(info.connected);
  }catch(e){$('notice').textContent='请启动新版上位机后进入硬件页。'+e.message}
}
$('active').onchange=()=>{$('start').textContent=$('active').checked?'配置并采集':'开始接收'};
$('start').onclick=async()=>{
  $('start').disabled=true;$('notice').textContent='正在连接…';
  try{
    await api('start',{Host:$('host').value,Device:$('device').value.trim(),Active:$('active').checked});
    setConnected(true);$('notice').textContent='';
  }catch(e){$('notice').textContent=e.message;$('start').disabled=false}
};
$('stop').onclick=async()=>{
  try{await api('stop',{});setConnected(false);$('notice').textContent='本机已停止接收。'}catch(e){$('notice').textContent=e.message}
};
async function poll(){
  if(!connected||busy)return;
  const rev=revision;busy=true;
  try{
    const res=await api('frame'),buf=await res.arrayBuffer();
    if(rev!==revision)return;
    if(res.status===204){setConnected(false);return}
    const header=k=>res.headers.get('X-'+k),age=Number(header('Age')),n=Number(header('Frame'));
    const alive=age<=1000;
    $('bad').textContent=header('Bad');$('packets').textContent=header('Packets');
    $('age').textContent=+header('Packets')?age+' ms':'—';
    $('state').textContent=(loopback?'本机测试 · ':'')+(frozen?'已冻结 · ':'')+(alive?'收包中':+header('Packets')?'信号中断':'等待点云');
    $('notice').textContent=alive?'来源 '+$('device').value+' · UDP 56300'+(+header('Unchecked')?' · '+header('Unchecked')+' 包 CRC 为零，未校验':''):+header('Packets')?'超过 1 秒未收到有效包，请检查连接。':decodeURIComponent(header('Note'));
    if(frozen||showMap)return;
    if(!alive){$('empty').textContent=+header('Packets')?'点云已中断':'尚未收到有效数据包';if(points.length){points=[];draw()}return}
    if(n===last)return;
    last=n;decodePoints(new DataView(buf),buf.byteLength);
    $('empty').textContent='当前窗口无有效点';draw();
  }catch(e){
    if(rev===revision){$('state').textContent='本机服务异常';$('notice').textContent=e.message;if(!frozen&&!showMap){points=[];last=-1;draw()}}
  }finally{busy=false}
}
function decodePoints(v,length){
    points=[];
    for(let i=0;i+14<=length;i+=14){
      const x=v.getInt32(i,true)/1000,y=v.getInt32(i+4,true)/1000,z=v.getInt32(i+8,true)/1000;
      points.push({x,y,z,r:Math.hypot(x,y,z),ref:v.getUint8(i+12),tag:v.getUint8(i+13)});
    }
}
for(const [id,a,b] of [['iso',.56,.65],['top',0,Math.PI/2],['side',Math.PI/2,0]]){
  $(id).onclick=()=>{yaw=a;tilt=b;zoom=1;document.querySelectorAll('nav button').forEach(el=>el.classList.toggle('on',el.id===id));draw()};
}
$('hold').onclick=()=>freeze(!frozen);$('color').onchange=draw;
let drag=null;
cv.onpointerdown=e=>{cv.setPointerCapture(e.pointerId);drag={x:e.clientX,y:e.clientY,yaw,tilt,moved:false}};
cv.onpointermove=e=>{
  if(!drag)return;
  const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
  if(Math.hypot(dx,dy)>4){drag.moved=true;yaw=drag.yaw+dx*.01;tilt=Math.max(-1.57,Math.min(1.57,drag.tilt+dy*.01));draw()}
};
cv.onpointercancel=()=>drag=null;
cv.onpointerup=e=>{
  const click=drag&&!drag.moved;drag=null;if(!click)return;
  let best=12,hit=null;
  for(const p of points){const d=Math.hypot(p.u-e.offsetX,p.v-e.offsetY);if(d<best){hit=p;best=d}}
  if(hit){
    selected=hit;freeze(true);
    $('picked').textContent='X '+hit.x.toFixed(3)+'   Y '+hit.y.toFixed(3)+'   Z '+hit.z.toFixed(3)+' m\n斜距 '+hit.r.toFixed(3)+' m · 反射率 '+hit.ref+' · Tag '+hit.tag;
  }
};
cv.onwheel=e=>{e.preventDefault();zoom=Math.max(.08,Math.min(30,zoom*Math.exp(-e.deltaY*.001)));draw()};
$('save').onclick=()=>{
  const rows=points.map(p=>[p.x,p.y,p.z,p.r.toFixed(4),p.ref,p.tag].join(','));
  const a=document.createElement('a');a.download=(loopback?'test-':'')+'mid360-'+Date.now()+'.csv';
  a.href=URL.createObjectURL(new Blob(['x_m,y_m,z_m,range_m,reflectivity,tag\r\n'+rows.join('\r\n')],{type:'text/csv'}));a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000);
};
new ResizeObserver(draw).observe(cv);
function toggleMap(on){
  showMap=on;previewFrame=-1;points=[];trail=[];freeze(false);
  $('mapView').textContent=on?'实时点云':'地图预览';
  $('empty').textContent=on?'等待配准点云':'等待实时点云';
}
$('mapView').onclick=()=>toggleMap(!showMap);
$('mapMode').onchange=()=>{
  const moving=$('mapMode').value==='moving';
  $('mapLimit').value=moving?'60':'10';
  $('mapStart').textContent=moving?'开始建图':'开始累积';
  $('mapNote').textContent=moving?'起步前静止 2 秒，缓慢移动。黄线为估计轨迹，预览抽样，无闭环校正。':'固定雷达，定时保存全部有效点。';
};
async function preview(frame){
  if(!showMap||frozen||previewFrame===frame)return;
  const r=await api('map/preview'),v=new DataView(await r.arrayBuffer());
  if(!showMap||frozen)return;
  const length=14*Number(r.headers.get('X-Preview-Points'));
  decodePoints(v,length);trail=[];
  for(let i=length;i+12<=v.byteLength;i+=12){
    trail.push([0,4,8].map(k=>v.getInt32(i+k,true)/1000));
  }
  previewFrame=frame;draw();
}
let mapPending=false,queuedAction='';
async function mapRequest(action='status'){
  if(mapPending){
    if(action!=='status')queuedAction=action;
    return;
  }
  mapPending=true;
  try{
    const data=action==='status'?undefined:{Moving:$('mapMode').value==='moving',Seconds:Number($('mapLimit').value)};
    const m=await (await api('map/'+action,data)).json();
    if(m.Recording&&!recording){
      $('mapMode').value=m.Moving?'moving':'fixed';
      $('mapMode').onchange();$('mapLimit').value=m.Limit;
      toggleMap(m.Moving);
    }
    const changed=recording!==m.Recording;
    recording=m.Recording;
    $('mapMode').disabled=recording;
    $('mapView').disabled=!m.Moving||!m.Aligned;
    $('mapStart').disabled=!connected||m.Recording;
    $('mapSave').disabled=!m.Recording;
    $('mapLimit').disabled=m.Recording;
    $('mapStats').textContent=m.Limit?m.Seconds.toFixed(1)+' s · '+m.Points.toLocaleString()+' 点 · '+(m.Points*17/1048576).toFixed(1)+' MiB':'';
    if(m.Moving)$('mapStats').textContent+=' · 匹配 '+m.Aligned+' / 失败 '+m.Failed+' / 跳过 '+m.Skipped+' · 残差 '+(100*m.RMS).toFixed(1)+' cm · XYZ '+m.Position.map(x=>x.toFixed(2)).join(', ')+' m';
    if(m.Message&&(changed||recording||!$('mapNote').dataset.loaded))$('mapNote').textContent=m.Message+(m.Recording?'，到时自动保存。画面冻结不影响采集。':'')+(m.Path?' · '+m.Path:'')+(m.Rejected?' · 异常包 '+m.Rejected:'');
    $('mapNote').dataset.loaded='1';
    if(m.Moving)await preview(m.Aligned);
    else if(showMap)toggleMap(false);
  }catch(e){
    $('mapNote').textContent=e.message;
    if(action!=='status')$('mapNote').dataset.until=Date.now()+3500;
  }finally{
    mapPending=false;
    if(queuedAction){const next=queuedAction;queuedAction='';mapRequest(next)}
  }
}
$('mapStart').onclick=()=>mapRequest('start');
$('mapSave').onclick=()=>mapRequest('save');
setInterval(()=>{if(Date.now()>Number($('mapNote').dataset.until||0))mapRequest()},400);
init();setInterval(poll,100);
setInterval(()=>fetch('/api/ping').catch(()=>{}),2000);
