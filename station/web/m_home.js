'use strict';
/* ===== 总览页 ===== */
(function(){
const M={code:'HOME'};
const ALL=[['IMU','姿态类'],['MAG','姿态类'],['CMP','姿态类'],['GNSS','定位类'],['BARO','定位类'],['CAM','感知类'],['STR','感知类'],['TOF','感知类'],['LDR','感知类']];
let LIST=[];
M.mount=function(main){
  LIST=ALL.filter(([c])=>App.mods[c]);
  main.appendChild(h(`<div class="mh"><div class="tt"><h1>总览</h1><p>${LIST.length} 个传感器模块同时在后台仿真运行。点击任一卡片进入模块，模块内按「原理 · 实时数据 · 算法 · 误差与标定」四区展示，参数改动即时生效。</p></div>
    <div style="display:flex;gap:8px"><button class="btn" id="hNoise">全部注入噪声</button><button class="btn" id="hReset">重置所有模块</button></div></div>`));
  const g=h('<div class="home-grid"></div>');
  LIST.forEach(([code,cat])=>{ const m=App.mods[code]; const el=h(`<button class="card"><div class="hd"><span class="badge">${code}</span><b>${m.navName}</b><span class="lab" style="font-size:12px">${cat}</span><span style="flex:1"></span><span class="dot"></span></div>
    <div class="cv" data-k="mini_${code}"></div><div class="kv">${[0,1,2].map(i=>`<div><span data-hk="${code}_${i}_k">—</span><b data-hk="${code}_${i}_v">—</b></div>`).join('')}</div>
    <div class="ft"><span>原理 · 实时数据 · 算法 · 误差与标定</span><em>进入模块 →</em></div></button>`); el.addEventListener('click',()=>mountPage(code)); g.appendChild(el); });
  g.appendChild(h(`<div class="card fus"><div class="hd"><span class="badge" style="background:#1A2640;color:var(--sub)">FUS</span><b style="color:var(--sub)">多传感器融合</b><span class="lab" style="font-size:12px">第二阶段</span></div>
    <div class="cv" data-k="mini_FUS"></div><p class="note" style="margin:0">单传感器模块完成后，在此页并排对比 AHRS、组合导航、VIO、LIO 四种融合结果与真值。</p></div>`));
  g.style.gridTemplateColumns=`repeat(${Math.ceil((LIST.length+1)/2)},minmax(0,1fr))`; main.appendChild(g);
  main.appendChild(h(`<div class="timeline"><span class="lab">仿真时间</span><span class="mono" id="hT" style="font-size:15px">—</span><span class="note" style="flex:1">数据源：仿真（真值 + 误差模型）。顶部可暂停 / 单步 / 调速；切换「仿真场景」会同时改变 IMU、GNSS、激光雷达的运动状态。</span></div>`));
  main.querySelector('#hNoise').onclick=()=>{ const I=App.mods.IMU, Mg=App.mods.MAG, Cm=App.mods.CAM, Ld=App.mods.LDR; I.p.noise=0.04; Mg.p.noise=1.5; Cm.p.noise=6; Ld.p.noise=8; App.mods.GNSS.p.mp=0.7; toast('已提高所有模块的噪声 / 多路径'); };
  main.querySelector('#hReset').onclick=()=>{ App.order.forEach(k=>App.mods[k].reset&&App.mods[k].reset()); toast('已重置所有模块'); };
  this.kv={}; main.querySelectorAll('[data-hk]').forEach(e=>this.kv[e.dataset.hk]=e);
};
M.draw=function(v,tick){
  LIST.forEach(([code])=>{ const vw=v['mini_'+code]; if(vw){ const c=vw.begin(); try{ App.mods[code].mini(c,vw.w,vw.h); }catch(e){ console.error(e); } } });
  const f=v.mini_FUS; if(f){ const c=f.fit(360,170); [['AHRS','IMU+磁'],['GNSS/INS','IMU+RTK'],['VIO','IMU+相机'],['LIO','IMU+雷达']].forEach(([n,s],i)=>{ const x=16+i*84; rr(c,x,50,76,70,6,null,C.line2,1,[4,3]); T(c,x+38,80,n,{size:12,align:'center',weight:600}); T(c,x+38,100,s,{size:10.5,color:C.dim,align:'center'}); });
    rr(c,16,16,328,26,6,null,C.line2,1,[4,3]); T(c,180,34,'统一状态估计 EKF / 因子图',{size:12,align:'center'}); rr(c,16,128,328,26,6,null,C.line2,1,[4,3]); T(c,180,146,'IMU 共同底座 · 时间同步 · 外参标定',{size:12,align:'center'}); }
  if(tick%10===0){ LIST.forEach(([code])=>{ const s=App.mods[code].kpis(); s.forEach(([k,val],i)=>{ const a=this.kv[`${code}_${i}_k`], b=this.kv[`${code}_${i}_v`]; if(a&&a.textContent!==k)a.textContent=k; if(b&&b.textContent!==val)b.textContent=val; }); });
    const t=document.getElementById('hT'); if(t) t.textContent=App.t.toFixed(1)+' s'; }
};
window.MOD_HOME=M;
})();
