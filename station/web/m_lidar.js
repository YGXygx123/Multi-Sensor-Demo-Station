'use strict';
/* ===== 激光雷达：2D 射线投射扫描、运动畸变、体素滤波、ICP 配准 ===== */
(function(){
const SEGS=[]; const addBox=(x1,y1,x2,y2)=>{ SEGS.push([x1,y1,x2,y1],[x2,y1,x2,y2],[x2,y2,x1,y2],[x1,y2,x1,y1]); };
addBox(-9,-6,9,6); addBox(2.5,1.0,4.0,2.2); addBox(-5.0,-3.5,-3.2,-2.0); addBox(-2.0,3.0,-0.8,3.8); addBox(5.5,-4.5,6.3,-3.7);
const NB=720, CS=299792458;
const M={code:'LDR',navName:'激光雷达',title:'激光雷达',en:'LiDAR',cat:'感知类',
  summary:'发射激光、测回波飞行时间 d = c·Δt / 2，旋转扫描一圈得到一帧点云；算法主线是去畸变 → 滤波 → 地面分割 → 聚类 → ICP 配准。',
  hintA:'光束旋转扫描，逐点生成点云（慢放 1/20）',hintB:'10 Hz · 仿真',
  p:{lines:32,noise:3,voxel:0.1,speed:2,view:0,ground:true,deskew:true,prev:false,slow:true},
};
M.controls=[
  {type:'slider',key:'lines',label:'线数',min:16,max:128,step:16,fmt:v=>v.toFixed(0)},
  {type:'slider',key:'noise',label:'测距噪声',ref:'手册 ±3 cm',refTip:'RPLIDAR C1 测距精度 ±30 mm（思岚官方规格页）；Livox Mid-360 ≤2 cm @10 m（1σ）',min:0,max:15,step:0.5,fmt:v=>v.toFixed(1)+' cm'},
  {type:'slider',key:'voxel',label:'体素大小',min:0,max:0.6,step:0.02,fmt:v=>v?v.toFixed(2)+' m':'关闭'},
  {type:'slider',key:'speed',label:'移动速度（运动畸变）',min:0,max:8,step:0.5,fmt:v=>v.toFixed(1)+' m/s'},
  {type:'seg',key:'view',label:'扫描显示',options:['慢放 1/20','实时 10 Hz']},
  {type:'toggle',key:'ground',label:'地面分割着色'},
  {type:'toggle',key:'deskew',label:'运动去畸变'},
  {type:'toggle',key:'prev',label:'叠加上一帧 + ICP 结果'},
  {type:'btn',label:'ICP 单步',primary:true,fn:()=>M.icpStep()},
  {type:'btn',label:'ICP 收敛',fn:()=>{ for(let i=0;i<30;i++) if(!M.icpStep(true)) break; M.p.prev=true; syncControls(M); }},
  {type:'btn',label:'导出点云 CSV',fn:()=>download('lidar_frame.csv','x,y\n'+M.frame.map(q=>q[0].toFixed(3)+','+q[1].toFixed(3)).join('\n'))},
];
M.pipeline=[
  {n:'原始点',s:'r, 方位 α, 俯仰 ω',f:String.raw`$d=\dfrac{c\,\Delta t}{2}$
每点　$(r,\alpha,\omega,$ 强度，时间戳 $)$`,note:'右上图：发射脉冲与回波之间的时间差即飞行时间；10 m 对应约 66.7 ns。'},
  {n:'转直角坐标',s:'x y z',f:String.raw`$x=r\cos\omega\cos\alpha$
$y=r\cos\omega\sin\alpha$
$z=r\sin\omega$`,note:'俯视图显示的是 ω ≈ 0 那一线的 (x, y)。'},
  {n:'运动去畸变',s:'IMU / 位姿插值',f:String.raw`$\mathbf p_{\mathrm{end}}=T_{\mathrm{end}}^{-1}\,T(t_i)\,\mathbf p_i$`,note:'一帧扫描期间传感器在移动。关闭「运动去畸变」并提高速度，墙面会出现错位与弯折。'},
  {n:'体素滤波',s:'降采样',f:String.raw`按体素格 $\left(\left\lfloor\dfrac{x}{s}\right\rfloor,\left\lfloor\dfrac{y}{s}\right\rfloor\right)$ 每格保留一个点`,note:'体素越大点越少、计算越快，但细节丢失。B 区点数随之变化。'},
  {n:'地面分割',s:'RANSAC 平面',f:String.raw`随机取 3 点拟合平面 $ax+by+cz+d=0$
内点（距离小于阈值）最多者即地面`,note:'右下侧视图：打到地面的线束为绿色。线数越多，地面点越密。'},
  {n:'聚类',s:'欧式聚类',f:String.raw`相邻点距离 $<0.4\,\mathrm{m}$ 归为同一簇`,note:'B 区「聚类段数」：墙面与箱体被分成若干段。'},
  {n:'ICP 配准',s:'帧间位姿',f:String.raw`$\displaystyle\min_{R,\mathbf t}\sum_i\lVert R\mathbf p_i+\mathbf t-\mathbf q_i\rVert^2$
每次迭代　最近邻配对 → SVD 闭式解 $R,\mathbf t$`,note:'打开「叠加上一帧」后按「ICP 单步」：当前帧（青）逐步对齐到上一帧（灰），B 区残差下降，Δx/Δy/Δyaw 趋近真值。'},
];
M.activeStep=()=>M.icpHist.length?6:(M.p.deskew?2:0);
M.init=function(){ this.reset(); };
M.reset=function(){ this.tt=0; this.beam=0; this.cur=[]; this.frame=[]; this.prevFrame=[]; this.icpT=[0,0,0]; this.icpHist=[]; this.lastR=8; this.poseEnd={x:0,y:0,th:0}; this.truthDelta=[0,0,0]; this.acc=0; this.s=0; };
M.scene=function(v){ this.p.speed=v===0?0:v===1?1:3; };
M.poseAt=function(s){ return {x:2.2*Math.cos(s/2.2)+0.5, y:2.2*Math.sin(s/2.2), th:s/2.2+Math.PI/2}; };
function cast(x,y,a){ const dx=Math.cos(a), dy=Math.sin(a); let best=1e9; for(const [x1,y1,x2,y2] of SEGS){ const ex=x2-x1, ey=y2-y1; const den=dx*ey-dy*ex; if(Math.abs(den)<1e-9) continue; const qx=x1-x, qy=y1-y; const t=(qx*ey-qy*ex)/den, u=(qx*dy-qy*dx)/den; if(t>0.05&&u>=0&&u<=1&&t<best) best=t; } return best; }
M.step=function(dt){ const p=this.p; const slow=p.view===0?1/20:1; let k=dt*10*slow*NB; this.acc+=k;
  while(this.acc>=1){ this.acc-=1; const tb=1/(10*NB)/slow; this.s+=p.speed*(1/(10*NB)); const ps=this.poseAt(this.s); const a=this.beam/NB*2*Math.PI;
    const r=cast(ps.x,ps.y,ps.th+a)+gauss()*p.noise/100; this.lastR=r; this.cur.push({a,r,pose:ps});
    this.beam++; if(this.beam>=NB){ this.finishFrame(); this.beam=0; } } this.tt+=dt; };
M.finishFrame=function(){ const p=this.p; const end=this.poseAt(this.s); let pts=this.cur.filter(q=>q.r<40).map(q=>{
    if(p.deskew){ const wx=q.pose.x+q.r*Math.cos(q.pose.th+q.a), wy=q.pose.y+q.r*Math.sin(q.pose.th+q.a); const dx=wx-end.x, dy=wy-end.y, c=Math.cos(-end.th), s=Math.sin(-end.th); return [c*dx-s*dy, s*dx+c*dy]; }
    return [q.r*Math.cos(q.a), q.r*Math.sin(q.a)]; });
  if(p.voxel>0){ const seen=new Map(); pts.forEach(q=>{ const key=Math.floor(q[0]/p.voxel)+','+Math.floor(q[1]/p.voxel); if(!seen.has(key)) seen.set(key,q); }); pts=[...seen.values()]; }
  this.prevFrame=this.frame; this.frame=pts; this.cur=[]; const pe=this.poseEnd; this.poseEnd=end;
  const dx=end.x-pe.x, dy=end.y-pe.y, c=Math.cos(-pe.th), s=Math.sin(-pe.th); this.truthDelta=[c*dx-s*dy, s*dx+c*dy, wrapPi(end.th-pe.th)];
  this.icpT=[0,0,0]; this.icpHist=[]; this.frames=(this.frames||0)+1;
 };
function wrapPi(a){ while(a>Math.PI)a-=2*Math.PI; while(a<-Math.PI)a+=2*Math.PI; return a; }
/* ICP：把当前帧 P 对齐到上一帧 Q，求 T 使 Q ≈ R·P + t */
M.icpStep=function(silent){ const P=this.frame, Qp=this.prevFrame; if(P.length<20||Qp.length<20){ if(!silent) toast('需要至少两帧数据'); return false; }
  const [tx,ty,th]=this.icpT; const c=Math.cos(th), s=Math.sin(th); const grid=new Map(), G=0.5; Qp.forEach(q=>{ const k=Math.floor(q[0]/G)+','+Math.floor(q[1]/G); (grid.get(k)||grid.set(k,[]).get(k)).push(q); });
  const pairs=[]; let err=0; const step=Math.max(1,Math.floor(P.length/300));
  for(let i=0;i<P.length;i+=step){ const p0=P[i]; const x=c*p0[0]-s*p0[1]+tx, y=s*p0[0]+c*p0[1]+ty; const gx=Math.floor(x/G), gy=Math.floor(y/G); let best=null, bd=1e9;
    for(let a=-1;a<=1;a++)for(let b=-1;b<=1;b++){ const arr=grid.get((gx+a)+','+(gy+b)); if(!arr) continue; for(const q of arr){ const d=(q[0]-x)**2+(q[1]-y)**2; if(d<bd){bd=d;best=q;} } }
    if(best&&bd<0.36){ pairs.push([[x,y],best]); err+=bd; } }
  if(pairs.length<10){ if(!silent) toast('匹配点太少'); return false; }
  const n=pairs.length; let mx=0,my=0,qx=0,qy=0; pairs.forEach(([a,b])=>{mx+=a[0];my+=a[1];qx+=b[0];qy+=b[1];}); mx/=n;my/=n;qx/=n;qy/=n;
  let sxx=0,sxy=0; pairs.forEach(([a,b])=>{ const ax=a[0]-mx, ay=a[1]-my, bx=b[0]-qx, by=b[1]-qy; sxx+=ax*bx+ay*by; sxy+=ax*by-ay*bx; });
  const dth=Math.atan2(sxy,sxx); const cd=Math.cos(dth), sd=Math.sin(dth); const dtx=qx-(cd*mx-sd*my), dty=qy-(sd*mx+cd*my);
  const nth=th+dth; const ntx=cd*tx-sd*ty+dtx, nty=sd*tx+cd*ty+dty; this.icpT=[ntx,nty,nth];
  const rms=Math.sqrt(err/n); this.icpHist.push(rms); return Math.abs(dth)>1e-5||Math.hypot(dtx,dty)>1e-4; };
M.htmlB=()=>`<div class="ro" style="grid-template-columns:repeat(3,minmax(0,1fr))">${RO('np','点 / 帧（含线数）','')}${RO('near','最近障碍','m')}${RO('valid','有效回波','%')}${RO('gp','地面点','','sm')}${RO('cl','聚类段数','','sm')}${RO('fr','帧计数','','sm')}</div>
<div class="box grow"><span class="t">ICP 每次迭代的残差 RMS（m）</span><div class="cv grow" data-k="icp"></div></div>
<div class="box mono" style="font-size:12.5px;color:var(--sub);line-height:1.7"><span class="t" style="font-family:${FONT}">帧间位姿：ICP 估计 / 真值</span><span data-r="pose">—</span><span data-r="pose2">—</span></div>`;
M.groundPts=function(){ let n=0; for(let i=0;i<this.p.lines;i++){ const ang=(-16+i*31/(this.p.lines-1))*D2R; if(ang<-0.02 && 1.8/Math.tan(-ang)<11) n++; } return n; };
M.readouts=function(){ const s=this.set; if(!s)return; const n=this.frame.length; s('np',(n).toLocaleString()+' × '+this.p.lines); let mn=1e9; this.frame.forEach(q=>{ const r=Math.hypot(q[0],q[1]); if(r<mn) mn=r; }); s('near',mn<1e8?mn.toFixed(2):'—');
  s('valid','100'); s('gp',(this.groundPts()*n).toLocaleString()); let cl=n?1:0; for(let i=1;i<n;i++){ if(Math.hypot(this.frame[i][0]-this.frame[i-1][0],this.frame[i][1]-this.frame[i-1][1])>0.4) cl++; } s('cl',String(cl)); s('fr',String(this.frames||0));
  const [tx,ty,th]=this.icpT, [rx,ry,rth]=this.truthDelta; s('pose',`ICP  Δx ${fmt(tx,3)} m  Δy ${fmt(ty,3)} m  Δyaw ${fmt(th*R2D,2)}°`); s('pose2',`真值 Δx ${fmt(rx,3)} m  Δy ${fmt(ry,3)} m  Δyaw ${fmt(rth*R2D,2)}°`); };
function rangeCol(r){ return r<4?C.cyan:r<8?C.blue:C.violet; }
M.draw=function(v){ const p=this.p;
  const A=v.A; if(A){ const c=A.fit(1084,494); const cx=262, cy=262, sc=21;
    card(c,8,8,520,478,'俯视扫描（传感器坐标系）',''); T(c,512,34,p.view===0?'慢放 1/20：一帧 = 2 s':'实时：一帧 = 0.1 s',{size:11.5,color:C.dim,align:'right'});
    c.save(); c.beginPath(); c.rect(10,44,516,420); c.clip();
    [5,10].forEach(r=>{ circ(c,cx,cy,r*sc,null,C.line2); T(c,cx+r*sc*0.707+4,cy-r*sc*0.707-4,r+' m',{size:11,color:C.dim,mono:true}); });
    const S=(q)=>[cx-q[1]*sc, cy-q[0]*sc]; // 传感器前向 x 朝上
    if(p.prev && this.prevFrame.length){ this.prevFrame.forEach(q=>{ const s_=S(q); c.fillStyle=rgba(C.sub,0.55); c.fillRect(s_[0]-1.5,s_[1]-1.5,3,3); });
      const [tx,ty,th]=this.icpT, cc=Math.cos(th), ss=Math.sin(th); this.frame.forEach(q=>{ const s_=S([cc*q[0]-ss*q[1]+tx, ss*q[0]+cc*q[1]+ty]); c.fillStyle=C.cyan; c.fillRect(s_[0]-1.5,s_[1]-1.5,3,3); }); }
    else{ const end=this.poseAt(this.s); this.frame.forEach((q,i)=>{ const r=Math.hypot(q[0],q[1]); const s_=S(q); c.fillStyle=rgba(rangeCol(r),0.45); c.fillRect(s_[0]-1.3,s_[1]-1.3,2.6,2.6); });
      this.cur.forEach(q=>{ let pt; if(p.deskew){ const wx=q.pose.x+q.r*Math.cos(q.pose.th+q.a), wy=q.pose.y+q.r*Math.sin(q.pose.th+q.a); const dx=wx-end.x, dy=wy-end.y, c_=Math.cos(-end.th), s__=Math.sin(-end.th); pt=[c_*dx-s__*dy, s__*dx+c_*dy]; } else pt=[q.r*Math.cos(q.a),q.r*Math.sin(q.a)];
        const s_=S(pt); c.fillStyle=rangeCol(q.r); c.fillRect(s_[0]-1.8,s_[1]-1.8,3.6,3.6); });
      const a=this.beam/NB*2*Math.PI; const R=11*sc; c.beginPath(); c.moveTo(cx,cy); const a1=-a-Math.PI/2, a2=a1-0.25; c.arc(cx,cy,R,a2,a1); c.closePath(); c.fillStyle=rgba(C.cyan,0.14); c.fill();
      const e=S([this.lastR*Math.cos(a),this.lastR*Math.sin(a)]); L(c,cx,cy,e[0],e[1],C.cyan,1.5); circ(c,e[0],e[1],4,C.amber); }
    circ(c,cx,cy,6,C.ink); arrow(c,cx,cy,cx,cy-24,C.ink,1.5); c.restore();
    if(p.prev) T(c,24,478,'灰 = 上一帧　青 = 当前帧经 ICP 变换后（按「ICP 单步」观察对齐过程）',{size:11.5,color:C.dim});
    else [[C.cyan,'< 4 m'],[C.blue,'4–8 m'],[C.violet,'> 8 m']].forEach(([col,n],i)=>{ circ(c,30+i*90,474,4,col); T(c,40+i*90,478,n,{size:11.5}); });
    if(!p.deskew&&p.speed>0) T(c,512,478,'未去畸变：墙面会错位',{size:11.5,color:C.amber,align:'right'});
    /* ToF */
    const tx=546; card(c,tx,8,530,226,'飞行时间 ToF 测距',''); const r=this.lastR, dtn=2*r/CS*1e9; const b1=96, b2=166;
    L(c,tx+40,b1,tx+500,b1,C.line2); L(c,tx+40,b2,tx+500,b2,C.line2); T(c,tx+18,b1-30,'发射',{size:12,color:C.amber}); T(c,tx+18,b2-30,'回波',{size:12,color:C.cyan});
    const pulse=(x,y,hgt,col)=>{ c.beginPath(); c.moveTo(x-12,y); c.quadraticCurveTo(x,y-hgt*2,x+12,y); c.fillStyle=rgba(col,0.3); c.fill(); c.strokeStyle=col; c.lineWidth=2; c.stroke(); };
    const x0=tx+90, x1=x0+clamp(dtn/100,0,1)*360; pulse(x0,b1,22,C.amber); pulse(x1,b2,clamp(16-r*0.6,5,16),C.cyan);
    L(c,x0,b1+6,x0,b2+30,C.dim,1,[3,3]); L(c,x1,b2+6,x1,b2+30,C.dim,1,[3,3]); arrow(c,x0,b2+24,x1,b2+24,C.ink,1.2); T(c,(x0+x1)/2,b2+18,`Δt = ${dtn.toFixed(1)} ns`,{size:12,color:C.ink,align:'center',mono:true});
    mathFraction(c,tx+250,40,'d =','c Δt','2',15,` = ${r.toFixed(2)} m`); T(c,tx+500,b2-12,'回波强度随距离衰减',{size:11,color:C.dim,align:'right'});
    /* 侧视线束 */
    const fy=246; card(c,tx,fy,530,240,`侧视：${p.lines} 线垂直分布（−16° ~ +15°）`,''); const gyl=fy+222, ox=tx+60, oy=gyl-72;
    for(let i=0;i<p.lines;i++){ const ang=(-16+i*31/(p.lines-1))*D2R; let ex=ox+440*Math.cos(ang), ey=oy-440*Math.sin(ang);
      if(ey>gyl){ const k=(gyl-oy)/(ey-oy); ex=ox+k*(ex-ox); ey=gyl; L(c,ox,oy,ex,ey,p.ground?rgba(C.green,0.8):rgba(C.cyan,0.5),1.2); circ(c,ex,ey,3,p.ground?C.green:C.cyan); }
      else L(c,ox,oy,ex,ey,rgba(C.cyan,0.22),1); }
    T(c,ox-14,oy+40,'1.8 m',{size:11,color:C.dim,align:'right',mono:true}); L(c,ox-8,oy,ox-8,gyl,C.dim,1,[2,3]);
    L(c,tx+20,gyl,tx+510,gyl,C.sub); rr(c,ox-10,oy-8,20,16,3,C.ink); if(p.ground) T(c,tx+500,fy+44,'绿 = 地面分割得到的地面点',{size:11.5,color:C.green,align:'right'});
  }
  if(v.icp){ const g=v.icp, c=g.begin(); const hst=this.icpHist; L(c,0,g.h-12,g.w,g.h-12,C.line2);
    if(!hst.length){ T(c,g.w/2,g.h/2,'按「ICP 单步」开始迭代',{size:12,color:C.dim,align:'center'}); return; }
    const mx=Math.max(...hst,0.05); c.beginPath(); hst.forEach((e,i)=>{ const x=hst.length>1?g.w*i/(Math.max(hst.length-1,1)):g.w/2, y=g.h-12-e/mx*(g.h-24); i?c.lineTo(x,y):c.moveTo(x,y); circ(c,x,y,2.5,C.cyan); }); c.strokeStyle=C.cyan; c.lineWidth=1.8; c.stroke();
    T(c,g.w-2,12,`迭代 ${hst.length} · RMS ${hst[hst.length-1].toFixed(3)} m`,{size:11,color:C.cyan,align:'right',mono:true}); }
};
M.mini=function(c,w,h){ const cx=w/2, cy=h/2, sc=Math.min(w,h)/26; [5,10].forEach(r=>circ(c,cx,cy,r*sc,null,C.line2));
  this.frame.forEach(q=>{ const r=Math.hypot(q[0],q[1]); c.fillStyle=rangeCol(r); c.fillRect(cx-q[1]*sc-1,cy-q[0]*sc-1,2,2); }); this.cur.forEach(q=>{ c.fillStyle=rangeCol(q.r); c.fillRect(cx-q.r*Math.sin(q.a)*sc-1,cy-q.r*Math.cos(q.a)*sc-1,2.4,2.4); });
  const a=this.beam/NB*2*Math.PI; L(c,cx,cy,cx-Math.sin(a)*11*sc,cy-Math.cos(a)*11*sc,rgba(C.cyan,0.6),1.5); circ(c,cx,cy,3.5,C.ink); };
M.kpis=function(){ let mn=1e9; this.frame.forEach(q=>{ const r=Math.hypot(q[0],q[1]); if(r<mn) mn=r; }); return [['线数',String(this.p.lines)],['点/帧',(this.frame.length*this.p.lines).toLocaleString()],['最近',mn<1e8?mn.toFixed(2)+' m':'—']]; };
window.MOD_LDR=M;
})();
