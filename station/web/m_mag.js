'use strict';
/* ===== 磁力计：硬铁 / 软铁仿真 + 椭球拟合校准 ===== */
(function(){
const INC=48.6*D2R;
const M={code:'MAG',navName:'磁力计',title:'磁力计',en:'Magnetometer',cat:'姿态类',
  summary:'测三轴磁场矢量，地磁场约 25–65 µT。设备自身的铁磁材料把「以原点为心的球」扭成「偏移的椭球」，校准就是把它拉回来。',
  hintA:'转动传感器，实时画出三轴磁场点云（鼠标拖动可旋转视角）',hintB:'100 Hz · 仿真',
  p:{hard:25,soft:0.3,noise:0.4,B:47.9,method:1,magnet:false,showFit:true,auto:true},
};
M.controls=[
  {type:'slider',key:'hard',label:'硬铁偏移 |V|',min:0,max:60,step:1,fmt:v=>v.toFixed(0)+' µT'},
  {type:'slider',key:'soft',label:'软铁畸变',min:0,max:0.6,step:0.01,fmt:v=>v.toFixed(2)},
  {type:'slider',key:'noise',label:'传感器噪声',ref:'手册分辨率 0.2',refTip:'QMC5883L 场分辨率 2 mG = 0.2 µT（±2 G 量程，QST V1.0）；手册未给 RMS 噪声，默认 0.4 µT 为演示取值',min:0,max:3,step:0.1,fmt:v=>v.toFixed(1)+' µT'},
  {type:'slider',key:'B',label:'本地场强',min:25,max:65,step:0.1,fmt:v=>v.toFixed(1)+' µT'},
  {type:'seg',key:'method',label:'校准方法',options:['仅硬铁','完整椭球']},
  {type:'toggle',key:'magnet',label:'虚拟磁铁干扰'},
  {type:'toggle',key:'showFit',label:'显示拟合椭球'},
  {type:'toggle',key:'auto',label:'自动旋转采样'},
  {type:'btn',label:'开始采集校准',primary:true,fn:()=>{M.pts=[];M.collecting=true;M.cal=null;toast('开始采集：设备自动全姿态转动');}},
  {type:'btn',label:'应用校准',fn:()=>M.fit()},
  {type:'btn',label:'清空点云',fn:()=>{M.pts=[];M.cal=null;}},
];
M.pipeline=[
  {n:'采集原始数据',s:'mx my mz',f:String.raw`$\mathbf m_{\mathrm{raw}}=WR^\mathsf{T}\mathbf m_{\mathrm{earth}}+\mathbf V+\mathbf n$`,note:'仿真器把本地地磁矢量转到机体系，再施加软铁矩阵 W、硬铁偏移 V 与噪声。'},
  {n:'姿态覆盖检查',s:'各方向都要有点',f:String.raw`覆盖度 $=\dfrac{\text{有数据的方向格数}}{26}$`,note:'椭球拟合需要点分布在尽量多的方向上；覆盖度低时拟合会偏。'},
  {n:'椭球拟合',s:'最小二乘',f:String.raw`$ax^2+by^2+cz^2+2fyz+2gxz+2hxy$
$\quad{}+2px+2qy+2rz=1$
$(D^\mathsf{T}D)\mathbf v=D^\mathsf{T}\mathbf 1$，解出 9 个参数`,note:'「仅硬铁」只取每轴 (max + min)/2，适合软铁很小的情况；「完整椭球」同时求软铁矩阵。'},
  {n:'求 V 与 W⁻¹',s:'硬铁 / 软铁参数',f:String.raw`$\mathbf V=-A^{-1}\mathbf b$
$W^{-1}=B\sqrt{A/k},\quad k=1+\mathbf V^\mathsf{T} A\mathbf V$`,note:'矩阵平方根用 Jacobi 特征分解求得；B 是本地场强，使校准后半径等于真实场强。'},
  {n:'校正输出',s:'居中的球',f:String.raw`$\mathbf m_{\mathrm{cal}}=W^{-1}(\mathbf m_{\mathrm{raw}}-\mathbf V)$`,note:'右图青色点应落在以原点为中心、半径 = 本地场强的球面上；残差 RMS 越小越好。'},
];
M.activeStep=()=>M.collecting?(M.coverage()<0.85?1:0):(M.cal?4:0);
M.init=function(){ this.reset(); };
M.reset=function(){ this.autoDone=false; this.tt=0; this.pts=[]; this.cal=null; this.collecting=true; this.az=0.6; this.last=[0,0,0]; this.rings=[new Ring(300),new Ring(300),new Ring(300)]; this.acc=0; this.updateTruth(); };
M.onParam=function(k){ if(['hard','soft','B'].includes(k)) this.updateTruth(); };
M.scene=function(){};
M.updateTruth=function(){ const p=this.p; const s=p.soft; const dir=V3.unit([0.55,-0.35,0.45]); this.V=V3.sc(dir,p.hard);
  this.W=[[1+s,s*0.9,0],[s*0.4,1-s*0.7,s*0.3],[0,s*0.5,1+s*0.1]]; };
M.attAt=function(t){ t*=2.2; return M3.euler(70*D2R*Math.sin(0.31*t),65*D2R*Math.sin(0.23*t),t*0.9); };
M.measure=function(R){ const p=this.p; const mE=[p.B*Math.cos(INC),0,p.B*Math.sin(INC)]; let mb=M3.mul(M3.T(R),mE);
  if(p.magnet){ mb=V3.add(mb,[18+6*Math.sin(this.tt*3),-10,14]); }
  const raw=V3.add(M3.mul(this.W,mb),this.V); return raw.map(v=>v+gauss()*p.noise); };
M.step=function(dt){ this.acc+=dt; while(this.acc>0.01){ this.acc-=0.01; if(this.p.auto) this.tt+=0.01; const R=this.attAt(this.tt); this.R=R; const m=this.measure(R); this.last=m;
    this._k=(this._k||0)+1; if(this._k%3===0){ this.rings.forEach((r,i)=>r.push(m[i])); }
    if(this.collecting && this._k%3===0){ this.pts.push(m); if(this.pts.length>=700){ this.pts.shift(); } if(!this.autoDone && this.pts.length>=360 && this.coverage()>0.8){ this.autoDone=true; this.fit(true); } } } };
M.coverage=function(){ if(this.pts.length<10) return 0; const c=this.center(); const bins=new Set(); this.pts.forEach(q=>{ const d=V3.unit(V3.sub(q,c)); bins.add(d.map(v=>v>0.38?1:v<-0.38?-1:0).join()); }); bins.delete('0,0,0'); return Math.min(1,bins.size/26); };
M.center=function(){ const mn=[1e9,1e9,1e9],mx=[-1e9,-1e9,-1e9]; this.pts.forEach(q=>{for(let i=0;i<3;i++){mn[i]=Math.min(mn[i],q[i]);mx[i]=Math.max(mx[i],q[i]);}}); return [0,1,2].map(i=>(mn[i]+mx[i])/2); };
M.fit=function(silent){ if(this.pts.length<50){toast('点数不足，请先采集');return;} const B=this.p.B;
  if(this.p.method===0){ const V=this.center(); this.cal={V,Winv:M3.I(),A:null}; }
  else{ const N=this.pts.length; const AtA=Array.from({length:9},()=>Array(9).fill(0)), Atb=Array(9).fill(0);
    const mu=this.center(); // 平移改善数值条件
    this.pts.forEach(q=>{ const x=q[0]-mu[0],y=q[1]-mu[1],z=q[2]-mu[2]; const r=[x*x,y*y,z*z,2*y*z,2*x*z,2*x*y,2*x,2*y,2*z].map(v=>v/1000);
      for(let i=0;i<9;i++){ Atb[i]+=r[i]; for(let j=0;j<9;j++) AtA[i][j]+=r[i]*r[j]; } });
    const v=solve(AtA,Atb); if(!v){toast('拟合失败');return;} const [a,b,c,f,g,hh,pp,qq,r_]=v.map(x=>x/1000);
    const A=[[a,hh,g],[hh,b,f],[g,f,c]]; const Ai=inv(A); if(!Ai){toast('拟合失败');return;} const Vl=V3.sc(M3.mul(Ai,[pp,qq,r_]),-1);
    const k=1+V3.dot(Vl,M3.mul(A,Vl)); const An=A.map(r=>r.map(x=>x/k)); const e=jacobiEig(An); if(e.vals.some(x=>x<=0)){toast('拟合结果非椭球，请增加覆盖度');return;}
    const S=e.vecs, D=e.vals.map(Math.sqrt); const sq=[0,1,2].map(i=>[0,1,2].map(j=>S[i][0]*D[0]*S[j][0]+S[i][1]*D[1]*S[j][1]+S[i][2]*D[2]*S[j][2]));
    this.cal={V:V3.add(Vl,mu),Winv:sq.map(r=>r.map(x=>x*B)),A:An}; }
  this.collecting=false; if(!silent) toast('校准已应用：右图为校正后的点'); };
M.apply=function(m){ return this.cal?M3.mul(this.cal.Winv,V3.sub(m,this.cal.V)):m; };
M.resid=function(){ if(!this.cal||!this.pts.length) return null; let s=0; this.pts.forEach(q=>{ const d=V3.norm(this.apply(q))-this.p.B; s+=d*d; }); return Math.sqrt(s/this.pts.length); };

M.htmlB=()=>`<div class="strips">${['mx','my','mz'].map((k,i)=>`<div class="strip"><span class="k" style="color:${[C.red,C.green,C.blue][i]}">${k}</span><div class="cv" data-k="s${i}"></div><span class="v"><span data-r="${k}">—</span> <span style="color:var(--dim);font-size:11px">µT</span></span></div>`).join('')}</div>
<div class="ro" style="grid-template-columns:repeat(3,minmax(0,1fr))">${RO('norm','|m|（校准后）','µT')}${RO('incl','磁倾角','°')}${RO('cov','覆盖度','%')}</div>
<div class="box"><div style="display:flex;justify-content:space-between" class="t"><span>总场强 |m|</span><span>本地参考 <span data-r="ref">—</span> µT</span></div><div class="cv" data-k="gauge" style="height:30px"></div></div>
<div class="box mono" style="font-size:12.5px;color:var(--sub);line-height:1.7"><span class="t" style="font-family:${FONT}">拟合结果（真值对照）</span>
<span>V = <span data-r="V">—</span></span><span>真 V = <span data-r="Vt">—</span></span><span>残差 RMS = <span data-r="res">—</span></span></div>`;
M.readouts=function(){ const s=this.set; if(!s)return; ['mx','my','mz'].forEach((k,i)=>s(k,fmt(this.last[i],1))); const mc=this.apply(this.last);
  s('norm',V3.norm(mc).toFixed(1)); const up=M3.mul(M3.T(this.R),[0,0,1]); s('incl',(Math.asin(clamp(V3.dot(V3.unit(mc),up),-1,1))*R2D).toFixed(1));
  s('cov',(this.coverage()*100).toFixed(0)); s('ref',this.p.B.toFixed(1)); const f=v=>'[ '+v.map(x=>fmt(x,1)).join(', ')+' ] µT';
  s('V',this.cal?f(this.cal.V):'未校准'); s('Vt',f(this.V)); const r=this.resid(); s('res',r==null?'—':r.toFixed(2)+' µT'); };
function cloud(c,pts,cx,cy,sc,az,col,fn){ pts.forEach(q=>{ const m=fn?fn(q):q; const [x,y]=proj(m,cx,cy,sc,az); c.fillStyle=col; c.fillRect(x-1.6,y-1.6,3.2,3.2); }); }
function axes(c,cx,cy,sc,az,L){ [[[L,0,0],C.red,'X'],[[0,L,0],C.green,'Y'],[[0,0,L],C.blue,'Z']].forEach(([v,col,n])=>{ const o=proj([0,0,0],cx,cy,sc,az), e=proj(v,cx,cy,sc,az); L_(c,o,e,col); T(c,e[0]+4,e[1]+4,n,{size:11,color:col,mono:true}); }); }
function L_(c,a,b,col){ L(c,a[0],a[1],b[0],b[1],col,1.2); }
function sphereWire(c,ctr,rad,cx,cy,sc,az,col,M_){ for(let k=0;k<3;k++){ c.beginPath(); for(let i=0;i<=48;i++){ const t=i/48*Math.PI*2; let v=k===0?[Math.cos(t),Math.sin(t),0]:k===1?[Math.cos(t),0,Math.sin(t)]:[0,Math.cos(t),Math.sin(t)];
  v=M_?M3.mul(M_,v):V3.sc(v,rad); v=V3.add(v,ctr); const [x,y]=proj(v,cx,cy,sc,az); i?c.lineTo(x,y):c.moveTo(x,y);} c.strokeStyle=col; c.lineWidth=1; c.setLineDash([4,4]); c.stroke(); c.setLineDash([]); } }
M.onViews=function(v){ const A=v.A; if(!A)return; let drag=null; A.cv.addEventListener('pointerdown',e=>{drag=e.clientX;A.cv.setPointerCapture(e.pointerId);}); A.cv.addEventListener('pointermove',e=>{ if(drag!=null){ this.az+=(e.clientX-drag)*0.01; drag=e.clientX; } }); A.cv.addEventListener('pointerup',()=>drag=null); };
M.draw=function(v){
  if(!this.p.auto && !this._drag) {}
  const A=v.A; if(A){ const c=A.fit(1084,470); const sc=1.9*47.9/this.p.B/0.9; this.az+=0.002;
    card(c,10,8,398,420,'原始数据：硬铁 + 软铁','球心偏移 V，并被拉伸成椭球 W（琥珀色）'); card(c,420,8,398,420,this.cal?'校准后：m = W⁻¹(m_raw − V)':'校准后（尚未校准）','以原点为中心、半径 = 本地场强的球（青色）');
    c.save(); c.beginPath(); c.rect(10,60,398,340); c.clip(); axes(c,209,240,1.4,this.az,40); cloud(c,this.pts,209,240,sc*0.9,this.az,rgba(C.amber,0.8));
    if(this.cal){ const o=proj([0,0,0],209,240,sc*0.9,this.az), q=proj(this.cal.V,209,240,sc*0.9,this.az); L(c,o[0],o[1],q[0],q[1],C.red,2,[4,3]); circ(c,q[0],q[1],5,null,C.red,2); T(c,q[0]+10,q[1]-8,'拟合中心 V',{size:12,color:C.red});
      if(this.p.showFit){ const Wm=inv(this.cal.Winv); if(Wm) sphereWire(c,this.cal.V,0,209,240,sc*0.9,this.az,rgba(C.amber,0.6),Wm.map(r=>r.map(x=>x*this.p.B))); } }
    const lp=proj(this.last,209,240,sc*0.9,this.az); circ(c,lp[0],lp[1],5,C.ink); c.restore();
    c.save(); c.beginPath(); c.rect(420,60,398,340); c.clip(); axes(c,619,240,1.4,this.az,40);
    if(this.cal){ sphereWire(c,[0,0,0],this.p.B,619,240,sc*0.9,this.az,rgba(C.cyan,0.5)); cloud(c,this.pts,619,240,sc*0.9,this.az,rgba(C.cyan,0.85),q=>this.apply(q)); const lq=proj(this.apply(this.last),619,240,sc*0.9,this.az); circ(c,lq[0],lq[1],5,C.ink); }
    else T(c,619,385,'采集中…覆盖度足够后自动拟合，也可点 D 区「应用校准」',{size:12.5,color:C.dim,align:'center'}); c.restore();
    T(c,214,416,`点数 ${this.pts.length} · 覆盖度 ${(this.coverage()*100).toFixed(0)}%${this.collecting?' · 采集中':''}`,{size:12,color:C.dim,align:'center'});
    const r=this.resid(); T(c,619,416,r==null?'':`残差 RMS ${r.toFixed(2)} µT`,{size:12,color:C.dim,align:'center'});
    const px=830; rr(c,px,8,244,420,10,null,C.line); T(c,px+16,34,'传感原理',{size:15,color:C.ink,weight:600});
    rr(c,px+40,70,160,70,4,rgba(C.violet,0.12),C.violet); for(let i=0;i<4;i++) L(c,px+64+i*36,58,px+64+i*36,162,C.cyan,1.2,[3,3]);
    T(c,px+210,64,'B',{size:13,color:C.cyan,mono:true}); const ph=(performance.now()/400)%1; arrow(c,px+50,105,px+190,105,C.amber); circ(c,px+50+140*ph,105-(this.p.B/65)*18*ph,3,C.amber);
    T(c,px+120,98,'I',{size:13,color:C.amber,align:'center',mono:true});
    T(c,px+16,186,'霍尔效应',{size:13,color:C.ink,weight:600}); mathFraction(c,px+16,210,'V_H =','IB','nqt',13);
    T(c,px+16,238,'AMR 各向异性磁阻',{size:13,color:C.ink,weight:600}); T(c,px+16,258,'电阻随磁场与电流夹角变化',{size:12});
    T(c,px+16,290,'TMR 隧道磁阻',{size:13,color:C.ink,weight:600}); T(c,px+16,310,'灵敏度高、功耗低',{size:12});
    L(c,px+16,332,px+228,332,C.line); T(c,px+16,356,'误差来源',{size:13,color:C.ink,weight:600}); T(c,px+16,376,'硬铁：永磁体 → 恒定偏移',{size:12}); T(c,px+16,396,'软铁：铁磁材料 → 椭球畸变',{size:12});
    T(c,10,456,this.p.magnet?'注意：虚拟磁铁已放入：原始点整体偏移，校准结果失效——这就是需要现场重新校准的原因。':'提示：拖动画面可旋转视角；打开「虚拟磁铁干扰」看点云如何整体平移。',{size:12.5,color:this.p.magnet?C.amber:C.dim});
  }
  for(let i=0;i<3;i++) v['s'+i]&&drawStrip(v['s'+i],{c:this.rings[i].c,n:this.rings[i].n,get:k=>this.rings[i].get(k)},[C.red,C.green,C.blue][i],80);
  if(v.gauge){ const g=v.gauge, c=g.begin(); const w=g.w, n=V3.norm(this.apply(this.last)); rr(c,0,6,w,14,7,'#1A2640'); const x0=w*(this.p.B*0.85/100), x1=w*(this.p.B*1.15/100); rr(c,x0,6,x1-x0,14,7,rgba(C.green,0.3)); const x=w*clamp(n/100,0,1); rr(c,x-1.5,1,3,24,2,Math.abs(n-this.p.B)/this.p.B<0.15?C.ink:C.amber); }
};
M.mini=function(c,w,h){ const s=Math.min(w/360,h/170); c.save(); c.translate((w-360*s)/2,(h-170*s)/2); c.scale(s,s); const sc=30/this.p.B;
  cloud(c,this.pts.slice(-250),100,92,sc,this.az,rgba(C.amber,0.75)); if(this.cal) cloud(c,this.pts.slice(-250),262,92,sc,this.az,rgba(C.cyan,0.8),q=>this.apply(q)); else T(c,262,96,'待校准',{size:12,color:C.dim,align:'center'});
  arrow(c,168,92,198,92,C.dim,1.5); T(c,100,162,'原始（椭球）',{size:11,color:C.dim,align:'center'}); T(c,262,162,'校准后（球）',{size:11,color:C.dim,align:'center'}); c.restore(); };
M.kpis=function(){ return [['|m|',V3.norm(this.apply(this.last)).toFixed(1)+' µT'],['覆盖度',(this.coverage()*100).toFixed(0)+'%'],['校准',this.cal?'已应用':'未校准']]; };
window.MOD_MAG=M;
})();
