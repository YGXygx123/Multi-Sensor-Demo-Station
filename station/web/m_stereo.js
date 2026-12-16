'use strict';
/* ===== 双目相机：光线追踪渲染左右图 + 真实 BM / SGM 立体匹配 ===== */
(function(){
const W=320, H=200;
const BOXES=[{x0:-1.35,x1:-0.45,y1:1.2,z0:2.0,z1:2.6,base:150},{x0:-0.2,x1:1.0,y1:1.6,z0:4.2,z1:5.0,base:120},{x0:1.1,x1:2.1,y1:1.0,z0:7.0,z1:7.8,base:165}];
const WALLZ=10;
const M={code:'STR',navName:'双目相机',title:'双目相机',en:'Stereo Camera',cat:'感知类',
  summary:'两台基线 b 已知的相机同时拍摄，同一点在左右图中的水平位置差就是视差 d，深度 Z = f·b / d：越远视差越小，误差按 Z² 增长。',
  hintA:'点击左图任意位置，查看右图同一行上的匹配',hintB:'320×200 实算 · 结果按 640 像素尺度显示',
  p:{b:40,f:480,maxD:96,win:9,alg:1,epi:true,lr:true,speckle:false,white:false},
};
M.controls=[
  {type:'slider',key:'b',label:'基线 b',ref:'Gemini 40',refTip:'奥比中光 Gemini 两个红外相机中心距 40.00 mm（厂家尺寸图，见 08 双目相机器件资料）；向右拖看长基线如何改善远处精度',min:30,max:300,step:5,fmt:v=>v.toFixed(0)+' mm'},
  {type:'slider',key:'f',label:'焦距 f',ref:'Gemini 477',refTip:'Gemini 深度 640×400 实测内参 fx = 477.48 px（SDK 1.10.37 读取）；本页按 640 宽度计像素',min:300,max:1400,step:10,fmt:v=>v.toFixed(0)+' px'},
  {type:'slider',key:'maxD',label:'视差搜索范围',min:32,max:160,step:8,fmt:v=>v.toFixed(0)+' px'},
  {type:'slider',key:'win',label:'匹配窗口',min:3,max:15,step:2,fmt:v=>v+'×'+v},
  {type:'seg',key:'alg',label:'匹配算法',options:['BM 块匹配','SGM 半全局']},
  {type:'toggle',key:'epi',label:'显示极线'},
  {type:'toggle',key:'lr',label:'左右一致性检查'},
  {type:'toggle',key:'speckle',label:'红外散斑（主动双目）'},
  {type:'btn',label:'白墙测试',primary:true,fn:()=>{M.p.white=!M.p.white;M.dirty=true;toast(M.p.white?'背景墙变为无纹理白墙：观察视差图空洞':'背景墙恢复纹理');}},
  {type:'btn',label:'导出视差 CSV',fn:()=>M.exportCsv()},
];
M.pipeline=[
  {n:'双目标定',s:'内参 + R, T',f:String.raw`分别标定左右相机 $K_L$、$K_R$
再求相对位姿 $R$、$\mathbf T$（基线 $b=\lVert\mathbf T\rVert$）`,note:'仿真中两相机已理想标定：平行放置，基线 b 可调。'},
  {n:'极线校正',s:'行对齐',f:String.raw`stereoRectify → 两图共面且行对齐
匹配点必在同一行　$v_L=v_R$`,note:'A 区水平虚线即极线；校正后只需沿同一行一维搜索。'},
  {n:'代价计算',s:'SAD',f:String.raw`$\displaystyle C(x,y,d)=\sum_{(u,v)\in W_{xy}}|I_L(u,v)-I_R(u-d,v)|$`,note:'对每个像素、每个候选视差计算窗口内绝对差之和（本程序用积分图加速，实算）。B 区曲线为选中点的代价。'},
  {n:'代价聚合',s:'BM / SGM',f:String.raw`BM　$\displaystyle\arg\min_d C(p,d)$　　 SGM　$A_d=L_r(p-r,d),\ M=\min_k A_k$
$L_r(p,d)=C(p,d)+\min\{A_d,A_{d\pm1}+P_1,M+P_2\}-M$`,note:'SGM 沿 4 个方向做动态规划，抑制噪声、填补弱纹理；BM 快但在白墙等区域大面积失败。'},
  {n:'视差优化',s:'左右一致性',f:String.raw`$|d_L(x)-d_R(x-d_L(x))|\le1$，否则无效
抛物线拟合求亚像素视差`,note:'遮挡区（物体左侧）只在一张图中可见，一致性检查会把它标成无效（黑色）。'},
  {n:'深度 Z = fb/d',s:'逐像素',f:String.raw`$Z=\dfrac{f\,b}{d}\qquad\Delta Z\approx\dfrac{Z^2\,\Delta d}{f\,b}$`,note:'B 区下方曲线：同样 0.5 px 的视差误差，在 10 m 处造成的深度误差远大于 2 m 处。增大基线或焦距可改善。'},
  {n:'点云',s:'reprojectImageTo3D',f:String.raw`$X=\dfrac{(u-c_x)Z}{f},\qquad Y=\dfrac{(v-c_y)Z}{f}$`,note:'有效像素可直接反投影为 3D 点云，供避障或建图使用。'},
];
M.activeStep=()=>M.p.alg===1?3:2;
M.init=function(){ this.sel=[78,110]; this.dirty=true; this.ms=0; this.L=new Float32Array(W*H); this.R=new Float32Array(W*H); this.Zt=new Float32Array(W*H); };
M.reset=function(){ this.dirty=true; };
M.scene=function(){};
M.onParam=function(){ this.dirty=true; };
function hash(i,j,k){ let h=(i*374761393+j*668265263+k*2147483647)|0; h=(h^(h>>>13))*1274126177|0; return ((h^(h>>>16))>>>0)/4294967296; }
M.trace=function(ox,u,v,fpx){ const dx=(u-W/2)/fpx, dy=-(v-H/2)/fpx, dz=1; const oy=1.0; let tB=1e9, val=0;
  const tex=(a,b,k,amp,base)=>base+amp*(0.65*(hash(Math.floor(a*22),Math.floor(b*22),k)-0.5)+0.35*(hash(Math.floor(a*7),Math.floor(b*7),k+50)-0.5));
  for(let i=0;i<BOXES.length;i++){ const bx=BOXES[i]; let t0=-1e9,t1=1e9, nf=-1;
    for(const [o,d,lo,hi,ax] of [[ox,dx,bx.x0,bx.x1,0],[oy,dy,0,bx.y1,1],[0,dz,bx.z0,bx.z1,2]]){ if(Math.abs(d)<1e-9){ if(o<lo||o>hi){t0=1e9;break;} continue; } let a=(lo-o)/d, b=(hi-o)/d; if(a>b)[a,b]=[b,a]; if(a>t0){t0=a;nf=ax;} t1=Math.min(t1,b); }
    if(t0<t1 && t0>0 && t0<tB){ tB=t0; const X=ox+dx*t0, Y=oy+dy*t0, Z=dz*t0; val=nf===2?tex(X,Y,i+1,90,bx.base):tex(Y,Z,i+11,90,bx.base-40); } }
  if(dy<0){ const t=-oy/dy; if(t>0&&t<tB&&t*dz<WALLZ){ tB=t; const X=ox+dx*t; val=tex(X,t,21,70,95); } }
  const tw=WALLZ/dz; if(tw<tB){ tB=tw; const X=ox+dx*tw, Y=oy+dy*tw; val=this.p.white?205:tex(X,Y,31,80,140); if(this.p.speckle&&this.p.white) val+=hash(Math.floor(u*1.7),Math.floor(v*1.7),7)>0.8?-60:0; }
  if(this.p.speckle && !(this.p.white&&tw<=tB)) val+=hash(Math.floor(u*1.7),Math.floor(v*1.7),7)>0.85?-30:0;
  return [clamp(val,0,255),tB*dz]; };
M.compute=function(){ const t0=performance.now(); const p=this.p; const fpx=p.f/2, b=p.b/1000, D=Math.max(8,Math.round(p.maxD/2)), r=(p.win-1)>>1;
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){ const i=y*W+x; const a=this.trace(-b/2,x,y,fpx); this.L[i]=a[0]+gauss()*2; this.Zt[i]=a[1]; this.R[i]=this.trace(b/2,x,y,fpx)[0]+gauss()*2; }
  const cost=new Float32Array(W*H*D); const ad=new Float32Array((W+1)*(H+1)); const n=(2*r+1)**2;
  for(let d=0;d<D;d++){ ad.fill(0);
    for(let y=0;y<H;y++){ let rs=0; for(let x=0;x<W;x++){ const v=x-d>=0?Math.abs(this.L[y*W+x]-this.R[y*W+x-d]):60; rs+=v; ad[(y+1)*(W+1)+x+1]=ad[y*(W+1)+x+1]+rs; } }
    for(let y=0;y<H;y++){ const y0=Math.max(0,y-r), y1=Math.min(H-1,y+r); for(let x=0;x<W;x++){ const x0=Math.max(0,x-r), x1=Math.min(W-1,x+r);
      const s=ad[(y1+1)*(W+1)+x1+1]-ad[y0*(W+1)+x1+1]-ad[(y1+1)*(W+1)+x0]+ad[y0*(W+1)+x0]; cost[(y*W+x)*D+d]=s/((x1-x0+1)*(y1-y0+1)); } } }
  let agg=cost;
  if(p.alg===1){ agg=new Float32Array(W*H*D); const P1=4, P2=28; const Lr=new Float32Array(D), prev=new Float32Array(D);
    const run=(coords)=>{ let first=true; for(const i of coords){ const base=i*D; if(first){ for(let d=0;d<D;d++){ prev[d]=cost[base+d]; agg[base+d]+=prev[d]; } first=false; continue; }
        let mn=1e9; for(let d=0;d<D;d++) if(prev[d]<mn) mn=prev[d];
        for(let d=0;d<D;d++){ let v=prev[d]; if(d>0&&prev[d-1]+P1<v) v=prev[d-1]+P1; if(d<D-1&&prev[d+1]+P1<v) v=prev[d+1]+P1; if(mn+P2<v) v=mn+P2; Lr[d]=cost[base+d]+v-mn; }
        for(let d=0;d<D;d++){ prev[d]=Lr[d]; agg[base+d]+=Lr[d]; } } };
    for(let y=0;y<H;y++){ const row=[]; for(let x=0;x<W;x++) row.push(y*W+x); run(row); run(row.slice().reverse()); }
    for(let x=0;x<W;x++){ const col=[]; for(let y=0;y<H;y++) col.push(y*W+x); run(col); run(col.slice().reverse()); } }
  const disp=new Float32Array(W*H); let valid=0;
  for(let i=0;i<W*H;i++){ const x=i%W; const base=i*D; let bd=0,bc=1e9,sc=1e9; const Dm=Math.min(D,x+1); for(let d=0;d<Dm;d++){ const c=agg[base+d]; if(c<bc){ sc=bc; bc=c; bd=d; } else if(c<sc) sc=c; }
    let ok=Dm>2; if(p.alg===0){ let s2=1e9; for(let d=0;d<Dm;d++) if(Math.abs(d-bd)>1 && agg[base+d]<s2) s2=agg[base+d]; if((s2-bc)<Math.max(1.2,bc*0.12)) ok=false; }
    let dd=bd; if(bd>0&&bd<Dm-1){ const c0=agg[base+bd-1],c1=agg[base+bd],c2=agg[base+bd+1]; const den=c0-2*c1+c2; if(den>1e-6) dd=bd+0.5*(c0-c2)/den; }
    disp[i]=ok?dd:-1; }
  if(p.lr){ for(let y=0;y<H;y++)for(let x=0;x<W;x++){ const i=y*W+x; const d=disp[i]; if(d<0) continue; const xr=Math.round(x-d); if(xr<0){disp[i]=-1;continue;}
      let bd=0,bc=1e9; for(let k=0;k<D&&xr+k<W;k++){ const c=agg[(y*W+xr+k)*D+k]; if(c<bc){bc=c;bd=k;} } if(Math.abs(bd-d)>1.5) disp[i]=-1; } }
  for(let i=0;i<W*H;i++) if(disp[i]>=0) valid++;
  this.disp=disp; this.agg=agg; this.D=D; this.valid=valid/(W*H); this.ms=performance.now()-t0; this.fpx=fpx; this.bm=b;
  this.imgs=this.makeImages(); this.dirty=false; };
M.makeImages=function(){ const mk=(fn)=>{ const cv=document.createElement('canvas'); cv.width=W; cv.height=H; const cx=cv.getContext('2d'); const im=cx.createImageData(W,H); for(let i=0;i<W*H;i++){ const [r,g,b]=fn(i); im.data[i*4]=r; im.data[i*4+1]=g; im.data[i*4+2]=b; im.data[i*4+3]=255; } cx.putImageData(im,0,0); return cv; };
  const maxd=this.fpx*this.bm/1.8; const col=t=>{ t=clamp(t,0,1); const stops=[[49,46,129],[34,211,238],[245,158,11]]; const k=t<0.5?0:1, u=t<0.5?t*2:(t-0.5)*2; return stops[k].map((a,j)=>Math.round(lerp(a,stops[k+1][j],u))); };
  return {L:mk(i=>{const v=this.L[i];return [v,v,v];}),R:mk(i=>{const v=this.R[i];return [v,v,v];}),D:mk(i=>this.disp[i]<0?[5,8,15]:col(this.disp[i]/maxd))}; };
M.exportCsv=function(){ if(!this.disp)return; const rows=[]; for(let y=0;y<H;y+=2){ const r=[]; for(let x=0;x<W;x+=2) r.push(this.disp[y*W+x]<0?'':(this.disp[y*W+x]*2).toFixed(2)); rows.push(r.join(',')); } download('disparity_640scale.csv',rows.join('\n')); };
M.step=function(){};
M.selInfo=function(){ if(!this.disp) return null; const [x,y]=this.sel; const i=y*W+x; const d=this.disp[i]; const Zt=this.Zt[i]; const dt=this.fpx*this.bm/Zt; return {d,dt,Z:d>0?this.fpx*this.bm/d:null,Zt}; };
M.htmlB=()=>`<div class="ro" style="grid-template-columns:repeat(3,minmax(0,1fr))">${RO('d','选中点视差 d','px')}${RO('z','测得深度 Z','m')}${RO('zt','真值深度','m')}${RO('val','有效像素','%','sm')}${RO('ms','匹配耗时','ms','sm')}${RO('dt','真值视差','px','sm')}</div>
<div class="box grow"><span class="t">匹配代价曲线（选中点，d = 0 … 搜索范围）<span style="color:${C.amber}">　┆ 最小代价</span></span><div class="cv grow" data-k="cost"></div></div>
<div class="box grow"><span class="t">深度误差 ΔZ 随距离 Z（Δd = 0.5 px，当前 f、b）</span><div class="cv grow" data-k="dz"></div></div>`;
M.readouts=function(){ const s=this.set; if(!s)return; const k=this.selInfo(); if(!k)return; s('d',k.d<0?'无效':(k.d*2).toFixed(1)); s('z',k.Z?k.Z.toFixed(2):'—'); s('zt',k.Zt.toFixed(2)); s('dt',(k.dt*2).toFixed(1)); s('val',(this.valid*100).toFixed(0)); s('ms',this.ms.toFixed(0)); };
M.onViews=function(v){ const A=v.A; if(!A)return; A.cv.addEventListener('click',e=>{ const [x,y]=A.toVirtual(e); const ix=Math.round((x-this.imgL.x)/this.imgL.w*W), iy=Math.round((y-this.imgL.y)/this.imgL.h*H); if(ix>=0&&ix<W&&iy>=0&&iy<H){ this.sel=[ix,iy]; } }); A.cv.style.cursor='crosshair'; };
M.draw=function(v){ if(this.dirty){ if(!this._pend){ this._pend=setTimeout(()=>{ this._pend=null; this.compute(); },120); } }
  const A=v.A; if(A){ const c=A.fit(1084,500); const p=this.p; const iw=328, ih=205;
    const cards=[[8,'左相机（极线校正后）'],[374,'右相机（极线校正后）'],[740,'视差图（暖 = 近，冷 = 远，黑 = 无效）']];
    cards.forEach(([x,t])=>{ rr(c,x,8,352,258,10,C.bg2,C.line); T(c,x+14,30,t,{size:13.5,color:C.ink,weight:600}); });
    this.imgL={x:20,y:44,w:iw,h:ih};
    if(this.imgs){ c.imageSmoothingEnabled=false; c.drawImage(this.imgs.L,20,44,iw,ih); c.drawImage(this.imgs.R,386,44,iw,ih); c.drawImage(this.imgs.D,752,44,iw,ih); c.imageSmoothingEnabled=true; }
    else T(c,550,150,'正在计算…',{size:14,color:C.dim,align:'center'});
    const sx=iw/W, sy=ih/H; const [qx,qy]=this.sel; const k=this.selInfo();
    if(p.epi) for(let yy=20;yy<H;yy+=36){ const Y=44+yy*sy; L(c,20,Y,348,Y,rgba(C.cyan,0.25),1,[5,5]); L(c,386,Y,714,Y,rgba(C.cyan,0.25),1,[5,5]); }
    const Ysel=44+qy*sy; L(c,20,Ysel,714,Ysel,rgba(C.cyan,0.8),1,[5,5]);
    const ws=p.win*sx; rr(c,20+qx*sx-ws/2,Ysel-ws/2,ws,ws,0,null,C.amber,2); circ(c,20+qx*sx,Ysel,2.5,C.amber);
    if(k&&k.d>=0){ const rx=386+(qx-k.d)*sx; rr(c,rx-ws/2,Ysel-ws/2,ws,ws,0,null,C.amber,2); L(c,386+qx*sx,Ysel+12,386+qx*sx,Ysel+20,C.amber,1.5); L(c,386+qx*sx,Ysel+16,rx,Ysel+16,C.amber,1.5); T(c,rx,Ysel+32,`d = ${(k.d*2).toFixed(1)} px`,{size:12,color:C.amber,align:'center',weight:600,mono:true}); }
    rr(c,752+qx*sx-4,Ysel-4,8,8,0,null,C.ink,1.5);
    T(c,20,262,'点击左图选择像素',{size:11,color:C.dim}); T(c,752,262,`有效像素 ${(this.valid*100||0).toFixed(0)}% · ${p.alg?'SGM':'BM'} · ${this.ms.toFixed(0)} ms`,{size:11,color:C.dim});
    /* 三角测量 */
    const gx=8, gy=278; rr(c,gx,gy,530,214,10,C.bg2,C.line); T(c,gx+16,gy+26,'三角测量（俯视）',{size:14,color:C.ink,weight:600});
    const bpx=clamp(p.b/300*150,30,150); const Lc=[gx+170-bpx/2,gy+166], Rc=[gx+170+bpx/2,gy+166]; const Zs=k&&k.Z?k.Z:(k?k.Zt:2); const Py=gy+166-Math.sqrt(clamp(Zs/10,0.01,1))*120; const P=[gx+170,Py];
    L(c,Lc[0],Lc[1],P[0],P[1],C.amber); L(c,Rc[0],Rc[1],P[0],P[1],C.amber); circ(c,P[0],P[1],6,rgba(C.amber,0.3),C.amber,2); T(c,P[0]+12,P[1]+4,'P',{size:13,color:C.amber,mono:true});
    [[Lc,'O_L'],[Rc,'O_R']].forEach(([q,n])=>{ rr(c,q[0]-12,q[1]-8,24,16,3,null,C.ink); mathLabel(c,q[0]+(n==='O_L'?-18:18),q[1]+4,n,12,C.sub,n==='O_L'?'right':'left'); });
    L(c,Lc[0],gy+196,Rc[0],gy+196,C.sub); L(c,Lc[0],gy+191,Lc[0],gy+201,C.sub); L(c,Rc[0],gy+191,Rc[0],gy+201,C.sub); T(c,gx+170,gy+210,'b = '+p.b+' mm',{size:11,align:'center',mono:true});
    L(c,gx+290,Py,gx+290,gy+166,C.cyan,1,[3,3]); T(c,gx+298,(Py+gy+166)/2,'Z',{size:13,color:C.cyan,mono:true});
    mathFraction(c,gx+330,gy+70,'Z =','f b','d',16);
    if(k&&k.d>0){ T(c,gx+330,gy+100,`= ${p.f} × ${(p.b/1000).toFixed(3)} / ${(k.d*2).toFixed(1)}`,{size:13,mono:true}); T(c,gx+330,gy+126,`= ${k.Z.toFixed(2)} m`,{size:15,color:C.ink,mono:true}); }
    else T(c,gx+330,gy+100,'该像素匹配无效',{size:13,color:C.amber});
    T(c,gx+330,gy+160,`真值 ${k?k.Zt.toFixed(2):'—'} m`,{size:12.5,color:C.dim,mono:true});
    /* 匹配窗口放大 */
    const zx=552; rr(c,zx,gy,524,214,10,C.bg2,C.line); T(c,zx+16,gy+26,'匹配窗口放大（左窗 vs 右图最佳匹配窗）',{size:14,color:C.ink,weight:600});
    const r=(p.win-1)>>1, cell=Math.min(12,150/p.win);
    const patch=(img,ox,oy,cxp)=>{ for(let j=-r;j<=r;j++)for(let i=-r;i<=r;i++){ const X=clamp(cxp+i,0,W-1), Y=clamp(qy+j,0,H-1); const g=Math.round(img[Y*W+X]); c.fillStyle=`rgb(${g},${g},${g})`; c.fillRect(ox+(i+r)*cell,oy+(j+r)*cell,cell,cell);} rr(c,ox,oy,cell*p.win,cell*p.win,0,null,C.amber,1.5); };
    if(this.L){ patch(this.L,zx+30,gy+46,qx); if(k&&k.d>=0) patch(this.R,zx+60+cell*p.win,gy+46,Math.round(qx-k.d)); }
    T(c,zx+30,gy+204,'左窗',{size:12}); T(c,zx+60+cell*p.win,gy+204,'右窗（x − d）',{size:12});
    const tx=zx+90+2*cell*p.win; mathLabel(c,tx,gy+70,'SAD = Σ |I_L − I_R|',14); T(c,tx,gy+96,'两窗越像，代价越小',{size:12}); T(c,tx,gy+120,'弱纹理：所有 d 代价',{size:12}); T(c,tx,gy+140,'都差不多 → 匹配失败',{size:12});
  }
  if(v.cost&&this.agg){ const g=v.cost, c=g.begin(); const [qx,qy]=this.sel; const base=(qy*W+qx)*this.D; const Dm=Math.min(this.D,qx+1); let mn=1e9,mx=-1e9,bd=0; for(let d=0;d<Dm;d++){ const x=this.agg[base+d]; if(x<mn){mn=x;bd=d;} if(x>mx)mx=x; }
    c.beginPath(); for(let d=0;d<Dm;d++){ const x=g.w*d/(this.D-1), y=g.h-6-(this.agg[base+d]-mn)/((mx-mn)||1)*(g.h-14); d?c.lineTo(x,y):c.moveTo(x,y);} c.strokeStyle=C.sub; c.lineWidth=1.5; c.stroke();
    const xb=g.w*bd/(this.D-1); L(c,xb,0,xb,g.h,C.amber,1,[3,3]); T(c,Math.min(xb+4,g.w-60),12,'d = '+(bd*2),{size:11,color:C.amber,mono:true}); }
  if(v.dz){ const g=v.dz, c=g.begin(); const f=this.p.f, b=this.p.b/1000; const dZ=Z=>Z*Z*0.5/(f*b); const ymax=Math.max(0.2,dZ(10));
    L(c,0,g.h-14,g.w,g.h-14,C.line2); c.beginPath(); for(let i=0;i<=100;i++){ const Z=0.2+i*0.098; const x=g.w*i/100, y=g.h-14-dZ(Z)/ymax*(g.h-26); i?c.lineTo(x,y):c.moveTo(x,y);} c.strokeStyle=C.cyan; c.lineWidth=1.8; c.stroke();
    T(c,2,g.h-2,'0.2 m',{size:10.5,color:C.dim,mono:true}); T(c,g.w-2,g.h-2,'10 m',{size:10.5,color:C.dim,align:'right',mono:true}); T(c,g.w-2,12,`10 m 处 ΔZ ≈ ${dZ(10).toFixed(2)} m`,{size:11,color:C.cyan,align:'right',mono:true}); T(c,2,12,`2 m 处 ${(dZ(2)*100).toFixed(1)} cm`,{size:11,color:C.dim,mono:true}); }
};
M.mini=function(c,w,h){ if(this.dirty&&!this.imgs){ this.compute(); } if(!this.imgs) return; const iw=w*0.46, ih=iw/1.6; c.drawImage(this.imgs.L,w*0.03,(h-ih)/2-8,iw,ih); c.drawImage(this.imgs.D,w*0.51,(h-ih)/2-8,iw,ih);
  T(c,w*0.03+iw/2,(h+ih)/2+8,'左图',{size:11,color:C.dim,align:'center'}); T(c,w*0.51+iw/2,(h+ih)/2+8,'视差图',{size:11,color:C.dim,align:'center'}); };
M.kpis=function(){ const k=this.selInfo(); return [['基线',this.p.b+' mm'],['有效像素',((this.valid||0)*100).toFixed(0)+'%'],['选中深度',k&&k.Z?k.Z.toFixed(2)+' m':'—']]; };
window.MOD_STR=M;
})();
