'use strict';
/* ===== 模块页右侧抽屉：讲解要点 + 器件资料（数据见 devinfo.js） ===== */
const Drawer=(function(){
  const TABS=window.DEVINFO_TABS||[], D=window.DEVINFO||{};
  let el=null, mask=null, cur=null, tab='model';
  function build(){
    mask=h('<div class="dr-mask"></div>');
    el=h(`<aside class="dr" aria-label="讲解要点与器件资料" aria-hidden="true">
      <div class="dr-head"><div class="dr-tt"><span class="badge"></span><div><h2></h2><p></p></div></div><button class="ibtn dr-x" aria-label="收起（Esc）" title="收起（Esc）"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
      <div class="dr-tabs" role="tablist">${TABS.map(([k,n],i)=>`<button role="tab" data-k="${k}"><b>${i+1}</b>${n}</button>`).join('')}</div>
      <div class="dr-body"></div>
      <div class="dr-foot">H 讲解要点 · I 器件资料 · 1–${TABS.length} 切换 · Esc 收起　|　参数以数据手册为准，手册在 docs\\演示Demo\\Demo文档\\数据手册</div></aside>`);
    document.body.append(mask,el);
    mask.onclick=()=>toggle(false);
    el.querySelector('.dr-x').onclick=()=>toggle(false);
    el.querySelectorAll('.dr-tabs button').forEach(b=>b.onclick=()=>show(b.dataset.k));
  }
  function render(){
    const d=D[cur]; if(!el) build();
    el.querySelector('.dr-tt .badge').textContent=cur||'';
    el.querySelector('.dr-tt h2').textContent=d?d.chip:'暂无资料';
    el.querySelector('.dr-tt p').textContent=d?d.sub:'';
    show(tab);
  }
  function show(k){
    tab=k; const d=D[cur]||{};
    el.querySelectorAll('.dr-tabs button').forEach(b=>{ const on=b.dataset.k===k; b.classList.toggle('on',on); b.setAttribute('aria-selected',on); });
    const body=el.querySelector('.dr-body'); body.innerHTML=`<div class="dr-sec">${d[k]||'<p class="note">暂无内容。</p>'}</div>`; body.scrollTop=0;
  }
  function isOpen(){ return !!el && el.classList.contains('open'); }
  function toggle(v,k){
    if(!el) build();
    if(k){ const was=isOpen()&&tab===k; tab=k; render(); if(v===undefined) v=!was; }
    const o=v===undefined?!isOpen():v; el.classList.toggle('open',o); mask.classList.toggle('open',o); el.setAttribute('aria-hidden',!o);
    syncBtns();
  }
  function syncBtns(){ document.querySelectorAll('.mh .dr-open').forEach(b=>b.classList.toggle('on',isOpen()&&((b.dataset.k==='talk')===(tab==='talk')))); }
  /* mountPage 调用：在模块页头部加两个按钮 */
  function attach(main,code){
    cur=code; if(!D[code]){ if(isOpen()) toggle(false); return; }
    const tabs=main.querySelector('.mh .tabs'); if(!tabs) return;
    const g=h(`<div class="dr-btns"><button class="dr-open" data-k="talk" title="讲解思路：问题 → 原理 → 演示 → 短板（H）">讲解要点</button><button class="dr-open" data-k="model" title="型号 / 结构 / 原理 / 参数 / 使用（I）">器件资料</button></div>`);
    g.querySelectorAll('button').forEach(b=>b.onclick=()=>toggle(undefined,b.dataset.k));
    tabs.parentNode.insertBefore(g,tabs);
    if(isOpen()) render(); syncBtns();
  }
  window.addEventListener('keydown',e=>{
    const t=e.target&&e.target.tagName;
    if((t==='INPUT'&&e.target.type!=='range')||t==='TEXTAREA'||t==='SELECT'||e.ctrlKey||e.metaKey||e.altKey) return;
    if(!D[cur]||App.cur==='HOME') return;
    const k=e.key.toLowerCase();
    if(k==='i'||k==='h'){ toggle(undefined,k==='i'?'model':'talk'); e.preventDefault(); return; }
    if(!isOpen()) return;
    if(e.key==='Escape'){ toggle(false); e.preventDefault(); return; }
    const n=+e.key; if(n>=1&&n<=TABS.length){ show(TABS[n-1][0]); syncBtns(); e.preventDefault(); }
  });
  return {attach,toggle,isOpen};
})();
window.Drawer=Drawer;
