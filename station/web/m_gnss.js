'use strict';
/* ===== GNSS / RTK：星座几何、DOP、单点误差、RTK 收敛状态机 ===== */
(function(){
const SATS=[['G05',40,62,'GPS'],['G13',120,35,'GPS'],['G18',250,50,'GPS'],['G24',310,20,'GPS'],['G29',190,15,'GPS'],['G02',75,10,'GPS'],
  ['C08',70,28,'BDS'],['C14',160,70,'BDS'],['C21',220,40,'BDS'],['C27',335,55,'BDS'],['C33',10,18,'BDS'],['C40',285,12,'BDS'],
  ['E04',95,52,'GAL'],['E19',280,30,'GAL'],['E26',140,12,'GAL'],['R07',200,65,'GLO'],['R16',30,38,'GLO']];
const SYS={GPS:[C.cyan,'GPS'],BDS:[C.amber,'北斗'],GAL:[C.violet,'Galileo'],GLO:[C.pink,'GLONASS']};
const LAT0=30.5, LON0=114.3, ALT0=45.0;
const M={code:'GNSS',navName:'GPS / RTK',title:'GPS / GNSS 与 RTK',en:'GNSS · Real-Time Kinematic',cat:'定位类',
  summary:'测量卫星信号传播时间得到伪距，≥4 颗星解出位置与钟差（米级）；RTK 借助基站做载波相位差分，固定整周模糊度后达到厘米级。',
  hintA:'遮挡卫星、关闭差分，看散点如何变化',hintB:'5 Hz · NMEA GGA / GSV / GSA',
  p:{block:0,mp:0.3,iono:2,base:2.3,env:0,rtk:true,multi:true,track:false},
};
M.controls=[
  {type:'slider',key:'block',label:'额外遮挡卫星数',min:0,max:14,step:1,fmt:v=>v+' 颗'},
  {type:'slider',key:'mp',label:'多路径强度',min:0,max:1,step:0.05,fmt:v=>v.toFixed(2)},
  {type:'slider',key:'iono',label:'电离层误差',ref:'手册 <2 m',refTip:'ATGM336H-5N 单点定位 2.5 m CEP50 / <2 m 1σ（用户手册 V1.2）。默认参数合成的测距误差 UERE ≈ 2 m，水平误差 ≈ HDOP × UERE',min:0,max:10,step:0.5,fmt:v=>v.toFixed(1)+' m'},
  {type:'slider',key:'base',label:'基线长度',min:0.1,max:30,step:0.1,fmt:v=>v.toFixed(1)+' km'},
  {type:'seg',key:'env',label:'环境',options:['开阔','城市','隧道']},
  {type:'toggle',key:'rtk',label:'基站差分（RTCM）'},
  {type:'toggle',key:'multi',label:'多星座（北斗 / Galileo 等）'},
  {type:'toggle',key:'track',label:'显示解算轨迹连线'},
  {type:'btn',label:'重新收敛',primary:true,fn:()=>{M.state=M.vis.length>=4?1:0;M.conv=0;M.rtkPts=[];toast('RTK 重新开始收敛');}},
  {type:'btn',label:'清空散点',fn:()=>{M.spPts=[];M.rtkPts=[];}},
  {type:'btn',label:'导出 NMEA',fn:()=>download('gnss_sim.nmea',M.log.join('\r\n'))},
];
M.pipeline=[
  {n:'接收观测',s:'伪距 ρ · 载波 Φ',f:String.raw`$\rho_i=c(t_r-t_s)=\lVert\mathbf x-\mathbf x_i\rVert+c\,\delta t_r+\varepsilon$`,note:'每颗星广播发射时刻与星历；接收机测出传播时间乘光速得到「伪距」——含接收机钟差，所以叫伪距。'},
  {n:'单点定位',s:'最小二乘',f:String.raw`未知数 $(x,y,z,\delta t)$，至少需要 4 颗卫星
$\Delta\mathbf x=(G^\mathsf{T}G)^{-1}G^\mathsf{T}\Delta\boldsymbol{\rho}$，迭代至收敛
$\mathrm{HDOP}=\sqrt{Q_{EE}+Q_{NN}},\quad Q=(G^\mathsf{T}G)^{-1}$`,note:'定位误差 ≈ DOP × 测距误差。遮挡卫星会让几何变差、DOP 变大，琥珀色散点随之散开。'},
  {n:'接收基站',s:'RTCM 差分',f:String.raw`基站坐标已知 → 播发其观测量与改正数`,note:'流动站与基站相距越近（基线越短），两者看到的大气误差越相似，差分效果越好。'},
  {n:'双差',s:'消钟差 / 大气',f:String.raw`$\nabla\Delta\varphi=(\varphi_r^i-\varphi_b^i)-(\varphi_r^j-\varphi_b^j)$
站间差消卫星钟差，星间差消接收机钟差`,note:'双差后剩下的主要未知数是整周模糊度 N 与基线向量。'},
  {n:'模糊度解算',s:'LAMBDA',f:String.raw`$\Phi=\rho+c(\delta t_r-\delta t^s)+\lambda N-I+T+\varepsilon$
先求浮点 $\hat N$（Float），再搜索整数 $N$（Fix）`,note:'Float 阶段精度分米级，正在收敛；多路径强、基线长会让收敛更慢、更容易掉固定。'},
  {n:'Fix 固定解',s:'厘米级',f:String.raw`GGA 质量字段 $=4$（RTK 固定）
GPS L1 波长 $\lambda\approx19\,\mathrm{cm}$，固定后误差约 1–2 cm`,note:'A 区青色点收拢到厘米级（见放大框）。'},
];
M.activeStep=()=>({0:0,1:1,5:4,4:5})[M.state]??1;
M.init=function(){ this.reset(); };
M.reset=function(){ this.tt=0; this.acc=0; this.state=1; this.conv=0; this.e=[0,0,0]; this.spPts=[]; this.rtkPts=[]; this.cur=[0,0,0]; this.log=[]; this.vis=[]; this.dop={h:1,v:1,p:1}; this.age=1; this.updateSky(); };
M.scene=function(v){ this.p.env=v===2?1:0; };
M.updateSky=function(){ const t=this.tt; const p=this.p;
  this.sats=SATS.map(([prn,az,el,sys],i)=>({prn,sys,az:wrap360(az+t*0.25*(i%2?1:-1)),el:clamp(el+6*Math.sin(t/90+i),3,88)}));
  let cand=this.sats.filter(s=>p.multi||s.sys==='GPS');
  if(p.env===1) cand=cand.filter(s=>s.el>40); if(p.env===2) cand=[];
  cand.sort((a,b)=>a.el-b.el); const vis=cand.slice(Math.min(p.block,cand.length)); const vs=new Set(vis.map(s=>s.prn));
  this.sats.forEach(s=>{ s.vis=vs.has(s.prn); s.snr=s.vis?clamp(30+s.el*0.22-p.mp*6+Math.sin(t*0.7+s.az)*1.5,20,52):0; });
  this.vis=vis; this.dop=dop(vis); };
function dop(vis){ if(vis.length<4) return {h:99,v:99,p:99};
  const G=vis.map(s=>{ const e=s.el*D2R,a=s.az*D2R; return [-Math.cos(e)*Math.sin(a),-Math.cos(e)*Math.cos(a),-Math.sin(e),1]; });
  const N=[0,1,2,3].map(i=>[0,1,2,3].map(j=>G.reduce((acc,r)=>acc+r[i]*r[j],0))); const Qm=inv(N); if(!Qm) return {h:99,v:99,p:99};
  return {h:Math.sqrt(Qm[0][0]+Qm[1][1]),v:Math.sqrt(Qm[2][2]),p:Math.sqrt(Qm[0][0]+Qm[1][1]+Qm[2][2])}; }
M.step=function(dt){ this.acc+=dt; while(this.acc>=0.2){ this.acc-=0.2; this.tt+=0.2; this.tick(); } };
M.tick=function(){ const p=this.p; this.updateSky(); const nv=this.vis.length;
  const uere=Math.sqrt(1.6*1.6+(p.iono*0.45)**2+(p.mp*3)**2); const sig=clamp(this.dop.h,0.5,20)*uere;
  const a=0.85, b=Math.sqrt(1-a*a); this.e=[this.e[0]*a+b*sig*gauss(),this.e[1]*a+b*sig*gauss(),this.e[2]*a+b*sig*1.6*gauss()];
  if(nv<4){ this.state=0; this.conv=0; }
  else if(!p.rtk||nv<5){ this.state=1; this.conv=0; }
  else{ if(this.state<=1){ this.state=5; this.conv=0; }
    const need=4+6*p.mp+p.base*0.3; this.conv+=0.2;
    if(this.state===5 && this.conv>need && Math.random()<0.25) this.state=4;
    if(this.state===4 && Math.random()<p.mp*p.mp*0.02+(nv<7?0.01:0)){ this.state=5; this.conv=need*0.5; } }
  this.age=p.rtk?(0.8+Math.random()*0.4):0;
  const spS=[this.e[0],this.e[1],this.e[2]]; if(nv>=4){ this.spPts.push(spS); if(this.spPts.length>300) this.spPts.shift(); }
  let best=spS;
  if(this.state===5||this.state===4){ const need=4+6*p.mp+p.base*0.3; const s=this.state===4?(0.008+p.base*0.0007+p.mp*0.01):lerp(0.35,0.06,clamp(this.conv/need,0,1));
    best=[gauss()*s,gauss()*s,gauss()*s*1.8]; this.rtkPts.push(best.concat(this.state)); if(this.rtkPts.length>300) this.rtkPts.shift(); }
  this.cur=best; this.nmea=gga(this.tt,best,this.state,nv,this.dop.h,this.age); if(this.log.length<20000) this.log.push(this.nmea); };
function gga(t,enu,q,nv,hd,age){ const lat=LAT0+enu[1]/6378137*R2D, lon=LON0+enu[0]/(6378137*Math.cos(LAT0*D2R))*R2D;
  const hh=3+Math.floor(t/3600), mm=Math.floor(t/60)%60, ss=(t%60); const hms=String(hh).padStart(2,'0')+String(mm).padStart(2,'0')+ss.toFixed(2).padStart(5,'0');
  const dm=(v,w)=>{ const d=Math.floor(v); return String(d).padStart(w,'0')+((v-d)*60).toFixed(5).padStart(8,'0'); };
  const body=`GNGGA,${hms},${dm(lat,2)},N,${dm(lon,3)},E,${q},${String(nv).padStart(2,'0')},${hd>50?'99.9':hd.toFixed(1)},${(ALT0+enu[2]).toFixed(3)},M,-12.0,M,${q>=4?age.toFixed(1):''},${q>=4?'0001':''}`;
  let cs=0; for(const ch of body) cs^=ch.charCodeAt(0); return '$'+body+'*'+cs.toString(16).toUpperCase().padStart(2,'0'); }
const STN={0:'无定位',1:'单点',5:'RTK 浮点',4:'RTK 固定'};
M.htmlB=()=>`<div style="display:flex;flex-direction:column;gap:6px"><span class="note">定位状态（GGA 质量字段 0 / 1 / 5 / 4）</span><div class="states"><div data-s="0">无定位</div><div data-s="1">单点</div><div data-s="5">浮点 Float</div><div data-s="4">固定 Fix</div></div></div>
<div class="ro" style="grid-template-columns:repeat(3,minmax(0,1fr))">${RO('nv','可用卫星','')}${RO('hdop','HDOP','')}${RO('age','差分龄期','s')}${RO('e','E','m','sm')}${RO('n','N','m','sm')}${RO('u','U','m','sm')}</div>
<div class="box grow"><span class="t">各卫星信噪比 C/N0（dB-Hz），灰色 = 被遮挡</span><div class="cv grow" data-k="snr"></div></div>
<div class="nmea" data-r="nmea">—</div>`;
M.mounted=function(root){ this.stEls=[...root.querySelectorAll('.states div')]; };
M.readouts=function(){ const s=this.set; if(!s)return; s('nv',this.vis.length+' / '+this.sats.length); s('hdop',this.dop.h>50?'—':this.dop.h.toFixed(2)); s('age',this.state>=4?this.age.toFixed(1):'—');
  s('e',fmt(this.cur[0],3)); s('n',fmt(this.cur[1],3)); s('u',fmt(this.cur[2],3)); s('nmea',this.nmea||'—'); (this.stEls||[]).forEach(d=>d.classList.toggle('on',+d.dataset.s===this.state)); };
function sky(c,cx,cy,R,sats,labels){ [0,30,60].forEach(el=>{ const r=R*(90-el)/90; circ(c,cx,cy,r,null,C.line2); if(labels&&el) T(c,cx+4,cy-r+14,el+'°',{size:11,color:C.dim,mono:true}); });
  L(c,cx-R,cy,cx+R,cy,C.line2); L(c,cx,cy-R,cx,cy+R,C.line2);
  if(labels){ T(c,cx,cy-R-8,'N',{size:13,color:C.ink,align:'center',weight:700}); T(c,cx+R+12,cy+5,'E',{size:13,color:C.ink,align:'center',weight:700}); T(c,cx,cy+R+20,'S',{size:13,color:C.ink,align:'center',weight:700}); T(c,cx-R-12,cy+5,'W',{size:13,color:C.ink,align:'center',weight:700}); }
  sats.forEach(s=>{ const r=R*(90-s.el)/90, a=s.az*D2R, x=cx+r*Math.sin(a), y=cy-r*Math.cos(a), col=SYS[s.sys][0];
    if(s.vis) circ(c,x,y,labels?9:4,rgba(col,0.22),col,1.5); else circ(c,x,y,labels?9:4,null,C.dim,1,[2,2]);
    if(labels) T(c,x,y+22,s.prn,{size:10.5,color:s.vis?C.sub:C.dim,align:'center',mono:true}); }); }
M.draw=function(v){
  const A=v.A; if(A){ const c=A.fit(1084,506);
    card(c,8,8,460,490,'星空图','方位角 × 仰角，虚线圈 = 被遮挡'); sky(c,238,270,170,this.sats,true);
    Object.entries(SYS).forEach(([k,[col,n]],i)=>{ circ(c,32+i*104,482,6,rgba(col,0.25),col); T(c,44+i*104,486,n,{size:12}); });
    T(c,450,36,`可用 ${this.vis.length} 颗 · PDOP ${this.dop.p>50?'—':this.dop.p.toFixed(1)}`,{size:12,color:C.dim,align:'right'});
    const ex=486, ey=8; card(c,ex,ey,590,490,'定位散点（ENU，以基站为原点）','同一静止点，最近 60 s'); const cx=ex+230, cy=280, sc=36;
    for(let m=-5;m<=5;m++){ L(c,cx+m*sc,cy-5*sc,cx+m*sc,cy+5*sc,m?C.line:C.line2); L(c,cx-5*sc,cy+m*sc,cx+5*sc,cy+m*sc,m?C.line:C.line2); }
    T(c,cx+5*sc+6,cy+4,'E',{size:12}); T(c,cx,cy-5*sc-8,'N',{size:12,align:'center'}); T(c,cx+5*sc,cy+5*sc+18,'5 m',{size:11,color:C.dim,align:'right',mono:true}); T(c,cx-5*sc,cy+5*sc+18,'−5 m',{size:11,color:C.dim,mono:true});
    c.save(); c.beginPath(); c.rect(cx-5*sc,cy-5*sc,10*sc,10*sc); c.clip();
    if(this.p.track) polyline(c,this.spPts.map(q=>[cx+q[0]*sc,cy-q[1]*sc]),rgba(C.amber,0.35),1);
    this.spPts.forEach(q=>circ(c,cx+q[0]*sc,cy-q[1]*sc,2.4,rgba(C.amber,0.55)));
    this.rtkPts.forEach(q=>circ(c,cx+q[0]*sc,cy-q[1]*sc,2,rgba(q[3]===4?C.cyan:C.violet,0.75))); c.restore();
    rr(c,cx-14,cy-14,28,28,0,null,C.cyan,1,[3,3]);
    const zx=ex+440, zy=80, zs=130/0.1; L(c,cx+14,cy-14,zx,zy+130,rgba(C.cyan,0.5)); rr(c,zx,zy,130,130,6,C.bg,C.cyan);
    c.save(); c.beginPath(); c.rect(zx,zy,130,130); c.clip(); L(c,zx+65,zy,zx+65,zy+130,C.line); L(c,zx,zy+65,zx+130,zy+65,C.line);
    this.rtkPts.forEach(q=>circ(c,zx+65+q[0]*zs,zy+65-q[1]*zs,2,q[3]===4?C.cyan:rgba(C.violet,0.6))); c.restore();
    T(c,zx+65,zy+150,'放大框 ±5 cm',{size:11.5,color:C.cyan,align:'center'});
    [[C.amber,'单点定位（米级）'],[C.violet,'RTK 浮点（分米级）'],[C.cyan,'RTK 固定（厘米级）']].forEach(([col,n],i)=>{ circ(c,ex+446,ey+eh_(i),5,col); T(c,ex+458,ey+eh_(i)+4,n,{size:12}); });
    rr(c,ex+430,ey+250,146,40,8,this.state===4?rgba(C.cyan,0.15):this.state===5?rgba(C.violet,0.15):rgba(C.amber,0.12)); T(c,ex+503,ey+276,STN[this.state],{size:16,color:this.state===4?C.cyan:this.state===5?C.violet:this.state===1?C.amber:C.red,align:'center',weight:700});
  }
  if(v.snr){ const g=v.snr, c=g.begin(); const n=this.sats.length, bw=(g.w-8)/n; this.sats.forEach((s,i)=>{ const x=4+i*bw; const hh=(g.h-18)*clamp((s.snr-15)/37,0,1);
    if(s.vis) rr(c,x+2,g.h-14-hh,bw-4,hh,2,rgba(SYS[s.sys][0],0.85)); else rr(c,x+2,g.h-18,bw-4,4,1,C.line2);
    T(c,x+bw/2,g.h-2,s.prn,{size:Math.min(9.5,bw/3),color:C.dim,align:'center',mono:true}); }); }
};
function eh_(i){ return 410+i*24; }
M.mini=function(c,w,h){ const s=Math.min(w/360,h/170); c.save(); c.translate((w-360*s)/2,(h-170*s)/2); c.scale(s,s); sky(c,96,86,70,this.sats,false);
  this.spPts.slice(-120).forEach(q=>circ(c,270+q[0]*14,86-q[1]*14,1.8,rgba(C.amber,0.6))); this.rtkPts.slice(-120).forEach(q=>circ(c,270+q[0]*14,86-q[1]*14,1.6,q[3]===4?C.cyan:C.violet));
  T(c,270,162,STN[this.state],{size:11,color:C.dim,align:'center'}); c.restore(); };
M.kpis=function(){ return [['状态',STN[this.state]],['卫星',String(this.vis.length)],['HDOP',this.dop.h>50?'—':this.dop.h.toFixed(1)]]; };
window.MOD_GNSS=M;
})();
