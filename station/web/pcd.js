'use strict';
const $=id=>document.getElementById(id),cv=$('cloud');
const gl=cv.getContext('webgl',{antialias:false,alpha:true,preserveDrawingBuffer:true});
const ctx=gl?null:cv.getContext('2d');
const limit=gl?8000000:600000;
let data,cloud,active='',request,revision=0;
let yaw=.55,tilt=.64,zoom=1,dx=0,dy=0,drag,raf=0,program,buffer;
const colors=[[83,126,255],[43,215,202],[255,218,99],[255,101,90]];
const palette=Array.from({length:256},(_,i)=>{
  const k=Math.min(2,Math.floor(i/85)),v=i/85-k;
  return 'rgb('+colors[k].map((c,j)=>Math.round(c*(1-v)+colors[k+1][j]*v))+')';
});

function message(text){
  $('msg').textContent=text;
  $('msg').hidden=!text;
}
function parseHeader(bytes){
  const header=new TextDecoder().decode(bytes.subarray(0,16384));
  const match=/^DATA[ \t]+(\w+)[ \t]*\r?\n/im.exec(header);
  if(!match||!header.startsWith('#')&&!/^VERSION /im.test(header))throw Error('找不到有效的 PCD 文件头。');
  if(match[1].toLowerCase()!=='binary')throw Error('请打开未压缩的二进制 PCD 文件（DATA binary）。');
  const h={};
  for(const line of header.slice(0,match.index).split('\n')){
    const [key,...values]=line.trim().split(/\s+/);
    h[key.toUpperCase()]=values;
  }
  const n=Number(h.POINTS?.[0]??Number(h.WIDTH?.[0])*Number(h.HEIGHT?.[0]||1));
  const offset=match.index+match[0].length;
  if(!Number.isSafeInteger(n)||n<1)throw Error('PCD 没有有效点数。');
  let stride=0;
  const fields=new Map();
  for(const [i,name] of (h.FIELDS||[]).entries()){
    const size=Number(h.SIZE?.[i]),count=Number(h.COUNT?.[i]??1),type=h.TYPE?.[i];
    if(![1,2,4,8].includes(size)||!Number.isSafeInteger(count)||count<1)throw Error('PCD 字段长度无效。');
    fields.set(name.toLowerCase(),{type,size,at:stride});
    stride+=size*count;
  }
  const xyz=['x','y','z'].map(k=>fields.get(k));
  if(!xyz.every(f=>f?.type==='F'&&f.size===4))throw Error('需要包含 32 位浮点 X、Y、Z 坐标的 PCD。');
  if(!Number.isSafeInteger(n*stride)||offset+n*stride>bytes.length)throw Error('点云数据不完整，请确认文件已保存完成。');
  const intensity=fields.get('intensity')||fields.get('reflectivity');
  const ref=intensity?.type==='F'&&intensity.size===4?'getFloat32':intensity?.type==='U'&&intensity.size===1?'getUint8':null;
  return {n,offset,stride,xyz:xyz.map(f=>f.at),ref,at:intensity?.at};
}
async function decode(bytes,id){
  const {n,offset,stride,xyz:[ix,iy,iz],ref,at}=parseHeader(bytes);
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const count=Math.min(n,limit),points=new Float32Array(count*4);
  const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
  let range=0,j=0;
  for(let i=0;i<count;i++){
    if(i%500000===0){
      message('正在读取点云 · '+Math.floor(i/count*100)+'%');
      await new Promise(resolve=>setTimeout(resolve,0));
      if(id!==revision)return;
    }
    const off=offset+Math.floor(i*n/count)*stride;
    const x=view.getFloat32(off+ix,true),y=view.getFloat32(off+iy,true),z=view.getFloat32(off+iz,true);
    if(!Number.isFinite(x+y+z))continue;
    const r=ref?view[ref](off+at,true):0;
    points[j++]=x;points[j++]=y;points[j++]=z;points[j++]=Number.isFinite(r)?r:0;
    lo[0]=Math.min(lo[0],x);lo[1]=Math.min(lo[1],y);lo[2]=Math.min(lo[2],z);
    hi[0]=Math.max(hi[0],x);hi[1]=Math.max(hi[1],y);hi[2]=Math.max(hi[2],z);
    range=Math.max(range,x*x+y*y+z*z);
  }
  if(!j)throw Error('没有可显示的有限坐标。');
  const spans=hi.map((x,k)=>x-lo[k]);
  return {points:points.subarray(0,j),n,ref,lo,hi,spans,center:spans.map((d,k)=>lo[k]+d/2),
    diameter:Math.max(.01,Math.hypot(...spans)),range:Math.sqrt(range),sampled:count<n};
}
function setupGL(){
  program=gl.createProgram();
  function shader(type,source){
    const s=gl.createShader(type);
    gl.shaderSource(s,source);gl.compileShader(s);
    if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));
    gl.attachShader(program,s);
  }
  shader(gl.VERTEX_SHADER,`
    attribute vec4 point;
    uniform vec3 center,right,up,depth;
    uniform vec2 pan,scale,bounds;
    uniform float size,ceiling;
    uniform vec4 sides;
    uniform int mode;
    varying lowp vec3 rgb;
    void main(){
      vec3 p=point.xyz-center;
      gl_Position=vec4(vec2(dot(p,right),dot(p,up))*scale+pan,-dot(p,depth),1.);
      if(point.x<sides.x||point.x>sides.y||point.y<sides.z||point.y>sides.w||point.z>ceiling)gl_Position=vec4(2.,2.,2.,1.);
      gl_PointSize=size;
      float value=mode==0?point.z:(mode==1?point.w:length(point.xyz));
      float v=3.*clamp((value-bounds.x)/bounds.y,0.,1.);
      vec3 a=vec3(83.,126.,255.),b=vec3(43.,215.,202.),c=vec3(255.,218.,99.),d=vec3(255.,101.,90.);
      rgb=(v<1.?mix(a,b,v):v<2.?mix(b,c,v-1.):mix(c,d,v-2.))/255.;
    }`);
  shader(gl.FRAGMENT_SHADER,'precision mediump float; varying lowp vec3 rgb; void main(){gl_FragColor=vec4(rgb,1.);}');
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error('无法启动图形渲染。');
  gl.useProgram(program);gl.enable(gl.DEPTH_TEST);
  buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
  const loc=gl.getAttribLocation(program,'point');
  gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,4,gl.FLOAT,false,0,0);
}
function viewParams(){
  const a=Math.cos(yaw),b=Math.sin(yaw),c=Math.cos(tilt),d=Math.sin(tilt);
  const W=cv.clientWidth,H=cv.clientHeight;
  return {W,H,s:.94*Math.min(W,H)*zoom/cloud.diameter,right:[b,-a,0],up:[a*d,b*d,c],depth:[-a*c,-b*c,d]};
}
const sides=['xMin','xMax','yMin','yMax'];
function resetCuts(){
  for(const id of sides)$(id).value=id.endsWith('Min')?0:100;
  $('clip').value=100;
  repaint();
}
$('uncut').onclick=resetCuts;
for(const id of sides){
  $(id).oninput=()=>{
    const low=$(id[0]+'Min'),high=$(id[0]+'Max');
    if(+low.value>+high.value){
      if(id.endsWith('Min'))high.value=low.value;
      else low.value=high.value;
    }
    repaint();
  };
}
function clipping(){
  // Use float32 limits for both the GPU and mouse picking.
  const bound=(k,p)=>p===100?cloud.hi[k]:Math.fround(cloud.lo[k]+cloud.spans[k]*p/100);
  const limits=sides.map((id,i)=>bound(i>>1,+$(id).value));
  limits.push(bound(2,+$('clip').value));
  return limits;
}
function visible(i,b){
  return data[i]>=b[0]&&data[i]<=b[1]&&data[i+1]>=b[2]&&data[i+1]<=b[3]&&data[i+2]<=b[4];
}

let measuring=false,ends=[],miss=false;
const overlay=$('marks'),pen=overlay.getContext('2d');
function clearMeasure(){
  ends=[];miss=false;
  $('clear').disabled=true;
  $('meter').hidden=!measuring;
  $('distance').textContent='';
  $('detail').textContent='';
  $('hint').textContent='请点击起点 A';
  repaint();
}
function toggleMeasure(){
  measuring=!measuring;
  $('measure').setAttribute('aria-pressed',String(measuring));
  $('measure').classList.toggle('on',measuring);
  cv.classList.toggle('measuring',measuring);
  clearMeasure();
}
$('measure').onclick=toggleMeasure;
$('clear').onclick=clearMeasure;
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&measuring){
    if(ends.length)clearMeasure();else toggleMeasure();
  }
});
function annotate(cuts,ratio){
  if(overlay.width!==cv.width||overlay.height!==cv.height){
    overlay.width=cv.width;overlay.height=cv.height;
  }
  pen.clearRect(0,0,overlay.width,overlay.height);
  if(!measuring)return;
  const {W,H,right,up,s}=viewParams();
  const markers=ends.map(i=>{
    if(!visible(i,cuts))return null;
    const x=data[i]-cloud.center[0],y=data[i+1]-cloud.center[1],z=data[i+2]-cloud.center[2];
    return [W/2+dx+s*(right[0]*x+right[1]*y),H/2+dy-s*(up[0]*x+up[1]*y+up[2]*z)];
  });
  const hidden=markers.some(m=>!m);
  $('hint').textContent=miss?'附近没有点，请放大后重试':hidden?'部分端点已被裁剪，重置裁剪可查看':
    ['请点击起点 A','请点击终点 B','再次点击可开始新测量'][ends.length];
  pen.save();pen.scale(ratio,ratio);
  pen.font='bold 14px "Microsoft YaHei",sans-serif';
  pen.textAlign='center';pen.textBaseline='middle';
  if(ends.length===2){
    const [a,b]=ends;
    const x=data[b]-data[a],y=data[b+1]-data[a+1],z=data[b+2]-data[a+2];
    const label=Math.hypot(x,y,z).toFixed(3)+' m';
    $('distance').textContent='三维直线距离  '+label;
    $('detail').textContent='水平 '+Math.hypot(x,y).toFixed(3)+' m　高差 '+Math.abs(z).toFixed(3)+' m';
    if(!hidden){
      const [p,q]=markers;
      pen.beginPath();pen.moveTo(...p);pen.lineTo(...q);
      pen.strokeStyle='#09121f';pen.lineWidth=5;pen.stroke();
      pen.strokeStyle='#ffe073';pen.lineWidth=2.5;pen.stroke();
      const u=(p[0]+q[0])/2,v=(p[1]+q[1])/2-18;
      const width=pen.measureText(label).width+16;
      pen.fillStyle='#081221';pen.fillRect(u-width/2,v-12,width,24);
      pen.fillStyle='#ffe073';pen.fillText(label,u,v);
    }
  }else if(ends.length){
    $('distance').textContent='已选起点 A';
    $('detail').textContent='';
  }
  markers.forEach((p,k)=>{
    if(!p)return;
    const [u,v]=p;
    pen.beginPath();pen.arc(u,v,6,0,Math.PI*2);
    pen.fillStyle=k?'#ffad53':'#42ffec';pen.fill();
    pen.strokeStyle='#07121e';pen.lineWidth=2;pen.stroke();
    pen.lineWidth=4;pen.strokeText('AB'[k],u+12,v-12);pen.fillText('AB'[k],u+12,v-12);
  });
  pen.restore();
}
function draw(){
  raf=0;if(!cloud)return;
  const {W,H,s,right,up,depth}=viewParams(),ratio=Math.min(2,devicePixelRatio||1);
  if(cv.width!==Math.round(W*ratio)||cv.height!==Math.round(H*ratio)){
    cv.width=Math.round(W*ratio);cv.height=Math.round(H*ratio);
  }
  const cuts=clipping();
  sides.forEach((id,i)=>$(id+'Val').textContent=cuts[i].toFixed(2)+' m');
  $('level').textContent=+$('clip').value===100?'全部':cuts[4].toFixed(2)+' m';
  annotate(cuts,ratio);
  const size=+$('size').value,mode=$('color').selectedIndex;
  const min=mode===0?cloud.lo[2]:0,max=mode===0?cloud.hi[2]:mode===1?255:cloud.range;
  const span=Math.max(max-min,.0001),unit=mode===1?'':' m';
  $('legend').hidden=false;
  $('legend').textContent=min.toFixed(2)+unit+'     '+['高度','反射率','距原点'][mode]+'     '+max.toFixed(2)+unit;
  if(gl){
    gl.viewport(0,0,cv.width,cv.height);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    const loc=k=>gl.getUniformLocation(program,k);
    gl.uniform3fv(loc('center'),cloud.center);
    gl.uniform3fv(loc('right'),right);gl.uniform3fv(loc('up'),up);
    gl.uniform3fv(loc('depth'),depth.map(x=>x/cloud.diameter));
    gl.uniform2f(loc('pan'),2*dx/W,-2*dy/H);gl.uniform2f(loc('scale'),2*s/W,2*s/H);
    gl.uniform1f(loc('ceiling'),cuts[4]);
    gl.uniform4f(loc('sides'),cuts[0],cuts[1],cuts[2],cuts[3]);
    gl.uniform1f(loc('size'),size*ratio);gl.uniform1i(loc('mode'),mode);
    gl.uniform2f(loc('bounds'),min,span);
    gl.drawArrays(gl.POINTS,0,data.length/4);
  }else{
    ctx.setTransform(ratio,0,0,ratio,0,0);ctx.clearRect(0,0,W,H);
    const step=drag?4*Math.max(1,Math.ceil(data.length/400000)):4;
    for(let i=0;i<data.length;i+=step){
      if(!visible(i,cuts))continue;
      const x=data[i]-cloud.center[0],y=data[i+1]-cloud.center[1],z=data[i+2]-cloud.center[2];
      const u=W/2+dx+s*(x*right[0]+y*right[1]),v=H/2+dy-s*(x*up[0]+y*up[1]+z*up[2]);
      if(u<0||v<0||u>W||v>H)continue;
      const val=mode===0?data[i+2]:mode===1?data[i+3]:Math.hypot(data[i],data[i+1],data[i+2]);
      ctx.fillStyle=palette[Math.min(255,Math.max(0,Math.round((val-min)*255/span)))];
      ctx.fillRect(u-size/2,v-size/2,size,size);
    }
  }
}
function repaint(){if(!raf)raf=requestAnimationFrame(draw)}
function fit(){
  dx=dy=0;zoom=1;
  if(cloud){
    const {W,H,s,right,up}=viewParams();
    const cuts=clipping();
    let left=Infinity,rightmost=-Infinity,low=Infinity,high=-Infinity;
    for(let i=0;i<data.length;i+=4){
      if(!visible(i,cuts))continue;
      const x=data[i]-cloud.center[0],y=data[i+1]-cloud.center[1],z=data[i+2]-cloud.center[2];
      const u=x*right[0]+y*right[1],v=x*up[0]+y*up[1]+z*up[2];
      left=Math.min(left,u);rightmost=Math.max(rightmost,u);
      low=Math.min(low,v);high=Math.max(high,v);
    }
    if(left<=rightmost){
      if(left<rightmost||low<high)zoom=Math.min(300,.9*Math.min(W/((rightmost-left)*s),H/((high-low)*s)));
      dx=-(left+rightmost)*s*zoom/2;dy=(low+high)*s*zoom/2;
    }
  }
  repaint();
}
function reset(key='iso'){
  yaw=key==='iso'?.55:0;tilt=key==='iso'?.64:key==='top'?Math.PI/2:0;
  fit();
  for(const k of ['iso','top','side'])$(k).classList.toggle('on',k===key);
  repaint();
}
for(const k of ['iso','top','side'])$(k).onclick=()=>reset(k);
$('fit').onclick=fit;
$('clip').oninput=$('size').oninput=$('color').onchange=repaint;
cv.ondblclick=()=>{if(!measuring)reset()};
cv.oncontextmenu=e=>e.preventDefault();
cv.onpointerdown=e=>{
  if(!cloud)return;
  cv.setPointerCapture(e.pointerId);
  drag={x:e.clientX,y:e.clientY,yaw,tilt,dx,dy,pan:e.button!==0||e.shiftKey,moved:false};
};
cv.onpointermove=e=>{
  if(!drag)return;
  const x=e.clientX-drag.x,y=e.clientY-drag.y;
  if(!drag.moved&&Math.hypot(x,y)<3)return;
  drag.moved=true;
  if(drag.pan){dx=drag.dx+x;dy=drag.dy+y}
  else{
    yaw=drag.yaw+x*.008;tilt=Math.max(-Math.PI/2,Math.min(Math.PI/2,drag.tilt+y*.008));
    document.querySelector('nav .on')?.classList.remove('on');
  }
  repaint();
};
cv.onpointercancel=()=>{drag=null;repaint()};
cv.onpointerup=e=>{
  const pick=drag&&!drag.pan&&!drag.moved;drag=null;repaint();
  if(!pick)return;
  const {W,H,s,right,up,depth}=viewParams();
  const cuts=clipping();
  let best=Infinity,hit=-1;
  for(let i=0;i<data.length;i+=4){
    if(!visible(i,cuts))continue;
    const x=data[i]-cloud.center[0],y=data[i+1]-cloud.center[1],z=data[i+2]-cloud.center[2];
    const u=W/2+dx+s*(x*right[0]+y*right[1])-e.offsetX;
    if(Math.abs(u)>9)continue;
    const v=H/2+dy-s*(x*up[0]+y*up[1]+z*up[2])-e.offsetY;
    const dist=u*u+v*v;
    if(dist>81)continue;
    const score=Math.max(0,dist-(+$('size').value/2)**2)-(x*depth[0]+y*depth[1]+z*depth[2])/cloud.diameter;
    if(score<best){hit=i;best=score}
  }
  if(hit<0){miss=true;$('picked').textContent='附近没有点，请放大后重试。';return}
  if(measuring){
    miss=false;
    if(ends.length===2)ends=[];
    if(ends[0]!==hit)ends.push(hit);
    $('clear').disabled=false;
  }
  const xyz=Array.from(data.subarray(hit,hit+3));
  $('picked').textContent=xyz.map((v,k)=>'XYZ'[k]+'   '+v.toFixed(3)+' m').join('\n')+
    '\n距原点 '+Math.hypot(...xyz).toFixed(3)+' m'+(cloud.ref?'\n反射率 '+data[hit+3]:'');
};
cv.onwheel=e=>{
  e.preventDefault();
  const next=Math.max(.1,Math.min(300,zoom*Math.exp(-e.deltaY*.0015)));
  dx+=(1-next/zoom)*(e.offsetX-cv.clientWidth/2-dx);
  dy+=(1-next/zoom)*(e.offsetY-cv.clientHeight/2-dy);
  zoom=next;repaint();
};
new ResizeObserver(repaint).observe(cv);

const headers={'X-Station':'mid360'};
async function openCloud(file){
  const id=++revision;
  request?.abort();request=new AbortController();
  message('正在打开点云…');
  try{
    const local=file instanceof File,name=local?file.name:file.Name;
    if(!/\.pcd$/i.test(name))throw Error('请选择 .pcd 文件。');
    if((local?file.size:file.Size)>1.1e9)throw Error('文件超过 1.1 GB，请先分割点云。');
    const source=local?file:await fetch('/api/mid360/maps/file?name='+encodeURIComponent(name),{headers,signal:request.signal});
    if(!local&&!source.ok)throw Error('地图读取失败，请刷新列表。');
    const bytes=new Uint8Array(await source.arrayBuffer());
    if(id!==revision)return;
    const next=await decode(bytes,id);
    if(id!==revision)return;
    if(gl){
      if(!buffer)setupGL();
      gl.bufferData(gl.ARRAY_BUFFER,next.points,gl.STATIC_DRAW);
      if(gl.getError()!==gl.NO_ERROR)throw Error('显存不足，无法显示这份点云。');
    }
    resetCuts();clearMeasure();cloud=next;data=cloud.points;active=local?'':name;
    $('name').textContent=name;
    $('total').textContent=cloud.n.toLocaleString();
    $('count').textContent=(data.length/4).toLocaleString();
    ['x','y','z'].forEach((k,i)=>$(k).textContent=cloud.spans[i].toFixed(2)+' m');
    $('status').textContent=(gl?'WebGL':'兼容模式')+' · '+(cloud.sampled?'抽样显示':'全部有效点');
    $('picked').textContent='点击点云查看坐标和反射率。';
    $('color').options[1].disabled=!cloud.ref;
    if(!cloud.ref&&$('color').selectedIndex===1)$('color').selectedIndex=0;
    document.querySelectorAll('#files button').forEach(b=>b.classList.toggle('on',b.title===active));
    message('');reset();
  }catch(err){if(id===revision)message(err.message)}
}
async function list(initial=false){
  try{
    const r=await fetch('/api/mid360/maps',{headers});
    if(!r.ok)throw Error();
    const files=await r.json();
    $('files').replaceChildren();
    for(const file of files){
      const b=document.createElement('button'),info=document.createElement('small');
      b.title=file.Name;b.classList.toggle('on',active===file.Name);
      b.textContent=file.Name.startsWith('Mid360-ICP-')?'移动建图 · ICP':'固定机位';
      info.textContent=new Date(file.Time).toLocaleString('zh-CN',{hour12:false})+' · '+(file.Size/1048576).toFixed(1)+' MiB';
      b.append(info);b.onclick=()=>openCloud(file);$('files').append(b);
    }
    if(!files.length)$('files').textContent='maps 文件夹还没有已保存的地图。';
    else if(initial&&!revision)openCloud(files[0]);
  }catch{$('files').textContent='无法读取地图目录，请手动打开 PCD。'}
}
$('refresh').onclick=()=>list();
$('open').onclick=()=>$('file').click();
$('file').onchange=e=>{if(e.target.files.length)openCloud(e.target.files[0]);e.target.value=''};
document.ondragover=e=>{e.preventDefault();document.body.classList.add('drag')};
document.ondragleave=()=>document.body.classList.remove('drag');
document.ondrop=e=>{
  e.preventDefault();document.body.classList.remove('drag');
  if(e.dataTransfer.files.length)openCloud(e.dataTransfer.files[0]);
};
setInterval(()=>fetch('/api/ping').catch(()=>{}),2000);
list(true);
