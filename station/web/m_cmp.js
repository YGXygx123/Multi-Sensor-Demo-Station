'use strict';
/* ===== 电子罗盘：倾角补偿航向（NED 坐标系） ===== */
(function(){
const INC=48.6*D2R, B=47.9, G=9.81;
const M={code:'CMP',navName:'电子罗盘',title:'电子罗盘',en:'Tilt-compensated eCompass',cat:'姿态类',
  summary:'校准后的磁力计 + 加速度计：先用重力求出倾斜，再把磁场投影回水平面求航向。不做倾角补偿，设备一歪航向就跑偏。',
  hintA:'拖动 D 区倾斜滑块，对比补偿前后两根指针',hintB:'50 Hz · 仿真',
  p:{roll:22,pitch:-14,decl:-6,thr:15,ref:0,comp:true,showU:true,spin:true,ahrs:false},
};
M.controls=[
  {type:'slider',key:'roll',label:'设备 roll φ',min:-45,max:45,step:0.5,fmt:v=>fmt(v)+'°'},
  {type:'slider',key:'pitch',label:'设备 pitch θ',min:-45,max:45,step:0.5,fmt:v=>fmt(v)+'°'},
  {type:'slider',key:'decl',label:'磁偏角 D',min:-20,max:20,step:0.5,fmt:v=>fmt(v)+'°'},
  {type:'slider',key:'thr',label:'干扰告警阈值',min:5,max:30,step:1,fmt:v=>'±'+v+'%'},
  {type:'seg',key:'ref',label:'航向参考',options:['磁北','真北']},
  {type:'toggle',key:'comp',label:'倾角补偿'},
  {type:'toggle',key:'showU',label:'显示未补偿指针'},
  {type:'toggle',key:'spin',label:'航向自动转动'},
  {type:'btn',label:'水平校零',primary:true,fn:()=>{M.p.roll=0;M.p.pitch=0;syncControls(M);}},
  {type:'btn',label:'注入磁干扰 5 s',fn:()=>{M.dist=5;toast('已注入 5 s 磁干扰');}},
  {type:'btn',label:'摇摆演示',fn:()=>{M.wobble=!M.wobble;toast(M.wobble?'设备开始自动摇摆':'已停止摇摆');}},
];
M.pipeline=[
  {n:'磁力计校准',s:'去硬铁 / 软铁',f:String.raw`$\mathbf m=W^{-1}(\mathbf m_{\mathrm{raw}}-\mathbf V)$`,note:'见磁力计模块。本模块假设磁力计已校准。'},
  {n:'求 roll / pitch',s:'由加速度计',f:String.raw`$\varphi=\operatorname{atan2}(-f_y,-f_z)$
$\theta=\operatorname{atan2}(f_x,\sqrt{f_y^2+f_z^2})$`,note:'NED 机体系下静止时比力 f = (0, 0, −g)。加速度计只能求两轴倾角。'},
  {n:'投影回水平面',s:'倾角补偿',f:String.raw`$\mathbf m_h=R_y(\theta)\,R_x(\varphi)\,\mathbf m_{\mathrm{body}}$`,note:'把机体系磁场旋转回水平面，消除倾斜对航向的影响。'},
  {n:'atan2 求航向',s:'磁北',f:String.raw`$\psi_{\mathrm{mag}}=\operatorname{atan2}(-m_{h,y},m_{h,x})$
未补偿　$\psi_u=\operatorname{atan2}(-m_y,m_x)$`,note:'琥珀色虚线指针 = 未补偿结果；倾斜越大、磁倾角越大，误差越大。'},
  {n:'加磁偏角',s:'真北航向',f:String.raw`$\psi_{\mathrm{true}}=\psi_{\mathrm{mag}}+D$`,note:'磁偏角 D 因地而异、逐年变化，可由 WMM 模型或 NOAA 计算器查得。'},
];
M.activeStep=()=>M.p.ref===1?4:(M.p.comp?3:3);
M.init=function(){ this.reset(); };
M.reset=function(){ this.tt=0; this.psi=87; this.dist=0; this.wobble=false; this.hc=new Ring(300); this.hu=new Ring(300); this.acc=0; this.compute(); };
M.scene=function(){};
M.compute=function(){ const p=this.p; let r=p.roll, pt=p.pitch; if(this.wobble){ r+=20*Math.sin(this.tt*1.4); pt+=15*Math.sin(this.tt*1.1+1); } this.rN=r; this.pN=pt;
  const R=M3.euler(r*D2R,pt*D2R,this.psi*D2R); const RT=M3.T(R); const mE=[B*Math.cos(INC),0,B*Math.sin(INC)];
  let mb=M3.mul(RT,mE); if(this.dist>0) mb=V3.add(mb,[14*Math.sin(this.tt*4),12,-9]); mb=mb.map(v=>v+gauss()*0.3);
  const f=M3.mul(RT,[0,0,-G]).map(v=>v+gauss()*0.03);
  const phi=Math.atan2(-f[1],-f[2]), th=Math.atan2(f[0],Math.hypot(f[1],f[2]));
  const mh=M3.mul(M3.mm(M3.ry(th),M3.rx(phi)),mb);
  this.f=f; this.mb=mb; this.phi=phi*R2D; this.th=th*R2D;
  this.hC=wrap360(Math.atan2(-mh[1],mh[0])*R2D); this.hU=wrap360(Math.atan2(-mb[1],mb[0])*R2D);
  this.norm=V3.norm(mb); this.incl=Math.atan2(mh[2],Math.hypot(mh[0],mh[1]))*R2D;
  this.alarm=Math.abs(this.norm-B)/B*100>p.thr || Math.abs(this.incl-48.6)/48.6*100>p.thr; };
M.step=function(dt){ this.acc+=dt; while(this.acc>0.02){ this.acc-=0.02; this.tt+=0.02; if(this.p.spin) this.psi=wrap360(87+40*Math.sin(this.tt*0.15)); if(this.dist>0) this.dist-=0.02; this.compute();
  this._k=(this._k||0)+1; if(this._k%2===0){ this.hc.push(this.hC); this.hu.push(this.hU); } } };
M.heading=function(){ const h0=this.p.comp?this.hC:this.hU; return wrap360(h0+(this.p.ref?this.p.decl:0)); };
function dirName(a){ return ['北','东北','东','东南','南','西南','西','西北'][Math.round(wrap360(a)/45)%8]; }
function dial(c,cx,cy,R,needles){ circ(c,cx,cy,R,C.bg,C.line2,2);
  for(let d=0;d<360;d+=10){ const a=d*D2R, Lg=d%30===0?14:7; L(c,cx+(R-4)*Math.sin(a),cy-(R-4)*Math.cos(a),cx+(R-4-Lg)*Math.sin(a),cy-(R-4-Lg)*Math.cos(a),d%30===0?C.sub:C.line2,d%30===0?2:1); }
  [[0,'N'],[90,'E'],[180,'S'],[270,'W']].forEach(([d,n])=>{ const a=d*D2R; T(c,cx+(R-36)*Math.sin(a),cy-(R-36)*Math.cos(a)+6,n,{size:Math.max(12,R/9),color:n==='N'?C.red:C.ink,align:'center',weight:700}); });
  if(R>100)[30,60,120,150,210,240,300,330].forEach(d=>{ const a=d*D2R; T(c,cx+(R-34)*Math.sin(a),cy-(R-34)*Math.cos(a)+4,String(d),{size:Math.max(10,R/16),color:C.dim,align:'center',mono:true}); });
  needles.forEach(([ang,col,w,dash])=>{ const a=ang*D2R, Ln=R*0.72; c.lineCap='round'; L(c,cx-Ln*0.25*Math.sin(a),cy+Ln*0.25*Math.cos(a),cx+Ln*Math.sin(a),cy-Ln*Math.cos(a),col,w,dash?[6,5]:null); c.lineCap='butt'; });
  circ(c,cx,cy,Math.max(4,R/30),C.ink); }
M.htmlB=()=>`<div class="ro" style="grid-template-columns:repeat(3,minmax(0,1fr))">${RO('hm','磁北航向（补偿）','°')}${RO('ht','真北航向','°')}${RO('err','未补偿误差','°')}${RO('r','roll φ（加速度计）','°','sm')}${RO('p','pitch θ（加速度计）','°','sm')}${RO('n','|m|','µT','sm')}</div>
<div class="box grow"><span class="t">航向随时间（最近 12 s）　<span style="color:${C.cyan}">■ 补偿后</span>　<span style="color:${C.amber}">■ 未补偿</span></span><div class="cv grow" data-k="hist"></div></div>
<div class="status ok" data-st="1"><span class="dot"></span><span data-r="st">—</span></div>`;
M.mounted=function(root){ this.stEl=root.querySelector('[data-st]'); };
M.readouts=function(){ const s=this.set; if(!s)return; s('hm',this.hC.toFixed(1)); s('ht',wrap360(this.hC+this.p.decl).toFixed(1)); s('err',Math.abs(wrap180(this.hU-this.hC)).toFixed(1));
  s('r',fmt(this.phi)); s('p',fmt(this.th)); s('n',this.norm.toFixed(1));
  s('st',this.alarm?`磁干扰告警：|m| = ${this.norm.toFixed(1)} µT 或磁倾角 ${this.incl.toFixed(1)}° 偏离参考超过 ±${this.p.thr}%`:`磁场正常：|m| 与磁倾角均在本地参考 ±${this.p.thr}% 以内`);
  if(this.stEl) this.stEl.className='status '+(this.alarm?'warn':'ok'); };
M.draw=function(v){
  const A=v.A; if(A){ const c=A.fit(1084,510); const hd=this.heading();
    const ns=[]; if(this.p.showU) ns.push([wrap360(this.hU+(this.p.ref?this.p.decl:0)),C.amber,3,true]); ns.push([hd,this.p.comp?C.cyan:C.amber,5,false]);
    dial(c,270,240,220,ns); rr(c,190,318,160,64,10,rgba(C.bg,0.85)); T(c,270,354,hd.toFixed(1).padStart(5,'0')+'°',{size:32,color:C.ink,align:'center',weight:600,mono:true});
    T(c,270,376,(this.p.ref?'真北':'磁北')+'航向 · '+dirName(hd),{size:13,align:'center'});
    L(c,20,490,48,490,C.cyan,4); T(c,56,495,'倾角补偿后 '+this.hC.toFixed(1)+'°',{size:13,color:C.ink});
    L(c,250,490,278,490,C.amber,3,[6,5]); T(c,286,495,`未补偿 ${this.hU.toFixed(1)}°（误差 ${Math.abs(wrap180(this.hU-this.hC)).toFixed(1)}°）`,{size:13,color:C.ink});
    /* 倾斜示意 */
    const tx=560, ty=30; rr(c,tx,ty-22,514,250,10,C.bg2,C.line); T(c,tx+18,ty+6,'设备倾斜示意',{size:15,color:C.ink,weight:600});
    const R=M3.euler(this.rN*D2R,this.pN*D2R,0); const cx=tx+200, cy=ty+135, s=95;
    const quad=(Rm,col,fill,dash)=>{ const pts=[[1,0.7,0],[1,-0.7,0],[-1,-0.7,0],[-1,0.7,0]].map(p=>{ const q=M3.mul(Rm,p); return proj([q[0],q[1],-q[2]],cx,cy,s); }); c.beginPath(); pts.forEach((p,i)=>i?c.lineTo(p[0],p[1]):c.moveTo(p[0],p[1])); c.closePath(); if(fill){c.fillStyle=fill;c.fill();} c.setLineDash(dash||[]); c.strokeStyle=col; c.lineWidth=1.5; c.stroke(); c.setLineDash([]); };
    quad(M3.I(),C.dim,null,[5,4]); quad(R,C.cyan,rgba(C.cyan,0.12));
    const nose=M3.mul(R,[1.25,0,0]); const np=proj([nose[0],nose[1],-nose[2]],cx,cy,s), o=proj([0,0,0],cx,cy,s); arrow(c,o[0],o[1],np[0],np[1],C.cyan,2); T(c,np[0]+6,np[1],'机头 x',{size:11,color:C.cyan});
    arrow(c,cx,cy-10,cx,cy+80,C.red,2); T(c,cx-8,cy+76,'g',{size:13,color:C.red,align:'right',mono:true});
    T(c,tx+18,ty+30,'虚线 = 水平面　青色 = 设备平面　红 = 重力',{size:11.5,color:C.dim});
    T(c,tx+400,ty+120,'roll φ',{size:12}); T(c,tx+400,ty+142,fmt(this.rN)+'°',{size:18,color:C.ink,mono:true}); T(c,tx+400,ty+172,'pitch θ',{size:12}); T(c,tx+400,ty+194,fmt(this.pN)+'°',{size:18,color:C.ink,mono:true});
    /* 磁偏角 */
    const dx=560, dy=270; rr(c,dx,dy,514,230,10,C.bg2,C.line); T(c,dx+18,dy+28,'磁北 → 真北',{size:15,color:C.ink,weight:600});
    const ox=dx+140, oy=dy+160; [[0,C.ink,'真北',this.p.decl<0?'left':'right'],[this.p.decl,C.amber,'磁北',this.p.decl<0?'right':'left']].forEach(([ang,col,lab,al])=>{ const a=ang*D2R; L(c,ox,oy,ox+95*Math.sin(a),oy-95*Math.cos(a),col,2); T(c,ox+100*Math.sin(a)+(al==='left'?8:-8),oy-100*Math.cos(a),lab,{size:12,color:col,align:al}); });
    if(Math.abs(this.p.decl)>0.5){ c.beginPath(); c.arc(ox,oy,60,-Math.PI/2,-Math.PI/2+this.p.decl*D2R,this.p.decl<0); c.strokeStyle=C.sub; c.lineWidth=1; c.stroke(); T(c,ox+(this.p.decl<0?-14:14),oy-66,'D',{size:12,color:C.sub,align:'center',mono:true}); }
    mathLabel(c,dx+270,dy+80,'ψ_true = ψ_mag + D',17); T(c,dx+270,dy+108,'D = 磁偏角，因地而异、逐年变化',{size:12.5});
    T(c,dx+270,dy+130,`当前 D = ${fmt(this.p.decl)}°（${this.p.decl<0?'偏西':'偏东'}）`,{size:12.5}); T(c,dx+270,dy+164,'真北航向',{size:12,color:C.dim}); T(c,dx+270,dy+194,wrap360(this.hC+this.p.decl).toFixed(1)+'°',{size:24,color:C.ink,weight:600,mono:true});
  }
  if(v.hist) drawSeries(v.hist,[{ring:this.hu,color:C.amber,dash:[4,3],w:1.4},{ring:this.hc,color:C.cyan,w:1.8}],{min:0,max:180,labels:['180°','0°']});
};
M.mini=function(c,w,h){ const R=Math.min(w,h)*0.44; dial(c,w/2,h/2,R,[[this.hU,C.amber,2,true],[this.hC,C.cyan,3,false]]); };
M.kpis=function(){ return [['航向',this.hC.toFixed(1)+'°'],['真北',wrap360(this.hC+this.p.decl).toFixed(1)+'°'],['补偿误差',Math.abs(wrap180(this.hU-this.hC)).toFixed(1)+'°']]; };
window.MOD_CMP=M;
})();
