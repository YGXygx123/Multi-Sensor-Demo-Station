'use strict';
/* ===== 气压计模块：压阻膜片 → BMP280 温度补偿 → IIR → 气压测高 ===== */
(function(){
const RATE=26.3, ELEV0=45, PSTD=101325, PA_M=12.01, TCO=1.5, IIR=[1,2,4,8,16], N20=Math.round(RATE*20);
/* BMP280 浮点补偿公式（数据手册）+ 手册示例校准系数；每颗芯片的系数不同 */
const TRIM={T1:27504,T2:26435,T3:-1000,P1:36477,P2:-10685,P3:3024,P4:2855,P5:140,P6:-7,P7:15500,P8:-14600,P9:6000};
function bmpT(adc){ const v1=(adc/16384-TRIM.T1/1024)*TRIM.T2, x=adc/131072-TRIM.T1/8192; return v1+x*x*TRIM.T3; }
function bmpP(adc,tf){ let v1=tf/2-64000, v2=v1*v1*TRIM.P6/32768; v2=v2+v1*TRIM.P5*2; v2=v2/4+TRIM.P4*65536;
  v1=(TRIM.P3*v1*v1/524288+TRIM.P2*v1)/524288; v1=(1+v1/32768)*TRIM.P1; if(v1===0) return 0;
  let p=1048576-adc; p=(p-v2/4096)*6250/v1; v1=TRIM.P9*p*p/2147483648; v2=p*TRIM.P8/32768; return p+(v1+v2+TRIM.P7)/16; }
/* 仿真「芯片内部」：由真实温度 / 气压反推 20 位原始码（二分 + 取整 = ADC 量化） */
function invT(tc){ let lo=0,hi=1048575; for(let i=0;i<26;i++){ const m=(lo+hi)/2; if(bmpT(m)/5120<tc) lo=m; else hi=m; } return Math.round((lo+hi)/2); }
function invP(p,tf){ let lo=0,hi=1048575; for(let i=0;i<26;i++){ const m=(lo+hi)/2; if(bmpP(m,tf)>p) lo=m; else hi=m; } return Math.round((lo+hi)/2); }
const TF25=bmpT(invT(25));
/* 标准大气（对流层），与测高公式严格互逆 */
const pAt=(hh,p0)=>p0*Math.pow(1-hh/44330,5.255);
const hBaro=(p,p0)=>44330*(1-Math.pow(p/p0,1/5.255));
const tauOf=c=>c>1?-1/Math.log(1-1/c)/RATE:0;
const MODES=['室内静止','爬楼梯','乘电梯','驾车过坡'];
const SEQ={1:{vmax:0.45,amax:0.6,seq:[[0,3],[3,2],[6,2],[9,2],[12,2],[15,4],[12,1.5],[9,1.5],[6,1.5],[3,1.5],[0,4]]},
  2:{vmax:2.5,amax:1.0,seq:[[0,4],[27,6],[0,6]]}};
function hill(x){ const s=((x%1400)+1400)%1400; return (s<300||s>1100)?0:16*(1-Math.cos(2*Math.PI*(s-300)/800)); }
/* 空气分子示意点：越高越稀 */
const DOTS=(()=>{ const r=rng(11), out=[]; while(out.length<170){ const x=r(), y=r(); if(r()<0.25+0.75*y) out.push([x,y]); } return out; })();

const M={code:'BARO',navName:'气压计',title:'气压计 · 气压测高',en:'Barometric Altimeter',cat:'定位类',
  summary:'硅膜片感受气压，电桥把形变变成电压；近地面约 −12 Pa/m。相对高度可到分米级，绝对海拔却随天气漂几十米，要靠 QNH 校正。',
  hintA:'爬楼 / 电梯 / 驾车：看估计高度如何跟随真值（虚线 = 真值）',hintB:'26.3 Hz · BMP280 室内导航配置 · 仿真',
  p:{noise:1.3,iirI:4,weather:-0.5,dT:0,mode:1,comp:true,fast:false},
};
M.controls=[
  {type:'slider',key:'noise',label:'噪声 RMS',min:0,max:5,step:0.1,fmt:v=>v.toFixed(1)+' Pa · '+(v/PA_M*100).toFixed(0)+' cm'},
  {type:'slider',key:'iirI',label:'IIR 系数 c',min:0,max:4,step:1,fmt:v=>v?IIR[v]+' · τ '+tauOf(IIR[v]).toFixed(2)+' s':'关闭'},
  {type:'slider',key:'weather',label:'天气漂移',min:-3,max:3,step:0.1,fmt:v=>fmtS(v,1)+' hPa/h'},
  {type:'slider',key:'dT',label:'温度变化 ΔT',min:-15,max:15,step:1,fmt:v=>fmtS(v,0)+' °C'},
  {type:'seg',key:'mode',label:'运动场景',options:['静止','爬楼','电梯','驾车']},
  {type:'toggle',key:'comp',label:'温度补偿（t_fine）'},
  {type:'toggle',key:'fast',label:'天气时间 ×60'},
  {type:'btn',label:'设为零点',primary:true,fn:()=>{M.startZero();toast('静止 1 s 取平均：当前气压记为 p_ref，相对高度归零');}},
  {type:'btn',label:'输入当地 QNH',fn:()=>{M.p0Set=Math.round(M.p0Act/10)*10;toast('已输入 QNH '+(M.p0Set/100).toFixed(1)+' hPa：绝对高度误差降到 1 m 左右');}},
  {type:'btn',label:'导出 CSV',fn:()=>M.exportCsv()},
];
M.pipeline=[
  {n:'膜片 + 电桥',s:'压阻 → 电压',f:String.raw`$\dfrac{V_{out}}{V_{ex}}=\dfrac{\Delta R}{R}\propto p$
硅膜片下是密封真空腔 → 测的是绝对压力`,note:'外界气压把膜片压弯，膜片上的压敏电阻两个变大、两个变小，接成惠斯通电桥。满量程输出只有几十 mV，1 m 高度只对应约 4 µV（A 区为示意值），所以要先放大，再用 20 位 ADC 量化。'},
  {n:'ADC 过采样',s:'20 位原始码',f:String.raw`$\sigma_N=\sigma_1/\sqrt{N}$，过采样 $N=1,2,4,8,16$
BMP280 压力 $\times16$ 全带宽噪声 $\approx1.3\ \mathrm{Pa}$`,note:'同一量连测 N 次取平均，白噪声按 1/√N 下降，代价是转换时间和功耗上升。D 区「压力噪声 RMS」默认 1.3 Pa（BMP280 超高分辨率、全带宽典型值，约 11 cm）；输出分辨率 0.16 Pa。'},
  {n:'温度补偿',s:'先 t_fine 再 p',f:String.raw`$t_{fine}=f(\mathrm{adc}_T;\ T_1\ldots T_3),\quad T=t_{fine}/5120$
$p=g(\mathrm{adc}_P,\ t_{fine};\ P_1\ldots P_9)\ \ \mathrm{Pa}$`,note:'压阻对温度极敏感。本仿真用手册示例系数：关掉补偿再改 ΔT，每 1 °C 约差 150 Pa（≈ 13 m）。补偿后的残余温漂按手册 TCO ±1.5 Pa/K 计。顺序不能反：压力补偿要用温度算出的 t_fine。'},
  {n:'IIR 滤波',s:'系数 c = 关 ~ 16',f:String.raw`$\bar p_k=\dfrac{(c-1)\,\bar p_{k-1}+p_k}{c}$
$\sigma_{out}\approx\sigma\sqrt{1/(2c-1)},\quad \tau\approx(c-\tfrac12)/f_s$`,note:'c 越大越平滑、延迟越大。默认 c = 16（BMP280 推荐的室内导航配置：压力 ×16、IIR 16、26.3 Hz），1.3 Pa 降到约 0.23 Pa，与手册「低带宽 0.2 Pa（1.7 cm）」一致。爬楼时看 B 区青线比真值落后多少。'},
  {n:'气压测高',s:'标准大气公式',f:String.raw`$h=44330\left[1-\left(\dfrac{p}{p_0}\right)^{1/5.255}\right]\ \mathrm{m}$
$\dfrac{\Delta p}{\Delta h}\approx-\rho g\approx-12\ \mathrm{Pa/m}$（近地面）`,note:'每层楼 3 m ≈ 36 Pa，滤波后能清楚分辨楼层。公式是对流层标准大气 p = p₀(1 − h/44330)^5.255 的反函数。'},
  {n:'参考气压',s:'相对 vs 绝对',f:String.raw`相对高度　$p_0=p_{ref}$（零点处的气压）
绝对海拔　$p_0=\mathrm{QNH}$，$\ \Delta h\approx8.3\ \mathrm{m/hPa}\times\Delta p_0$`,note:'相对高度短时可靠；但天气让海平面气压每小时变化零点几 hPa，锋面过境可超过 1 hPa（≈ 8 m）。打开「天气时间 ×60」看零点慢慢漂走；「输入当地 QNH」能把绝对误差从几十米拉回 1 m 左右。长期要靠 GNSS 高度或已知楼层校正。'},
];
M.activeStep=()=>!M.p.comp?2:(M.p.mode===0?(Math.abs(M.absErr||0)>5?5:3):4);
M.init=function(){ this.reset(); };
M.reset=function(){ this.tt=0; this.acc=0; this.h=0; this.vz=0; this.x=0; this.si=0; this.hold=0; this.target=0;
  this.Tdie=25+this.p.dT; this.p0Act=100860; this.p0Set=PSTD; this.ou=0; this.re=true; this.pRef=PSTD; this.zeroH=0;
  this.pc=PSTD; this.pF=PSTD; this.pIn=PSTD; this.adcP=0; this.adcT=0; this.tf=TF25; this.Tm=25; this.hRaw=0; this.hRel=0; this.hAbs=0; this.absErr=0;
  this.rTrue=new Ring(N20); this.rRaw=new Ring(N20); this.rFilt=new Ring(N20); this.rDp=new Ring(Math.round(RATE*10)); this.log=[]; this.startZero(); };
M.startZero=function(){ this.zAcc=0; this.zH=0; this.zN=0; this.zeroing=true; };
M.setMode=function(){ this.h=0; this.vz=0; this.x=0; this.si=0; this.hold=0; this.target=0; this.re=true; };
M.scene=function(v){ this.p.mode=[0,1,3][v]; this.setMode(); };
M.onParam=function(k){ if(k==='mode') this.setMode(); else if(k==='comp') this.re=true; };
M.step=function(dt){ this.acc+=dt; const h_=1/RATE; let n=0;
  while(this.acc>=h_ && n<30){ this.acc-=h_; n++; this.tt+=h_; this.sub(h_); }
  if(this.acc>1) this.acc=0; };
M.motion=function(dt){ const p=this.p;
  if(p.mode===3){ this.x+=14*dt; const hn=hill(this.x); this.vz=(hn-this.h)/dt; this.h=hn; return; }
  if(p.mode===0){ this.h=0; this.vz=0; return; }
  const S=SEQ[p.mode]; if(this.si>=S.seq.length){ this.si=0; this.target=S.seq[0][0]; }
  const e=this.target-this.h;
  if(Math.abs(e)<0.01 && Math.abs(this.vz)<0.02){ this.hold+=dt; if(this.hold>=S.seq[this.si][1]){ this.hold=0; this.si=(this.si+1)%S.seq.length; this.target=S.seq[this.si][0]; } }
  const vd=Math.sign(e)*Math.min(S.vmax,Math.sqrt(1.8*S.amax*Math.abs(e)),2.5*Math.abs(e));
  this.vz+=clamp((vd-this.vz)/dt,-S.amax,S.amax)*dt; this.h+=this.vz*dt; };
M.sub=function(dt){ const p=this.p;
  this.motion(dt);
  /* 环境：芯片温度一阶跟随、海平面气压随天气漂移、行车气流扰动（OU 过程） */
  this.Tdie+=(25+p.dT-this.Tdie)*dt/8;
  this.p0Act+=p.weather*100/3600*dt*(p.fast?60:1);
  const gs=p.mode===3?1.5:0; this.ou+=-this.ou/0.5*dt+gs*Math.sqrt(2*dt/0.5)*gauss();
  const pTrue=pAt(ELEV0+this.h,this.p0Act); this.pIn=pTrue+this.ou+p.noise*gauss();
  /* 芯片：原始码 → t_fine → 补偿气压（+ 残余温漂 TCO） */
  this.adcT=invT(this.Tdie); this.tf=bmpT(this.adcT); this.Tm=this.tf/5120; this.adcP=invP(this.pIn,this.tf);
  this.pc=bmpP(this.adcP,p.comp?this.tf:TF25)+TCO*(this.Tdie-25);
  /* BMP280 片内 IIR */
  const c=IIR[p.iirI]|0||1; if(this.re){ this.pF=this.pc; this.re=false; } else this.pF=(this.pF*(c-1)+this.pc)/c;
  if(this.zeroing){ this.zAcc+=this.pc; this.zH+=this.h; this.zN++; this.pRef=this.zAcc/this.zN; this.zeroH=this.zH/this.zN; if(this.zN>=Math.round(RATE)) this.zeroing=false; }
  this.hRaw=hBaro(this.pc,this.pRef); this.hRel=hBaro(this.pF,this.pRef); this.hAbs=hBaro(this.pF,this.p0Set); this.absErr=this.hAbs-(ELEV0+this.h);
  this.rTrue.push(this.h-this.zeroH); this.rRaw.push(this.hRaw); this.rFilt.push(this.hRel); this.rDp.push(this.pc-this.pRef);
  if(this.log.length<20000) this.log.push([this.tt.toFixed(3),this.pc.toFixed(2),this.pF.toFixed(2),this.Tm.toFixed(2),(this.h-this.zeroH).toFixed(3),this.hRaw.toFixed(3),this.hRel.toFixed(3),this.hAbs.toFixed(2)].join(','));
};
M.sigOut=function(){ const c=IIR[this.p.iirI]||1; return this.p.noise*Math.sqrt(1/(2*c-1)); };
M.exportCsv=function(){ download('baro_sim.csv','t,p_raw_Pa,p_iir_Pa,T_C,h_true_rel_m,h_raw_rel_m,h_iir_rel_m,h_abs_m\n'+this.log.join('\n')); };

M.htmlB=()=>`<div style="display:flex;justify-content:space-between" class="note"><span>补偿后气压 Δp = p − p_ref（未滤波）</span><span>窗口 10 s</span></div>
<div class="strips"><div class="strip"><span class="k" style="color:${C.amber}">Δp</span><div class="cv" data-k="s_dp"></div><span class="v"><span data-r="dp">—</span></span></div></div>
<div class="ro" style="grid-template-columns:repeat(3,minmax(0,1fr))">${RO('p','气压 p','hPa')}${RO('hrel','相对高度','m')}${RO('habs','绝对海拔','m')}${RO('tm','芯片温度','°C','sm')}${RO('sig','滤波后噪声','cm','sm')}${RO('err','绝对误差','m','sm')}</div>
<div class="box grow"><span class="t">相对高度（m，最近 20 s）　<span style="color:${C.sub}">┅ 真值</span>　<span style="color:${C.amber}">■ 未滤波</span>　<span style="color:${C.cyan}">■ IIR 输出</span></span><div class="cv grow" data-k="alt"></div></div>`;
M.readouts=function(){ const s=this.set; if(!s)return;
  s('dp',fmtS(this.pc-this.pRef,1)+' Pa'); s('p',(this.pF/100).toFixed(2)); s('hrel',fmt(this.hRel,2)); s('habs',fmt(this.hAbs,1));
  s('tm',fmt(this.Tm,1)); s('sig',(this.sigOut()/PA_M*100).toFixed(1)); s('err',fmtS(this.absErr,1)); };

function person(c,x,y,col){ circ(c,x,y-27,5,null,col,1.6); L(c,x,y-22,x,y-10,col,1.8); L(c,x,y-10,x-5,y,col,1.8); L(c,x,y-10,x+5,y,col,1.8); L(c,x,y-18,x+8,y-14,col,1.6); rr(c,x+7,y-17,5,7,1,C.cyan); }
function car(c,x,y){ rr(c,x-20,y-14,40,10,3,rgba(C.cyan,0.25),C.cyan,1.4); rr(c,x-11,y-21,20,8,3,null,C.cyan,1.2); circ(c,x-11,y-3,3.5,C.bg2,C.sub,1.4); circ(c,x+11,y-3,3.5,C.bg2,C.sub,1.4); }
function ringRange(rs,minSpan){ let lo=Infinity,hi=-Infinity; rs.forEach(r=>{ for(let k=0;k<r.c;k++){ const v=r.get(k); if(v<lo)lo=v; if(v>hi)hi=v; } });
  if(!isFinite(lo)){ lo=0; hi=1; } const mid=(lo+hi)/2, half=Math.max(hi-lo,minSpan)/2*1.12; return [mid-half,mid+half]; }

M.draw=function(v){
  const A=v.A; if(A){ const c=A.fit(1084,500), p=this.p, tt=performance.now()/1000;
    /* —— 左：高度场景 —— */
    card(c,8,8,540,484,'气压测高 · '+MODES[p.mode],'每升高 1 m 气压约降 12 Pa；相对高度以零点气压 p_ref 为基准');
    const G=440, K=10.6, X0=90, X1=536, Y=hh=>clamp(G-hh*K,66,470);
    c.save(); c.beginPath(); c.rect(X0,62,X1-X0,G-62); c.clip();
    DOTS.forEach(([dx,dy])=>circ(c,X0+dx*(X1-X0),G-(1-dy)*(G-62),1.3,rgba(C.blue,0.35)));
    if(p.mode===3){ const wx=sx=>this.x+(sx-300)*2; const pts=[]; for(let sx=X0;sx<=X1;sx+=4) pts.push([sx,Y(hill(wx(sx)))]);
      c.beginPath(); c.moveTo(X0,G); pts.forEach(q=>c.lineTo(q[0],q[1])); c.lineTo(X1,G); c.closePath(); c.fillStyle=rgba(C.green,0.12); c.fill(); polyline(c,pts,C.green,2);
      car(c,300,Y(this.h)); }
    else{ const bx=150, bw=170; rr(c,bx,Y(30),bw,G-Y(30),4,rgba(C.line2,0.35),C.line2);
      for(let f=0;f<10;f++){ const y=Y(f*3); L(c,bx,y,bx+bw,y,C.line2); T(c,bx+6,y-6,(f+1)+'F',{size:10.5,color:C.dim,mono:true});
        for(let w=0;w<3;w++) rr(c,bx+34+w*24,y-22,14,12,2,rgba(C.blue,0.12)); }
      if(p.mode===2){ rr(c,bx+bw-38,Y(30),30,G-Y(30),2,rgba(C.bg,0.6),C.line2); const y=Y(this.h); rr(c,bx+bw-36,y-28,26,28,2,rgba(C.cyan,0.12),C.cyan,1.4); person(c,bx+bw-26,y,C.ink); }
      else if(p.mode===1){ for(let f=0;f<10;f++){ const y0=Y(f*3), y1=Y(f*3+3), xa=f%2?bx+bw-20:bx+110, xb=f%2?bx+110:bx+bw-20; L(c,xa,y0,xb,y1,rgba(C.sub,0.4),1.2,[3,3]); }
        const fr=this.h/3, fi=Math.floor(fr), t=fr-fi, xa=fi%2?bx+bw-20:bx+110, xb=fi%2?bx+110:bx+bw-20; person(c,lerp(xa,xb,t),Y(this.h),C.ink); }
      else{ rr(c,bx+100,G-16,46,4,1,C.sub); person(c,bx+80,G,C.ink); } }
    c.restore();
    rr(c,X0,G,X1-X0,10,0,rgba(C.sub,0.18)); L(c,X0,G,X1,G,C.sub,1.2);
    /* 标尺 */
    L(c,64,Y(34),64,G,C.line2,1.2); for(let m=0;m<=33;m+=3){ const y=Y(m); L(c,58,y,64,y,C.line2); if(m%6===0) T(c,54,y+4,m+' m',{size:10.5,color:C.dim,align:'right',mono:true}); }
    /* 真值 / 估计 / 零点 */
    const yT=Y(this.h), yE=Y(this.zeroH+this.hRel), yR=Y(this.zeroH+this.hRaw), yZ=Y(this.zeroH), mx=360;
    L(c,X0,yZ,X1,yZ,rgba(C.violet,0.7),1,[6,4]); mathLabel(c,X1-4,yZ-5,'零点 p_ref',13,C.violet,'right');
    L(c,X0,yT,X1,yT,rgba(C.ink,0.55),1,[3,3]);
    circ(c,mx,yR,3,rgba(C.amber,0.8)); L(c,mx-12,yE,mx+40,yE,C.cyan,2.4);
    c.beginPath(); c.moveTo(mx-12,yE); c.lineTo(mx-22,yE-6); c.lineTo(mx-22,yE+6); c.closePath(); c.fillStyle=C.cyan; c.fill();
    const err=(this.zeroH+this.hRel)-this.h; rr(c,400,66,136,92,8,rgba(C.bg,0.85),C.line);
    T(c,410,86,'真值',{size:12,color:C.dim}); T(c,528,86,fmt(this.h-this.zeroH,2)+' m',{size:13,color:C.ink,align:'right',mono:true});
    T(c,410,106,'估计',{size:12,color:C.cyan}); T(c,528,106,fmt(this.hRel,2)+' m',{size:13,color:C.cyan,align:'right',mono:true});
    T(c,410,126,'误差',{size:12,color:C.dim}); T(c,528,126,fmtS(err,2)+' m',{size:13,color:Math.abs(err)>0.5?C.amber:C.green,align:'right',mono:true});
    T(c,410,146,'Δp',{size:12,color:C.dim}); T(c,528,146,fmtS(this.pF-this.pRef,1)+' Pa',{size:13,color:C.amber,align:'right',mono:true});
    const ea=this.absErr, ecol=Math.abs(ea)>3?C.amber:C.green;
    T(c,24,474,`海拔 估 ${fmt(this.hAbs,1)} m · 真 ${fmt(ELEV0+this.h,1)} m`,{size:12.5,color:C.sub});
    T(c,532,474,`绝对误差 ${fmtS(ea,1)} m`,{size:12.5,color:ecol,align:'right',weight:600});
    /* —— 右上：MEMS 压阻膜片 + 电桥 —— */
    card(c,556,8,520,256,'MEMS 压阻膜片 + 惠斯通电桥','膜片下是真空腔 → 测的是绝对压力');
    const fx=580, fw=240, fy=176, dp=this.pIn-this.pRef, d=8+clamp(dp/40,-6,6);
    for(let i=0;i<22;i++){ const x=fx+44+((i*37)%(fw-88)), y=78+((tt*38+i*23)%84); circ(c,x,y,2,rgba(C.blue,0.7)); }
    arrow(c,fx+fw/2,72,fx+fw/2,fy-14,rgba(C.blue,0.8),1.6); T(c,fx+fw/2+8,92,'大气压 p',{size:12,color:C.blue});
    rr(c,fx,fy-2,40,58,2,rgba(C.sub,0.25),C.sub); rr(c,fx+fw-40,fy-2,40,58,2,rgba(C.sub,0.25),C.sub); rr(c,fx,fy+50,fw,12,2,rgba(C.sub,0.25),C.sub);
    rr(c,fx+40,fy+4,fw-80,46,0,C.bg); T(c,fx+fw/2,fy+34,'真空参考腔',{size:11.5,color:C.dim,align:'center'});
    c.beginPath(); c.moveTo(fx+40,fy); c.quadraticCurveTo(fx+fw/2,fy+2*d,fx+fw-40,fy); c.strokeStyle=C.sub; c.lineWidth=4; c.stroke();
    [[0.08,C.red,'+'],[0.36,C.blue,'−'],[0.64,C.blue,'−'],[0.92,C.red,'+']].forEach(([u,col,sg])=>{ const x=fx+40+u*(fw-80), yy=fy+2*d*2*u*(1-u)*1; rr(c,x-7,yy-7,14,5,1,col); T(c,x,yy-11,sg,{size:11,color:col,align:'center',weight:700}); });
    T(c,fx,fy+82,'膜片受压弯曲 → 压敏电阻 R±ΔR（形变已放大）',{size:11.5,color:C.dim});
    const bx=930, by=140, br=56; const nd=[[bx,by-br],[bx+br,by],[bx,by+br],[bx-br,by]];
    [[0,1,C.red,'R1+'],[1,2,C.blue,'R2−'],[2,3,C.red,'R3+'],[3,0,C.blue,'R4−']].forEach(([a,b,col,nm])=>{ const [x1,y1]=nd[a],[x2,y2]=nd[b]; L(c,x1,y1,x2,y2,C.sub,1.4); const mx2=(x1+x2)/2, my2=(y1+y2)/2; circ(c,mx2,my2,6,C.bg2,col,2); T(c,mx2+(mx2>bx?10:-10),my2+(my2>by?14:-6),nm,{size:11,color:col,align:mx2>bx?'left':'right',mono:true}); });
    nd.forEach(([x,y])=>circ(c,x,y,3,C.ink)); mathLabel(c,bx-30,by-br-8,'V_ex 3.3 V',13,C.dim); T(c,bx,by+br+16,'GND',{size:11,color:C.dim,align:'center',mono:true});
    L(c,bx-br,by,bx+br,by,rgba(C.green,0.5),1,[3,3]); mathLabel(c,bx-16,by-6,'V_out',13,C.green);
    const mv=3300*1e-7*this.pIn; mathLabel(c,846,234,'V_out ≈ '+mv.toFixed(3)+' mV',14,C.green); T(c,1064,256,'1 m 高度 ≈ 4 µV（示意值）',{size:11.5,color:C.dim,align:'right'});
    /* —— 右下：数字链路 + 公式 —— */
    card(c,556,274,520,218,'数字链路：原始码 → 补偿 → IIR → 高度',null);
    const ci=IIR[p.iirI]||1, boxes=[['20 位原始码','adc_P '+this.adcP,'adc_T '+this.adcT,C.sub],
      [p.comp?'温度补偿 t_fine':'未补偿！',(this.pc/100).toFixed(2)+' hPa','T '+fmt(this.Tm,1)+' °C',p.comp?C.violet:C.red],
      ['IIR c = '+(ci>1?ci:'关'),(this.pF/100).toFixed(2)+' hPa','σ '+this.sigOut().toFixed(2)+' Pa',C.cyan],
      ['测高',fmt(this.hRel,2)+' m','τ '+tauOf(ci).toFixed(2)+' s',C.green]];
    boxes.forEach(([t1,t2,t3,col],i)=>{ const x=572+i*124; rr(c,x,312,108,64,8,rgba(col,0.08),col,i===1&&!p.comp?2:1);
      T(c,x+54,330,t1,{size:12,color:col,align:'center',weight:600}); T(c,x+54,350,t2,{size:12.5,color:C.ink,align:'center',mono:true}); T(c,x+54,367,t3,{size:11.5,color:C.sub,align:'center',mono:true});
      if(i<3) arrow(c,x+110,344,x+122,344,C.dim,1.4); });
    let fxp=mathLabel(c,576,412,'h = 44330 [1 − (p / p₀)',18); c.font='13px "Cambria Math", serif'; c.fillStyle=C.formula; c.textAlign='left'; c.fillText('1/5.255',fxp+1,402); fxp+=c.measureText('1/5.255').width+3; mathLabel(c,fxp,412,']',18);
    T(c,1062,412,'近地面 ≈ −12 Pa/m',{size:12,color:C.sub,align:'right'});
    T(c,576,436,`相对高度：p₀ = p_ref = ${(this.pRef/100).toFixed(2)} hPa（零点气压）`,{size:12.5,color:C.violet});
    T(c,576,456,`绝对海拔：p₀ = QNH，设定 ${(this.p0Set/100).toFixed(2)} / 当天 ${(this.p0Act/100).toFixed(2)} hPa`,{size:12.5,color:ecol});
    T(c,576,477,p.comp?`1 hPa 设错 ≈ 8.3 m；天气 ${fmtS(p.weather,1)} hPa/h${p.fast?'（×60 加速）':''}`:`温度补偿已关：每 1 °C ≈ 150 Pa ≈ 13 m`,{size:12,color:p.comp?C.dim:C.red});
  }
  if(v.s_dp){ const r=this.rDp; let m=3; for(let k=0;k<r.c;k++) m=Math.max(m,Math.abs(r.get(k))); drawStrip(v.s_dp,r,C.amber,m*1.1); }
  if(v.alt){ const [lo,hi]=ringRange([this.rTrue,this.rFilt],1.5); const g=v.alt;
    drawSeries(g,[{ring:this.rRaw,color:rgba(C.amber,0.55),w:1},{ring:this.rTrue,color:C.sub,dash:[4,4],w:1.4},{ring:this.rFilt,color:C.cyan,w:1.8}],{min:lo,max:hi,labels:[fmt(hi,1)+' m',fmt(lo,1)+' m']}); }
};
M.mini=function(c,w,h){ const s=Math.min(w/360,h/170); c.save(); c.translate((w-360*s)/2,(h-170*s)/2); c.scale(s,s);
  const G=150, K=3.6, Y=hh=>clamp(G-hh*K,14,G);
  rr(c,24,Y(30),70,G-Y(30),3,rgba(C.line2,0.35),C.line2); for(let f=1;f<10;f++) L(c,24,Y(f*3),94,Y(f*3),C.line2);
  L(c,14,G,104,G,C.sub,1.2); L(c,14,Y(this.h),104,Y(this.h),rgba(C.ink,0.6),1,[3,3]);
  const yE=Y(this.zeroH+this.hRel); L(c,60,yE,110,yE,C.cyan,2.2); circ(c,59,yE,3.5,C.cyan);
  const [lo,hi]=ringRange([this.rTrue,this.rFilt],1.5);
  [[this.rTrue,C.sub,[4,4]],[this.rFilt,C.cyan,null]].forEach(([r,col,dash])=>{ const pts=[]; for(let k=0;k<r.c;k++) pts.push([130+210*(k+r.n-r.c)/(r.n-1),146-(r.get(k)-lo)/(hi-lo)*124]); polyline(c,pts,col,1.4,dash); });
  T(c,340,18,fmt(hi,1)+' m',{size:10.5,color:C.dim,align:'right',mono:true}); T(c,340,164,fmt(lo,1)+' m',{size:10.5,color:C.dim,align:'right',mono:true});
  c.restore(); };
M.kpis=function(){ return [['相对高度',fmt(this.hRel,2)+' m'],['气压',(this.pF/100).toFixed(2)+' hPa'],['绝对误差',fmtS(this.absErr,1)+' m']]; };
window.MOD_BARO=M;
})();
