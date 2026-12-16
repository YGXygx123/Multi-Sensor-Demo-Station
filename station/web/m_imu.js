'use strict';
/* ===== IMU 模块：陀螺 + 加速度计仿真，三种姿态算法并行 ===== */
(function(){
const G=9.81, RATE=200;
const M={code:'IMU',navName:'IMU',title:'IMU 惯性测量单元',en:'Inertial Measurement Unit',cat:'姿态类',
  summary:'陀螺仪测角速度、加速度计测比力。陀螺积分短期准、长期漂；加速度计长期准、短期噪——姿态算法就是让二者取长补短。',
  hintA:'三种姿态算法同时跑同一组数据，看谁漂（虚线 = 真值）',hintB:'200 Hz · 仿真',
  p:{bias:0.5,noise:0.0028,alpha:0.98,beta:0.1,scen:1,truth:true,temp:false,biasComp:false},
};
/* 默认值对齐 ICM-42688-P（TDK DS-000347 Rev 1.6）：初始零偏 ±0.5 °/s，陀螺噪声密度 0.0028 °/s/√Hz，
   加速度噪声 0.65–0.70 mg-rms（100 Hz 带宽）≈ 0.007 m/s² */
const ACC_SIG=0.007;
M.controls=[
  {type:'slider',key:'bias',label:'陀螺零偏 bg',ref:'手册 ±0.5',refTip:'ICM-42688-P 初始零偏 ±0.5 °/s（DS-000347）；温漂 ±0.005 °/s/°C',min:0,max:3,step:0.05,fmt:v=>v.toFixed(2)+' °/s'},
  {type:'slider',key:'noise',label:'陀螺噪声密度',ref:'手册 0.0028',refTip:'ICM-42688-P 陀螺噪声密度 0.0028 °/s/√Hz（DS-000347）；向右拖可模拟更差的器件',min:0,max:0.08,step:0.0002,fmt:v=>v.toFixed(4)+' °/s/√Hz'},
  {type:'slider',key:'alpha',label:'互补系数 α',min:0.8,max:0.999,step:0.001,fmt:v=>v.toFixed(3)},
  {type:'slider',key:'beta',label:'Madgwick β',min:0,max:0.5,step:0.01,fmt:v=>v.toFixed(2)},
  {type:'seg',key:'scen',label:'运动场景',options:['静止','晃动','绕Z转','振动']},
  {type:'toggle',key:'truth',label:'显示真值虚线'},
  {type:'toggle',key:'temp',label:'温漂（零偏随时间变化）'},
  {type:'btn',label:'重置姿态',primary:true,fn:()=>{M.resetEst();toast('三个估计器已对齐到真值');}},
  {type:'btn',label:'校准零偏（静止 5 s）',fn:()=>{M.p.biasComp=true;M.bhat=(M.curBias||[0,0,0]).map(b=>b+gauss()*0.01*D2R);toast('已估计零偏并补偿：纯积分漂移会显著变小');}},
  {type:'btn',label:'导出 CSV',fn:()=>M.exportCsv()},
];
M.pipeline=[
  {n:'原始数据',s:'6 路采样 + 时间戳',f:String.raw`$\tilde{\boldsymbol{\omega}}=\boldsymbol{\omega}+\mathbf b_g+\mathbf n_g$
$\tilde{\mathbf a}=R^\mathsf{T}(\mathbf a-\mathbf g)+\mathbf b_a+\mathbf n_a$`,note:'仿真器先由真值姿态求出真实角速度与比力，再叠加零偏与白噪声，得到 B 区看到的 6 路原始数据。'},
  {n:'零偏补偿',s:'ω − b̂g',f:String.raw`$\boldsymbol{\omega}_c=\tilde{\boldsymbol{\omega}}-\hat{\mathbf b}_g$`,note:'点「校准零偏」后，用静止数据的均值估计陀螺仪零偏并扣除。未补偿时，零偏会在积分后变成线性漂移。'},
  {n:'陀螺积分',s:'四元数更新',f:String.raw`$\dot q=\frac{1}{2}\,q\otimes[0,\boldsymbol{\omega}]$
$q_{k+1}=\operatorname{normalize}(q_k+\dot q\,\Delta t)$`,note:'A 区琥珀色立方体只做到这一步：短期很准，但零偏和噪声被持续积分，姿态越来越偏。'},
  {n:'加速度计倾角',s:'roll / pitch',f:String.raw`$\mathrm{roll}=\operatorname{atan2}(a_y,a_z)$
$\mathrm{pitch}=\operatorname{atan2}(-a_x,\sqrt{a_y^2+a_z^2})$`,note:'加速度计只能给出相对重力的倾角，求不出航向；运动加速度（「振动」场景）会让它变噪。'},
  {n:'融合校正',s:'互补 / Madgwick',f:String.raw`互补滤波　$\theta_k=\alpha(\theta_{k-1}+\omega\,\Delta t)+(1-\alpha)\theta_{\mathrm{acc}}$
Madgwick　$\dot q=\dot q_{\omega}-\beta\,\dfrac{\nabla f}{\lVert\nabla f\rVert}$`,note:'蓝色 = 互补滤波，青色 = Madgwick。α 越接近 1 越信陀螺；β 越大越信加速度计。A 区徽标分别给出倾角误差与航向误差：倾角能被加速度计拉回，航向（yaw）无法被校正，仍会随零偏漂移——这正是电子罗盘 / 9 轴 AHRS 要引入磁力计的原因。'},
  {n:'姿态输出',s:'四元数 → 欧拉角',f:String.raw`$\mathrm{roll}=\operatorname{atan2}(2(wx+yz),1-2(x^2+y^2))$
$\mathrm{pitch}=\arcsin(2(wy-zx))$
$\mathrm{yaw}=\operatorname{atan2}(2(wz+xy),1-2(y^2+z^2))$`,note:'B 区读数为 Madgwick 输出；误差 = 估计姿态与真值四元数之间的夹角。'},
];
M.activeStep=4;
M.init=function(){ this.reset(); };
M.reset=function(){ this.tt=0; this.acc=0; this.qT=this.truthAt(0).q; this.bTrue=[0.6,-0.4,0.7].map(v=>v); this.bhat=[0,0,0]; this.p.biasComp=false;
  this.rings={}; ['gx','gy','gz','ax','ay','az'].forEach(k=>this.rings[k]=new Ring(400)); this.errR=[new Ring(300),new Ring(300),new Ring(300)]; this.resetEst(); this.lastW=[0,0,0]; this.lastF=[0,0,G]; this.log=[]; };
M.resetEst=function(){ this.q1=this.qT.slice(); this.q2=this.qT.slice(); this.q3=this.qT.slice(); };
M.scene=function(v){ this.p.scen=[0,1,3][v]; this.skip=true; };
M.onParam=function(k){ if(k==='scen') this.skip=true; };
M.truthAt=function(t){ const s=this.p.scen; let r=0,p=0,y=0, a=[0,0,0];
  if(s===1){ r=20*Math.sin(1.3*t); p=15*Math.sin(0.9*t+1); y=30*Math.sin(0.4*t); a=[0.3*Math.sin(2.1*t),0.25*Math.sin(1.7*t),0.2*Math.sin(2.9*t)]; }
  else if(s===2){ r=8*Math.sin(0.7*t); p=5*Math.sin(0.5*t); y=45*t; }
  else if(s===3){ r=6*Math.sin(0.8*t); p=4*Math.sin(0.6*t+0.5); y=10*Math.sin(0.3*t); a=[3*Math.sin(37*t),3*Math.sin(41*t+1),2.5*Math.sin(29*t)]; }
  return {q:Q.fromEuler(r*D2R,p*D2R,y*D2R), a}; };
M.step=function(dt){
  this.acc+=dt; const h_=1/RATE; let n=0;
  while(this.acc>=h_ && n<40){ this.acc-=h_; n++; this.tt+=h_; this.sub(h_); }
};
M.sub=function(dt){
  const p=this.p; const tr=this.truthAt(this.tt); const qPrev=this.skip?tr.q:this.qT; this.qT=tr.q; this.skip=false;
  const dq=Q.mul(Q.conj(qPrev),this.qT); const sgn=dq[0]<0?-1:1; const w=[2*dq[1]*sgn/dt,2*dq[2]*sgn/dt,2*dq[3]*sgn/dt];
  const Rm=Q.toM(this.qT); const f=M3.mul(M3.T(Rm),[tr.a[0],tr.a[1],tr.a[2]+G]);
  const bscale=p.bias/0.75*D2R; const drift=p.temp?(1+0.25*Math.sin(this.tt/8)) :1;
  const sig=p.noise*D2R*Math.sqrt(RATE);
  const wm=[0,1,2].map(i=>w[i]+this.bTrue[i]*bscale*drift+gauss()*sig);
  const fm=[0,1,2].map(i=>f[i]+gauss()*ACC_SIG);
  this.lastW=wm; this.lastF=fm;
  this.curBias=[0,1,2].map(i=>this.bTrue[i]*bscale*drift);
  const wu=p.biasComp?[0,1,2].map(i=>wm[i]-this.bhat[i]):wm;
  /* 1 纯积分 */
  this.q1=integ(this.q1,wu,dt);
  /* 2 互补滤波 */
  let q2=integ(this.q2,wu,dt); let [r2,p2,y2]=Q.toEuler(q2); const ra=Math.atan2(fm[1],fm[2]), pa=Math.atan2(-fm[0],Math.hypot(fm[1],fm[2]));
  r2=p.alpha*r2+(1-p.alpha)*ra; p2=p.alpha*p2+(1-p.alpha)*pa; this.q2=Q.fromEuler(r2,p2,y2);
  /* 3 Madgwick */
  this.q3=madgwick(this.q3,wu,fm,p.beta,dt);
  this._k=(this._k||0)+1;
  if(this._k%2===0){ this.rings.gx.push(wm[0]);this.rings.gy.push(wm[1]);this.rings.gz.push(wm[2]);this.rings.ax.push(fm[0]);this.rings.ay.push(fm[1]);this.rings.az.push(fm[2]); }
  if(this._k%20===0){ this.errR[0].push(tiltErr(this.q1,this.qT)); this.errR[1].push(tiltErr(this.q2,this.qT)); this.errR[2].push(tiltErr(this.q3,this.qT));
    if(this.log.length<20000) this.log.push([this.tt.toFixed(3),...wm.map(v=>v.toFixed(5)),...fm.map(v=>v.toFixed(4))].join(',')); }
};
function tiltErr(q,qt){ const a=M3.mul(M3.T(Q.toM(q)),[0,0,1]), b=M3.mul(M3.T(Q.toM(qt)),[0,0,1]); return Math.acos(clamp(V3.dot(a,b),-1,1))*R2D; }
function yawErr(q,qt){ return Math.abs(wrap180((Q.toEuler(q)[2]-Q.toEuler(qt)[2])*R2D)); }
function integ(q,w,dt){ const dq=Q.mul(q,[0,w[0],w[1],w[2]]); return Q.norm([q[0]+0.5*dq[0]*dt,q[1]+0.5*dq[1]*dt,q[2]+0.5*dq[2]*dt,q[3]+0.5*dq[3]*dt]); }
function madgwick(q,g,a,beta,dt){ let [q0,q1,q2,q3]=q; let [gx,gy,gz]=g; let [ax,ay,az]=a;
  let qd0=0.5*(-q1*gx-q2*gy-q3*gz), qd1=0.5*(q0*gx+q2*gz-q3*gy), qd2=0.5*(q0*gy-q1*gz+q3*gx), qd3=0.5*(q0*gz+q1*gy-q2*gx);
  const n=Math.hypot(ax,ay,az); if(n>0){ ax/=n;ay/=n;az/=n;
    const f1=2*(q1*q3-q0*q2)-ax, f2=2*(q0*q1+q2*q3)-ay, f3=2*(0.5-q1*q1-q2*q2)-az;
    let s0=-2*q2*f1+2*q1*f2, s1=2*q3*f1+2*q0*f2-4*q1*f3, s2=-2*q0*f1+2*q3*f2-4*q2*f3, s3=2*q1*f1+2*q2*f2;
    const sn=Math.hypot(s0,s1,s2,s3)||1; qd0-=beta*s0/sn; qd1-=beta*s1/sn; qd2-=beta*s2/sn; qd3-=beta*s3/sn; }
  return Q.norm([q0+qd0*dt,q1+qd1*dt,q2+qd2*dt,q3+qd3*dt]); }
M.exportCsv=function(){ download('imu_sim.csv','t,gx,gy,gz,ax,ay,az\n'+this.log.join('\n')); };

M.htmlB=()=>`<div style="display:flex;justify-content:space-between" class="note"><span>上 3 路：陀螺仪 rad/s　下 3 路：加速度计 m/s²</span><span>窗口 2 s</span></div>
<div class="strips">${['gx','gy','gz','ax','ay','az'].map((k,i)=>`<div class="strip"><span class="k" style="color:${[C.red,C.green,C.blue][i%3]}">${k}</span><div class="cv" data-k="s_${k}"></div><span class="v"><span data-r="${k}">—</span></span></div>`).join('')}</div>
<div class="ro" style="grid-template-columns:repeat(3,minmax(0,1fr))">${RO('roll','roll','°')}${RO('pitch','pitch','°')}${RO('yaw','yaw','°')}</div>
<div class="box grow"><span class="t">三种算法的倾角误差（°，最近 15 s）　<span style="color:${C.amber}">■ 纯积分</span>　<span style="color:${C.blue}">■ 互补</span>　<span style="color:${C.cyan}">■ Madgwick</span></span><div class="cv grow" data-k="err"></div></div>`;
M.readouts=function(){ const s=this.set; if(!s)return; const e=Q.toEuler(this.q3).map(v=>v*R2D);
  ['gx','gy','gz'].forEach((k,i)=>s(k,fmt(this.lastW[i],3))); ['ax','ay','az'].forEach((k,i)=>s(k,fmt(this.lastF[i],2)));
  s('roll',fmt(e[0])); s('pitch',fmt(e[1])); s('yaw',fmt(e[2])); };
M.draw=function(v){
  const A=v.A; if(A){ const c=A.fit(1084,500); const truthR=Q.toM(this.qT);
    const cols=[[180,'纯陀螺积分',this.q1,C.amber],[540,'互补滤波 α='+this.p.alpha.toFixed(2),this.q2,C.blue],[900,'Madgwick β='+this.p.beta.toFixed(2),this.q3,C.cyan]];
    cols.forEach(([cx,nm,q,col],i)=>{ rr(c,cx-166,8,332,300,10,C.bg2,C.line); T(c,cx,36,nm,{size:15,color:C.ink,align:'center',weight:600});
      if(this.p.truth) drawCube(c,cx,160,62,truthR,C.sub,{dashed:true,axes:false,lw:1.2});
      drawCube(c,cx,160,62,Q.toM(q),col); const e=Q.toEuler(q).map(x=>x*R2D); const err=tiltErr(q,this.qT), ye=yawErr(q,this.qT);
      T(c,cx,268,`R ${fmt(e[0])}°   P ${fmt(e[1])}°   Y ${fmt(e[2])}°`,{size:13,align:'center',mono:true});
      rr(c,cx-120,280,240,22,11,rgba(col,0.14)); T(c,cx,295,'倾角误差 '+err.toFixed(1)+'°　航向误差 '+ye.toFixed(1)+'°',{size:12,color:col,align:'center',weight:600}); });
    T(c,14,332,'虚线 = 真值姿态　实线 = 算法估计　坐标轴 X 红 / Y 绿 / Z 蓝',{size:12,color:C.dim});
    /* MEMS 陀螺 */
    const gx=14, gy=348, tt=performance.now()/1000; rr(c,gx,gy,520,150,10,null,C.line); T(c,gx+16,gy+26,'MEMS 陀螺仪：科氏力',{size:14,color:C.ink,weight:600});
    const drive=Math.sin(tt*6)*14, cor=clamp(this.lastW[2]*12,-18,18)*Math.cos(tt*6);
    const mx=gx+120+drive, my=gy+66-cor;
    spring(c,gx+50,gy+92,mx,gy+92); spring(c,mx+70,gy+92,gx+262,gy+92);
    rr(c,mx,my,70,52,4,rgba(C.cyan,0.15),C.cyan); T(c,mx+35,my+31,'m',{size:14,color:C.ink,align:'center',mono:true});
    arrow(c,gx+120,gy+140,gx+180,gy+140,C.amber); T(c,gx+190,gy+144,'驱动振动 v',{size:12,color:C.amber});
    if(Math.abs(cor)>1) arrow(c,mx+35,my-2,mx+35,my-2-Math.abs(cor)*1.2*Math.sign(cor),C.pink);
    mathLabel(c,gx+300,gy+66,'F = −2m (ω × v)',16); mathLabel(c,gx+300,gy+92,'绕 Z 角速度 ω_z = '+fmt(this.lastW[2],2)+' rad/s',13,C.sub); T(c,gx+300,gy+114,'粉色箭头 = 科氏力引起的垂直位移',{size:12.5});
    /* MEMS 加速度计 */
    const ax=550; rr(c,ax,gy,520,150,10,null,C.line); T(c,ax+16,gy+26,'MEMS 加速度计：弹簧–质量块',{size:14,color:C.ink,weight:600});
    rr(c,ax+40,gy+40,200,100,6,null,C.line2); const disp=clamp((this.lastF[2]-G)*2.2,-16,16);
    spring(c,ax+140,gy+40,ax+140,gy+72+disp,true); rr(c,ax+112,gy+72+disp,56,34,4,rgba(C.green,0.15),C.green);
    arrow(c,ax+214,gy+64,ax+214,gy+112,C.red); T(c,ax+222,gy+96,'g',{size:13,color:C.red,mono:true});
    mathLabel(c,ax+270,gy+66,'a_z = '+fmt(this.lastF[2],2)+' m/s²',16); T(c,ax+270,gy+92,'测的是「比力」= 加速度 − 重力',{size:12.5}); T(c,ax+270,gy+114,'静止水平 ≈ +1 g；自由落体时为 0',{size:12.5});
  }
  ['gx','gy','gz'].forEach(k=>v['s_'+k]&&drawStrip(v['s_'+k],this.rings[k],{gx:C.red,gy:C.green,gz:C.blue}[k],1));
  ['ax','ay','az'].forEach(k=>{ if(!v['s_'+k])return; const r=this.rings[k]; const off=k==='az'?G:0; const tmp={c:r.c,n:r.n,get:i=>r.get(i)-off}; drawStrip(v['s_'+k],tmp,{ax:C.red,ay:C.green,az:C.blue}[k],3); });
  if(v.err) drawSeries(v.err,[{ring:this.errR[0],color:C.amber},{ring:this.errR[1],color:C.blue},{ring:this.errR[2],color:C.cyan}],{min:0,max:20,labels:['20°','0°']});
};
function spring(c,x1,y1,x2,y2,vertical){ c.beginPath(); c.moveTo(x1,y1); const n=6; for(let i=1;i<n;i++){ const t=i/n; const x=lerp(x1,x2,t), y=lerp(y1,y2,t); const o=(i%2?8:-8); vertical?c.lineTo(x+o,y):c.lineTo(x,y+o);} c.lineTo(x2,y2); c.strokeStyle=C.sub; c.lineWidth=1.5; c.stroke(); }
M.mini=function(c,w,h){ const s=Math.min(w/360,h/170); c.save(); c.translate((w-360*s)/2,(h-170*s)/2); c.scale(s,s);
  drawCube(c,100,88,34,Q.toM(this.qT),C.sub,{dashed:true,axes:false,lw:1}); drawCube(c,100,88,34,Q.toM(this.q3),C.cyan);
  ['gx','gy','gz'].forEach((k,i)=>{ const r=this.rings[k]; c.beginPath(); for(let j=0;j<r.c;j++){ const x=196+150*j/r.n, y=40+i*42-clamp(r.get(j)/0.8,-1,1)*16; j?c.lineTo(x,y):c.moveTo(x,y);} c.strokeStyle=[C.red,C.green,C.blue][i]; c.lineWidth=1.3; c.stroke(); });
  c.restore(); };
M.kpis=function(){ const e=Q.toEuler(this.q3).map(v=>v*R2D); return [['roll',fmt(e[0])+'°'],['pitch',fmt(e[1])+'°'],['yaw',fmt(e[2])+'°']]; };
window.MOD_IMU=M;
})();
