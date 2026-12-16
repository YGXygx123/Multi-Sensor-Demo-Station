'use strict';
/* ===== 基础工具 ===== */
const C = {bg:'#0B1220',bg2:'#0D1526',panel:'#111A2B',line:'#1F2A3F',line2:'#26344D',ink:'#E6EDF7',sub:'#94A3B8',dim:'#8B9AB0',
  cyan:'#22D3EE',amber:'#FBBF24',green:'#34D399',violet:'#A78BFA',pink:'#F472B6',red:'#F87171',blue:'#60A5FA',formula:'#A5F3FC'};
const MONO = 'Consolas,"JetBrains Mono",monospace';
const FONT = '"Microsoft YaHei UI","Microsoft YaHei","PingFang SC","Noto Sans CJK SC",sans-serif';
const D2R = Math.PI/180, R2D = 180/Math.PI;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const lerp=(a,b,t)=>a+(b-a)*t;
const wrap180=a=>{a=(a+180)%360;if(a<0)a+=360;return a-180;};
const wrap360=a=>((a%360)+360)%360;
const fmt=(v,d=1)=>(v<0?'−':'')+Math.abs(v).toFixed(d);
const fmtS=(v,d=1)=>(v<0?'−':(v>0?'+':''))+Math.abs(v).toFixed(d);
let _spare=null;
function gauss(){ if(_spare!==null){const s=_spare;_spare=null;return s;} let u,v,s; do{u=Math.random()*2-1;v=Math.random()*2-1;s=u*u+v*v;}while(s>=1||s===0); const m=Math.sqrt(-2*Math.log(s)/s); _spare=v*m; return u*m; }
function rng(seed){ let s=seed>>>0||1; return ()=>{ s^=s<<13; s>>>=0; s^=s>>17; s^=s<<5; s>>>=0; return s/4294967296; }; }

/* 向量 / 矩阵 / 四元数 */
const V3={add:(a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]],sub:(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]],sc:(a,s)=>[a[0]*s,a[1]*s,a[2]*s],
  dot:(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2],cross:(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],
  norm:a=>Math.hypot(a[0],a[1],a[2]),unit:a=>{const n=Math.hypot(a[0],a[1],a[2])||1;return [a[0]/n,a[1]/n,a[2]/n];}};
const M3={mul:(A,v)=>[A[0][0]*v[0]+A[0][1]*v[1]+A[0][2]*v[2],A[1][0]*v[0]+A[1][1]*v[1]+A[1][2]*v[2],A[2][0]*v[0]+A[2][1]*v[1]+A[2][2]*v[2]],
  T:A=>[[A[0][0],A[1][0],A[2][0]],[A[0][1],A[1][1],A[2][1]],[A[0][2],A[1][2],A[2][2]]],
  mm:(A,B)=>A.map(r=>[0,1,2].map(j=>r[0]*B[0][j]+r[1]*B[1][j]+r[2]*B[2][j])),I:()=>[[1,0,0],[0,1,0],[0,0,1]],
  rx:a=>{const c=Math.cos(a),s=Math.sin(a);return [[1,0,0],[0,c,-s],[0,s,c]];},
  ry:a=>{const c=Math.cos(a),s=Math.sin(a);return [[c,0,s],[0,1,0],[-s,0,c]];},
  rz:a=>{const c=Math.cos(a),s=Math.sin(a);return [[c,-s,0],[s,c,0],[0,0,1]];},
  euler:(r,p,y)=>M3.mm(M3.rz(y),M3.mm(M3.ry(p),M3.rx(r)))};
const Q={mul:(a,b)=>[a[0]*b[0]-a[1]*b[1]-a[2]*b[2]-a[3]*b[3],a[0]*b[1]+a[1]*b[0]+a[2]*b[3]-a[3]*b[2],a[0]*b[2]-a[1]*b[3]+a[2]*b[0]+a[3]*b[1],a[0]*b[3]+a[1]*b[2]-a[2]*b[1]+a[3]*b[0]],
  conj:q=>[q[0],-q[1],-q[2],-q[3]],norm:q=>{const n=Math.hypot(...q)||1;return q.map(v=>v/n);},
  fromEuler:(r,p,y)=>{const cr=Math.cos(r/2),sr=Math.sin(r/2),cp=Math.cos(p/2),sp=Math.sin(p/2),cy=Math.cos(y/2),sy=Math.sin(y/2);
    return [cr*cp*cy+sr*sp*sy,sr*cp*cy-cr*sp*sy,cr*sp*cy+sr*cp*sy,cr*cp*sy-sr*sp*cy];},
  toEuler:q=>{const [w,x,y,z]=q;return [Math.atan2(2*(w*x+y*z),1-2*(x*x+y*y)),Math.asin(clamp(2*(w*y-z*x),-1,1)),Math.atan2(2*(w*z+x*y),1-2*(y*y+z*z))];},
  toM:q=>{const [w,x,y,z]=q;return [[1-2*(y*y+z*z),2*(x*y-w*z),2*(x*z+w*y)],[2*(x*y+w*z),1-2*(x*x+z*z),2*(y*z-w*x)],[2*(x*z-w*y),2*(y*z+w*x),1-2*(x*x+y*y)]];},
  angle:(a,b)=>{const d=Math.abs(a[0]*b[0]+a[1]*b[1]+a[2]*b[2]+a[3]*b[3]);return 2*Math.acos(clamp(d,0,1))*R2D;}};
/* 对称矩阵 Jacobi 特征分解 */
function jacobiEig(A){ const n=3; let a=A.map(r=>r.slice()), v=M3.I();
  for(let sweep=0;sweep<50;sweep++){ let off=0; for(let i=0;i<n;i++)for(let j=i+1;j<n;j++)off+=a[i][j]*a[i][j]; if(off<1e-18)break;
    for(let p=0;p<n;p++)for(let q=p+1;q<n;q++){ if(Math.abs(a[p][q])<1e-20)continue;
      const th=(a[q][q]-a[p][p])/(2*a[p][q]); const t=Math.sign(th||1)/(Math.abs(th)+Math.sqrt(th*th+1)); const c=1/Math.sqrt(t*t+1), s=t*c;
      for(let k=0;k<n;k++){const akp=a[k][p],akq=a[k][q];a[k][p]=c*akp-s*akq;a[k][q]=s*akp+c*akq;}
      for(let k=0;k<n;k++){const apk=a[p][k],aqk=a[q][k];a[p][k]=c*apk-s*aqk;a[q][k]=s*apk+c*aqk;}
      for(let k=0;k<n;k++){const vkp=v[k][p],vkq=v[k][q];v[k][p]=c*vkp-s*vkq;v[k][q]=s*vkp+c*vkq;} } }
  return {vals:[a[0][0],a[1][1],a[2][2]],vecs:v}; }
/* 线性方程组（高斯消元） */
function solve(A,b){ const n=b.length; const M=A.map((r,i)=>[...r,b[i]]);
  for(let c=0;c<n;c++){ let p=c; for(let r=c+1;r<n;r++) if(Math.abs(M[r][c])>Math.abs(M[p][c]))p=r; [M[c],M[p]]=[M[p],M[c]];
    if(Math.abs(M[c][c])<1e-14) return null;
    for(let r=0;r<n;r++){ if(r===c)continue; const f=M[r][c]/M[c][c]; for(let k=c;k<=n;k++) M[r][k]-=f*M[c][k]; } }
  return M.map((r,i)=>r[n]/r[i]); }
function inv(A){ const n=A.length; const out=[]; for(let j=0;j<n;j++){ const e=Array(n).fill(0); e[j]=1; const x=solve(A,e); if(!x) return null; out.push(x);} return A.map((_,i)=>out.map(c=>c[i])); }

/* 环形缓冲 */
class Ring{ constructor(n){this.n=n;this.a=new Float32Array(n);this.i=0;this.c=0;} push(v){this.a[this.i]=v;this.i=(this.i+1)%this.n;this.c=Math.min(this.c+1,this.n);} get(k){return this.a[(this.i-this.c+k+this.n*2)%this.n];} last(){return this.c?this.get(this.c-1):0;} }

/* ===== 画布 ===== */
const views = new Set();
class View{
  constructor(el){ this.el=el; this.cv=document.createElement('canvas'); el.appendChild(this.cv); this.ctx=this.cv.getContext('2d'); this.w=1; this.h=1; this.k=el.dataset.k;
    this.ro=new ResizeObserver(()=>this.resize()); this.ro.observe(el); this.resize(); views.add(this); }
  resize(){ const r=this.el.getBoundingClientRect(); const dpr=window.devicePixelRatio||1; this.w=Math.max(1,r.width); this.h=Math.max(1,r.height);
    this.cv.width=Math.round(this.w*dpr); this.cv.height=Math.round(this.h*dpr); this.dpr=dpr; }
  begin(){ const c=this.ctx; c.setTransform(this.dpr,0,0,this.dpr,0,0); c.clearRect(0,0,this.w,this.h); return c; }
  /* 以虚拟坐标 vw×vh 等比适配 */
  fit(vw,vh){ const c=this.begin(); const s=Math.min(this.w/vw,this.h/vh); const ox=(this.w-vw*s)/2, oy=(this.h-vh*s)/2; c.setTransform(this.dpr*s,0,0,this.dpr*s,this.dpr*ox,this.dpr*oy); this.s=s; this.ox=ox; this.oy=oy; return c; }
  toVirtual(ev){ const r=this.cv.getBoundingClientRect(); return [(ev.clientX-r.left-this.ox)/this.s,(ev.clientY-r.top-this.oy)/this.s]; }
  destroy(){ this.ro.disconnect(); views.delete(this); }
}
/* 绘图助手 */
// Canvas labels use a shared baseline for variables and a lowered one for indices.
function mathLabel(c,x,y,text,size,color=C.formula,align='left'){
  c.save();
  c.fillStyle=color;
  c.textBaseline='alphabetic';
  c.textAlign='left';
  const parts=text.split(/(_[a-zA-Z]+)/).map(s=>{
    const sub=s.startsWith('_');
    const font=(sub?size*.75:size)+'px "Cambria Math", serif';
    c.font=font;
    const value=sub?s.slice(1):s;
    return {value,font,width:c.measureText(value).width,dy:sub?size*.25:0};
  });
  if(align==='right')x-=parts.reduce((sum,p)=>sum+p.width,0);
  for(const p of parts){c.font=p.font;c.fillText(p.value,x,y+p.dy);x+=p.width}
  c.restore();
  return x;
}
function mathFraction(c,x,y,left,top,bottom,size,right=''){
  x=mathLabel(c,x,y,left,size)+3;
  c.save();
  c.font=size+'px "Cambria Math", serif';
  const w=Math.max(c.measureText(top).width,c.measureText(bottom).width)+6;
  c.fillStyle=C.formula;
  c.fillRect(x,y-size*.3,w,1);
  mathLabel(c,x+(w-c.measureText(top).width)/2,y-size*.55,top,size);
  mathLabel(c,x+(w-c.measureText(bottom).width)/2,y+size*.65,bottom,size);
  mathLabel(c,x+w+3,y,right,size);
  c.restore();
}
function T(c,x,y,s,{size=13,color=C.sub,align='left',weight=400,mono=false,base='alphabetic'}={}){ c.font=`${weight} ${size}px ${mono?MONO:FONT}`; c.fillStyle=color; c.textAlign=align; c.textBaseline=base; c.fillText(s,x,y); }
function L(c,x1,y1,x2,y2,color=C.line2,w=1,dash=null){ c.beginPath(); c.setLineDash(dash||[]); c.moveTo(x1,y1); c.lineTo(x2,y2); c.strokeStyle=color; c.lineWidth=w; c.stroke(); c.setLineDash([]); }
function rr(c,x,y,w,h,r,fill,stroke,lw=1,dash){ c.beginPath(); c.roundRect(x,y,w,h,r); if(fill){c.fillStyle=fill;c.fill();} if(stroke){c.setLineDash(dash||[]);c.strokeStyle=stroke;c.lineWidth=lw;c.stroke();c.setLineDash([]);} }
function circ(c,x,y,r,fill,stroke,lw=1,dash){ c.beginPath(); c.arc(x,y,r,0,Math.PI*2); if(fill){c.fillStyle=fill;c.fill();} if(stroke){c.setLineDash(dash||[]);c.strokeStyle=stroke;c.lineWidth=lw;c.stroke();c.setLineDash([]);} }
function arrow(c,x1,y1,x2,y2,color,w=2){ L(c,x1,y1,x2,y2,color,w); const a=Math.atan2(y2-y1,x2-x1); c.beginPath(); c.moveTo(x2,y2); c.lineTo(x2-8*Math.cos(a-0.45),y2-8*Math.sin(a-0.45)); c.lineTo(x2-8*Math.cos(a+0.45),y2-8*Math.sin(a+0.45)); c.closePath(); c.fillStyle=color; c.fill(); }
function card(c,x,y,w,h,title,sub){ rr(c,x,y,w,h,10,C.bg2,C.line); if(title) T(c,x+16,y+26,title,{size:14.5,color:C.ink,weight:600}); if(sub) T(c,x+16,y+46,sub,{size:12,color:C.sub}); }
function polyline(c,pts,color,w=1.5,dash){ if(pts.length<2)return; c.beginPath(); c.setLineDash(dash||[]); c.moveTo(pts[0][0],pts[0][1]); for(let i=1;i<pts.length;i++) c.lineTo(pts[i][0],pts[i][1]); c.strokeStyle=color; c.lineWidth=w; c.stroke(); c.setLineDash([]); }
function rgba(hex,a){ const n=parseInt(hex.slice(1),16); return `rgba(${n>>16&255},${n>>8&255},${n&255},${a})`; }
/* 等轴测投影（与设计稿一致），带可旋转视角 */
function proj(v,cx,cy,s,az=0){ let [x,y,z]=v; if(az){const c=Math.cos(az),sn=Math.sin(az); [x,y]=[x*c-y*sn,x*sn+y*c];} return [cx+(x-y)*0.82*s, cy+(-z*0.95+(x+y)*0.36)*s]; }
function drawCube(c,cx,cy,s,R,color,{dashed=false,axes=true,lw=1.6}={}){
  const V=[]; for(const a of[-1,1])for(const b of[-1,1])for(const d of[-0.55,0.55]) V.push([a,b*0.75,d]);
  const P=V.map(v=>proj(M3.mul(R,v),cx,cy,s));
  for(let i=0;i<8;i++)for(let j=i+1;j<8;j++){ let diff=0; for(let k=0;k<3;k++) if(V[i][k]!==V[j][k]) diff++; if(diff===1) L(c,P[i][0],P[i][1],P[j][0],P[j][1],color,lw,dashed?[4,4]:null); }
  if(axes){ const o=proj([0,0,0],cx,cy,s); [[[1.7,0,0],C.red],[[0,1.4,0],C.green],[[0,0,1.25],C.blue]].forEach(([v,col])=>{ const e=proj(M3.mul(R,v),cx,cy,s); L(c,o[0],o[1],e[0],e[1],col,2); circ(c,e[0],e[1],3,col); }); }
}
/* 滚动波形 */
function drawStrip(view,ring,color,range){ const c=view.begin(); const w=view.w,h=view.h; L(c,0,h/2,w,h/2,C.line2,1,[3,4]);
  const n=ring.c; if(n<2) return; c.beginPath(); for(let k=0;k<n;k++){ const x=w*(k+ring.n-n)/(ring.n-1); const y=h/2-clamp(ring.get(k)/range,-1,1)*h*0.45; k?c.lineTo(x,y):c.moveTo(x,y);} c.strokeStyle=color; c.lineWidth=1.5; c.stroke(); }
function drawSeries(view,series,{min,max,grid=true,labels=null}={}){ const c=view.begin(); const w=view.w,h=view.h;
  if(grid){ for(let i=1;i<4;i++) L(c,0,h*i/4,w,h*i/4,C.line,1); }
  series.forEach(s=>{ const r=s.ring, n=r.c; if(n<2)return; c.beginPath(); for(let k=0;k<n;k++){ const x=w*(k+r.n-n)/(r.n-1); const y=h-(clamp(r.get(k),min,max)-min)/(max-min)*h; k?c.lineTo(x,y):c.moveTo(x,y);} c.setLineDash(s.dash||[]); c.strokeStyle=s.color; c.lineWidth=s.w||1.6; c.stroke(); c.setLineDash([]); });
  if(labels){ T(c,4,12,labels[0],{size:10.5,color:C.dim,mono:true}); T(c,4,h-4,labels[1],{size:10.5,color:C.dim,mono:true}); } }

/* ===== UI 构件 ===== */
const h=(s)=>{ const t=document.createElement('template'); t.innerHTML=s.trim(); return t.content.firstElementChild; };
function toast(msg){ const t=document.getElementById('toast'); t.textContent=msg; t.classList.add('show'); clearTimeout(toast._t); toast._t=setTimeout(()=>t.classList.remove('show'),2200); }
function download(name,text){ const a=document.createElement('a'); a.href=URL.createObjectURL(new Blob([text],{type:'text/plain'})); a.download=name; a.click(); setTimeout(()=>URL.revokeObjectURL(a.href),2000); toast('已导出 '+name); }
const RO=(k,label,unit='',cls='')=>`<div class="r ${cls}"><span>${label}</span><b><span data-r="${k}">—</span><i>${unit}</i></b></div>`;
function buildControls(mod){
  const p=mod.p; const wrapEl=h('<div class="ctl"><div class="col"></div><div class="col"></div></div>'); const cols=wrapEl.querySelectorAll('.col');
  const btns=h('<div class="btns"></div>');
  mod.controls.forEach(ct=>{
    if(ct.type==='slider'){ const el=h(`<label class="sl"><span class="row"><span>${ct.label}${ct.ref?`<small class="ref" title="${ct.refTip||ct.ref}">${ct.ref}</small>`:''}</span><b></b></span><input type="range" min="${ct.min}" max="${ct.max}" step="${ct.step||'any'}"></label>`);
      const inp=el.querySelector('input'), out=el.querySelector('b'); inp.value=p[ct.key]; const upd=()=>{out.textContent=ct.fmt(+inp.value);}; upd();
      inp.addEventListener('input',()=>{p[ct.key]=+inp.value; upd(); mod.onParam&&mod.onParam(ct.key);}); ct.sync=()=>{inp.value=p[ct.key];upd();}; cols[0].appendChild(el); }
    else if(ct.type==='seg'){ const el=h(`<div><div class="seglab">${ct.label}</div><div class="segc" role="group" aria-label="${ct.label}"></div></div>`); const g=el.querySelector('.segc');
      ct.options.forEach((o,i)=>{ const b=h(`<button style="flex:1">${o}</button>`); b.addEventListener('click',()=>{p[ct.key]=i; ct.sync(); mod.onParam&&mod.onParam(ct.key);}); g.appendChild(b); });
      ct.sync=()=>{ [...g.children].forEach((b,i)=>{b.classList.toggle('on',i===p[ct.key]); b.setAttribute('aria-pressed',i===p[ct.key]);}); }; ct.sync(); cols[1].appendChild(el); }
    else if(ct.type==='toggle'){ const el=h(`<button class="tg"><span>${ct.label}</span><span class="sw"><i></i></span></button>`);
      el.addEventListener('click',()=>{p[ct.key]=!p[ct.key]; ct.sync(); mod.onParam&&mod.onParam(ct.key);}); ct.sync=()=>{el.classList.toggle('on',!!p[ct.key]); el.setAttribute('aria-pressed',!!p[ct.key]);}; ct.sync(); cols[1].appendChild(el); }
    else if(ct.type==='btn'){ const el=h(`<button class="btn ${ct.primary?'pri':''}">${ct.label}</button>`); el.addEventListener('click',()=>ct.fn()); ct.el=el; btns.appendChild(el); }
  });
  return [wrapEl,btns];
}
function syncControls(mod){ mod.controls.forEach(ct=>ct.sync&&ct.sync()); }
// Pipeline strings alternate plain text and inline TeX delimited by $.
function renderFormula(target,source){
  target.replaceChildren();
  for(const line of source.split('\n')){
    const row=document.createElement('span');
    line.split('$').forEach((part,i)=>{
      if(i%2===0){row.append(part);return}
      const math=document.createElement('span');
      katex.render(part,math,{strict:'ignore',throwOnError:false});
      row.append(math);
    });
    target.append(row);
  }
}
function buildPipeline(mod,root){
  let displayed;
  const pipe=root.querySelector('.pipe'); const f=root.querySelector('.formula .f'), ft=root.querySelector('.formula .t'), nt=root.querySelector('.pnote');
  pipe.innerHTML='';
  mod.pipeline.forEach((st,i)=>{ if(i) pipe.appendChild(h('<span class="ar" aria-hidden="true"><svg width="12" height="12" viewBox="0 0 12 12"><path d="M3 2l5 4-5 4" fill="none" stroke="currentColor" stroke-width="1.5"/></svg></span>'));
    const b=h(`<button class="st"><span class="n">0${i+1}</span><span class="a">${st.n}</span><span class="b">${st.s}</span></button>`);
    b.title=st.s;
    b.addEventListener('click',()=>{ mod._sel = (mod._sel===i? null : i); refresh(); }); pipe.appendChild(b); });
  const steps=[...pipe.querySelectorAll('.st')];
  function refresh(){ const act=typeof mod.activeStep==='function'?mod.activeStep():mod.activeStep; const show=mod._sel??act;
    steps.forEach((b,i)=>{b.classList.toggle('on',i===act); b.classList.toggle('sel',i===mod._sel);});
    const st=mod.pipeline[show];
    if(displayed!==st){
      renderFormula(f,st.f);
      f.parentElement.scrollTo(0,0);
      nt.innerHTML=st.note;
      displayed=st;
    }
    ft.textContent=`步骤 0${show+1} · ${st.n}${mod._sel!=null?'（已选中，再点一次取消）':'（当前运行步骤）'}`; }
  mod._pipeRefresh=refresh; refresh();
}

/* ===== 应用框架 ===== */
const App={ mods:{}, order:[], cur:null, t:0, running:true, speed:1, view:'all', fps:60, pageViews:[], tick:0 };
function register(mod){ App.mods[mod.code]=mod; App.order.push(mod.code); mod.p=mod.p||{}; mod.init&&mod.init(); }
function readoutSetter(root){ const map={}; root.querySelectorAll('[data-r]').forEach(e=>map[e.dataset.r]=e); return (k,v)=>{ const e=map[k]; if(e && e.textContent!==v) e.textContent=v; }; }

function mountPage(code){
  App.pageViews.forEach(v=>v.destroy()); App.pageViews=[];
  const main=document.querySelector('main'); main.innerHTML='';
  document.querySelectorAll('.nav').forEach(n=>n.classList.toggle('on',n.dataset.code===code));
  App.cur=code; const mod=App.mods[code];
  if(code==='HOME'){ mod.mount(main); if(window.Drawer) Drawer.attach(main,code); }
  else{
    const tabs=['全景','原理','实时数据','算法','误差与标定'], keys=['all','A','B','C','D'];
    main.appendChild(h(`<div class="mh"><div class="tt"><div style="display:flex;align-items:center;gap:12px"><h1>${mod.title}</h1><span class="en">${mod.en}</span><span class="chip">${mod.cat}</span></div><p title="${mod.summary}">${mod.summary}</p></div>
      <div class="tabs" role="group" aria-label="视图">${tabs.map((t,i)=>`<button data-v="${keys[i]}">${t}</button>`).join('')}</div></div>`));
    if(code==='LDR'){
      const link=h('<button class="ibtn" style="width:auto;padding:0 14px;color:#22d3ee">Mid-360 三维实机 →</button>');
      link.onclick=()=>location.href='live.html#mid360'; main.querySelector('.tt>div').appendChild(link);
    }
    if(code==='CAM'||code==='STR'){
      const link=h('<button class="ibtn" style="width:auto;padding:0 14px;color:#22d3ee">Gemini 实机 →</button>');
      link.onclick=()=>location.href=code==='CAM'?'live.html#gemini-color':'live.html#gemini-depth';
      main.querySelector('.tt>div').appendChild(link);
    }
    const z=h(`<div class="zones"></div>`);
    z.appendChild(h(`<section class="pn za"><div class="ph"><span class="lt">A</span><h2>原理演示</h2><span class="h">${mod.hintA||''}</span></div><div class="cv grow" data-k="A"></div></section>`));
    const zb=h(`<section class="pn zb"><div class="ph"><span class="lt">B</span><h2>实时数据</h2><span class="h">${mod.hintB||''}</span></div></section>`); zb.appendChild(h(`<div style="display:flex;flex-direction:column;gap:10px;flex:1;min-height:0">${mod.htmlB()}</div>`)); z.appendChild(zb);
    z.appendChild(h(`<section class="pn zc"><div class="ph"><span class="lt">C</span><h2>算法流水线</h2><span class="h">点击步骤查看公式与说明</span></div><div class="pipe"></div><div class="pbot"><div class="formula"><span class="t"></span><span class="f"></span></div><div class="pnote"></div></div></section>`));
    const zd=h(`<section class="pn zd"><div class="ph"><span class="lt">D</span><h2>仿真控制</h2><span class="h">改参数即时反映到 A、B 区</span></div></section>`); const [ctl,btns]=buildControls(mod); zd.appendChild(ctl); zd.appendChild(btns); z.appendChild(zd);
    main.appendChild(z);
    const tb=main.querySelectorAll('.tabs button'); const setView=v=>{ App.view=v; z.className='zones'+(v==='all'?'':' v-'+v); tb.forEach(b=>b.classList.toggle('on',b.dataset.v===v)); };
    tb.forEach(b=>b.addEventListener('click',()=>setView(b.dataset.v))); setView('all');
    buildPipeline(mod,z);
    if(window.Drawer) Drawer.attach(main,code);
    mod.set=readoutSetter(main);
    mod.mounted&&mod.mounted(main);
  }
  main.querySelectorAll('.cv').forEach(el=>{ const v=new View(el); App.pageViews.push(v); });
  const vmap={}; App.pageViews.forEach(v=>vmap[v.k]=v); App.vmap=vmap;
  mod.onViews&&mod.onViews(vmap);
}

function buildNav(){
  const nav=document.querySelector('nav.side'); const groups=[['姿态类',['IMU','MAG','CMP']],['定位类',['GNSS','BARO']],['感知类',['CAM','STR','TOF','LDR']]].map(([g,cs])=>[g,cs.filter(c=>App.mods[c])]);
  nav.appendChild(h(`<button class="nav" data-code="HOME"><span class="badge">ALL</span><span class="nm">总览</span></button>`));
  groups.forEach(([g,codes])=>{ nav.appendChild(h(`<div class="grp">${g}</div>`)); codes.forEach(c=>{ const m=App.mods[c]; nav.appendChild(h(`<button class="nav" data-code="${c}"><span class="badge">${c}</span><span class="nm">${m.navName}</span><span class="dot"></span></button>`)); }); });
  nav.appendChild(h(`<div class="grp">融合（第二阶段）</div>`)); nav.appendChild(h(`<button class="nav" data-code="FUS"><span class="badge">FUS</span><span class="nm">多传感器融合</span><span class="lab" style="font-size:11px">规划中</span></button>`));
  nav.appendChild(h(`<div class="navnote">各模块默认展示仿真数据。点击顶部「实机」连接 Gemini 相机、Mid-360 激光雷达等真实设备。</div>`));
  nav.querySelectorAll('.nav').forEach(b=>b.addEventListener('click',()=>{ if(b.dataset.code==='FUS'){toast('融合页规划在第二阶段');return;} mountPage(b.dataset.code); }));
}
function buildTop(){
  const seg=document.getElementById('srcseg');
  seg.children[1].onclick=()=>location.href='live.html';
  document.getElementById('btnReset').onclick=()=>{ App.t=0; App.order.forEach(k=>App.mods[k].reset&&App.mods[k].reset()); toast('已重置仿真'); };
  const bp=document.getElementById('btnPlay'); bp.onclick=()=>{ App.running=!App.running; bp.innerHTML=App.running?ICON.pause:ICON.play; bp.setAttribute('aria-label',App.running?'暂停':'播放'); };
  document.getElementById('btnStep').onclick=()=>{ App.running=false; bp.innerHTML=ICON.play; stepAll(0.1); };
  document.getElementById('speed').onchange=e=>{ App.speed=+e.target.value; };
  document.getElementById('scene').onchange=e=>{ const v=+e.target.value; App.order.forEach(k=>App.mods[k].scene&&App.mods[k].scene(v)); if(App.cur&&App.mods[App.cur].controls) syncControls(App.mods[App.cur]); toast('已切换场景'); };
}
const ICON={pause:'<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M8 5v14M16 5v14"/></svg>',
  play:'<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M7 4l12 8-12 8V4z"/></svg>'};
function stepAll(dt){ App.t+=dt; App.order.forEach(k=>{ const m=App.mods[k]; m.step&&m.step(dt,App.t); }); }
let lastT=performance.now(), fpsAcc=0, fpsN=0;
function loop(now){
  let dt=Math.min(0.05,(now-lastT)/1000); lastT=now; fpsAcc+=dt; fpsN++;
  if(App.running) stepAll(dt*App.speed);
  App.tick++;
  const m=App.mods[App.cur];
  try{ m.draw&&m.draw(App.vmap,App.tick); if(App.tick%6===0){ m.readouts&&m.readouts(); m._pipeRefresh&&m._pipeRefresh(); } }catch(e){ console.error(e); }
  if(App.tick%10===0){ const s=App.t; const mm=Math.floor(s/60), ss=s%60; document.getElementById('clock').textContent=`00:${String(mm).padStart(2,'0')}:${ss.toFixed(3).padStart(6,'0')}`; }
  if(fpsAcc>0.5){ document.getElementById('fps').textContent=`${Math.round(fpsN/fpsAcc)} FPS · ${App.order.length} 路仿真运行中`; fpsAcc=0; fpsN=0; }
  requestAnimationFrame(loop);
}
function start(){ buildNav(); buildTop(); mountPage('HOME'); requestAnimationFrame(loop);
  /* 与宿主程序保持心跳，窗口关闭后宿主自动退出 */
  if(location.protocol.startsWith('http')) setInterval(()=>{ fetch('/api/ping').catch(()=>{}); },2000);
}
