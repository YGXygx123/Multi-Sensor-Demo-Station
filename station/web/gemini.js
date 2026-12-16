'use strict';
const $=id=>document.getElementById(id),picture=$('picture'),ctx=picture.getContext('2d'),cv=$('cloud');
const views={
  color:{stream:'color',height:480,save:'彩色 PNG',hint:'彩色镜头 · 观察颜色和轮廓，切到「双目深度」测距',info:'保存彩色原图，不含界面标记。'},
  depth:{stream:'depth',height:400,save:'深度 PNG',hint:'单击测距 · 黑色区域没有读数 · 近红远蓝',info:'16 位灰度 PNG，像素值为毫米，0 表示无效。普通看图软件中可能偏暗。'},
  cloud:{stream:'depth',height:400,save:'点云 PCD',hint:'左键旋转 · 右键平移 · 滚轮缩放 · 点击测点并定格',info:'保存完整有效点云。进入 PCD 查看器，点「打开本地 PCD」选择文件。'},
  ir:{stream:'ir',height:400,save:'红外 PNG',hint:'红外灰度图 · 观察白板上的散斑，亮度不代表距离',info:'保存 16 位灰度 PNG，保留原始 10 位红外读数。'}
};
let view='depth',status={},frame=null,frozen=false,revision=0,busy=false,saving=false;
const headers={'X-Station':'gemini','X-Gemini-Client':crypto.randomUUID()};
async function api(path,post=false){
  const r=await fetch('/api/gemini/'+path,{headers,method:post?'POST':'GET',signal:AbortSignal.timeout(5000)});
  if(!r.ok)throw Error((await r.json()).Message);
  return r;
}
function message(e){
  return e instanceof TypeError||e.name==='TimeoutError'?'本机服务未响应，请重启演示台。':e.message;
}
function empty(text){
  $('empty').hidden=!text;
  $('empty').textContent=text;
}
function buttons(){
  $('connect').disabled=busy||!!status.Running;
  $('disconnect').disabled=busy||!status.Running;
  $('hold').disabled=busy||!frame;
  $('hold').textContent=frozen?'恢复实时':'定格画面';
  $('badge').hidden=!frozen;
  $('save').disabled=busy||saving||!frame||(view==='cloud'&&!pointCount);
  $('save').textContent=saving?'正在保存…':'保存'+views[view].save;
}
function updateInfo(){
  const m=views[view],k=view==='color'?status.Color:status.Depth;
  $('device').textContent=status.Device||'—';
  $('usb').textContent=status.USB||'—';
  $('mode').textContent=status.Connected?'640 × '+m.height:'—';
  const fps=status.FPS?.[m.stream];
  $('fps').textContent=fps==null?'—':fps+' fps';
  $('paramTitle').textContent=(view==='color'?'彩色':'深度')+'出厂内参 · 像素';
  $('focal').textContent=k?.FX?k.FX.toFixed(2)+' / '+k.FY.toFixed(2):'—';
  $('center').textContent=k?.FX?k.CX.toFixed(2)+' / '+k.CY.toFixed(2):'—';
  $('description').textContent=view==='color'?'彩色镜头和深度镜头位置不同，两个画面没有对齐。':'深度图使用这组内参还原三维位置。斜距从光心量到目标。';
}
function clearFrame(){
  revision++;frame=null;frozen=false;selected=null;pointCount=0;
  historyZ=[];drawChart();$('value').textContent='—';$('pixel').textContent='';
  $('target').hidden=picture.hidden=cv.hidden=true;
  $('points').textContent='';
  $('picked').textContent='单击一个点，定格并读取 XYZ 和斜距。';
}
function applyStatus(s){
  status=s;
  $('state').classList.toggle('live',!!s.Connected);
  $('state').textContent=s.Connected?'实机在线':s.Running?'连接中':'未连接';
  $('notice').textContent=/USB\s*2/i.test(s.USB)?'USB 2.0 降速，1280×800 深度仅 7 fps。请换 USB 3.0 数据线和接口直连。':'';
  if(!s.Connected){
    if(frame)clearFrame();
    empty(s.Message);
    if(!s.Running)$('connect').textContent='重新连接';
  }else if(!frame)empty('等待第一帧…');
  updateInfo();buttons();
}
async function control(action){
  if(busy)return;
  busy=true;clearFrame();buttons();
  empty(action==='start'?'正在打开相机…':'正在释放相机…');
  try{applyStatus(await (await api(action,true)).json())}
  catch(e){applyStatus({Message:message(e)})}
  finally{busy=false;buttons()}
}
async function monitor(){
  if(!status.Running||busy)return;
  const rev=revision;
  try{
    const s=await (await api('status')).json();
    if(!busy&&rev===revision)applyStatus(s);
  }catch(e){if(!busy&&rev===revision)applyStatus({Message:message(e)})}
}
function changeView(name){
  if(view===name&&frame)return;
  const keep=frame&&views[name].stream===views[view].stream;
  if(!keep)clearFrame();
  revision++;view=name;
  const m=views[view];
  document.querySelector('aside').scrollTop=0;
  document.querySelectorAll('[data-view]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.view===view));
  for(const key of ['color','depth','cloud','ir'])$(key+'Panel').hidden=key!==view;
  $('params').hidden=view==='ir';
  $('hint').textContent=m.hint;
  $('saveInfo').textContent=m.info;
  $('legend').hidden=m.stream!=='depth';
  $('target').hidden=true;
  picture.classList.toggle('depth',view==='depth');
  picture.width=640;picture.height=m.height;
  historyZ=[];selected=null;
  $('picked').textContent='单击一个点，定格并读取 XYZ 和斜距。';
  if(keep)renderFrame();
  else if(status.Connected)empty('等待画面…');
  updateInfo();buttons();resize();
}
function hold(on){
  revision++;frozen=on;
  if(!on){
    historyZ=[];selected=null;
    $('picked').textContent='单击一个点，定格并读取 XYZ 和斜距。';
    if(view==='cloud')drawCloud();
  }
  buttons();
}
async function save(){
  const kind=view==='cloud'?'pcd':views[view].stream;
  saving=true;buttons();$('result').className='';$('result').textContent='正在保存当前帧…';
  try{
    const data=await (await api('save?kind='+kind+'&id='+frame.id,true)).json();
    $('result').textContent='已保存到 '+data.Path;
  }catch(e){$('result').className='error';$('result').textContent=message(e)}
  finally{saving=false;buttons()}
}

// One outstanding request. A delayed decode cannot replace a frozen or switched view.
async function tick(){
  const rev=revision,kind=views[view].stream;
  if(!busy&&status.Connected&&!frozen){
    try{
      const r=await api('frame?kind='+kind+'&after='+(frame?.id||0));
      if(r.status!==204){
        const data=kind==='color'?await createImageBitmap(await r.blob()):new Uint16Array(await r.arrayBuffer());
        if(rev===revision){
          frame={id:r.headers.get('X-Frame'),time:Number(r.headers.get('X-Time')),data};
          renderFrame();buttons();
        }
        if(kind==='color')data.close();
      }
    }catch(e){if(rev===revision){clearFrame();buttons();empty(message(e))}}
  }
  setTimeout(tick,status.Connected&&!frozen?24:100);
}
const ramp=[[255,101,90],[255,218,99],[43,215,202],[83,126,255]];
const palette=Array.from({length:256},(_,i)=>{
  const k=Math.min(2,Math.floor(i/85)),t=i/85-k;
  return ramp[k].map((x,j)=>Math.round(x+(ramp[k+1][j]-x)*t));
});
const gray=Array.from({length:1024},(_,i)=>Math.round(255*Math.sqrt(i/1023)));
const pixels=ctx.createImageData(640,400);
function renderFrame(){
  empty('');
  picture.hidden=view==='cloud';cv.hidden=view!=='cloud';
  if(view==='cloud'){buildCloud();return}
  if(view==='color'){
    ctx.drawImage(frame.data,0,0);
    // 识别框只叠加在显示画布上，后端保存的仍是原图。
    Yolo.submit(frame.data,640,480);
    Yolo.draw(ctx);
    return;
  }
  const out=pixels.data,src=frame.data;
  for(let i=0,j=0;i<src.length;i++,j+=4){
    const z=src[i];
    if(view==='ir')out[j]=out[j+1]=out[j+2]=gray[Math.min(1023,z)];
    else if(!z)out[j]=out[j+1]=out[j+2]=0;
    else{
      const c=palette[Math.max(0,Math.min(255,Math.round((z-250)*255/2250)))];
      out[j]=c[0];out[j+1]=c[1];out[j+2]=c[2];
    }
    out[j+3]=255;
  }
  ctx.putImageData(pixels,0,0);
  if(view==='depth')measure();
}
function marker(x,y){
  const t=$('target');
  t.style.left=x+'px';t.style.top=y+'px';t.hidden=false;
}
let u=320,v=200,historyZ=[];
function median(depth,x,y){
  const good=[];let total=0;
  for(let j=Math.max(0,y-5);j<=Math.min(399,y+5);j++){
    for(let i=Math.max(0,x-5);i<=Math.min(639,x+5);i++){
      const z=depth[j*640+i];total++;if(z)good.push(z);
    }
  }
  if(good.length*2<=total)return null;
  good.sort((a,b)=>a-b);
  return (good[(good.length-1)>>1]+good[good.length>>1])/2;
}
function measure(){
  const z=median(frame.data,u,v);
  $('value').textContent=z===null?'未测到':(z/1000).toFixed(3)+' m';
  $('pixel').textContent='像素 ('+u+', '+v+')'+(z!==null&&(z<250||z>2500)?' · 超出标称量程':'');
  marker(picture.offsetLeft+(u+.5)*picture.clientWidth/640,picture.offsetTop+(v+.5)*picture.clientHeight/400);
  if(historyZ.at(-1)?.t!==frame.time)historyZ.push({t:frame.time,z});
  while(historyZ[0].t<frame.time-10000)historyZ.shift();
  drawChart();
}
function drawChart(){
  const c=$('chart').getContext('2d');
  c.clearRect(0,0,560,230);c.font='22px Consolas';c.fillStyle='#a9bed5';
  const values=historyZ.filter(p=>p.z!==null).map(p=>p.z);
  const lo=values.length?Math.max(0,Math.min(...values)-10):250;
  const hi=values.length?Math.max(...values)+10:2500;
  for(let i=0;i<3;i++){
    const y=22+i*78;
    c.fillText(((hi-(hi-lo)*i/2)/1000).toFixed(3),0,y+6);
    c.strokeStyle='#30455b';c.beginPath();c.moveTo(72,y);c.lineTo(554,y);c.stroke();
  }
  c.fillText('−10 s',72,218);c.fillText('0 s',512,218);
  c.strokeStyle='#46decd';c.lineWidth=3;c.beginPath();
  let prev=0;
  for(const p of historyZ){
    if(p.z===null){prev=0;continue}
    const x=554-(historyZ.at(-1).t-p.t)*.0482,y=22+156*(hi-p.z)/(hi-lo);
    if(p.t-prev>400)c.moveTo(x-2,y);
    c.lineTo(x,y);prev=p.t;
  }
  c.stroke();
}
function choose(x,y){
  u=Math.min(639,Math.max(0,x));v=Math.min(399,Math.max(0,y));historyZ=[];
  if(view==='depth'&&frame)measure();
}
picture.onclick=e=>{
  if(view!=='depth')return;
  const b=picture.getBoundingClientRect();
  choose(Math.floor(640*(e.clientX-b.left)/b.width),Math.floor(400*(e.clientY-b.top)/b.height));
};
$('reset').onclick=()=>choose(320,200);

// Camera coordinates in metres. Use the same basis for rendering, picking and the marker.
const gl=cv.getContext('webgl',{antialias:false,alpha:true});
const flat=gl?null:cv.getContext('2d');
const xyz=new Float32Array(640*400*3);
let program,buffer,pointCount=0,selected=null,drag=null;
let yaw=.28,pitch=-.15,zoom=1,panX=0,panY=0;
function setupGL(){
  program=gl.createProgram();
  function shader(type,src){
    const sh=gl.createShader(type);
    gl.shaderSource(sh,src);gl.compileShader(sh);
    if(!gl.getShaderParameter(sh,gl.COMPILE_STATUS))throw Error('点云着色器启动失败，请更新显卡驱动。');
    gl.attachShader(program,sh);
  }
  shader(gl.VERTEX_SHADER,`
    attribute vec3 point;
    uniform vec3 right,down,forward;
    uniform vec2 scale,pan;
    uniform float size;
    varying vec3 color;
    void main(){
      vec3 p=point-vec3(0.,0.,1.25);
      gl_Position=vec4(vec2(dot(p,right),dot(p,down))*scale+pan,dot(p,forward)/5.,1.);
      gl_PointSize=size;
      float t=clamp((point.z-.25)/.75,0.,3.);
      vec3 a=vec3(255.,101.,90.), b=vec3(255.,218.,99.), c=vec3(43.,215.,202.), d=vec3(83.,126.,255.);
      color=(t<1.?mix(a,b,t):t<2.?mix(b,c,t-1.):mix(c,d,t-2.))/255.;
    }`);
  shader(gl.FRAGMENT_SHADER,'precision mediump float; varying vec3 color; void main(){gl_FragColor=vec4(color,1.);}');
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error('无法初始化点云，请检查 WebGL。');
  gl.useProgram(program);gl.enable(gl.DEPTH_TEST);
  buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
  const index=gl.getAttribLocation(program,'point');
  gl.vertexAttribPointer(index,3,gl.FLOAT,false,0,0);gl.enableVertexAttribArray(index);
}
function buildCloud(){
  const k=status.Depth,d=frame.data;
  let n=0;
  for(let i=0;i<d.length;i++){
    if(d[i]<250||d[i]>2500)continue;
    const z=d[i]/1000;
    xyz[n++]=(i%640-k.CX)*z/k.FX;
    xyz[n++]=(Math.floor(i/640)-k.CY)*z/k.FY;
    xyz[n++]=z;
  }
  pointCount=n/3;
  $('points').textContent=pointCount.toLocaleString()+' 个有效点'+(gl?' · WebGL':' · 兼容模式抽样显示');
  if(!pointCount)empty('未测到有效点，请把目标移到 0.25～2.5 m 范围内。');
  if(gl){
    if(!program)setupGL();
    gl.bufferData(gl.ARRAY_BUFFER,xyz.subarray(0,n),gl.DYNAMIC_DRAW);
  }
  drawCloud();
}
function basis(){
  const a=Math.cos(yaw),b=Math.sin(yaw),c=Math.cos(pitch),d=Math.sin(pitch);
  const w=cv.clientWidth,h=cv.clientHeight;
  return {w,h,s:Math.min(w/2.75,h/1.85)*zoom,right:[a,0,-b],down:[b*d,c,a*d],forward:[b*c,-d,a*c]};
}
function project(i,b){
  const x=xyz[i],y=xyz[i+1],z=xyz[i+2]-1.25;
  const dot=r=>r[0]*x+r[1]*y+r[2]*z;
  return [b.w/2+panX+b.s*dot(b.right),b.h/2+panY+b.s*dot(b.down),dot(b.forward)];
}
function drawCloud(){
  if(view!=='cloud'||!frame||cv.hidden)return;
  const b=basis(),dpr=Math.min(2,devicePixelRatio||1);
  if(!b.w||!b.h)return;
  if(cv.width!==Math.round(b.w*dpr)||cv.height!==Math.round(b.h*dpr)){
    cv.width=Math.round(b.w*dpr);cv.height=Math.round(b.h*dpr);
  }
  if(gl){
    const loc=name=>gl.getUniformLocation(program,name);
    gl.viewport(0,0,cv.width,cv.height);
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    for(const key of ['right','down','forward'])gl.uniform3fv(loc(key),b[key]);
    gl.uniform2f(loc('scale'),2*b.s/b.w,-2*b.s/b.h);
    gl.uniform2f(loc('pan'),2*panX/b.w,-2*panY/b.h);
    gl.uniform1f(loc('size'),Math.min(6,Math.max(2,2*zoom))*dpr);
    gl.drawArrays(gl.POINTS,0,pointCount);
  }else{
    flat.setTransform(dpr,0,0,dpr,0,0);flat.clearRect(0,0,b.w,b.h);
    for(let i=0;i<pointCount*3;i+=15){
      const [x,y]=project(i,b);
      flat.fillStyle='rgb('+palette[Math.round((xyz[i+2]-.25)*255/2.25)]+')';
      flat.fillRect(x-1,y-1,2,2);
    }
  }
  if(selected!==null){
    const [x,y]=project(selected,b);
    marker(x,y);
  }else $('target').hidden=true;
}
function pick(x,y){
  const b=basis();
  let best=81,nearest=Infinity,index=null;
  const radius=Math.max(1,Math.min(3,zoom));
  for(let i=0;i<pointCount*3;i+=gl?3:15){
    const [sx,sy,z]=project(i,b);
    const dist=(x-sx)**2+(y-sy)**2;
    // Overlapping point sprites use the closest visible surface.
    const covered=dist<=radius*radius&&best<=radius*radius;
    if(covered?z<nearest:dist<best){
      best=dist;nearest=z;index=i;
    }
  }
  selected=index;
  if(index===null)$('picked').textContent='此处没有点，请靠近有颜色的区域点击。';
  else{
    hold(true);
    const [x,y,z]=xyz.subarray(index,index+3);
    $('picked').textContent='X  '+x.toFixed(3)+' m\nY  '+y.toFixed(3)+' m\nZ  '+z.toFixed(3)+' m\n斜距  '+Math.hypot(x,y,z).toFixed(3)+' m';
  }
  drawCloud();
}
function resetCloud(side=false){
  yaw=side?Math.PI/2:.28;pitch=side?0:-.15;zoom=1;panX=panY=0;drawCloud();
}
cv.oncontextmenu=e=>e.preventDefault();
cv.onpointerdown=e=>{
  if(e.button!==0&&e.button!==2)return;
  cv.setPointerCapture(e.pointerId);
  drag={x:e.clientX,y:e.clientY,pan:e.button===2||e.shiftKey,yaw,pitch,panX,panY,moved:false};
};
cv.onpointermove=e=>{
  if(!drag)return;
  const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
  if(!drag.moved&&Math.hypot(dx,dy)<4)return;
  drag.moved=true;
  if(drag.pan){panX=drag.panX+dx;panY=drag.panY+dy}
  else{yaw=drag.yaw+dx*.008;pitch=Math.max(-1.55,Math.min(1.55,drag.pitch+dy*.008))}
  drawCloud();
};
cv.onpointerup=e=>{
  if(drag&&!drag.moved&&!drag.pan){
    const box=cv.getBoundingClientRect();pick(e.clientX-box.left,e.clientY-box.top);
  }
  drag=null;
};
cv.onpointercancel=()=>drag=null;
cv.onwheel=e=>{
  e.preventDefault();zoom=Math.min(12,Math.max(.2,zoom*Math.exp(-e.deltaY*.001)));drawCloud();
};
cv.ondblclick=()=>resetCloud();
$('home').onclick=()=>resetCloud();
$('side').onclick=()=>resetCloud(true);
function resize(){
  const height=views[view].height;
  const scale=Math.min($('view').clientWidth/640,$('view').clientHeight/height);
  picture.style.width=640*scale+'px';picture.style.height=height*scale+'px';
  if(frame&&view==='depth')measure();
  if(view==='cloud')drawCloud();
}
new ResizeObserver(resize).observe($('view'));
document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>changeView(b.dataset.view));
$('connect').onclick=()=>control('start');
$('disconnect').onclick=()=>control('stop');
$('hold').onclick=()=>hold(!frozen);
$('save').onclick=save;
$('yolo').onclick=()=>Yolo.toggle();
// 阈值和类别：页面里调整，记在本机浏览器存储里，下次打开沿用。
const COMMON=['人','瓶子','杯子','椅子','笔记本电脑','鼠标','键盘','手机','书','背包','剪刀','时钟'];
function store(key,val){try{if(val===undefined)return localStorage.getItem(key);localStorage.setItem(key,val)}catch(e){}}
$('yoloClasses').innerHTML=Yolo.names.map((n,i)=>'<label><input type="checkbox" value="'+i+'" checked>'+n+'</label>').join('');
const boxesOf=()=>[...$('yoloClasses').querySelectorAll('input')];
function applyClasses(){
  const on=boxesOf().filter(b=>b.checked).map(b=>+b.value);
  Yolo.classes=new Set(on);
  $('yoloPickText').textContent='识别类别：'+(on.length===80?'全部 80 类':on.length?on.length+' 类（'+on.slice(0,4).map(i=>Yolo.names[i]).join('、')+(on.length>4?'…':'')+'）':'未选择');
  store('gemini.yolo.classes',on.join(','));
}
function applyScore(){
  Yolo.threshold=$('yoloScore').value;
  $('yoloScoreText').textContent=Math.round(Yolo.threshold*100)+'%';
  store('gemini.yolo.score',$('yoloScore').value);
}
$('yoloClasses').onchange=applyClasses;
document.querySelectorAll('[data-pick]').forEach(b=>b.onclick=()=>{
  const k=b.dataset.pick;
  boxesOf().forEach(x=>x.checked=k==='all'||(k==='common'&&COMMON.includes(Yolo.names[+x.value])));
  applyClasses();
});
$('yoloScore').oninput=applyScore;
{
  const s=store('gemini.yolo.score'),c=store('gemini.yolo.classes');
  if(s)$('yoloScore').value=s;
  if(c!=null&&c!==''){const set=new Set(c.split(',').map(Number));boxesOf().forEach(x=>x.checked=set.has(+x.value))}
  else if(c==='')boxesOf().forEach(x=>x.checked=false);
  applyScore();applyClasses();
}
Yolo.onchange(()=>{
  const b=$('yolo');
  b.textContent=Yolo.on?'关闭识别':'开启识别';b.setAttribute('aria-pressed',Yolo.on);
  let text='在彩色画面上框出人、杯子、椅子、手机等 80 类常见物体。单目能认出“是什么、在哪”，但不知道“有多远”。';
  if(Yolo.error)text=Yolo.error;
  else if(Yolo.on&&!Yolo.ready)text='正在加载识别模型（约 4 MB）…';
  else if(Yolo.on&&Yolo.classes&&!Yolo.classes.size)text='没有选择识别类别，请在下方勾选。';
  else if(Yolo.on)text='识别中 · 每帧约 '+Math.round(Yolo.ms)+' ms · 共 '+Yolo.boxes.length+' 个目标';
  $('yoloState').textContent=text;
  const count={};for(const x of Yolo.boxes)count[Yolo.names[x.cls]]=(count[Yolo.names[x.cls]]||0)+1;
  $('yoloList').innerHTML=Object.entries(count).map(([k,n])=>'<li>'+k+' × '+n+'</li>').join('');
});
document.addEventListener('keydown',e=>{
  if(e.code==='Space'&&!e.repeat&&frame&&e.target.tagName!=='BUTTON'){e.preventDefault();hold(!frozen)}
});
window.addEventListener('pagehide',()=>{
  if(status.Running||busy)fetch('/api/gemini/stop',{method:'POST',headers,keepalive:true}).catch(()=>{});
});
window.addEventListener('pageshow',e=>{if(e.persisted)control('start')});
function ping(){fetch('/api/ping').catch(()=>{})}
ping();setInterval(ping,2000);setInterval(monitor,700);
changeView(location.hash==='#color'?'color':'depth');
control('start');tick();
