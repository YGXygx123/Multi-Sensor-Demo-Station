'use strict';
/* ===== 3D ToF 深度相机：dToF 直方图 / iToF 四相位 → 深度图 → 点云，含飞点、多径、空洞与环境光 ===== */
(function(){
const CL=299792458, TAU=Math.PI*2, NSM=CL*1e-9/2;      // 往返 1 ns ↔ 0.15 m
const NB=128, BW=0.25, JIT=0.35;                        // TDC：128 bin × 250 ps = 32 ns（4.8 m）；脉冲 + SPAD 抖动 σ = 0.35 ns
const MPD=0.25;                                         // 多径：二次反射多走的路程（m）
const G_I=40000, AMBK=24000, DARK=50, FW=6e5, AMIN=120; // iToF 光电子模型（e⁻）：信号增益、环境光 / klux、暗电流、满阱、幅度阈值
/* 场景（传感器坐标系：X 右、Y 下、Z 前；传感器离地 0.5 m） */
const FLOOR=0.5, WALLZ=3.0, WALLX=-1.1, WALLXR=1.9, TOPY=-1.6;
const BOX={lo:[-0.85,0.05,1.6],hi:[-0.35,0.5,2.1]}, SPH={x:0.55,y:0.3,z:2.4,r:0.2};
const BRD={x0:-0.25,x1:0.25,y0:-0.45,y1:0.15};          // 可移动目标板，平面 Z = D
const RHO=[0,0.6,0.9,0.6,0.5,0.02,0];                 // 0 无 1 地面 2 后墙 3 左墙 4 纸箱 5 黑球 6 目标板（取滑块）
const NAMES=['无回波','地面','后墙','左墙','纸箱','黑球','目标板'];
/* 分辨率 / 视场 / 帧率；K、ka 按 DS13754 标定：8×8 白靶暗 3.5 m、5 klux 1.1 m；4×4 暗 4.0 m、5 klux 1.7 m */
const MODES=[
  {nm:'dToF 8×8',d:1,W:8,H:8,fov:45,fps:15,sub:6,K:505,ka:178.8},
  {nm:'dToF 4×4',d:1,W:4,H:4,fov:45,fps:30,sub:10,K:660,ka:49.6},
  {nm:'iToF VGA',d:0,W:64,H:48,fov:60,fps:30,sub:2}];
const STOPS=[[248,113,113],[251,191,36],[52,211,153],[34,211,238],[96,165,250],[99,102,241]], ZMAX=3.6;
const LUT=[], LUTC=[];
for(let i=0;i<64;i++){ const t=i/63*(STOPS.length-1), k=Math.min(STOPS.length-2,Math.floor(t)), u=t-k; const col=STOPS[k].map((a,j)=>Math.round(a+(STOPS[k+1][j]-a)*u)); LUT.push(col); LUTC.push(`rgb(${col[0]},${col[1]},${col[2]})`); }
const ci=z=>Math.max(0,Math.min(63,Math.round(z/ZMAX*63)));
const STC=[null,[7,11,20],[42,49,66],[240,240,245],[110,40,40]], STCS=STC.map(c=>c&&`rgb(${c[0]},${c[1]},${c[2]})`);
const KC=[C.blue,C.green,C.amber,C.violet];
/* 回波脉冲在直方图上的高斯核：按 1/16 bin 的亚格偏移预计算 7 个 bin 的权重 */
const KT=[]; for(let f=0;f<16;f++){ const row=new Float32Array(7), t=(f+0.5)/16; for(let j=0;j<7;j++){ const e=(j-3+0.5-t)*BW; row[j]=BW/(Math.sqrt(2*Math.PI)*JIT)*Math.exp(-e*e/(2*JIT*JIT)); } KT.push(row); }

const M={code:'TOF',navName:'3D ToF 相机',title:'3D ToF 深度相机',en:'Time-of-Flight Depth Camera',cat:'感知类',
  summary:'自带红外光源，测光的往返时间得到每个像素的距离：dToF 用 SPAD 直接计时，iToF 测调制光的相位差。1 ns 只对应 15 cm，难点在量准极短的时间。',
  hintA:'左：中心截面光路与回波计时（慢放）　右：深度图 + 点云，点击深度图选像素',hintB:'VL53L5CX 默认 8×8 @ 15 Hz · 仿真',
  p:{dist:1.5,amb:0,refl:88,f:20,mode:0,dual:false,filt:true},
};
M.controls=[
  {type:'slider',key:'dist',label:'目标板距离',min:0.3,max:2.8,step:0.05,fmt:v=>v.toFixed(2)+' m'},
  {type:'slider',key:'amb',label:'环境光（等效日光照度）',min:0,max:20,step:0.1,fmt:v=>v<1?(v*1000).toFixed(0)+' lux':v.toFixed(1)+' klux'},
  {type:'slider',key:'refl',label:'目标板反射率 ρ',min:3,max:95,step:1,fmt:v=>v.toFixed(0)+' %'},
  {type:'slider',key:'f',label:'iToF 调制频率',min:10,max:100,step:10,fmt:v=>v+' MHz（'+(CL/(2*v*1e6)).toFixed(1)+' m）'},
  {type:'seg',key:'mode',label:'测距方式',options:['dToF 8×8','dToF 4×4','iToF VGA']},
  {type:'toggle',key:'dual',label:'双频解相位（iToF）'},
  {type:'toggle',key:'filt',label:'置信度 + 去飞点过滤'},
  {type:'btn',label:'iToF 折回演示',primary:true,fn:()=>{ const P=M.p; P.mode=2; P.f=100; P.dual=false; P.dist=2.2; M.mot=0; M.onParam('mode'); syncControls(M);
    toast('100 MHz 时 d_max = 1.5 m：2.2 m 的目标板被折回到约 0.7 m；打开「双频解相位」可恢复'); }},
  {type:'btn',label:'阳光 5 klux / 室内',fn:()=>{ const P=M.p; P.amb=P.amb>2?0:5; syncControls(M);
    toast(P.amb>2?'5 klux：直方图底噪抬高，手册给出 8×8 白靶量程降到约 1.1 m':'回到室内（LED 灯几乎不含 940 nm，近似暗环境）'); }},
  {type:'btn',label:'导出深度 CSV',fn:()=>M.exportCsv()},
];
M.pipeline=[
  {n:'发光与计时',s:'VCSEL 940 nm',f:String.raw`$d=\dfrac{c\,\Delta t}{2}$
$\Delta t=1\,\mathrm{ns}\ \Rightarrow\ \Delta d=15\,\mathrm{cm}$`,note:'光走一个来回，所以除以 2。1 ns 只对应 15 cm，想分辨 1 cm 就要量准约 67 ps——ToF 的难点全在计时。VL53L5CX：940 nm VCSEL 经衍射元件照亮 45°×45° 视场，接收镜头把视场分成 4×4 或 8×8 个区（8×8 时相邻区约 5.6°）。A 区左上：同一组光子，打到远处的回来得更晚。'},
  {n:'dToF 直方图',s:'SPAD + TDC 找峰',f:String.raw`第 $k$ 个时间格（$\delta=250\,\mathrm{ps}$）内的光子数 $h_k$
$\hat t=\dfrac{\sum_k (h_k-\bar b)\,t_k}{\sum_k (h_k-\bar b)},\qquad \hat d=\dfrac{c\,\hat t}{2}$
$\mathrm{SNR}=\dfrac{N_s}{\sqrt{N_s+5\,\bar b}}\ \ge 5$`,note:'单次脉冲只回来零星几个光子，要重复发射成千上万次，把每个光子的到达时刻累积成直方图。B 区：平坦底座 = 环境光 + 暗计数 b̄，尖峰 = 回波。环境光抬高底座、噪声随之变大，信噪比不够就检不出。手册 DS13754：8×8 白靶暗环境约 3.5 m（角区 3.1 m），5 klux 下约 1.1 m；4×4 分别为 4.0 m / 1.7 m，本仿真按这四个点标定。'},
  {n:'iToF 四相位',s:'A0…A3 → φ → d',f:String.raw`$A_k=B+a\cos(\varphi-\theta_k),\quad \theta_k=0,\tfrac{\pi}{2},\pi,\tfrac{3\pi}{2}$
$\varphi=\operatorname{atan2}(A_1-A_3,\ A_0-A_2),\qquad d=\dfrac{c\,\varphi}{4\pi f}$
$d_{\max}=\dfrac{c}{2f}$`,note:'调制光连续发射，像素在相对发射延迟 0°/90°/180°/270° 的四个半周期窗内积分电荷。差分相减消掉了环境光偏置 B，但 B 带来的散粒噪声消不掉。相位转满一圈回到 0：20 MHz 时 d_max = 7.5 m，100 MHz 只有 1.5 m。按「iToF 折回演示」看 2.2 m 的目标板“跳回”近处。若资料把参考信号写成超前 θk，A1、A3 互换，二者等价。'},
  {n:'双频解相位',s:'f₁、f₂ 求整周数',f:String.raw`$d=\hat d_1+n_1\dfrac{c}{2f_1}=\hat d_2+n_2\dfrac{c}{2f_2}$
合成量程　$R=\dfrac{c}{2\gcd(f_1,f_2)}$`,note:'打开「双频解相位」：仿真再用 f₂ = 0.8 f₁ 测一次，在合成量程内找两组候选距离最一致的 (n₁, n₂)，再按 f² 加权平均。高频保证精度，两频的“拍频”负责解折回。'},
  {n:'置信度与去飞点',s:'幅度阈值 + 邻域检查',f:String.raw`$a=\tfrac12\sqrt{(A_1-A_3)^2+(A_0-A_2)^2}<a_{\min}\ \Rightarrow$ 无效
飞点：$Z_{\min}<Z-\tau$ 且 $Z_{\max}>Z+\tau$，$\tau=0.08+0.03\,Z$`,note:'黑球（反射率 2%）回波太弱，被阈值标成空洞；目标板边缘的像素同时收到前景和背景的光，iToF 相量混合后得到悬在半空的假距离——飞点（点云中粉色）。墙角处光线多次反射，测距偏大，直角被“拉圆”。dToF 直方图能分开两个峰，边缘基本不产生飞点；VL53L5CX 用 target_status 标可信度（5 = 100%，6 / 9 ≈ 50%）。关掉过滤可看原始坏点。'},
  {n:'反投影点云',s:'(u, v, Z) → (X, Y, Z)',f:String.raw`$Z=d\cos\alpha$（径向距离换成深度）
$X=\dfrac{(u-c_x)\,Z}{f_x},\qquad Y=\dfrac{(v-c_y)\,Z}{f_y}$`,note:'每个像素 / 区的视线方向由内参决定，径向距离换成 Z 后即可反投影。8×8 只有 64 个点，适合避障、手势、测距；VGA 级 iToF（如 IMX556，640×480）一帧约 30 万点，可做三维建模。本仿真 iToF 按 64×48 计算。'},
];
M.activeStep=()=>M.md.d?1:(M.p.dual?3:2);

/* ---------- 光线投射（静态场景，不含目标板） ---------- */
let HT=1e9, HID=0, HC=0, HM=0; const DV=[0,0,0];
function mpFrac(id,x,y,z){ const E=q=>Math.exp(-Math.max(0,q)/0.3); let s=0;
  if(id===1) s=E(WALLZ-z)+E(x-WALLX); else if(id===2) s=E(FLOOR-y)+E(x-WALLX); else if(id===3) s=E(FLOOR-y)+E(WALLZ-z);
  return 0.45*Math.min(1,s); }
function cast(dx,dy,dz){ let t=1e9,id=0,c=0;
  if(dy>1e-9){ const tt=FLOOR/dy, x=tt*dx, z=tt*dz; if(x>=WALLX&&x<=WALLXR&&z<=WALLZ){ t=tt; id=1; c=dy; } }
  if(dz>1e-9){ const tt=WALLZ/dz, x=tt*dx, y=tt*dy; if(tt<t&&x>=WALLX&&x<=WALLXR&&y>=TOPY&&y<=FLOOR){ t=tt; id=2; c=dz; } }
  if(dx<-1e-9){ const tt=WALLX/dx, y=tt*dy, z=tt*dz; if(tt<t&&y>=TOPY&&y<=FLOOR&&z<=WALLZ){ t=tt; id=3; c=-dx; } }
  DV[0]=dx; DV[1]=dy; DV[2]=dz; let t0=-1e9, t1=1e9, ax=-1;
  for(let a=0;a<3;a++){ const d=DV[a]; if(Math.abs(d)<1e-12){ if(BOX.lo[a]>0||BOX.hi[a]<0){ t0=1e9; break; } continue; }
    let q1=BOX.lo[a]/d, q2=BOX.hi[a]/d; if(q1>q2){ const q=q1; q1=q2; q2=q; } if(q1>t0){ t0=q1; ax=a; } if(q2<t1) t1=q2; }
  if(ax>=0&&t0<=t1&&t0>0&&t0<t){ t=t0; id=4; c=Math.abs(DV[ax]); }
  const b=dx*SPH.x+dy*SPH.y+dz*SPH.z, disc=b*b-(SPH.x*SPH.x+SPH.y*SPH.y+SPH.z*SPH.z-SPH.r*SPH.r);
  if(disc>0){ const tt=b-Math.sqrt(disc); if(tt>0&&tt<t){ t=tt; id=5; c=-((tt*dx-SPH.x)*dx+(tt*dy-SPH.y)*dy+(tt*dz-SPH.z)*dz)/SPH.r; } }
  HT=t; HID=id; HC=Math.max(0.05,c); HM=id?mpFrac(id,t*dx,t*dy,t*dz):0; }
function boardT(dx,dy,dz,D){ if(dz<=1e-9) return 1e9; const t=D/dz, x=t*dx, y=t*dy; return (x>=BRD.x0&&x<=BRD.x1&&y>=BRD.y0&&y<=BRD.y1)?t:1e9; }
/* 预生成的标准正态表：逐像素噪声量大，查表比每次 Box–Muller 快得多 */
const GT=new Float32Array(16384); for(let i=0;i<GT.length;i++) GT[i]=gauss(); let gi=0; const gn=()=>GT[(gi++)&16383];
function pois(mu){ if(mu>20) return Math.max(0,Math.round(mu+Math.sqrt(mu)*gn())); const L=Math.exp(-mu); let k=0, q=Math.random(); while(q>L){ k++; q*=Math.random(); } return k; }
function gcd(a,b){ a=Math.round(a); b=Math.round(b); while(b){ const t=a%b; a=b; b=t; } return a; }
/* iToF 四相位采样：写入 TAP，返回相位 φ̂ ∈ [0, 2π) */
const TAP=new Float64Array(4); let TA=0, TSAT=false;
function taps(B,a,ph){ const c=a*Math.cos(ph), s=a*Math.sin(ph); TAP[0]=B+c; TAP[1]=B+s; TAP[2]=B-c; TAP[3]=B-s; let sat=false;
  for(let k=0;k<4;k++){ if(TAP[k]>FW) sat=true; TAP[k]+=Math.sqrt(Math.max(TAP[k],1))*gauss(); }
  const I=TAP[0]-TAP[2], Qv=TAP[1]-TAP[3]; let phi=Math.atan2(Qv,I); if(phi<0) phi+=TAU; TA=0.5*Math.sqrt(Qv*Qv+I*I); TSAT=sat; return phi; }

/* ---------- 生命周期 ---------- */
M.init=function(){ this.mot=1; this.sel=[0.45,0.45]; this.reset(); };
M.reset=function(){ this.tt=0; this.D=this.p.dist; this.build(); this.frame(); };
M.scene=function(v){ this.mot=v; this.p.amb=[0,0,10][v]; };
M.onParam=function(k){ if(k==='mode'){ this.build(); this.frame(); } else if(k==='f'||k==='dual'){ this.phasors(); this.clearSc(); } else if(k==='filt'||k==='refl'||k==='amb') this.clearSc(); };
M.clearSc=function(){ this.scN=0; this.scI=0; };
M.build=function(){ const md=MODES[this.p.mode]; this.md=md; const W=md.W, H=md.H, N=W*H, sub=md.sub, ss=sub*sub, NS=N*ss;
  const fx=(W/2)/Math.tan(md.fov*D2R/2), F32=n=>new Float32Array(n);
  const g={N,ss,NS,fx,dx:F32(NS),dy:F32(NS),dz:F32(NS),r:F32(NS),c:F32(NS),id:new Uint8Array(NS),mp:F32(NS),w:F32(NS),
    tx:F32(NS),ty:F32(NS),pr1:F32(NS),pi1:F32(NS),pr2:F32(NS),pi2:F32(NS),cdx:F32(N),cdy:F32(N),cdz:F32(N),sS:F32(N),sR:F32(N),sI:F32(N),sR2:F32(N),sI2:F32(N),sRho:F32(N)};
  for(let v=0;v<H;v++) for(let u=0;u<W;u++){ const i=v*W+u;
    { const xp=(u+0.5-W/2)/fx, yp=(v+0.5-H/2)/fx, n=1/Math.sqrt(xp*xp+yp*yp+1); g.cdx[i]=xp*n; g.cdy[i]=yp*n; g.cdz[i]=n; }
    g.px0=g.px0||F32(N); g.px1=g.px1||F32(N); g.py0=g.py0||F32(N); g.py1=g.py1||F32(N);
    g.px0[i]=(u-W/2)/fx; g.px1[i]=(u+1-W/2)/fx; g.py0[i]=(v-H/2)/fx; g.py1[i]=(v+1-H/2)/fx;
    for(let b=0;b<sub;b++) for(let a=0;a<sub;a++){ const k=i*ss+b*sub+a; const xp=(u+(a+0.5)/sub-W/2)/fx, yp=(v+(b+0.5)/sub-H/2)/fx, n=1/Math.sqrt(xp*xp+yp*yp+1);
      const dx=xp*n, dy=yp*n, dz=n; g.dx[k]=dx; g.dy[k]=dy; g.dz[k]=dz; g.tx[k]=xp; g.ty[k]=yp; cast(dx,dy,dz);
      g.id[k]=HID; g.r[k]=HID?HT:1e9; g.c[k]=HC; g.mp[k]=HM; g.w[k]=HID?RHO[HID]*HC/(HT*HT):0; } }
  this.g=g; this.R=F32(N); this.Z=F32(N); this.X=F32(N); this.Y=F32(N); this.amp=F32(N); this.st=new Uint8Array(N); this.fly=new Uint8Array(N); this.ok=new Uint8Array(N);
  this.hist=F32(NB); this.mu=F32(NB); this.cnt=F32(NB); this.hbg=0; this.hpk=0; this.hsnr=0; this.tap1=new Float64Array(4); this.tap2=new Float64Array(4);
  this.ph1=0; this.ph2=0; this.pa=0; this.pB=0; this.frameId=(this.frameId||0)+1; this.acc=0; this.valid=0; this.measR=null; this.trueR=1;
  this.scD=F32(160); this.scE=F32(160); this.clearSc(); this.phasors(); };
/* 静态表面的单位相量（含多径二次回波），只在 f 或分辨率变化时重算 */
M.phasors=function(){ const g=this.g; if(this.md.d) return; const K1=4*Math.PI*this.p.f*1e6/CL, K2=K1*0.8;
  for(let k=0;k<g.NS;k++){ if(!g.id[k]) continue; const r=g.r[k], m=g.mp[k];
    g.pr1[k]=Math.cos(K1*r)+m*Math.cos(K1*(r+MPD)); g.pi1[k]=Math.sin(K1*r)+m*Math.sin(K1*(r+MPD));
    g.pr2[k]=Math.cos(K2*r)+m*Math.cos(K2*(r+MPD)); g.pi2[k]=Math.sin(K2*r)+m*Math.sin(K2*(r+MPD)); }
  /* 每像素静态表面之和；每帧只有被目标板挡住的像素才逐条子光线修正 */
  for(let i=0;i<g.N;i++){ let a=0,b=0,c=0,d=0,e=0,f=0; for(let s=0;s<g.ss;s++){ const k=i*g.ss+s; if(!g.id[k]) continue; const w=g.w[k];
      a+=w*(1+g.mp[k]); b+=w*g.pr1[k]; c+=w*g.pi1[k]; d+=w*g.pr2[k]; e+=w*g.pi2[k]; f+=RHO[g.id[k]]; }
    g.sS[i]=a; g.sR[i]=b; g.sI[i]=c; g.sR2[i]=d; g.sI2[i]=e; g.sRho[i]=f; } };
M.selIdx=function(){ const W=this.md.W, H=this.md.H; const u=Math.min(W-1,Math.max(0,Math.floor(this.sel[0]*W))), v=Math.min(H-1,Math.max(0,Math.floor(this.sel[1]*H))); return v*W+u; };
M.truthAt=function(i){ const g=this.g; cast(g.cdx[i],g.cdy[i],g.cdz[i]); const rs=HID?HT:1e9, tb=boardT(g.cdx[i],g.cdy[i],g.cdz[i],this.D); return tb<rs?[tb,6]:[rs,HID]; };
M.step=function(dt){ this.tt+=dt; const a=[0,0.45,0.7][this.mot]||0, w=[0,0.5,0.8][this.mot]||0;
  this.D=clamp(this.p.dist+a*Math.sin(w*this.tt),0.3,2.85);
  this.acc+=dt; const T=1/this.md.fps; if(this.acc>=T){ this.acc=Math.min(this.acc-T,T); this.frame(); } };
M.frame=function(){ gi=(Math.random()*16384)|0; if(this.md.d) this.frameD(); else this.frameI(); this.post(); this.frameId++; };

/* dToF：每区累积 TDC 直方图（Poisson 光子计数）→ 去底噪 → 5 bin 滑窗找最强峰 → 质心 */
M.frameD=function(){ const md=this.md, g=this.g, p=this.p, D=this.D, ss=g.ss, rhoB=p.refl/100, K=md.K/ss, mu=this.mu, cnt=this.cnt, sel=this.selIdx();
  const bx0=BRD.x0/D, bx1=BRD.x1/D, by0=BRD.y0/D, by1=BRD.y1/D;
  const add=(r,S)=>{ const x=r/NSM/BW, k0=Math.floor(x), row=KT[Math.min(15,Math.floor((x-k0)*16))]; for(let j=0;j<7;j++){ const k=k0-3+j; if(k>=0&&k<NB) mu[k]+=S*row[j]; } };
  for(let i=0;i<g.N;i++){ mu.fill(0); let rs=0;
    for(let s=0;s<ss;s++){ const k=i*ss+s; let r=g.r[k], id=g.id[k], c=g.c[k], m=g.mp[k], rho=RHO[id];
      const tx=g.tx[k], ty=g.ty[k]; if(tx>=bx0&&tx<=bx1&&ty>=by0&&ty<=by1){ const tb=D/g.dz[k]; if(tb<r){ r=tb; id=6; c=g.dz[k]; m=0; rho=rhoB; } }
      if(!id) continue; rs+=rho; const S=K*rho*c/(r*r); add(r,S); if(m>0) add(r+MPD,S*m); }
    const b=2+md.ka*p.amb*(0.2+0.8*rs/ss);
    let sm=0; for(let k=0;k<NB;k++){ cnt[k]=pois(mu[k]+b); sm+=cnt[k]; }
    const m0=sm/NB, lim=m0+3*Math.sqrt(m0+1); let s2=0, n2=0; for(let k=0;k<NB;k++) if(cnt[k]<=lim){ s2+=cnt[k]; n2++; }
    const bg=n2?s2/n2:m0;
    let w=cnt[0]+cnt[1]+cnt[2]+cnt[3]+cnt[4], best=w, kb=2; for(let k=3;k<NB-2;k++){ w+=cnt[k+2]-cnt[k-3]; if(w>best){ best=w; kb=k; } }
    const Ns=best-5*bg, snr=Ns/Math.sqrt(Math.max(best,1));
    let sw=0, st=0; for(let k=kb-2;k<=kb+2;k++){ const q=Math.max(0,cnt[k]-bg); sw+=q; st+=q*(k+0.5); }
    const tc=sw>0?st/sw:kb+0.5;
    this.R[i]=tc*BW*NSM; this.amp[i]=Ns; this.st[i]=snr>=5?0:snr>=3?2:1;
    if(i===sel){ this.hist.set(cnt); this.hbg=bg; this.hpk=tc; this.hsnr=snr; } } };

/* iToF：每像素 2×2 子光线相量叠加（边缘混合 → 飞点；墙角二次反射 → 多径）→ 四相位含散粒噪声 → atan2 */
M.frameI=function(){ const g=this.g, p=this.p, D=this.D, ss=g.ss, rhoB=p.refl/100, dual=p.dual, sel=this.selIdx();
  const f1=p.f, f2=p.f*0.8, K1=4*Math.PI*f1*1e6/CL, K2=K1*0.8, R1=CL/(2*f1*1e6), R2=CL/(2*f2*1e6), RS=CL/(2*gcd(f1,f2)*1e6), Gs=G_I/ss;
  const nU=Math.ceil(Math.min(RS,12)/R1-1e-9), bx0=BRD.x0/D, bx1=BRD.x1/D, by0=BRD.y0/D, by1=BRD.y1/D;
  for(let i=0;i<g.N;i++){ let Ss=g.sS[i], re=g.sR[i], im=g.sI[i], re2=g.sR2[i], im2=g.sI2[i], rs=g.sRho[i];
    if(g.px1[i]>=bx0&&g.px0[i]<=bx1&&g.py1[i]>=by0&&g.py0[i]<=by1) for(let s=0;s<ss;s++){ const k=i*ss+s, tx=g.tx[k], ty=g.ty[k];
      if(!(tx>=bx0&&tx<=bx1&&ty>=by0&&ty<=by1)) continue; const tb=D/g.dz[k]; if(tb>=g.r[k]) continue;
      if(g.id[k]){ const w=g.w[k]; Ss-=w*(1+g.mp[k]); rs-=RHO[g.id[k]]; re-=w*g.pr1[k]; im-=w*g.pi1[k]; re2-=w*g.pr2[k]; im2-=w*g.pi2[k]; }
      const w=rhoB*g.dz[k]/(tb*tb); Ss+=w; rs+=rhoB; re+=w*Math.cos(K1*tb); im+=w*Math.sin(K1*tb); if(dual){ re2+=w*Math.cos(K2*tb); im2+=w*Math.sin(K2*tb); } }
    Ss*=Gs; const B=0.5*Ss+AMBK*p.amb*rs/ss+DARK;
    /* 选中像素完整模拟 4 个抽头；其余像素只需 I = A0−A2、Q = A1−A3（各自方差 2B），统计上等价、省一半随机数 */
    const sg=Math.sqrt(2*B); let phi, a1, sat;
    if(i===sel){ phi=taps(B,0.5*Gs*Math.sqrt(re*re+im*im),Math.atan2(im,re)); a1=TA; sat=TSAT; this.tap1.set(TAP); this.ph1=phi; this.pa=a1; this.pB=B; }
    else{ const I=Gs*re+sg*gn(), Qv=Gs*im+sg*gn(); phi=Math.atan2(Qv,I); if(phi<0) phi+=TAU; a1=0.5*Math.sqrt(Qv*Qv+I*I); sat=B+0.5*Gs*Math.sqrt(re*re+im*im)>FW; }
    let d=phi/K1;
    if(dual){ let phi2;
      if(i===sel){ phi2=taps(B,0.5*Gs*Math.sqrt(re2*re2+im2*im2),Math.atan2(im2,re2)); this.tap2.set(TAP); this.ph2=phi2; }
      else{ phi2=Math.atan2(Gs*im2+sg*gn(),Gs*re2+sg*gn()); if(phi2<0) phi2+=TAU; }
      const d2=phi2/K2;
      let be=1e9, D1=d, D2=d2; for(let n=0;n<nU;n++){ const c1=d+n*R1, c2=d2+Math.round((c1-d2)/R2)*R2, e=Math.abs(c1-c2); if(e<be){ be=e; D1=c1; D2=c2; } }
      d=(f1*f1*D1+f2*f2*D2)/(f1*f1+f2*f2); }
    this.R[i]=d; this.amp[i]=a1; this.st[i]=Ss<=0?1:sat?3:a1<AMIN?2:0; } };

/* 后处理：Z、飞点检测、过滤、反投影、选中像素误差记录 */
M.post=function(){ const md=this.md, g=this.g, p=this.p, W=md.W, H=md.H, N=g.N, R=this.R, Z=this.Z, st=this.st, fly=this.fly, ok=this.ok;
  for(let i=0;i<N;i++) Z[i]=R[i]*g.cdz[i];
  fly.fill(0);
  if(!md.d){ const NO=[-W-1,-W,-W+1,-1,1,W-1,W,W+1];   /* 飞点：介于前景与背景之间（边框像素不判） */
    for(let v=1;v<H-1;v++) for(let u=1;u<W-1;u++){ const i=v*W+u; if(st[i]) continue; const z=Z[i]; let zn=1e9, zx=-1e9;
      for(let q=0;q<8;q++){ const j=i+NO[q]; if(st[j]) continue; const zj=Z[j]; if(zj<zn) zn=zj; if(zj>zx) zx=zj; }
      const thr=0.08+0.03*z; if(zn<z-thr&&zx>z+thr) fly[i]=1; } }
  let nv=0; const filt=!!p.filt, X=this.X, Y=this.Y, ifx=1/g.fx;
  for(let v=0;v<H;v++) for(let u=0;u<W;u++){ const i=v*W+u, s=st[i]; const show=s===0?!(filt&&fly[i]):(s===2&&!filt); ok[i]=show?1:0;
    if(show){ nv++; X[i]=(u+0.5-W/2)*Z[i]*ifx; Y[i]=(v+0.5-H/2)*Z[i]*ifx; } }
  this.valid=nv/N;
  const si=this.selIdx(), tr=this.truthAt(si); this.trueR=tr[0]; this.trueId=tr[1]; this.measR=ok[si]?R[si]:null;
  if(this.measR!==null&&this.trueR<50){ this.scD[this.scI]=this.trueR; this.scE[this.scI]=(this.measR-this.trueR)*100; this.scI=(this.scI+1)%160; this.scN=Math.min(this.scN+1,160); } };

/* 解析噪声模型（与仿真同一组参数），供 B 区误差曲线 */
M.sigma=function(d,amb){ const md=this.md, p=this.p, rho=p.refl/100;
  if(md.d){ const N=0.9*md.K*rho/(d*d), b=2+md.ka*amb*(0.2+0.8*rho); const st2=JIT*JIT/N+0.625*b/(N*N); return [NSM*Math.sqrt(st2), N/Math.sqrt(N+5*b)>=5]; }
  const S=G_I*rho/(d*d), a=0.5*S, B=0.5*S+AMBK*amb*rho+DARK; return [Math.sqrt(2*B)/(2*a)*CL/(4*Math.PI*p.f*1e6), a>=AMIN&&B+a<FW]; };
M.maxRange=function(amb){ let last=0; for(let d=0.1;d<=6;d+=0.02){ if(this.sigma(d,amb)[1]) last=d; else if(last) break; } return last; };
M.exportCsv=function(){ const md=this.md, rows=[]; for(let v=0;v<md.H;v++){ const r=[]; for(let u=0;u<md.W;u++){ const i=v*md.W+u; r.push(this.ok[i]?this.R[i].toFixed(4):''); } rows.push(r.join(',')); }
  download('tof_depth_'+md.W+'x'+md.H+'.csv','# '+md.nm+' 径向距离 (m)，空 = 无效\n'+rows.join('\n')); };

/* ---------- B 区 ---------- */
M.htmlB=()=>`<div class="ro" style="grid-template-columns:repeat(4,minmax(0,1fr))">${RO('dc','选中距离','m','sm')}${RO('de','误差','cm','sm')}${RO('val','有效像素','%','sm')}${RO('amb','环境光','klux','sm')}</div>
<div class="box" style="flex:1.4"><span class="t" data-r="ht">—</span><div class="cv grow" data-k="hist"></div></div>
<div class="box grow"><span class="t">测距噪声 1σ 随距离　<span style="color:${C.cyan}">━ 当前条件</span>　<span style="color:${C.sub}">┅ 无环境光</span>　<span style="color:${C.amber}">● 选中像素实测误差</span></span><div class="cv grow" data-k="err"></div></div>`;
M.readouts=function(){ const s=this.set; if(!s) return; const md=this.md, p=this.p;
  s('dc',this.measR!==null?this.measR.toFixed(3):'无效'); s('de',this.measR!==null?fmtS((this.measR-this.trueR)*100,1):'—');
  s('val',(this.valid*100).toFixed(0)); s('amb',p.amb.toFixed(1));
  s('ht',md.d?`选中区 TDC 直方图（上一帧 · ${NB} bin × 250 ps · ${md.W}×${md.H} @ ${md.fps} Hz）`:(p.dual?`四相位积分 A0…A3 与相量（f₁ = ${p.f} MHz，f₂ = ${p.f*0.8} MHz）`:`四相位积分 A0…A3 与相量图（f = ${p.f} MHz）`)); };

/* ---------- 绘图 ---------- */
function bump(c,x,y,hgt,col){ c.beginPath(); c.moveTo(x-11,y); c.quadraticCurveTo(x,y-hgt*2,x+11,y); c.fillStyle=rgba(col,0.3); c.fill(); c.strokeStyle=col; c.lineWidth=2; c.stroke(); }
M.ensureImg=function(){ const md=this.md; if(md.d||typeof document==='undefined') return null;
  if(this.img&&this.imgId===this.frameId&&this.img.width===md.W) return this.img;
  if(!this.img||this.img.width!==md.W){ this.img=document.createElement('canvas'); this.img.width=md.W; this.img.height=md.H; }
  const cx=this.img.getContext('2d'), im=cx.createImageData(md.W,md.H), d=im.data;
  for(let i=0;i<md.W*md.H;i++){ const col=this.ok[i]?LUT[ci(this.Z[i])]:STC[this.st[i]===0?4:this.st[i]]; d[i*4]=col[0]; d[i*4+1]=col[1]; d[i*4+2]=col[2]; d[i*4+3]=255; }
  cx.putImageData(im,0,0); this.imgId=this.frameId; return this.img; };
/* 深度图：dToF 画格子并标距离，iToF 画像素图 */
M.drawDepth=function(c,x,y,w,hh,labels){ const md=this.md;
  if(md.d){ const cw=w/md.W, chh=hh/md.H, fs=md.W>4?Math.min(10.5,cw*0.38):Math.min(15,cw*0.3);
    for(let v=0;v<md.H;v++) for(let u=0;u<md.W;u++){ const i=v*md.W+u, X0=x+u*cw, Y0=y+v*chh;
      c.fillStyle=this.ok[i]?LUTC[ci(this.Z[i])]:STCS[this.st[i]===0?4:this.st[i]]; c.fillRect(X0,Y0,cw-1,chh-1);
      if(labels) T(c,X0+cw/2,Y0+chh/2+fs*0.36,this.ok[i]?this.R[i].toFixed(2):(this.st[i]===1?'×':'?'),{size:fs,color:this.ok[i]?'#0B1220':C.dim,align:'center',mono:true,weight:this.ok[i]?600:400}); } }
  else{ const img=this.ensureImg(); if(img){ c.imageSmoothingEnabled=false; c.drawImage(img,x,y,w,hh); c.imageSmoothingEnabled=true; } } };
/* 点云投影：绕竖轴摆动 + 俯视角 */
M.cloud=function(c,ox,oy,s,az,ps){ const md=this.md, g=this.g, ca=Math.cos(az), sa=Math.sin(az), ce=Math.cos(0.38), se=Math.sin(0.38);
  const P3=(x,y,z)=>{ const zc=z-1.5, x1=ca*x+sa*zc, z1=-sa*x+ca*zc; return [ox+x1*s, oy+(y*ce-z1*se)*s]; };
  for(let z=0;z<=3.001;z+=0.5){ const a=P3(WALLX,FLOOR,z), b=P3(1.3,FLOOR,z); L(c,a[0],a[1],b[0],b[1],rgba(C.line2,0.7),1); }
  for(let x=-1;x<=1.3;x+=0.5){ const a=P3(x,FLOOR,0), b=P3(x,FLOOR,WALLZ); L(c,a[0],a[1],b[0],b[1],rgba(C.line2,0.7),1); }
  const th=(md.W/2)/g.fx, tv=(md.H/2)/g.fx, o=P3(0,0,0), rr_=0.8;
  [[-1,-1],[1,-1],[1,1],[-1,1]].forEach(([a,b])=>{ const q=P3(a*th*rr_,b*tv*rr_,rr_); L(c,o[0],o[1],q[0],q[1],rgba(C.cyan,0.35),1,[3,3]); });
  const N=g.N; for(let i=0;i<N;i++){ if(!this.ok[i]) continue; const q=P3(this.X[i],this.Y[i],this.Z[i]); c.fillStyle=this.fly[i]?C.pink:LUTC[ci(this.Z[i])]; c.fillRect(q[0]-ps/2,q[1]-ps/2,ps,ps); }
  circ(c,o[0],o[1],4,C.ink); return P3; };
M.onViews=function(v){ const A=v.A; if(!A) return; A.cv.style.cursor='crosshair';
  A.cv.addEventListener('click',e=>{ const [x,y]=A.toVirtual(e), r=this.imgR; if(r&&x>=r.x&&x<r.x+r.w&&y>=r.y&&y<r.y+r.h){ this.sel=[(x-r.x)/r.w,(y-r.y)/r.h]; this.clearSc(); this.post(); } }); };
M.draw=function(v){ const md=this.md, g=this.g, p=this.p, now=performance.now()/1000;
  const A=v.A; if(A){ const c=A.fit(1084,500); const si=this.selIdx(), su=si%md.W, sv=Math.floor(si/md.W);
    /* ① 侧视光路 */
    card(c,8,8,520,312,'侧视：中心竖直截面的光路','');
    const vf=2*Math.atan((md.H/2)/g.fx)*R2D, hf=2*Math.atan((md.W/2)/g.fx)*R2D;
    T(c,512,34,`${md.nm} · 视场 ${hf.toFixed(0)}°×${vf.toFixed(0)}°`,{size:11.5,color:C.dim,align:'right'});
    const sx=z=>60+z*138, sy=y=>226+y*138;
    c.save(); c.beginPath(); c.rect(10,44,516,274); c.clip();
    const hv=Math.atan((md.H/2)/g.fx), Rw=3.6; c.beginPath(); c.moveTo(sx(0),sy(0)); c.lineTo(sx(Rw*Math.cos(hv)),sy(-Rw*Math.sin(hv))); c.lineTo(sx(Rw*Math.cos(hv)),sy(Rw*Math.sin(hv))); c.closePath(); c.fillStyle=rgba(C.cyan,0.06); c.fill();
    c.fillStyle='#0A101C'; c.fillRect(10,sy(FLOOR),516,320-sy(FLOOR)); c.fillRect(sx(WALLZ),44,60,sy(FLOOR)-44);
    L(c,10,sy(FLOOR),sx(WALLZ),sy(FLOOR),C.sub,1.5); L(c,sx(WALLZ),sy(FLOOR),sx(WALLZ),46,C.sub,1.5);
    T(c,sx(WALLZ)+8,sy(-1.05),'后墙',{size:11.5,color:C.sub}); T(c,sx(WALLZ)+8,sy(-0.92),'3.0 m',{size:11,color:C.dim,mono:true});
    T(c,22,sy(FLOOR)-7,'地面（传感器离地 0.5 m）',{size:11.5,color:C.dim});
    rr(c,sx(BOX.lo[2]),sy(BOX.lo[1]),(BOX.hi[2]-BOX.lo[2])*138,(BOX.hi[1]-BOX.lo[1])*138,2,null,C.dim,1,[4,3]); T(c,sx(BOX.lo[2])+5,sy(BOX.lo[1])+15,'纸箱',{size:11,color:C.dim}); T(c,sx(BOX.lo[2])+5,sy(BOX.lo[1])+29,'（偏左）',{size:10.5,color:C.dim});
    circ(c,sx(SPH.z),sy(SPH.y),SPH.r*138,rgba('#000000',0.4),C.dim,1,[3,3]); T(c,sx(SPH.z)+4,sy(SPH.y-SPH.r)-6,'黑球 2%（偏右）',{size:11,color:C.dim,align:'center'});
    const gl=Math.round(70+180*p.refl/100); L(c,sx(this.D),sy(BRD.y0),sx(this.D),sy(BRD.y1),`rgb(${gl},${gl},${gl})`,5);
    T(c,sx(this.D),sy(BRD.y0)-8,`目标板 ${this.D.toFixed(2)} m · ρ ${p.refl.toFixed(0)}%`,{size:11.5,color:C.ink,align:'center'});
    /* 每行一条光线（选中列）；光子按光速往返，远处回来得晚 */
    const nr=md.d?md.H:8, lp=((now*0.45)%1)*2*3.8;
    for(let j=0;j<nr;j++){ const vj=md.d?j:Math.floor((j+0.5)*md.H/8); const yp=(vj+0.5-md.H/2)/g.fx, n=1/Math.sqrt(yp*yp+1), dy=yp*n, dz=n;
      cast(0,dy,dz); const r=Math.min(HID?HT:1e9,boardT(0,dy,dz,this.D)); if(r>50) continue; const ok=this.ok[vj*md.W+su], col=ok?C.cyan:C.red, isSel=vj===sv;
      L(c,sx(0),sy(0),sx(r*dz),sy(r*dy),rgba(col,isSel?0.8:0.3),isSel?1.8:1,ok?null:[4,4]); circ(c,sx(r*dz),sy(r*dy),isSel?4:3,col);
      if(lp<r) circ(c,sx(lp*dz),sy(lp*dy),3,C.amber); else if(lp<2*r){ const q=2*r-lp; circ(c,sx(q*dz),sy(q*dy),3,C.cyan); } }
    rr(c,sx(0)-18,sy(0)-11,18,22,3,C.ink); c.restore();
    T(c,22,312,'琥珀 = 出射光子　青 = 回波（远处回来得晚）　红虚线 = 该像素无效　虚框 = 不在截面内',{size:11,color:C.dim});
    /* ② 计时 */
    const tr=this.trueR;
    if(md.d){ card(c,8,328,520,164,'dToF 计时：SPAD 记录每个光子的到达时刻','');
      const tx=t=>48+t/32*452, y1=392, y2=452, tns=tr/NSM;
      L(c,48,y1,500,y1,C.line2); L(c,48,y2,500,y2,C.line2); T(c,16,y1+4,'发射',{size:12,color:C.amber}); T(c,16,y2+4,'接收',{size:12,color:C.cyan});
      for(let t=0;t<=32;t+=4){ L(c,tx(t),y1,tx(t),y1+4,C.dim); if(t%8===0) T(c,tx(t),y1+16,t+' ns',{size:10.5,color:C.dim,align:'center',mono:true}); }
      bump(c,tx(0)+4,y1,16,C.amber);
      const na=Math.min(90,Math.round(3+p.amb*7)); c.fillStyle=rgba(C.amber,0.55); for(let k=0;k<na;k++){ c.fillRect(48+Math.random()*452,y2-7,1.2,7); }
      if(tns<32){ const ok=this.measR!==null; bump(c,tx(tns),y2,ok?14:6,ok?C.cyan:C.red); arrow(c,tx(0),y2+18,tx(tns),y2+18,C.ink,1.2); T(c,(tx(0)+tx(tns))/2,y2+32,`Δt = ${tns.toFixed(2)} ns`,{size:11.5,color:C.ink,align:'center',mono:true}); }
      T(c,512,354,`d = c·Δt / 2 = ${tr.toFixed(3)} m`,{size:13,color:C.formula,align:'right',mono:true}); T(c,512,372,'1 ns ↔ 15 cm　琥珀短线 = 环境光光子',{size:11,color:C.dim,align:'right'}); }
    else{ card(c,8,328,520,164,'iToF：调制光的相位差 φ 与四个积分窗','');
      const R1=CL/(2*p.f*1e6), phT=((tr/R1)%1)*TAU, P=210, x0=58, y1=392, y2=446;
      const wave=(y,amp,ph,col)=>{ c.beginPath(); for(let k=0;k<=200;k++){ const x=x0+k*2.1, yy=y-amp*Math.cos(TAU*(x-x0)/P-ph); k?c.lineTo(x,yy):c.moveTo(x,yy); } c.strokeStyle=col; c.lineWidth=1.8; c.stroke(); };
      T(c,16,y1+4,'发射',{size:12,color:C.amber}); T(c,16,y2+4,'接收',{size:12,color:C.cyan});
      wave(y1,14,0,C.amber); wave(y2,this.measR!==null?14:6,phT,this.measR!==null?C.cyan:C.red);
      for(let k=0;k<4;k++){ const xs=x0+k*P/4; c.fillStyle=rgba(KC[k],0.75); c.fillRect(xs,466+k*5,P/2,3); }
      T(c,x0+5*P/4+10,484,'← A0…A3 积分窗（各半周期）',{size:10.5,color:C.dim});
      const xp=x0+phT/TAU*P; L(c,x0,y1-16,x0,y2,C.dim,1,[2,3]); L(c,xp,y2-16,xp,y2+2,C.dim,1,[2,3]); if(xp-x0>8) arrow(c,x0,y2-22,xp,y2-22,C.ink,1.2);
      T(c,x0+4,y2-27,`φ = ${(phT*R2D).toFixed(0)}°`,{size:11.5,color:C.ink,mono:true});
      T(c,512,354,`f = ${p.f} MHz　d_max = c/2f = ${R1.toFixed(2)} m`,{size:12,color:C.formula,align:'right',mono:true});
      T(c,512,372,`d = cφ/(4πf) = ${(phT/TAU*R1).toFixed(3)} m`,{size:12,color:C.formula,align:'right',mono:true});
      if(tr>R1) T(c,512,423,`真值 ${tr.toFixed(2)} m > d_max：已折回 ${Math.floor(tr/R1)} 圈${p.dual?'（双频已解开）':''}`,{size:11.5,color:p.dual?C.green:C.amber,align:'right',weight:600}); }
    /* ③ 深度图 */
    card(c,540,8,536,262,'深度图（伪彩：暖 = 近，冷 = 远）','');
    const iw=md.d?208:272, ih=md.d?208:204, ix=556, iy=46; this.imgR={x:ix,y:iy,w:iw,h:ih};
    this.drawDepth(c,ix,iy,iw,ih,true);
    const cw=iw/md.W, ch=ih/md.H; rr(c,ix+su*cw-1,iy+sv*ch-1,Math.max(cw,3)+1,Math.max(ch,3)+1,1,null,C.ink,2);
    const lx=842; for(let k=0;k<64;k++){ c.fillStyle=LUTC[k]; c.fillRect(lx+k*220/64,52,220/64+0.5,10); }
    T(c,lx,76,'0 m',{size:10.5,color:C.dim,mono:true}); T(c,lx+110,76,'1.8',{size:10.5,color:C.dim,mono:true,align:'center'}); T(c,lx+220,76,'3.6 m',{size:10.5,color:C.dim,mono:true,align:'right'});
    const lg=[[1,'无回波 / 超量程'],[2,p.filt?'低置信度（已滤除）':'低置信度（未过滤）'],[3,'过曝饱和']]; if(!md.d) lg.push([4,'飞点（已滤除）']);
    lg.forEach(([k,t],i)=>{ rr(c,lx,92+i*20,12,12,2,STCS[k],C.line2); T(c,lx+20,102+i*20,t,{size:11.5,color:C.sub}); });
    const ly=102+lg.length*20+10; const fps=md.d?(md.W>4?'15 Hz（手册 8×8 ≤ 15 Hz）':'30 Hz（手册 4×4 ≤ 60 Hz）'):'30 fps';
    T(c,lx,ly,md.d?`${md.W}×${md.H} 区 · 每区一个距离`:'64×48 仿真（IMX556 为 640×480）',{size:11.5,color:C.sub});
    T(c,lx,ly+19,'帧率 '+fps,{size:11.5,color:C.sub});
    T(c,lx,ly+38,`有效像素 ${(this.valid*100).toFixed(0)} %`,{size:11.5,color:C.sub});
    T(c,lx,ly+57,`选中 (${su}, ${sv})：${NAMES[this.trueId||0]}`,{size:11.5,color:C.ink});
    if(md.d) T(c,lx,ly+76,`量程估计 ≈ ${this.maxRange(p.amb).toFixed(1)} m（ρ ${p.refl.toFixed(0)}%）`,{size:11.5,color:C.amber});
    T(c,ix,262,'点击图像选择像素',{size:11,color:C.dim});
    /* ④ 点云 */
    card(c,540,278,536,214,'点云：深度图反投影到三维（视角自动摆动）','');
    c.save(); c.beginPath(); c.rect(542,312,532,178); c.clip();
    this.cloud(c,808,420,64,0.55*Math.sin(now*0.35),md.d?(md.W>4?7:10):2.4); c.restore();
    const nv=Math.round(this.valid*g.N); T(c,556,484,md.d?`${g.N} 个区 → ${nv} 个点`:`${nv} 个点`,{size:11,color:C.dim});
    if(!md.d&&!p.filt) T(c,1062,484,'粉 = 飞点（前景 / 背景交界的混合像素）',{size:11,color:C.pink,align:'right'});
    else T(c,1062,484,'墙角多径：直角被“拉圆”；黑球：空洞',{size:11,color:C.dim,align:'right'});
  }
  if(v.hist){ const G=v.hist, c=G.begin(), w=G.w, hh=G.h;
    if(md.d){ const H=this.hist, pl=6, pr=6, pt=16, pb=16, bw=(w-pl-pr)/NB; let mx=8; for(let k=0;k<NB;k++) if(H[k]>mx) mx=H[k]; mx*=1.12;
      const yv=q=>hh-pb-q/mx*(hh-pt-pb);
      c.fillStyle=rgba(C.cyan,0.6); for(let k=0;k<NB;k++){ const y=yv(H[k]); c.fillRect(pl+k*bw,y,Math.max(1,bw-0.4),hh-pb-y); }
      L(c,pl,hh-pb,w-pr,hh-pb,C.line2); const yb=yv(this.hbg); L(c,pl,yb,w-pr,yb,C.amber,1.2,[4,3]);
      T(c,w-pr,Math.max(11,yb-4),`环境光底噪 b̄ ≈ ${this.hbg.toFixed(0)} /bin`,{size:10.5,color:C.amber,align:'right'});
      for(let t=0;t<=32;t+=8){ const x=pl+t/BW*bw; T(c,x,hh-3,t+' ns',{size:10,color:C.dim,align:t?(t===32?'right':'center'):'left',mono:true}); }
      const tt=this.trueR/NSM/BW; if(tt<NB){ const x=pl+tt*bw; L(c,x,pt,x,hh-pb,C.green,1,[2,3]); }
      const xk=pl+this.hpk*bw, okp=this.hsnr>=5; L(c,xk,pt-4,xk,hh-pb,okp?C.ink:C.red,1);
      T(c,clamp(xk+4,pl,w-180),11,okp?`峰 ${(this.hpk*BW).toFixed(2)} ns → ${(this.hpk*BW*NSM).toFixed(3)} m · SNR ${this.hsnr.toFixed(0)}`:`SNR ${this.hsnr.toFixed(1)} < 5：检不出目标`,{size:10.5,color:okp?C.ink:C.red,mono:true});
      T(c,pl,11,'┆绿 = 真值',{size:10,color:C.green}); }
    else{ const A=this.tap1, lw=w*0.36, pb=16, pt=14; let mx=1; for(let k=0;k<4;k++) mx=Math.max(mx,A[k],p.dual?this.tap2[k]:0); mx*=1.1;
      const bwid=lw/4; for(let k=0;k<4;k++){ const x=k*bwid+6, y=hh-pb-A[k]/mx*(hh-pt-pb); rr(c,x,y,bwid-12,hh-pb-y,2,rgba(KC[k],0.75));
        T(c,x+(bwid-12)/2,hh-3,'A'+k,{size:10.5,color:KC[k],align:'center',mono:true}); }
      const yB=hh-pb-this.pB/mx*(hh-pt-pb); L(c,0,yB,lw,yB,C.dim,1,[4,3]);
      const Rr=Math.max(10,Math.min(hh/2-12,w*0.13)), pcx=lw+Rr+14, pcy=hh/2;
      circ(c,pcx,pcy,Rr,null,C.line2); L(c,pcx-Rr-4,pcy,pcx+Rr+4,pcy,C.line); L(c,pcx,pcy-Rr-4,pcx,pcy+Rr+4,C.line);
      T(c,pcx+Rr+2,pcy-3,'I',{size:10,color:C.dim,mono:true}); T(c,pcx+3,pcy-Rr-2,'Q',{size:10,color:C.dim,mono:true});
      const vec=(ph,col)=>{ const ex=pcx+Rr*0.9*Math.cos(ph), ey=pcy-Rr*0.9*Math.sin(ph); arrow(c,pcx,pcy,ex,ey,col,2); };
      if(p.dual) vec(this.ph2,C.pink); vec(this.ph1,C.cyan);
      const tx=pcx+Rr+16; const lines=[[`φ = atan2(A1−A3,A0−A2)`,C.formula],[`  = ${(this.ph1*R2D).toFixed(1)}°`,C.cyan],[`a = ${this.pa.toFixed(0)} e⁻${this.pa<AMIN?'（低于阈值）':''}`,this.pa<AMIN?C.red:C.sub],[`B = ${this.pB.toFixed(0)} e⁻（虚线）`,C.sub]];
      if(p.dual) lines.push([`φ₂ = ${(this.ph2*R2D).toFixed(1)}°（f₂）`,C.pink]);
      const lh=Math.min(17,(hh-6)/lines.length); lines.forEach(([t,col],i)=>T(c,tx,12+i*lh,t,{size:10.5,color:col,mono:true})); } }
  if(v.err){ const G=v.err, c=G.begin(), w=G.w, hh=G.h, pl=34, pr=8, pt=6, pb=14, xr=4, X=d=>pl+d/xr*(w-pl-pr);
    let ms=0.5; for(let d=0.2;d<=xr;d+=0.1){ const s=this.sigma(d,p.amb); if(s[1]) ms=Math.max(ms,s[0]*100); } const ym=clamp(ms*1.3,1,30), mid=pt+(hh-pt-pb)/2, Y=e=>mid-e/ym*(hh-pt-pb)/2;
    L(c,pl,mid,w-pr,mid,C.line2); for(let d=0;d<=xr;d++){ T(c,X(d),hh-2,d+(d===xr?' m':''),{size:10,color:C.dim,align:d===xr?'right':'center',mono:true}); }
    T(c,pl-4,pt+8,'+'+ym.toFixed(ym<3?1:0),{size:10,color:C.dim,align:'right',mono:true}); T(c,pl-4,hh-pb,'−'+ym.toFixed(ym<3?1:0),{size:10,color:C.dim,align:'right',mono:true}); T(c,pl-4,mid+4,'cm',{size:10,color:C.dim,align:'right'});
    const band=(amb,col,dash,fill)=>{ const up=[], dn=[]; for(let d=0.2;d<=xr+1e-6;d+=0.05){ const s=this.sigma(d,amb); if(!s[1]){ if(up.length) break; continue; } up.push([X(d),Y(Math.min(s[0]*100,ym*1.2))]); dn.push([X(d),Y(-Math.min(s[0]*100,ym*1.2))]); }
      if(up.length<2) return; if(fill){ c.beginPath(); up.forEach((q,i)=>i?c.lineTo(q[0],q[1]):c.moveTo(q[0],q[1])); for(let i=dn.length-1;i>=0;i--) c.lineTo(dn[i][0],dn[i][1]); c.closePath(); c.fillStyle=rgba(col,0.12); c.fill(); }
      polyline(c,up,col,1.5,dash); polyline(c,dn,col,1.5,dash); };
    c.save(); c.beginPath(); c.rect(pl,0,w-pl-pr,hh-pb+1); c.clip();
    band(0,C.sub,[4,3],false); band(p.amb,C.cyan,null,true);
    if(md.d){ const mr=this.maxRange(p.amb); if(mr>0&&mr<xr){ L(c,X(mr),pt,X(mr),hh-pb,C.amber,1,[3,3]); T(c,X(mr)-3,pt+9,`最远可检出 ≈ ${mr.toFixed(1)} m`,{size:10,color:C.amber,align:'right'}); } }
    else{ const R1=CL/(2*p.f*1e6); if(R1<xr){ L(c,X(R1),pt,X(R1),hh-pb,C.red,1,[3,3]); T(c,X(R1)+3,pt+9,`d_max ${R1.toFixed(2)} m${p.dual?'（已双频解开）':'：超出即折回'}`,{size:10,color:C.red}); } }
    for(let k=0;k<this.scN;k++){ const d=this.scD[k], e=this.scE[k]; const cl=Math.max(-ym,Math.min(ym,e)); circ(c,X(d),Y(cl),Math.abs(e)>ym?2.6:2,Math.abs(e)>ym?C.red:rgba(C.amber,0.8)); }
    c.restore(); }
};
M.mini=function(c,w,h){ const s=Math.min(w/360,h/170); c.save(); c.translate((w-360*s)/2,(h-170*s)/2); c.scale(s,s); const md=this.md;
  if(md.d) this.drawDepth(c,20,12,146,146,md.W<=4); else this.drawDepth(c,10,25,176,132,false);
  c.save(); c.beginPath(); c.rect(196,0,164,170); c.clip(); this.cloud(c,280,100,40,0.6*Math.sin(performance.now()/1000*0.35),md.d?(md.W>4?4:6):1.6); c.restore();
  c.restore(); };
M.kpis=function(){ return [['模式',this.md.nm],['选中距离',this.measR!==null?this.measR.toFixed(2)+' m':'无效'],['有效像素',(this.valid*100).toFixed(0)+'%']]; };
window.MOD_TOF=M;
})();
