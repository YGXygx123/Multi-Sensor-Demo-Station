'use strict';
// 单目彩色画面的目标识别：YOLOX-nano（Apache-2.0）+ onnxruntime-web，单线程 WebAssembly，在本机运行。
// 只在显示画布上叠加框和标签，不影响后端保存的原图。
const Yolo=(()=>{
  const SIZE=416,STRIDES=[8,16,32],IOU=0.45;
  // 阈值和类别可在页面上调整；allowed 为 null 表示全部 80 类。
  let score=0.35,allowed=null;
  const NAMES=['人','自行车','汽车','摩托车','飞机','公交车','火车','卡车','船','红绿灯','消防栓','停车标志','停车计时器','长椅','鸟','猫','狗','马','羊','牛','大象','熊','斑马','长颈鹿','背包','雨伞','手提包','领带','行李箱','飞盘','滑雪板','单板滑雪','球','风筝','棒球棒','棒球手套','滑板','冲浪板','网球拍','瓶子','酒杯','杯子','叉子','刀','勺子','碗','香蕉','苹果','三明治','橙子','西兰花','胡萝卜','热狗','披萨','甜甜圈','蛋糕','椅子','沙发','盆栽','床','餐桌','马桶','电视','笔记本电脑','鼠标','遥控器','键盘','手机','微波炉','烤箱','烤面包机','水槽','冰箱','书','时钟','花瓶','剪刀','泰迪熊','吹风机','牙刷'];
  const grids=[];
  for(const s of STRIDES){const n=SIZE/s;for(let y=0;y<n;y++)for(let x=0;x<n;x++)grids.push([x,y,s])}
  const work=document.createElement('canvas');work.width=work.height=SIZE;
  const wctx=work.getContext('2d',{willReadFrequently:true});
  const input=new Float32Array(3*SIZE*SIZE);
  let session=null,loading=null,running=false,on=false,boxes=[],ms=0,fail='',listener=()=>{};

  async function load(){
    if(session)return session;
    if(!loading){
      loading=(async()=>{
        if(!window.ort)throw Error('识别组件未加载，请重启演示台。');
        ort.env.wasm.wasmPaths=new URL('yolo/',location.href).href;
        ort.env.wasm.numThreads=1;
        ort.env.wasm.proxy=false;
        session=await ort.InferenceSession.create('yolo/yolox_nano.onnx',{executionProviders:['wasm']});
        return session;
      })();
      loading.catch(()=>{loading=null});
    }
    return loading;
  }

  // 按比例缩到 416 以内，左上对齐，其余补 114（与 YOLOX 官方预处理一致），通道顺序 BGR，数值 0～255。
  function prepare(source,w,h){
    const r=Math.min(SIZE/w,SIZE/h);
    wctx.fillStyle='rgb(114,114,114)';wctx.fillRect(0,0,SIZE,SIZE);
    wctx.drawImage(source,0,0,Math.round(w*r),Math.round(h*r));
    const px=wctx.getImageData(0,0,SIZE,SIZE).data,plane=SIZE*SIZE;
    for(let i=0,j=0;i<plane;i++,j+=4){input[i]=px[j+2];input[plane+i]=px[j+1];input[2*plane+i]=px[j]}
    return r;
  }

  function iou(a,b){
    const w=Math.min(a.x2,b.x2)-Math.max(a.x1,b.x1),h=Math.min(a.y2,b.y2)-Math.max(a.y1,b.y1);
    if(w<=0||h<=0)return 0;
    const inter=w*h;
    return inter/((a.x2-a.x1)*(a.y2-a.y1)+(b.x2-b.x1)*(b.y2-b.y1)-inter);
  }

  // 输出每行：中心 x、中心 y、宽、高（相对网格的原始回归值），目标置信度，80 类概率（已过 sigmoid）。
  function decode(out,r,w,h){
    const found=[];
    for(let i=0;i<grids.length;i++){
      const o=i*85,obj=out[o+4];
      if(obj<score)continue;
      let best=0,cls=-1;
      for(let c=0;c<80;c++){
        if(allowed&&!allowed.has(c))continue;
        const p=out[o+5+c];if(p>best){best=p;cls=c}
      }
      const conf=obj*best;
      if(cls<0||conf<score)continue;
      const [gx,gy,s]=grids[i];
      const cx=(out[o]+gx)*s,cy=(out[o+1]+gy)*s,bw=Math.exp(out[o+2])*s,bh=Math.exp(out[o+3])*s;
      found.push({cls,score:conf,
        x1:Math.max(0,(cx-bw/2)/r),y1:Math.max(0,(cy-bh/2)/r),
        x2:Math.min(w,(cx+bw/2)/r),y2:Math.min(h,(cy+bh/2)/r)});
    }
    found.sort((a,b)=>b.score-a.score);
    const keep=[];
    for(const b of found)if(!keep.some(k=>k.cls===b.cls&&iou(k,b)>IOU))keep.push(b);
    return keep.slice(0,30);
  }

  async function infer(w,h,r){
    try{
      const s=await load();
      const t0=performance.now();
      const res=await s.run({[s.inputNames[0]]:new ort.Tensor('float32',input,[1,3,SIZE,SIZE])});
      ms=performance.now()-t0;
      if(on){boxes=decode(res[s.outputNames[0]].data,r,w,h);fail=''}
    }catch(e){fail='识别失败：'+(e.message||e);boxes=[]}
    finally{running=false;listener()}
  }

  return{
    names:NAMES,
    get on(){return on},
    get ready(){return !!session},
    get boxes(){return boxes},
    get ms(){return ms},
    get error(){return fail},
    get threshold(){return score},
    set threshold(v){score=Math.min(.95,Math.max(.05,+v||.35))},
    get classes(){return allowed},
    set classes(v){allowed=v&&v.size<80?new Set(v):null;boxes=[];listener()},
    onchange(fn){listener=fn},
    toggle(v=!on){
      on=v;boxes=[];fail='';
      if(on)load().then(listener,e=>{fail='模型加载失败：'+(e.message||e);on=false;listener()});
      listener();
    },
    // 新的彩色帧到达时调用。上一帧还在推理就跳过，保证画面不卡。
    submit(source,w,h){
      if(!on||running||!session)return;
      running=true;
      const r=prepare(source,w,h);
      infer(w,h,r);
    },
    draw(c){
      if(!on)return;
      c.save();c.lineWidth=2;c.font='bold 15px "Microsoft YaHei",sans-serif';c.textBaseline='top';
      for(const b of boxes){
        const hue=(b.cls*47)%360,label=NAMES[b.cls]+' '+Math.round(b.score*100)+'%';
        c.strokeStyle='hsl('+hue+' 90% 60%)';c.strokeRect(b.x1,b.y1,b.x2-b.x1,b.y2-b.y1);
        const tw=c.measureText(label).width+8,ty=b.y1>=20?b.y1-20:b.y1;
        c.fillStyle='hsl('+hue+' 90% 45%)';c.fillRect(b.x1,ty,tw,20);
        c.fillStyle='#fff';c.fillText(label,b.x1+4,ty+2);
      }
      c.restore();
    }
  };
})();
