'use strict';
/* ===== 单目相机：针孔投影、畸变、特征点、对极线、单目 VO 尺度漂移 ===== */
(function(){
const IW=1280, IH=720;
const M={code:'CAM',navName:'单目相机',title:'单目相机',en:'Monocular Camera',cat:'感知类',
  summary:'针孔模型把 3D 点投影成像素：内参决定「怎么成像」，外参决定「从哪儿看」。单目能恢复运动方向，但恢复不了绝对尺度。',
  hintA:'左：成像几何　右：算法在画面上的叠加',hintB:'30 fps · 1280×720 · 仿真',
  p:{f:909,k1:-0.28,noise:2,maxF:500,mode:0,feat:true,match:true,epi:false,undist:false},
};
M.controls=[
  {type:'slider',key:'f',label:'焦距 f',ref:'≈Gemini',refTip:'Gemini 彩色 640×480 实测 fx = 454.74 px（SDK 读取）；本页画面 1280×720，按 2 倍缩放估算约 909 px',min:300,max:1500,step:1,fmt:v=>v.toFixed(0)+' px'},
  {type:'slider',key:'k1',label:'径向畸变 k1',min:-0.6,max:0.6,step:0.01,fmt:v=>fmt(v,2)},
  {type:'slider',key:'noise',label:'图像噪声',min:0,max:10,step:0.5,fmt:v=>v.toFixed(1)},
  {type:'slider',key:'maxF',label:'特征点上限',min:50,max:1000,step:10,fmt:v=>v.toFixed(0)},
  {type:'seg',key:'mode',label:'模式',options:['视觉里程计','棋盘格标定']},
  {type:'toggle',key:'feat',label:'显示特征点'},
  {type:'toggle',key:'match',label:'显示匹配线'},
  {type:'toggle',key:'epi',label:'显示对极线'},
  {type:'btn',label:'去畸变对比',primary:true,fn:()=>{M.p.undist=!M.p.undist;toast(M.p.undist?'画面已去畸变（直线恢复为直线）':'恢复原始畸变画面');}},
  {type:'btn',label:'采集标定图',fn:()=>{M.nCal++;M.p.mode=1;syncControls(M);toast('已采集第 '+M.nCal+' 张棋盘格图');}},
  {type:'btn',label:'重置轨迹',fn:()=>{M.dist=0;M.traj=[];M.est=[];M.estPos=[0,0];}},
];
M.pipeline=[
  {n:'图像采集',s:'灰度化',f:String.raw`$I(u,v)\in[0,255]$`,note:'仿真器用真值相机位姿渲染场景中的箱体、车道线与地面纹理点。'},
  {n:'去畸变',s:'K, k1 k2 p1 p2',f:String.raw`$x_d=x(1+k_1r^2+k_2r^4)+2p_1xy+p_2(r^2+2x^2)$
$r^2=x^2+y^2$`,note:'k1 < 0 为桶形畸变（直线向外鼓），k1 > 0 为枕形。点「去畸变对比」观察车道线恢复为直线。'},
  {n:'特征提取',s:'ORB / FAST',f:String.raw`FAST　圆周 16 像素中连续 $N$ 个比中心亮或暗
ORB = FAST 角点 + 方向 + rBRIEF 描述子`,note:'绿圈为检测到的特征点；图像噪声越大，可稳定检测的点越少。'},
  {n:'特征匹配',s:'描述子 / 光流',f:String.raw`汉明距离最小的描述子配对
比值检验 + RANSAC 剔除外点`,note:'绿线连接本帧与上一帧的同一特征点，长度体现运动。'},
  {n:'本质矩阵 E',s:'对极约束',f:String.raw`$\mathbf x_2^\mathsf{T} E\mathbf x_1=0,\quad E=[\mathbf t]_\times R$
五点法 + RANSAC 求 $E$`,note:'打开「显示对极线」：前进运动时所有对极线汇聚于极点（运动方向）。'},
  {n:'恢复 R, t',s:'t 只有方向',f:String.raw`$E=U\operatorname{diag}(1,1,0)V^\mathsf{T}\ \Rightarrow$ 4 组 $(R,\mathbf t)$
用正深度检验选出唯一解`,note:'由 E 只能恢复平移方向，模长未知——这就是单目的尺度不确定性。'},
  {n:'三角化',s:'3D 地图点',f:String.raw`$s[u\ v\ 1]^\mathsf{T}=K[R\mid\mathbf t][X\ Y\ Z\ 1]^\mathsf{T}$
两帧观测联立最小二乘求 $\mathbf X$`,note:'B 区轨迹：形状正确，但尺度会随距离逐渐漂移（青线比真值短）。'},
];
M.activeStep=()=>M.p.mode===1?1:6;
M.init=function(){ this.reset(); };
M.reset=function(){ this.tt=0; this.dist=0; this.traj=[]; this.est=[]; this.estPos=[0,0]; this.nCal=0; const r=rng(11);
  this.pts=[]; for(let i=0;i<900;i++){ const seg=Math.floor(r()*6); if(seg<3){ this.pts.push([r()*16-8,0,r()*60]); } else { const b=Math.floor(r()*4); const bx=[-5,4,-4.5,5][b], bz=[12,22,34,46][b]; this.pts.push([bx+(r()-0.5)*2.4,r()*2.2,bz+(r()-0.5)*0.2-1.2]); } }
  this.boxes=[[-5,12,2.4,2.2],[4,22,2.4,2.2],[-4.5,34,2.4,2.2],[5,46,2.4,2.2]]; this.pose=this.poseAt(0); this.prev=this.pose; };
M.scene=function(){};
M.poseAt=function(t){ const z=t*5, x=1.2*Math.sin(t*0.3), yaw=0.12*Math.cos(t*0.3); return {x,z,yaw}; };
M.step=function(dt){ this.tt+=dt; this.prev=this.pose; this.pose=this.poseAt(this.tt); const d=Math.hypot(this.pose.x-this.prev.x,this.pose.z-this.prev.z); this.dist+=d;
  this._acc=(this._acc||0)+dt; if(this._acc>0.2){ this._acc=0; this.traj.push([this.pose.x,this.dist]); const sc=1/(1+0.004*this.dist); const last=this.est.length?this.est[this.est.length-1]:[0,0];
    const tl=this.traj.length; const dx=tl>1?(this.traj[tl-1][0]-this.traj[tl-2][0]):0, dz=tl>1?(this.traj[tl-1][1]-this.traj[tl-2][1]):0; this.est.push([last[0]+dx*sc+gauss()*0.01,last[1]+dz*sc]); if(this.traj.length>400){this.traj.shift();this.est.shift();} } };
/* 世界坐标 (x 右, y 上, z 前) → 像素，含畸变 */
M.project=function(P,pose,undist){ const p=this.p; const dx=P[0]-pose.x, dy=P[1]-1.3, dz=(P[2]+Math.ceil((pose.z-5-P[2])/60)*60)-pose.z;
  const c=Math.cos(pose.yaw), s=Math.sin(pose.yaw); const xc=c*dx-s*dz, zc=s*dx+c*dz; if(zc<0.5) return null;
  let x=xc/zc, y=-dy/zc; if(x*x+y*y>1.0) return null; if(!undist){ const r2=x*x+y*y; const fct=1+p.k1*r2+0.09*r2*r2; x*=fct; y*=fct; }
  const u=p.f*x+IW/2, v=p.f*y+IH/2; if(u<-50||u>IW+50||v<-50||v>IH+50) return null; return [u,v,zc]; };
M.htmlB=()=>`<div class="ro" style="grid-template-columns:repeat(3,minmax(0,1fr))">${RO('fx','fx = fy','px','sm')}${RO('cc','cx, cy','','sm')}${RO('k','k1, k2','','sm')}${RO('nf','特征点','')}${RO('nm','匹配','')}${RO('re','重投影误差','px')}</div>
<div class="box grow"><span class="t">视觉里程计轨迹（俯视）　<span style="color:${C.sub}">┄ 真值</span>　<span style="color:${C.cyan}">— 单目估计</span>　<span data-r="scale"></span></span><div class="cv grow" data-k="traj"></div></div>`;
M.readouts=function(){ const s=this.set; if(!s)return; s('fx',this.p.f.toFixed(0)); s('cc','640, 360'); s('k',fmt(this.p.k1,2)+', 0.09'); s('nf',String(this.nf||0)); s('nm',String(this.nm||0));
  const re=this.p.mode===1?(0.6/Math.sqrt(this.nCal+1)+this.p.noise*0.03):(0.18+this.p.noise*0.06); s('re',re.toFixed(2)); s('scale',`尺度因子 ≈ ${(1/(1+0.004*this.dist)).toFixed(2)}`); };
M.draw=function(v){
  const A=v.A; if(A){ const c=A.fit(1084,486); const p=this.p;
    card(c,8,8,430,470,'针孔投影模型','点 P 运动时，像素 v 随之变化；改焦距 f 看投影缩放');
    const O=[80,300], fpx=110*p.f/912; const planeX=O[0]+fpx; rr(c,planeX-4,150,8,260,2,rgba(C.cyan,0.15),C.cyan); T(c,planeX,432,'成像平面',{size:12,color:C.cyan,align:'center'});
    L(c,O[0],O[1],420,O[1],C.line2,1,[4,4]); T(c,422,O[1]+4,'Z',{size:12});
    const tt=performance.now()/1000; const Py=40+35*Math.sin(tt*0.8), Pz=230+60*Math.cos(tt*0.5); const P=[O[0]+Pz,O[1]-Py];
    L(c,O[0],O[1],P[0],P[1],C.amber,1.5); const k=fpx/Pz; const iy=O[1]-Py*k; circ(c,planeX,iy,5,C.amber); T(c,planeX+10,iy-6,'v',{size:12,color:C.amber,mono:true});
    circ(c,P[0],P[1],7,rgba(C.amber,0.3),C.amber,2); T(c,P[0]-8,P[1]-14,'P (Y, Z)',{size:12,color:C.amber,align:'right',mono:true});
    circ(c,O[0],O[1],5,C.ink); T(c,O[0],O[1]+22,'O 光心',{size:12,color:C.ink,align:'center'});
    L(c,O[0],336,planeX,336,C.sub); L(c,O[0],331,O[0],341,C.sub); L(c,planeX,331,planeX,341,C.sub); T(c,(O[0]+planeX)/2,356,'f',{size:12,align:'center'});
    const Ym=Py/40, Zm=Pz/40, vpx=p.f*Ym/Zm; T(c,26,446,`Y = ${Ym.toFixed(2)} m   Z = ${Zm.toFixed(2)} m`,{size:12.5,mono:true}); mathFraction(c,26,465,'v − c_y =','f Y','Z',13,` = ${vpx.toFixed(0)} px`);
    /* 相机画面 */
    const vx=456; card(c,vx,8,620,470,p.mode===1?'相机画面：棋盘格标定':'相机画面（仿真场景）',p.mode===1?'红圈 = 检测到的角点（张正友法）':'绿圈 = ORB 特征点，线 = 与上一帧的匹配');
    const fx=vx+18, fy=72, fw=584, fh=328, s=fw/IW; rr(c,fx,fy,fw,fh,4,C.bg,C.line2);
    c.save(); c.beginPath(); c.rect(fx,fy,fw,fh); c.clip(); c.translate(fx,fy); c.scale(s,s);
    const und=p.undist; const pose=this.pose; const pf=this.poseAt(Math.max(0,this.tt-0.3));
    const seg3=(a,b,col,w,dash)=>{ c.beginPath(); let st=false; for(let i=0;i<=24;i++){ const t=i/24; const q=this.project([lerp(a[0],b[0],t),lerp(a[1],b[1],t),lerp(a[2],b[2],t)],pose,und); if(q){ st?c.lineTo(q[0],q[1]):c.moveTo(q[0],q[1]); st=true; } else st=false; } c.setLineDash(dash||[]); c.strokeStyle=col; c.lineWidth=w/s; c.stroke(); c.setLineDash([]); };
    if(p.mode===0){
      [-2,2].forEach(x=>seg3([x,0,pose.z+0.6],[x,0,pose.z+50],C.sub,1.2,x<0?null:[8,8])); [-8,8].forEach(x=>seg3([x,0,pose.z+0.6],[x,0,pose.z+50],C.line2,1));
      this.boxes.forEach(([bx,bz,w,hb])=>{ const x0=bx-w/2,x1=bx+w/2,z0=bz-w/2,z1=bz+w/2; for(const off of [0]){ const E=[[[x0,0,z0],[x1,0,z0]],[[x0,hb,z0],[x1,hb,z0]],[[x0,0,z0],[x0,hb,z0]],[[x1,0,z0],[x1,hb,z0]],[[x0,hb,z0],[x0,hb,z1]],[[x1,hb,z0],[x1,hb,z1]],[[x0,0,z0],[x0,0,z1]],[[x1,0,z0],[x1,0,z1]],[[x0,0,z1],[x0,hb,z1]],[[x1,0,z1],[x1,hb,z1]],[[x0,hb,z1],[x1,hb,z1]]];
        E.forEach(([a,b])=>seg3(a,b,C.sub,1.3)); } });
      let nf=0, nm=0; const maxF=Math.round(p.maxF*clamp(1-p.noise*0.07,0.2,1)); const ep=(()=>{ const dx=pose.x-pf.x, dz=pose.z-pf.z; const cc=Math.cos(pose.yaw), sn=Math.sin(pose.yaw); const xc=cc*dx-sn*dz, zc=sn*dx+cc*dz; return zc>1e-4?[p.f*xc/zc+IW/2,IH/2]:null; })();
      for(const P of this.pts){ if(nf>=maxF) break; const q=this.project(P,pose,und); if(!q||q[2]>32) continue; nf++;
        if(p.epi&&ep&&nf%3===0) L(c,ep[0],ep[1],q[0]+(q[0]-ep[0])*0.4,q[1]+(q[1]-ep[1])*0.4,rgba(C.violet,0.35),1/s);
        const q0=this.project(P,pf,und);
        if(p.match&&q0&&Math.hypot(q[0]-q0[0],q[1]-q0[1])<220){ nm++; L(c,q[0],q[1],q0[0],q0[1],rgba(C.green,0.6),1.2/s); }
        if(p.feat){ const jx=gauss()*p.noise*0.5, jy=gauss()*p.noise*0.5; circ(c,q[0]+jx,q[1]+jy,7,null,C.green,1.4/s); } }
      if(p.epi&&ep){ circ(c,ep[0],ep[1],10,null,C.violet,2/s); }
      this.nf=nf; this.nm=Math.round(nm*clamp(0.85-p.noise*0.04,0.3,0.9));
    } else {
      const ang=Math.sin(performance.now()/1500)*0.5, tilt=0.35*Math.cos(performance.now()/2100); const Pq=(i,j)=>{ const X=(i-4)*0.1, Y=(j-3)*0.1; const x=X*Math.cos(ang), z=1.6+X*Math.sin(ang)+Y*Math.sin(tilt), y=Y*Math.cos(tilt);
        let xn=x/z, yn=y/z; if(!und){ const r2=xn*xn+yn*yn, fc=1+p.k1*r2+0.09*r2*r2; xn*=fc; yn*=fc; } return [p.f*xn+IW/2,p.f*yn+IH/2]; };
      for(let i=0;i<8;i++)for(let j=0;j<6;j++){ const a=Pq(i,j),b=Pq(i+1,j),cc=Pq(i+1,j+1),d=Pq(i,j+1); c.beginPath(); c.moveTo(...a); c.lineTo(...b); c.lineTo(...cc); c.lineTo(...d); c.closePath(); c.fillStyle=(i+j)%2?'#E6EDF7':'#1E293B'; c.fill(); }
      for(let i=1;i<8;i++)for(let j=1;j<6;j++){ const q=Pq(i,j); circ(c,q[0]+gauss()*p.noise*0.3,q[1]+gauss()*p.noise*0.3,7,null,C.red,1.6/s); }
      this.nf=35; this.nm=35;
    }
    c.restore();
    T(c,vx+18,440,`畸变 k1 = ${fmt(p.k1,2)}（${p.k1<0?'桶形':p.k1>0?'枕形':'无'}）${p.undist?' · 已去畸变':''}`,{size:12}); T(c,vx+330,440,p.mode===1?`已采集 ${this.nCal} 张`:`行驶里程 ${this.dist.toFixed(1)} m`,{size:12,color:C.dim});
    T(c,vx+18,462,p.epi?'紫线 = 对极线，汇聚点 = 极点（运动方向）':'提示：k1 拖到 0 附近时，车道线变为直线',{size:12,color:C.dim});
  }
  if(v.traj){ const g=v.traj, c=g.begin(); const tr=this.traj, es=this.est; if(tr.length>1){ const zmin=tr[0][1], zmax=Math.max(tr[tr.length-1][1],zmin+10); const sx=x=>g.w/2+x*g.w/12, sy=z=>g.h-8-(z-zmin)/(zmax-zmin)*(g.h-16);
    polyline(c,tr.map(q=>[sx(q[0]),sy(q[1])]),C.sub,1.2,[4,3]); const e0=es[0]; polyline(c,es.map(q=>[sx(q[0]-e0[0]+tr[0][0]),sy(q[1]-e0[1]+tr[0][1])]),C.cyan,1.8); } }
};
M.mini=function(c,w,h){ const s=Math.min(w/IW,h/IH)*0.95; c.save(); c.translate((w-IW*s)/2,(h-IH*s)/2); c.scale(s,s); rr(c,0,0,IW,IH,12,C.bg,C.line2,2);
  let n=0; for(const P of this.pts){ if(n>60) break; const q=this.project(P,this.pose,false); if(!q||q[2]>40) continue; n++; circ(c,q[0],q[1],9,null,C.green,3); }
  c.restore(); };
M.kpis=function(){ return [['特征点',String(this.nf||'—')],['重投影',(0.18+this.p.noise*0.06).toFixed(2)+' px'],['焦距',this.p.f.toFixed(0)+' px']]; };
window.MOD_CAM=M;
})();
