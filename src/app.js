'use strict';

// ═══════════════════════════════════════════════════
// STATE
// ═══════════════════════════════════════════════════
const S={
  tool:'sel', zoom:1, panX:0, panY:0,
  objects:[], selId:null,
  multiSel:[],           // array of ids for multi-selection
  connections:[],        // [{id,fromId,toId,label,color,hidden}]
  connVisible:true,      // global connection visibility
  bColor:'#5b9cf6', bSize:3,
  gridOn:true, nid:1,
};

// ── UNDO/REDO ────────────────────────────────────────
const _undo=[], _redo=[];
const MAX_UNDO=60;

function pushUndo(){
  // snapshot the parts of state that change
  const snap=JSON.stringify({
    connections:S.connections.map(cn=>({...cn})),
    objects:S.objects.map(o=>({...o,frames:o.frames?o.frames.map(f=>({...f})):null})),
    connections:S.connections.map(cn=>({...cn})),
  });
  _undo.push(snap);
  if(_undo.length>MAX_UNDO)_undo.shift();
  _redo.length=0;
  _syncUndoButtons();
}
function _restoreSnap(snap){
  const d=JSON.parse(snap);
  // clear DOM
  S.objects.forEach(o=>{clearTimeout(o._th);if(o.animPlaying)animStop(o);const el=document.getElementById(o.id);if(el)el.remove();});
  S.objects=d.objects;
  S.objects.forEach(o=>{o.animFrame=0;o.animPlaying=false;renderObj(o);});
  S.connections=d.connections||[];
  S.selId=null;S.multiSel=[];
  redrawConnections();
  updateStat();updateObjPanel();
}
function doUndo(){
  if(!_undo.length)return;
  const now=JSON.stringify({objects:S.objects.map(o=>({...o,frames:o.frames?o.frames.map(f=>({...f})):null})),connections:S.connections.map(cn=>({...cn}))});
  _redo.push(now);
  _restoreSnap(_undo.pop());
  _syncUndoButtons();
  toast_('↩ Undo');
}
function doRedo(){
  if(!_redo.length)return;
  const now=JSON.stringify({objects:S.objects.map(o=>({...o,frames:o.frames?o.frames.map(f=>({...f})):null})),connections:S.connections.map(cn=>({...cn}))});
  _undo.push(now);
  _restoreSnap(_redo.pop());
  _syncUndoButtons();
  toast_('↪ Redo');
}
function _syncUndoButtons(){
  const u=document.getElementById('t-undo');const r=document.getElementById('t-redo');
  if(u)u.disabled=!_undo.length;
  if(r)r.disabled=!_redo.length;
}

// live stroke being drawn (not yet committed to an object)
let liveStroke=null;  // {pts:[{vx,vy}], color, size}

// ═══════════════════════════════════════════════════
// DOM
// ═══════════════════════════════════════════════════
const vp    = document.getElementById('vp');
const world = document.getElementById('world');
const dc    = document.getElementById('dc');   // live-stroke preview canvas
const gc    = document.getElementById('gc');   // grid canvas
const cm    = document.getElementById('cm');
const mo    = document.getElementById('mo');
const lpr   = document.getElementById('lpr');
const toast = document.getElementById('toast');
const dctx  = dc.getContext('2d');
const gctx  = gc.getContext('2d');

// ═══════════════════════════════════════════════════
// UTILS
// ═══════════════════════════════════════════════════
const uid  = ()=>'o'+(S.nid++);
const esc  = s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const lerp = (a,b,t)=>a+(b-a)*t;

function toast_(m,d=1800){
  toast.textContent=m;toast.classList.add('show');
  clearTimeout(toast._t);toast._t=setTimeout(()=>toast.classList.remove('show'),d);
}

// coordinate transforms
function v2w(vx,vy){return{x:(vx-S.panX)/S.zoom, y:(vy-S.panY)/S.zoom};}
function w2v(wx,wy){return{x:wx*S.zoom+S.panX,   y:wy*S.zoom+S.panY};}

function updateStat(){
  document.getElementById('st').textContent=' '+S.tool.toUpperCase();
  document.getElementById('so').textContent=' '+S.objects.length;
  document.getElementById('sz').textContent=' '+Math.round(S.zoom*100)+'%';
}

// ═══════════════════════════════════════════════════
// CANVAS SIZING
// ═══════════════════════════════════════════════════
function sizeCanvases(){
  const r=vp.getBoundingClientRect();
  const w=Math.round(r.width)  || (window.innerWidth);
  const h=Math.round(r.height) || (window.innerHeight-52-26);
  gc.width=dc.width=w;   gc.height=dc.height=h;
  gc.style.width=dc.style.width=w+'px';
  gc.style.height=dc.style.height=h+'px';
}

// ═══════════════════════════════════════════════════
// TRANSFORM
// ═══════════════════════════════════════════════════
function applyXform(){
  world.style.transform=`translate(${S.panX}px,${S.panY}px) scale(${S.zoom})`;
  // connection SVG must match world transform
  connSvg.style.transform=`translate(${S.panX}px,${S.panY}px) scale(${S.zoom})`;
  drawGrid();
  updateStat();
}

// ═══════════════════════════════════════════════════
// GRID
// ═══════════════════════════════════════════════════
function drawGrid(){
  const W=gc.width,H=gc.height;
  gctx.clearRect(0,0,W,H);
  if(!S.gridOn)return;
  const sp=40*S.zoom,ox=((S.panX%sp)+sp)%sp,oy=((S.panY%sp)+sp)%sp;
  gctx.strokeStyle='rgba(255,255,255,.04)';gctx.lineWidth=1;gctx.beginPath();
  for(let x=ox;x<W;x+=sp){gctx.moveTo(x,0);gctx.lineTo(x,H);}
  for(let y=oy;y<H;y+=sp){gctx.moveTo(0,y);gctx.lineTo(W,y);}
  gctx.stroke();
  const s5=sp*5,ox5=((S.panX%s5)+s5)%s5,oy5=((S.panY%s5)+s5)%s5;
  gctx.strokeStyle='rgba(255,255,255,.07)';gctx.beginPath();
  for(let x=ox5;x<W;x+=s5){gctx.moveTo(x,0);gctx.lineTo(x,H);}
  for(let y=oy5;y<H;y+=s5){gctx.moveTo(0,y);gctx.lineTo(W,y);}
  gctx.stroke();
}

// ═══════════════════════════════════════════════════
// LIVE STROKE PREVIEW  (dc canvas — viewport space)
// ═══════════════════════════════════════════════════
function previewStroke(){
  dctx.clearRect(0,0,dc.width,dc.height);
  if(!liveStroke||liveStroke.pts.length<2)return;
  dctx.beginPath();
  dctx.strokeStyle=liveStroke.color;
  dctx.lineWidth=liveStroke.size*S.zoom;
  dctx.lineCap='round';dctx.lineJoin='round';
  dctx.globalCompositeOperation='source-over';
  dctx.moveTo(liveStroke.pts[0].vx,liveStroke.pts[0].vy);
  for(let i=1;i<liveStroke.pts.length;i++)
    dctx.lineTo(liveStroke.pts[i].vx,liveStroke.pts[i].vy);
  dctx.stroke();
}


// ═══════════════════════════════════════════════════
// CONNECTION SYSTEM
// ═══════════════════════════════════════════════════
const connSvg = document.getElementById('conn-svg');
let _connSrc = null;        // id of source object while in connect mode
let _selConnId = null;      // selected connection id

function uidConn(){ return 'cn'+(S.nid++); }

// Get the center point of an object (world coords)
function objCenter(o){ return {x:o.x+o.w/2, y:o.y+o.h/2}; }

// Get the nearest edge point on object o toward point p
function objEdge(o, px, py){
  const cx=o.x+o.w/2, cy=o.y+o.h/2;
  const dx=px-cx, dy=py-cy;
  if(dx===0&&dy===0)return{x:cx,y:cy};
  const scaleX=dx!==0?(o.w/2)/Math.abs(dx):Infinity;
  const scaleY=dy!==0?(o.h/2)/Math.abs(dy):Infinity;
  const scale=Math.min(scaleX,scaleY)*0.95;
  return{x:cx+dx*scale, y:cy+dy*scale};
}

// Build a smooth cubic bezier path between two objects
function buildConnPath(fromO, toO){
  const fc=objCenter(fromO), tc=objCenter(toO);
  const fp=objEdge(fromO, tc.x, tc.y);
  const tp=objEdge(toO, fc.x, fc.y);
  const dx=tp.x-fp.x, dy=tp.y-fp.y;
  const dist=Math.hypot(dx,dy);
  const bend=Math.min(dist*0.5, 120);
  // Control points: pull outward perpendicular to the line
  const mx=(fp.x+tp.x)/2, my=(fp.y+tp.y)/2;
  const nx=-dy/dist, ny=dx/dist; // perpendicular unit vector
  const cp1x=fp.x+dx*0.35, cp1y=fp.y+dy*0.35;
  const cp2x=tp.x-dx*0.35, cp2y=tp.y-dy*0.35;
  return `M ${fp.x} ${fp.y} C ${cp1x} ${cp1y} ${cp2x} ${cp2y} ${tp.x} ${tp.y}`;
}

// Arrow head at end of connection
function buildArrow(fromO, toO){
  const fc=objCenter(fromO);
  const tp=objEdge(toO, fc.x, fc.y);
  const tc=objCenter(toO);
  const dx=tc.x-tp.x, dy=tc.y-tp.y;
  const len=Math.hypot(dx,dy)||1;
  const ux=dx/len, uy=dy/len;
  const size=8;
  const ax=tp.x-ux*size, ay=tp.y-uy*size;
  const bx=ax+uy*size*0.5, by=ay-ux*size*0.5;
  const ex=ax-uy*size*0.5, ey=ay+ux*size*0.5;
  return `M ${tp.x} ${tp.y} L ${bx} ${by} L ${ex} ${ey} Z`;
}

// Redraw all connections onto the SVG layer
function redrawConnections(){
  connSvg.innerHTML='';
  if(!S.connVisible)return;
  S.connections.forEach(cn=>{
    const from=S.objects.find(o=>o.id===cn.fromId);
    const to=S.objects.find(o=>o.id===cn.toId);
    if(!from||!to)return;
    const g=document.createElementNS('http://www.w3.org/2000/svg','g');
    g.dataset.connId=cn.id;

    // Hit-area path (transparent, wider for easier clicking)
    const hit=document.createElementNS('http://www.w3.org/2000/svg','path');
    hit.setAttribute('d',buildConnPath(from,to));
    hit.setAttribute('fill','none');
    hit.setAttribute('stroke','transparent');
    hit.setAttribute('stroke-width','12');
    hit.setAttribute('pointer-events','stroke');
    hit.style.cursor='pointer';
    hit.addEventListener('click',e=>{e.stopPropagation();selectConn(cn.id);});
    hit.addEventListener('contextmenu',e=>{e.preventDefault();e.stopPropagation();showConnCM(e.clientX,e.clientY,cn);});

    // Visible path
    const path=document.createElementNS('http://www.w3.org/2000/svg','path');
    path.setAttribute('d',buildConnPath(from,to));
    path.setAttribute('class','conn-path'+(cn.id===_selConnId?' sel':'')+(cn.hidden?' hidden-conn':''));
    path.setAttribute('stroke',cn.color||'var(--acc)');

    // Arrow
    const arrow=document.createElementNS('http://www.w3.org/2000/svg','path');
    arrow.setAttribute('d',buildArrow(from,to));
    arrow.setAttribute('class','conn-arrow');
    arrow.setAttribute('fill',cn.color||'var(--acc)');
    arrow.setAttribute('pointer-events','none');

    g.appendChild(hit);g.appendChild(path);g.appendChild(arrow);

    // Label
    if(cn.label){
      const fc=objCenter(from),tc=objCenter(to);
      const mx=(fc.x+tc.x)/2, my=(fc.y+tc.y)/2;
      const txt=document.createElementNS('http://www.w3.org/2000/svg','text');
      txt.setAttribute('x',mx); txt.setAttribute('y',my-8);
      txt.setAttribute('class','conn-label'); txt.setAttribute('text-anchor','middle');
      txt.textContent=cn.label;
      g.appendChild(txt);
    }
    connSvg.appendChild(g);
  });
}

function selectConn(id){
  _selConnId=id;
  redrawConnections();
  // show delete hint
  toast_('Connection selected — Del to remove · right-click for options');
}

function addConn(fromId,toId,label='',color=''){
  pushUndo();
  S.connections.push({id:uidConn(),fromId,toId,label,color:color||'',hidden:false});
  redrawConnections();
  updateObjPanel();
  toast_('🔗 Connected');
}

function delConn(id){
  pushUndo();
  S.connections=S.connections.filter(cn=>cn.id!==id);
  if(_selConnId===id)_selConnId=null;
  redrawConnections();
  updateObjPanel();
}

function toggleConnVis(){
  S.connVisible=!S.connVisible;
  redrawConnections();
  const badge=document.getElementById('conn-vis-badge');
  if(badge)badge.textContent=S.connVisible?'':'⬡ connections hidden';
  if(badge)badge.classList.toggle('show',!S.connVisible);
  document.getElementById('t-conn-vis')?.classList.toggle('on',!S.connVisible);
}
window.toggleConnVis=toggleConnVis;

// ── Connect mode interaction ──────────────────────────────
function enterConnectMode(){
  setTool('conn');
  _connSrc=null;
  document.body.classList.add('connect-mode');
  toast_('Click source object, then click target to connect');
}
function exitConnectMode(){
  document.body.classList.remove('connect-mode');
  _connSrc=null;
  // clear source highlight
  document.querySelectorAll('.conn-src').forEach(el=>el.classList.remove('conn-src'));
}

// Called when an object is clicked in connect mode
function handleConnClick(o){
  if(!_connSrc){
    _connSrc=o.id;
    const el=document.getElementById(o.id);
    if(el)el.classList.add('conn-src');
    toast_('Now click the target object');
  } else if(_connSrc!==o.id){
    // avoid duplicate connections
    const exists=S.connections.find(cn=>cn.fromId===_connSrc&&cn.toId===o.id);
    if(exists){toast_('Already connected');exitConnectMode();setTool('sel');return;}
    addConn(_connSrc,o.id);
    exitConnectMode();
    setTool('sel');
  }
}

// ── Connection context menu ───────────────────────────────
function showConnCM(x,y,cn){
  _selConnId=cn.id;
  redrawConnections();
  openM(`<div class="mt">🔗 CONNECTION</div>
    <div class="mf"><label class="ml">Label</label>
      <input class="mi" id="cn-lbl" value="${esc(cn.label||'')}" placeholder="Optional label">
    </div>
    <div class="mf"><label class="ml">Color</label>
      <input type="color" class="mi" id="cn-clr" value="${cn.color||'#5b9cf6'}" style="height:36px;padding:2px;">
    </div>
    <div class="ma">
      <button class="btn bd" onclick="delConn('${cn.id}');closeM()">Delete</button>
      <button class="btn bg" onclick="closeM()">Cancel</button>
      <button class="btn bp" onclick="saveConn('${cn.id}')">Save</button>
    </div>`);
}
window.saveConn=function(id){
  const cn=S.connections.find(x=>x.id===id);
  if(cn){
    cn.label=document.getElementById('cn-lbl')?.value||'';
    cn.color=document.getElementById('cn-clr')?.value||'';
  }
  redrawConnections();closeM();
};
window.delConn=delConn;



// ═══════════════════════════════════════════════════
// MULTI-SELECT + GROUP MOVE
// ═══════════════════════════════════════════════════
const selRect = document.getElementById('sel-rect');
let _rubberBanding = false;
let _rbSX=0,_rbSY=0; // rubber-band start in viewport coords

function clearMultiSel(){
  S.multiSel.forEach(id=>{const el=document.getElementById(id);if(el)el.classList.remove('multi-sel');});
  S.multiSel=[];
}
function addToMultiSel(id){
  if(!S.multiSel.includes(id)){
    S.multiSel.push(id);
    const el=document.getElementById(id);if(el)el.classList.add('multi-sel');
  }
}

// Start rubber-band selection on viewport mousedown (sel tool, empty space)
function startRubberBand(vx,vy){
  _rubberBanding=true;
  _rbSX=vx;_rbSY=vy;
  selRect.style.display='block';
  selRect.style.left=vx+'px';selRect.style.top=vy+'px';
  selRect.style.width='0px';selRect.style.height='0px';
}
function updateRubberBand(vx,vy){
  if(!_rubberBanding)return;
  const x=Math.min(vx,_rbSX),y=Math.min(vy,_rbSY);
  const w=Math.abs(vx-_rbSX),h=Math.abs(vy-_rbSY);
  selRect.style.left=x+'px';selRect.style.top=y+'px';
  selRect.style.width=w+'px';selRect.style.height=h+'px';
}
function endRubberBand(vx,vy){
  if(!_rubberBanding)return;
  _rubberBanding=false;
  selRect.style.display='none';
  const x=Math.min(vx,_rbSX),y=Math.min(vy,_rbSY);
  const w=Math.abs(vx-_rbSX),h=Math.abs(vy-_rbSY);
  if(w<5&&h<5){clearMultiSel();return;}
  // Convert to world coords
  const wTL=v2w(x,y),wBR=v2w(x+w,y+h);
  clearMultiSel();
  S.objects.forEach(o=>{
    if(o.hidden)return;
    if(o.x+o.w>wTL.x&&o.x<wBR.x&&o.y+o.h>wTL.y&&o.y<wBR.y){
      addToMultiSel(o.id);
    }
  });
  if(S.multiSel.length>0)toast_(`${S.multiSel.length} objects selected`);
}

// Move all multi-selected objects together
function startGroupMove(e){
  const ids=[...S.multiSel];
  const starts={};
  ids.forEach(id=>{const o=S.objects.find(x=>x.id===id);if(o)starts[id]={x:o.x,y:o.y};});
  const sx=e.clientX??e.touches?.[0]?.clientX;
  const sy=e.clientY??e.touches?.[0]?.clientY;
  const mm=e2=>{
    const cx=e2.clientX??e2.touches?.[0]?.clientX??sx;
    const cy=e2.clientY??e2.touches?.[0]?.clientY??sy;
    const dx=(cx-sx)/S.zoom, dy=(cy-sy)/S.zoom;
    ids.forEach(id=>{
      const o=S.objects.find(x=>x.id===id);if(!o||!starts[id])return;
      o.x=starts[id].x+dx;o.y=starts[id].y+dy;
      const el=document.getElementById(id);if(el){el.style.left=o.x+'px';el.style.top=o.y+'px';}
    });
    redrawConnections();
  };
  const mu=()=>{
    document.removeEventListener('mousemove',mm);document.removeEventListener('mouseup',mu);
    document.removeEventListener('touchmove',mm);document.removeEventListener('touchend',mu);
    pushUndo();
    redrawConnections();
  };
  document.addEventListener('mousemove',mm);document.addEventListener('mouseup',mu);
  document.addEventListener('touchmove',mm,{passive:true});document.addEventListener('touchend',mu);
}


// ═══════════════════════════════════════════════════
// OBJECT PANEL
// ═══════════════════════════════════════════════════
const OBJ_ICONS={image:'🖼',sketch:'✏️',textbox:'📝',audio:'🎵',video:'🎬',timer:'⏱'};

function updateObjPanel(){
  const panel=document.getElementById('obj-panel');
  if(!panel||!panel.classList.contains('open'))return;
  const q=(document.getElementById('op-search-in')?.value||'').toLowerCase();
  const list=document.getElementById('op-list');
  const footer=document.getElementById('op-footer');
  if(!list)return;
  const filtered=S.objects.filter(o=>!q||o.label.toLowerCase().includes(q)||o.type.includes(q));
  list.innerHTML=filtered.map(o=>`
    <div class="op-item${o.id===S.selId?' active':''}" onclick="panelSelectObj('${o.id}')" data-oid="${o.id}">
      <span class="op-icon">${OBJ_ICONS[o.type]||'◻'}</span>
      <span class="op-lbl">${esc(o.label)}</span>
      <span class="op-vis" onclick="event.stopPropagation();panelToggleVis('${o.id}')" title="Toggle visibility">${o.hidden?'👁‍🗨':'👁'}</span>
    </div>`).join('');
  if(footer)footer.textContent=`${S.objects.length} object${S.objects.length!==1?'s':''} · ${S.connections.length} connection${S.connections.length!==1?'s':''}`;
}
window.panelSelectObj=function(id){
  selObj(id);
  // Pan to it
  const o=S.objects.find(x=>x.id===id);
  if(o){
    const r=vp.getBoundingClientRect();
    S.panX=r.width/2-o.x*S.zoom-o.w*S.zoom/2;
    S.panY=r.height/2-o.y*S.zoom-o.h*S.zoom/2;
    applyXform();
  }
};
window.panelToggleVis=function(id){
  const o=S.objects.find(x=>x.id===id);
  if(o){o.hidden=!o.hidden;const el=document.getElementById(id);if(el)el.classList.toggle('hid',o.hidden);}
  updateObjPanel();
};

function toggleObjPanel(){
  const panel=document.getElementById('obj-panel');
  if(!panel)return;
  const open=panel.classList.toggle('open');
  document.getElementById('t-panel')?.classList.toggle('on',open);
  if(open)updateObjPanel();
}

// Wire panel search
document.getElementById('op-search-in')?.addEventListener('input',updateObjPanel);
document.getElementById('op-close-btn')?.addEventListener('click',()=>{
  document.getElementById('obj-panel')?.classList.remove('open');
  document.getElementById('t-panel')?.classList.remove('on');
});

// ═══════════════════════════════════════════════════
// COMMIT STROKE → SKETCH OBJECT
// Bake the live stroke into an offscreen canvas at native
// resolution, then store as a data URL in a sketch object.
// The object's x,y,w,h are in world coordinates.
// ═══════════════════════════════════════════════════
function commitStroke(){
  if(!liveStroke||liveStroke.pts.length<2){
    liveStroke=null;
    dctx.clearRect(0,0,dc.width,dc.height);
    return;
  }

  const pts=liveStroke.pts;
  const DPR=window.devicePixelRatio||1;

  // ── Work entirely in WORLD coordinates ──
  // Convert all pts to world space first
  const wpts=pts.map(p=>v2w(p.vx,p.vy));
  const strokeWorldSize=liveStroke.size;  // size in world px (not scaled)

  // Bounding box in world coords
  const PAD_W=strokeWorldSize+4;
  let minWx=wpts[0].x,maxWx=wpts[0].x,minWy=wpts[0].y,maxWy=wpts[0].y;
  for(const p of wpts){
    if(p.x<minWx)minWx=p.x;if(p.x>maxWx)maxWx=p.x;
    if(p.y<minWy)minWy=p.y;if(p.y>maxWy)maxWy=p.y;
  }
  minWx-=PAD_W;minWy-=PAD_W;maxWx+=PAD_W;maxWy+=PAD_W;
  const wW=Math.max(1,maxWx-minWx);
  const wH=Math.max(1,maxWy-minWy);

  // Render at 2× world resolution for crispness
  const RENDER_SCALE=Math.max(1,Math.min(4,DPR*2));
  const cvW=Math.ceil(wW*RENDER_SCALE);
  const cvH=Math.ceil(wH*RENDER_SCALE);

  const offscreen=document.createElement('canvas');
  offscreen.width=cvW; offscreen.height=cvH;
  const octx=offscreen.getContext('2d');
  octx.scale(RENDER_SCALE,RENDER_SCALE);
  octx.beginPath();
  octx.strokeStyle=liveStroke.color;
  octx.lineWidth=strokeWorldSize;
  octx.lineCap='round';octx.lineJoin='round';
  octx.moveTo(wpts[0].x-minWx,wpts[0].y-minWy);
  for(let i=1;i<wpts.length;i++)
    octx.lineTo(wpts[i].x-minWx,wpts[i].y-minWy);
  octx.stroke();

  const src=offscreen.toDataURL('image/png');

  const o=mkObj('sketch',minWx,minWy,{
    w:wW, h:wH,
    src,
    label:'sketch',
    strokeData:{color:liveStroke.color, size:strokeWorldSize, wpts},
  });

  liveStroke=null;
  dctx.clearRect(0,0,dc.width,dc.height);
  selObj(null);
}

// ═══════════════════════════════════════════════════
// DRAWING INPUT  (mouse + touch on dc canvas)
// ═══════════════════════════════════════════════════
function setTool(t){
  // Exit connect mode if switching away
  if(S.tool==='conn'&&t!=='conn')exitConnectMode();
  S.tool=t;
  ['sel','draw','erase','pan','exp','conn'].forEach(id=>{
    const el=document.getElementById('t-'+id);
    if(el)el.classList.toggle('on',id===t);
  });
  const dm=t==='draw'||t==='erase';
  dc.classList.toggle('dm',dm);
  document.body.classList.toggle('drawing-mode',dm);
  document.body.classList.toggle('explore-mode',t==='exp');
  document.body.classList.toggle('connect-mode',t==='conn');
  vp.style.cursor=t==='pan'?'grab':'default';
  // Explore badge
  let badge=document.getElementById('explore-badge');
  if(t==='exp'){
    if(!badge){badge=document.createElement('div');badge.id='explore-badge';badge.className='explore-badge';badge.textContent='EXPLORE MODE — click objects to trigger actions  [V] to exit';document.body.appendChild(badge);}
  } else { if(badge)badge.remove(); }
  updateStat();
}

function canvasCoords(e){
  const r=dc.getBoundingClientRect();
  if(e.touches)return{vx:e.touches[0].clientX-r.left, vy:e.touches[0].clientY-r.top};
  return{vx:e.clientX-r.left, vy:e.clientY-r.top};
}

function onDrawStart(e){
  if(S.tool==='erase'){
    // In erase mode, hit-test sketch objects under cursor and delete them
    const {vx,vy}=canvasCoords(e);
    const w=v2w(vx,vy);
    // find topmost sketch under this world point
    const hit=[...S.objects].reverse().find(o=>{
      if(o.hidden)return false;
      return w.x>=o.x&&w.x<=o.x+o.w&&w.y>=o.y&&w.y<=o.y+o.h;
    });
    if(hit){delObj(hit.id);toast_('Erased');}
    return;
  }
  if(S.tool!=='draw')return;
  const {vx,vy}=canvasCoords(e);
  liveStroke={color:S.bColor, size:S.bSize, pts:[{vx,vy}]};
}

function onDrawMove(e){
  if(S.tool!=='draw'||!liveStroke)return;
  const {vx,vy}=canvasCoords(e);
  liveStroke.pts.push({vx,vy});
  previewStroke();
}

function onDrawEnd(){
  if(S.tool==='draw')commitStroke();
}

dc.addEventListener('mousedown',  e=>{e.preventDefault();onDrawStart(e);});
dc.addEventListener('mousemove',  e=>onDrawMove(e));
dc.addEventListener('mouseup',    ()=>onDrawEnd());
dc.addEventListener('mouseleave', ()=>onDrawEnd());
dc.addEventListener('touchstart', e=>{e.preventDefault();if(e.touches.length>1)return;onDrawStart(e);},{passive:false});
dc.addEventListener('touchmove',  e=>{e.preventDefault();if(e.touches.length>1)return;onDrawMove(e);},{passive:false});
dc.addEventListener('touchend',   e=>{e.preventDefault();onDrawEnd();},{passive:false});

// ═══════════════════════════════════════════════════
// OBJECTS
// ═══════════════════════════════════════════════════
function mkObj(type,x,y,data={}){
  const o={
    id:uid(), type, x, y,
    w:data.w||(type==='textbox'?220:type==='timer'?180:240),
    h:data.h||(type==='textbox'?120:type==='timer'?110:type==='audio'?80:180),
    label:data.label||type,
    src:data.src||null,
    strokeData:data.strokeData||null,
    text:data.text||'',
    // multi-page textbox
    pages:data.pages||null,   // null = single page mode; array = multi-page
    pageIdx:data.pageIdx||0,
    fontSize:data.fontSize||15, fontColor:data.fontColor||'#e2e2e8',
    bold:!!data.bold, italic:!!data.italic,
    zIndex:S.objects.length+10, hidden:false,
    actionType:null, actionTarget:null, actionData:{},
    timerDuration:data.timerDuration||300,
    timerRemaining:data.timerRemaining!=null?data.timerRemaining:(data.timerDuration||300),
    timerRunning:false,
    frames:data.frames||null,
    animFrame:0, animPlaying:false,
  };
  S.objects.push(o);
  renderObj(o);
  selObj(o.id);
  updateStat();
  updateObjPanel();
  pushUndo();
  return o;
}

function renderObj(o){
  let el=document.getElementById(o.id);
  const isNew=!el;
  if(isNew){
    el=document.createElement('div');
    el.id=o.id; el.className='obj';
    el.dataset.type=o.type;
    const rh=document.createElement('div');rh.className='rh';el.appendChild(rh);
    world.appendChild(el);
    attachObjEv(el,o);
  }
  el.style.left=o.x+'px'; el.style.top=o.y+'px';
  el.style.width=o.w+'px';
  // height: auto for timer/audio/textbox (content-driven), explicit for everything else
  // textbox uses explicit height so pager footer sits at bottom
  if(o.type==='textbox'){el.style.height=o.h+'px';}
  else if(['image','sketch','video'].includes(o.type)){el.style.height=o.h+'px';}
  else{el.style.height='auto';}
  el.style.zIndex=o.zIndex;
  el.classList.toggle('hid',o.hidden);
  if(o.actionType)el.dataset.act=o.actionType; else delete el.dataset.act;
  if(o.frames&&o.frames.length>0)el.dataset.anim='1'; else delete el.dataset.anim;

  if(!isNew){
    if(o.type==='textbox')syncTextStyle(el,o);
    if((o.type==='image'||o.type==='sketch')&&o.frames&&o.frames.length>0){
      const img=el.querySelector('.obj-img,.obj-sketch');
      if(img)img.src=o.frames[o.animFrame||0].src;
    }
    return;
  }

  if(o.type==='sketch'){
    el.style.height=o.h+'px';
    // sketches have transparent background so they layer naturally
    el.style.background='transparent';
    const img=document.createElement('img');
    img.className='obj-sketch';
    img.src=o.src;
    img.draggable=false;
    el.insertBefore(img,el.firstChild);
  } else if(o.type==='image'){
    el.style.height=o.h+'px';
    const img=document.createElement('img');
    img.className='obj-img';img.src=o.src;img.draggable=false;
    el.insertBefore(img,el.firstChild);
  } else if(o.type==='textbox'){
    buildTextbox(el,o);
  } else if(o.type==='audio'){
    el.style.height='auto';
    const w=document.createElement('div');w.className='aw';
    const lb=document.createElement('div');lb.className='mlbl';lb.textContent='🎵 '+o.label;
    const au=document.createElement('audio');au.controls=true;au.src=o.src;au.id=o.id+'_m';
    w.appendChild(lb);w.appendChild(au);el.insertBefore(w,el.firstChild);
  } else if(o.type==='video'){
    el.style.height=o.h+'px';
    const w=document.createElement('div');w.className='vw';
    const lb=document.createElement('div');lb.className='mlbl';lb.textContent='🎬 '+o.label;
    const vi=document.createElement('video');vi.controls=true;vi.src=o.src;vi.style.width='100%';vi.id=o.id+'_m';
    w.appendChild(lb);w.appendChild(vi);el.insertBefore(w,el.firstChild);
  } else if(o.type==='timer'){
    buildTimer(el,o);
  }
}

// ── TEXTBOX ──────────────────────────────────────────
// init pages array if not set
function tbPages(o){ return o.pages||(o.pages=[o.text||''],o.pages); }
function tbCurText(o){ const pp=tbPages(o); return pp[o.pageIdx||0]||''; }
function tbPageCount(o){ return tbPages(o).length; }

function buildTextbox(el,o){
  // ── Format toolbar (floats above, shown when selected) ──
  const ftb=document.createElement('div');ftb.className='tb-fmt';
  ftb.innerHTML=`<select class="fsz" id="${o.id}_fs">${[10,12,14,15,16,18,20,24,28,32,40,48].map(s=>`<option value="${s}"${s===o.fontSize?' selected':''}>${s}</option>`).join('')}</select><input type="color" class="fclr" id="${o.id}_fc" value="${o.fontColor}"><button class="fmtb" id="${o.id}_fb">B</button><button class="fmtb" id="${o.id}_fi" style="font-style:italic">I</button>`;
  el.appendChild(ftb);

  // ── Title / drag bar ──
  const bar=document.createElement('div');bar.className='tb-bar';bar.id=o.id+'_bar';
  // drag dots (3×2 grid)
  const dots=document.createElement('div');dots.className='tb-drag-dots';
  for(let i=0;i<6;i++){const s=document.createElement('span');dots.appendChild(s);}
  // title label (double-click to rename)
  const title=document.createElement('div');title.className='tb-title';title.id=o.id+'_title';
  title.textContent=o.label;
  title.title='Double-click to rename';
  // page badge
  const pgBadge=document.createElement('span');pgBadge.className='tb-pg-badge';pgBadge.id=o.id+'_pgbadge';
  const pc=tbPageCount(o);
  pgBadge.textContent=pc>1?`${(o.pageIdx||0)+1}/${pc}`:'';

  bar.appendChild(dots);bar.appendChild(title);bar.appendChild(pgBadge);
  el.appendChild(bar);

  // title rename on double-click
  title.addEventListener('dblclick',e=>{
    e.stopPropagation();
    title.contentEditable='true';title.classList.add('editing-title');title.focus();
    const r2=document.createRange(),s2=window.getSelection();r2.selectNodeContents(title);s2.removeAllRanges();s2.addRange(r2);
  });
  title.addEventListener('blur',()=>{title.contentEditable='false';title.classList.remove('editing-title');o.label=title.textContent||o.label;updateObjPanel();});
  title.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key==='Escape'){title.blur();}e.stopPropagation();});

  // ── Text content ──
  const div=document.createElement('div');
  div.className='obj-tb';div.id=o.id+'_text';div.contentEditable='false';
  div.style.cssText=`font-size:${o.fontSize}px;color:${o.fontColor};font-weight:${o.bold?600:400};font-style:${o.italic?'italic':'normal'};`;
  div.textContent=tbCurText(o);
  el.appendChild(div);

  // save text back to correct page on blur
  div.addEventListener('blur',()=>{
    div.contentEditable='false';div.classList.remove('ed');
    tbPages(o)[o.pageIdx||0]=div.textContent;
    o.text=div.textContent;
  });
  div.addEventListener('keydown',e=>{if(e.key==='Escape')div.blur();e.stopPropagation();});
  div.addEventListener('input',()=>{tbPages(o)[o.pageIdx||0]=div.textContent;o.text=div.textContent;});
  // double-click to edit text
  div.addEventListener('dblclick',e=>{e.stopPropagation();startEdit(el,o);});

  // auto-focus if brand new empty box
  if(!o.text&&tbPageCount(o)===1&&!tbPages(o)[0])setTimeout(()=>startEdit(el,o),60);

  // ── Page navigation footer ──
  const pager=document.createElement('div');pager.className='tb-pager';pager.id=o.id+'_pager';
  _buildPager(pager,o,div);
  el.appendChild(pager);

  // Wire format toolbar
  setTimeout(()=>{
    const fs=document.getElementById(o.id+'_fs'),fc=document.getElementById(o.id+'_fc'),
          fb=document.getElementById(o.id+'_fb'),fi=document.getElementById(o.id+'_fi');
    if(!fs)return;
    fs.addEventListener('change',ev=>{o.fontSize=+ev.target.value;div.style.fontSize=o.fontSize+'px';});
    fc.addEventListener('input', ev=>{o.fontColor=ev.target.value;div.style.color=o.fontColor;});
    fb.addEventListener('click', ev=>{ev.stopPropagation();o.bold=!o.bold;div.style.fontWeight=o.bold?600:400;fb.classList.toggle('on',o.bold);});
    fi.addEventListener('click', ev=>{ev.stopPropagation();o.italic=!o.italic;div.style.fontStyle=o.italic?'italic':'normal';fi.classList.toggle('on',o.italic);});
    fb.classList.toggle('on',o.bold);fi.classList.toggle('on',o.italic);
  },0);
}

function _buildPager(pager,o,div){
  pager.innerHTML='';
  const pages=tbPages(o);
  const idx=o.pageIdx||0;

  const prev=document.createElement('button');prev.className='tb-pg-btn';prev.textContent='‹';prev.title='Previous page';prev.disabled=idx===0;
  const info=document.createElement('span');info.className='tb-pg-info';info.textContent=`${idx+1} / ${pages.length}`;
  const next=document.createElement('button');next.className='tb-pg-btn';next.textContent='›';next.title='Next page';next.disabled=idx===pages.length-1;
  const add=document.createElement('button');add.className='tb-pg-add';add.textContent='+ page';add.title='Add new page';

  function goPage(newIdx){
    // save current text first
    if(div)tbPages(o)[o.pageIdx||0]=div.textContent;
    o.pageIdx=newIdx;
    if(div){div.textContent=tbPages(o)[newIdx];o.text=div.textContent;}
    // update badge
    const badge=document.getElementById(o.id+'_pgbadge');
    if(badge)badge.textContent=pages.length>1?`${newIdx+1}/${pages.length}`:'';
    _buildPager(pager,o,div);
  }

  prev.addEventListener('click',e=>{e.stopPropagation();if((o.pageIdx||0)>0)goPage((o.pageIdx||0)-1);});
  prev.addEventListener('touchend',e=>{e.preventDefault();e.stopPropagation();if((o.pageIdx||0)>0)goPage((o.pageIdx||0)-1);});
  next.addEventListener('click',e=>{e.stopPropagation();if((o.pageIdx||0)<pages.length-1)goPage((o.pageIdx||0)+1);});
  next.addEventListener('touchend',e=>{e.preventDefault();e.stopPropagation();if((o.pageIdx||0)<pages.length-1)goPage((o.pageIdx||0)+1);});
  add.addEventListener('click',e=>{e.stopPropagation();if(div)tbPages(o)[o.pageIdx||0]=div.textContent;pages.push('');goPage(pages.length-1);toast_('Page added');});
  add.addEventListener('touchend',e=>{e.preventDefault();e.stopPropagation();if(div)tbPages(o)[o.pageIdx||0]=div.textContent;pages.push('');goPage(pages.length-1);toast_('Page added');});

  pager.appendChild(prev);pager.appendChild(info);pager.appendChild(next);pager.appendChild(add);
}

function syncTextStyle(el,o){
  const div=el.querySelector('.obj-tb');
  if(div){div.style.fontSize=o.fontSize+'px';div.style.color=o.fontColor;div.style.fontWeight=o.bold?600:400;div.style.fontStyle=o.italic?'italic':'normal';}
  const title=document.getElementById(o.id+'_title');
  if(title&&!title.classList.contains('editing-title'))title.textContent=o.label;
}
function startEdit(el,o){
  const div=el.querySelector('.obj-tb');if(!div)return;
  div.contentEditable='true';div.classList.add('ed');div.focus();
  try{const r=document.createRange(),s=window.getSelection();r.selectNodeContents(div);r.collapse(false);s.removeAllRanges();s.addRange(r);}catch(e_){}
}

// ── TIMER ────────────────────────────────────────────
function buildTimer(el,o){
  const w=document.createElement('div');w.className='tw';
  const lb=document.createElement('div');lb.className='tlbl';lb.id=o.id+'_l';lb.textContent=o.label;
  const dp=document.createElement('div');dp.className='td';dp.id=o.id+'_d';dp.textContent=fmt(o.timerRemaining);
  const tc=document.createElement('div');tc.className='tc2';
  const bs=document.createElement('button');bs.className='tbtn2';bs.id=o.id+'_b';bs.textContent='▶';
  const br=document.createElement('button');br.className='tbtn2';br.textContent='↺';
  [bs,'click',()=>tmrToggle(o)].concat([]);
  bs.addEventListener('click',e=>{e.stopPropagation();tmrToggle(o);});
  bs.addEventListener('touchend',e=>{e.preventDefault();e.stopPropagation();tmrToggle(o);});
  br.addEventListener('click',e=>{e.stopPropagation();tmrReset(o);});
  br.addEventListener('touchend',e=>{e.preventDefault();e.stopPropagation();tmrReset(o);});
  tc.appendChild(bs);tc.appendChild(br);
  w.appendChild(lb);w.appendChild(dp);w.appendChild(tc);
  el.insertBefore(w,el.firstChild);
}
const fmt=s=>{const h=Math.floor(s/3600),m=Math.floor((s%3600)/60),ss=s%60;return h>0?`${h}:${String(m).padStart(2,'0')}:${String(ss).padStart(2,'0')}`:`${String(m).padStart(2,'0')}:${String(ss).padStart(2,'0')}`;};
function tmrUI(o){const d=document.getElementById(o.id+'_d'),b=document.getElementById(o.id+'_b');if(d){d.textContent=fmt(o.timerRemaining);d.className='td'+(o.timerRunning?' run':o.timerRemaining===0?' exp':'');}if(b)b.textContent=o.timerRunning?'⏸':'▶';}
function tmrToggle(o){if(o.timerRemaining<=0){tmrReset(o);return;}o.timerRunning=!o.timerRunning;if(o.timerRunning)tmrTick(o);tmrUI(o);}
function tmrReset(o){o.timerRunning=false;o.timerRemaining=o.timerDuration;clearTimeout(o._th);tmrUI(o);}
function tmrTick(o){if(!o.timerRunning)return;if(o.timerRemaining<=0){o.timerRunning=false;o.timerRemaining=0;tmrUI(o);toast_('⏰ '+o.label+' done!',3000);return;}o.timerRemaining--;tmrUI(o);o._th=setTimeout(()=>tmrTick(o),1000);}

// ═══════════════════════════════════════════════════
// ANIMATION SYSTEM
// ═══════════════════════════════════════════════════
let _animSpeedMult = 1.0;  // global playback speed multiplier

function animStart(o){
  if(!o.frames||o.frames.length<2){toast_('Need 2+ frames');return;}
  o.animPlaying=true;o.animFrame=0;animTick(o);
}
function animStop(o){o.animPlaying=false;clearTimeout(o._at);}
function animTick(o){
  if(!o.animPlaying)return;
  const f=o.frames[o.animFrame];
  const el=document.getElementById(o.id);
  if(el){const img=el.querySelector('.obj-img,.obj-sketch');if(img)img.src=f.src;}
  o.animFrame=(o.animFrame+1)%o.frames.length;
  // apply global speed multiplier — higher mult = faster = shorter delay
  const delay=Math.max(16,(f.dur||100)/_animSpeedMult);
  o._at=setTimeout(()=>animTick(o),delay);
}
function animToggle(o){
  if(!o.frames||o.frames.length<2){toast_('Need 2+ frames to animate');return;}
  if(o.animPlaying){animStop(o);toast_('⏸ Stopped');}
  else{animStart(o);toast_('▶ Animating');}
}

// ══════════════════════════════════════════════════════
// ANIMATOR MODAL  — full frame editor with draw-in-modal
// ══════════════════════════════════════════════════════
let _mAnimTh = null;          // preview playback timer
let _animCtx = null;          // offscreen draw canvas context (inside modal)
let _animDrawing = false;     // is user currently drawing on modal canvas
let _animDrawColor = '#ffffff';
let _animDrawSize  = 4;
let _animDrawErase = false;
let _animOnionOn   = false;
let _animOnionAlpha = 0.35;
let _animCurOid    = null;    // which object is being edited

// ── Open the animator modal ─────────────────────────
function openAnimEditor(o){
  if(o.type!=='image'&&o.type!=='sketch'){toast_('Select an image or sketch');return;}
  _animCurOid=o.id;
  clearTimeout(_mAnimTh);
  mo.classList.add('open');
  _renderAnimModal(o);
}

function _renderAnimModal(o){
  const frames=o.frames||[];
  const fhtml=_framesHTML(o,frames);

  document.getElementById('mb').innerHTML=`
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;gap:8px;flex-wrap:wrap">
      <div class="mt" style="margin-bottom:0">🎞 ANIMATE — ${esc(o.label)}</div>
      <div style="display:flex;gap:6px">
        <button class="btn bp" id="amde-drawbtn" onclick="animEnterDraw('${o.id}')">✏️ Draw next frame</button>
        <button class="btn bg" onclick="closeM()">Close</button>
      </div>
    </div>

    <!-- ── NORMAL PANEL ── -->
    <div id="amde-normal">
      <div style="display:flex;gap:14px;align-items:flex-start;flex-wrap:wrap;margin-bottom:10px">
        <div style="flex-shrink:0">
          <div class="ml" style="margin-bottom:5px">Preview</div>
          <img class="anim-preview" id="apv_${o.id}" src="${frames.length?frames[0].src:o.src}">
          <div style="display:flex;gap:5px;margin-top:6px">
            <button class="btn bp" style="flex:1;font-size:11px" id="apb_${o.id}" onclick="animModalPlay('${o.id}')">▶ Play</button>
            <button class="btn bg" style="font-size:11px" onclick="animModalReset('${o.id}')">↺</button>
          </div>
          <div style="margin-top:5px;font-size:10px;font-family:var(--mono);color:var(--dim)">${frames.length} frame${frames.length!==1?'s':''} · loops</div>
          <div class="anim-speed-row">
            <span class="anim-speed-lbl">Speed</span>
            <input type="range" min="10" max="800" value="${Math.round(_animSpeedMult*100)}" step="5"
              style="flex:1;accent-color:var(--acc)" title="Playback speed"
              oninput="animSetSpeed(this.value,this)">
            <span class="anim-speed-lbl" id="anim-speed-lbl-${o.id}">${_animSpeedMult.toFixed(1)}×</span>
          </div>
        </div>
        <div style="flex:1;min-width:180px">
          <div class="ml" style="margin-bottom:5px">Frames <span style="color:var(--dimmer)">(click = preview · ms = duration)</span></div>
          <div class="anim-frames" id="afs_${o.id}">${fhtml||'<span style="color:var(--dim);font-size:11px;font-family:var(--mono);padding:4px">No frames yet</span>'}</div>
          <div style="display:flex;gap:5px;margin-top:4px">
            <button class="btn bg" style="flex:1;font-size:11px" onclick="animAddF('${o.id}')">+ From file</button>
            <button class="btn bg" style="flex:1;font-size:11px" onclick="animAddCurrent('${o.id}')">+ Current image</button>
            ${frames.length?`<button class="btn bd" style="font-size:11px" onclick="animClearAll('${o.id}')">Clear all</button>`:''}
          </div>
        </div>
      </div>
    </div>

    <!-- ── DRAW PANEL (hidden until user clicks Draw next frame) ── -->
    <div class="anim-draw-area" id="amde-draw">
      <div class="anim-draw-toolbar">
        <!-- tool toggle -->
        <button class="anim-tool-btn on"  id="adtb-pen"   onclick="animDrawTool('pen')">✏️ Pen</button>
        <button class="anim-tool-btn"     id="adtb-erase" onclick="animDrawTool('erase')">⬜ Erase</button>
        <div class="sep" style="height:22px"></div>
        <!-- color + size -->
        <input type="color" class="anim-clr" id="adtb-clr" value="${_animDrawColor}" oninput="animDrawClr(this.value)">
        <input type="range" class="anim-sz-sl" id="adtb-sz" min="1" max="60" value="${_animDrawSize}" oninput="animDrawSz(this.value)">
        <span style="font-size:10px;font-family:var(--mono);color:var(--dim);min-width:22px" id="adtb-szlbl">${_animDrawSize}px</span>
        <div class="sep" style="height:22px"></div>
        <!-- onion skin -->
        <div class="onion-row">
          <button class="anim-tool-btn" id="adtb-onion" onclick="animToggleOnion()">👁 Onion</button>
          <input type="range" class="onion-sl" id="adtb-onion-sl" min="0" max="100" value="${Math.round(_animOnionAlpha*100)}" oninput="animOnionAlpha(this.value)" title="Onion skin opacity">
          <span class="onion-label" id="adtb-onion-lbl">${Math.round(_animOnionAlpha*100)}%</span>
        </div>
        <div class="sep" style="height:22px"></div>
        <!-- copy from frame -->
        <select class="ms" id="adtb-copy-sel" style="height:28px;font-size:11px;padding:2px 6px;max-width:130px">
          <option value="">Copy from frame…</option>
          ${frames.map((f,i)=>`<option value="${i}">Frame ${i+1}</option>`).join('')}
          <option value="src">Current image</option>
        </select>
        <button class="anim-tool-btn" onclick="animDrawCopyFrom('${o.id}')">Copy</button>
        <div class="sep" style="height:22px"></div>
        <!-- clear / back / commit -->
        <button class="anim-tool-btn" onclick="animDrawClear()">🗑 Clear</button>
        <div class="sep" style="height:22px"></div>
        <!-- zoom controls -->
        <button class="anim-tool-btn" onclick="animZoom(1.25)" title="Zoom in [+]">＋</button>
        <button class="anim-tool-btn" onclick="animZoom(0.8)"  title="Zoom out [−]">－</button>
        <button class="anim-tool-btn" id="adtb-zoomlbl" onclick="animZoomReset()" title="Reset zoom">100%</button>
        <div class="sep" style="height:22px"></div>
        <button class="anim-tool-btn" onclick="animExitDraw('${o.id}',false)">← Back</button>
        <button class="anim-tool-btn on" onclick="animExitDraw('${o.id}',true)" style="color:var(--grn);border-color:var(--grn)">✓ Add frame</button>
      </div>
      <!-- the canvas wrap fills remaining space -->
      <div class="anim-canvas-wrap" id="amde-cwrap">
        <canvas id="anim-onion"></canvas>
        <canvas id="anim-dc"></canvas>
      </div>
    </div>
  `;

  // wire up preview play state if playing
  _syncDrawBtn();
  // size the draw canvas once the modal DOM is inserted
  requestAnimationFrame(()=>_sizeAnimCanvas(o));
}

// ── Helpers ──────────────────────────────────────────

function _framesHTML(o,frames){
  return frames.map((f,i)=>`
    <div class="anim-frame${i===0?' active':''}" id="afr_${o.id}_${i}" onclick="animSelF('${o.id}',${i})">
      <img src="${f.src}" alt="f${i+1}">
      <div class="fr-num">F${i+1}</div>
      <input class="anim-dur-in" type="number" min="50" max="9999" value="${f.dur||100}"
        onclick="event.stopPropagation()" onchange="animSetDur('${o.id}',${i},this.value)" title="Duration ms">
      <span class="fr-del" onclick="event.stopPropagation();animDelF('${o.id}',${i})">✕</span>
    </div>`).join('');
}

function _syncDrawBtn(){
  const btn=document.getElementById('amde-drawbtn');
  if(btn){const drawVis=document.getElementById('amde-draw')?.classList.contains('vis');btn.textContent=drawVis?'← Frame list':'✏️ Draw next frame';}
}

// ── Sizing the in-modal draw canvas ──────────────────
function _sizeAnimCanvas(o){
  const wrap=document.getElementById('amde-cwrap');if(!wrap)return;
  const r=wrap.getBoundingClientRect();
  const W=Math.round(r.width)||500;
  const H=Math.round(r.height)||400;
  const animDC=document.getElementById('anim-dc');
  const animON=document.getElementById('anim-onion');
  if(!animDC||!animON)return;
  animDC.width=animON.width=W;
  animDC.height=animON.height=H;
  animDC.style.width=animON.style.width=W+'px';
  animDC.style.height=animON.style.height=H+'px';
  _animCtx=animDC.getContext('2d');
  _attachAnimDrawEvents(animDC);
  _applyAnimTransform();
  _applyPenCursor();
  _updateOnionSkin(o);
}

// ── Enter / exit draw mode ────────────────────────────
window.animEnterDraw=function(oid){
  // toggle draw mode via CSS class — CSS handles show/hide of panels
  const isDrawMode=mo.classList.contains('draw-mode');
  if(isDrawMode){
    mo.classList.remove('draw-mode');
    _animCtx=null;
    _syncDrawBtn();
    return;
  }
  mo.classList.add('draw-mode');
  _syncDrawBtn();
  const o=S.objects.find(x=>x.id===oid);
  // RAF twice: first for class to apply, second for layout to settle
  requestAnimationFrame(()=>requestAnimationFrame(()=>{
    _animZoom=1;_animPanX=0;_animPanY=0;
    _sizeAnimCanvas(o);
    _animUpdateZoomLabel();
  }));
};

window.animExitDraw=function(oid,commit){
  const o=S.objects.find(x=>x.id===oid);
  if(commit&&_animCtx){
    const cv=document.getElementById('anim-dc');
    if(cv){
      const src=cv.toDataURL('image/png');
      if(!o.frames)o.frames=[];
      o.frames.push({src,dur:100});
      renderObj(o);
      toast_('Frame added ✓');
    }
  }
  mo.classList.remove('draw-mode');
  _animCtx=null;
  // re-render frame list
  if(o)_renderAnimModal(o);
};

// ── Draw tool controls ────────────────────────────────

// Zoom state for the in-modal canvas
let _animZoom=1, _animPanX=0, _animPanY=0;

// Build the pen SVG cursor as a data URL.
// The pen points DOWN-LEFT, nib tip is the hotspot.
// Barrel rect fills with current color and width tracks brush size.
function _buildPenCursor(color, size, erasing){
  const clampedSize = Math.max(4, Math.min(size * _animZoom, 40));
  const barrelW = Math.round(clampedSize);
  const barrelH = Math.round(barrelW * 3);
  const nibH    = 10;
  const totalH  = barrelH + nibH + 4;
  const totalW  = barrelW + 8;
  const cx      = Math.round(totalW / 2);
  // hotspot = nib tip at bottom centre
  const hotX = cx;
  const hotY = totalH - 2;

  const barrelColor   = erasing ? '#888888' : color;
  const outlineColor  = '#000000';
  // contrast ring at nib tip so it's visible on any background
  const tipRingColor  = '#ffffff';

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${totalW}" height="${totalH}" viewBox="0 0 ${totalW} ${totalH}">
  <!-- barrel -->
  <rect x="${cx - barrelW/2}" y="2" width="${barrelW}" height="${barrelH}"
    rx="${barrelW * 0.25}" ry="${barrelW * 0.25}"
    fill="${barrelColor}" stroke="${outlineColor}" stroke-width="1.2"/>
  <!-- highlight stripe on barrel -->
  <rect x="${cx - barrelW/2 + 2}" y="6" width="${Math.max(2, barrelW * 0.18)}" height="${barrelH - 10}"
    rx="1" fill="rgba(255,255,255,0.25)"/>
  <!-- nib triangle -->
  <polygon points="${cx - barrelW/2},${barrelH + 2} ${cx + barrelW/2},${barrelH + 2} ${cx},${totalH - 2}"
    fill="${barrelColor}" stroke="${outlineColor}" stroke-width="1" stroke-linejoin="round"/>
  <!-- white tip ring for contrast -->
  <circle cx="${cx}" cy="${totalH - 2}" r="1.5" fill="${tipRingColor}" stroke="${outlineColor}" stroke-width="0.8"/>
  ${erasing ? `<!-- X mark for eraser --><text x="${cx}" y="${barrelH/2 + 5}" text-anchor="middle" font-size="${Math.max(8,barrelW-4)}" fill="white" font-family="sans-serif" font-weight="bold">✕</text>` : ''}
</svg>`;

  const encoded = 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(svg)));
  return { url: encoded, hotX, hotY };
}

function _applyPenCursor(){
  const wrap = document.getElementById('amde-cwrap');
  if(!wrap) return;
  const { url, hotX, hotY } = _buildPenCursor(_animDrawColor, _animDrawSize, _animDrawErase);
  wrap.style.cursor = `url('${url}') ${hotX} ${hotY}, crosshair`;
}

window.animDrawTool=function(t){
  _animDrawErase=(t==='erase');
  document.getElementById('adtb-pen')?.classList.toggle('on',!_animDrawErase);
  document.getElementById('adtb-erase')?.classList.toggle('on',_animDrawErase);
  _applyPenCursor();
};
window.animDrawClr=function(v){_animDrawColor=v; _applyPenCursor();};
window.animDrawSz =function(v){
  _animDrawSize=+v;
  const l=document.getElementById('adtb-szlbl');
  if(l)l.textContent=v+'px';
  _applyPenCursor();
};

// ── Zoom helpers ──────────────────────────────────────
function _animUpdateZoomLabel(){
  const lbl=document.getElementById('adtb-zoomlbl');
  if(lbl)lbl.textContent=Math.round(_animZoom*100)+'%';
}
window.animZoom=function(factor){
  _animZoom=Math.max(0.25,Math.min(8,_animZoom*factor));
  _animUpdateZoomLabel();
  _applyAnimTransform();
  _applyPenCursor();
};
window.animZoomReset=function(){
  _animZoom=1;_animPanX=0;_animPanY=0;
  _animUpdateZoomLabel();
  _applyAnimTransform();
  _applyPenCursor();
};
function _applyAnimTransform(){
  const cv=document.getElementById('anim-dc');
  const on=document.getElementById('anim-onion');
  if(!cv) return;
  const t=`translate(${_animPanX}px,${_animPanY}px) scale(${_animZoom})`;
  cv.style.transformOrigin='0 0';
  cv.style.transform=t;
  if(on){on.style.transformOrigin='0 0';on.style.transform=t;}
}
// Convert viewport coords on the canvas wrap to canvas pixel coords
function _wrapToCanvas(vx,vy){
  return { x:(vx-_animPanX)/_animZoom, y:(vy-_animPanY)/_animZoom };
}
window.animToggleOnion=function(){
  _animOnionOn=!_animOnionOn;
  document.getElementById('adtb-onion')?.classList.toggle('on',_animOnionOn);
  const o=S.objects.find(x=>x.id===_animCurOid);
  _updateOnionSkin(o);
};
window.animOnionAlpha=function(v){
  _animOnionAlpha=v/100;
  const l=document.getElementById('adtb-onion-lbl');if(l)l.textContent=v+'%';
  const o=S.objects.find(x=>x.id===_animCurOid);
  _updateOnionSkin(o);
};
window.animDrawClear=function(){
  if(!_animCtx)return;
  _animCtx.clearRect(0,0,document.getElementById('anim-dc').width,document.getElementById('anim-dc').height);
};
window.animDrawCopyFrom=function(oid){
  const o=S.objects.find(x=>x.id===oid);if(!o||!_animCtx)return;
  const sel=document.getElementById('adtb-copy-sel');if(!sel||!sel.value)return;
  const cv=document.getElementById('anim-dc');
  let src=null;
  if(sel.value==='src'){src=o.src;}
  else{const idx=parseInt(sel.value);if(o.frames&&o.frames[idx])src=o.frames[idx].src;}
  if(!src)return;
  const img=new Image();
  img.onload=()=>{
    _animCtx.clearRect(0,0,cv.width,cv.height);
    // scale to fit
    const scale=Math.min(cv.width/img.naturalWidth,cv.height/img.naturalHeight,1);
    const dx=(cv.width-img.naturalWidth*scale)/2;
    const dy=(cv.height-img.naturalHeight*scale)/2;
    _animCtx.drawImage(img,dx,dy,img.naturalWidth*scale,img.naturalHeight*scale);
  };
  img.src=src;
  toast_('Copied');sel.value='';
};

// ── Onion skin rendering ──────────────────────────────
function _updateOnionSkin(o){
  const cv=document.getElementById('anim-onion');if(!cv)return;
  const ctx=cv.getContext('2d');
  ctx.clearRect(0,0,cv.width,cv.height);
  if(!_animOnionOn||!o)return;
  // show the last frame as onion skin
  const frames=o.frames||[];
  let src=frames.length?frames[frames.length-1].src:o.src;
  if(!src)return;
  const img=new Image();
  img.onload=()=>{
    ctx.clearRect(0,0,cv.width,cv.height);
    ctx.globalAlpha=_animOnionAlpha;
    const scale=Math.min(cv.width/img.naturalWidth,cv.height/img.naturalHeight,1);
    const dx=(cv.width-img.naturalWidth*scale)/2;
    const dy=(cv.height-img.naturalHeight*scale)/2;
    ctx.drawImage(img,dx,dy,img.naturalWidth*scale,img.naturalHeight*scale);
    ctx.globalAlpha=1;
  };
  img.src=src;
}

// ── In-modal draw events (attach to the WRAP div, not the canvas) ──
function _attachAnimDrawEvents(cv){
  // We attach events to the wrap so zoom/pan doesn't fight drawing.
  // The canvas itself is transformed; coords must be un-transformed.
  const wrap=document.getElementById('amde-cwrap');
  if(!wrap)return;

  // Replace wrap with clone to remove old listeners
  const fresh=wrap.cloneNode(true);
  wrap.parentNode.replaceChild(fresh,wrap);

  // Re-get the canvas inside the new clone
  const newCV=fresh.querySelector('#anim-dc');
  const newON=fresh.querySelector('#anim-onion');
  if(!newCV)return;
  _animCtx=newCV.getContext('2d');

  // Reset zoom/pan state when entering draw mode fresh
  _animZoom=1;_animPanX=0;_animPanY=0;
  _applyAnimTransform();
  _applyPenCursor();
  _animUpdateZoomLabel();

  let drawing=false;
  let spaceHeld=false;
  let panning=false, panSX=0,panSY=0,panOX=0,panOY=0;
  // touch pinch state
  let pinchDist=null, pinchMX=0,pinchMY=0;
  let pinchPanOX=0, pinchPanOY=0, pinchZoomO=1;

  // Get canvas coords from a viewport-relative point on the wrap
  function wrapCoords(e){
    const r=fresh.getBoundingClientRect();
    const src=e.touches?e.touches[0]:e;
    const vx=src.clientX-r.left;
    const vy=src.clientY-r.top;
    return _wrapToCanvas(vx,vy);
  }
  function wrapVP(e){
    const r=fresh.getBoundingClientRect();
    const src=e.touches?e.touches[0]:e;
    return{vx:src.clientX-r.left, vy:src.clientY-r.top};
  }

  function beginDraw(e){
    if(panning)return;
    drawing=true;
    const {x,y}=wrapCoords(e);
    _animCtx.beginPath();
    _animCtx.moveTo(x,y);
    if(_animDrawErase){
      _animCtx.globalCompositeOperation='destination-out';
      _animCtx.lineWidth=_animDrawSize*4;
    }else{
      _animCtx.globalCompositeOperation='source-over';
      _animCtx.strokeStyle=_animDrawColor;
      _animCtx.lineWidth=_animDrawSize;
    }
    _animCtx.lineCap='round';_animCtx.lineJoin='round';
  }
  function contDraw(e){
    if(!drawing)return;
    const {x,y}=wrapCoords(e);
    _animCtx.lineTo(x,y);_animCtx.stroke();
  }
  function endDraw(){
    if(drawing){drawing=false;_animCtx.closePath();_animCtx.globalCompositeOperation='source-over';}
  }

  // ── MOUSE ──
  fresh.addEventListener('mousedown',e=>{
    e.preventDefault();
    if(e.button===1||spaceHeld||e.button===2){
      panning=true;
      const vp=wrapVP(e);panSX=vp.vx;panSY=vp.vy;panOX=_animPanX;panOY=_animPanY;
      fresh.style.cursor='grabbing';
      return;
    }
    beginDraw(e);
  });
  fresh.addEventListener('mousemove',e=>{
    if(panning){
      const vp=wrapVP(e);
      _animPanX=panOX+(vp.vx-panSX);
      _animPanY=panOY+(vp.vy-panSY);
      _applyAnimTransform();
      return;
    }
    contDraw(e);
  });
  fresh.addEventListener('mouseup',e=>{
    if(panning){panning=false;fresh.style.cursor='';_applyPenCursor();}
    endDraw();
  });
  fresh.addEventListener('mouseleave',()=>{endDraw();});

  // ── WHEEL (zoom centred on cursor) ──
  fresh.addEventListener('wheel',e=>{
    e.preventDefault();
    const r=fresh.getBoundingClientRect();
    const mx=e.clientX-r.left, my=e.clientY-r.top;
    const delta=e.deltaY<0?1.1:1/1.1;
    const newZoom=Math.max(0.25,Math.min(8,_animZoom*delta));
    const scale=newZoom/_animZoom;
    _animPanX=mx-scale*(mx-_animPanX);
    _animPanY=my-scale*(my-_animPanY);
    _animZoom=newZoom;
    _animUpdateZoomLabel();
    _applyAnimTransform();
    _applyPenCursor();
  },{passive:false});

  // ── KEYBOARD (space=pan) — scoped to modal ──
  function onKeyDown(e){
    if(e.code==='Space'&&mo.classList.contains('draw-mode')){
      spaceHeld=true;fresh.style.cursor='grab';e.preventDefault();
    }
    // + / - zoom shortcuts
    if(mo.classList.contains('draw-mode')){
      if(e.key==='='||e.key==='+'){window.animZoom(1.25);e.preventDefault();}
      if(e.key==='-'){window.animZoom(0.8);e.preventDefault();}
      if(e.key==='0'){window.animZoomReset();e.preventDefault();}
    }
  }
  function onKeyUp(e){
    if(e.code==='Space'){spaceHeld=false;if(!panning){fresh.style.cursor='';_applyPenCursor();}}
  }
  document.addEventListener('keydown',onKeyDown);
  document.addEventListener('keyup',onKeyUp);
  // clean up key listeners when modal closes
  fresh._cleanupKeys=()=>{document.removeEventListener('keydown',onKeyDown);document.removeEventListener('keyup',onKeyUp);};

  // ── TOUCH ──
  let activeT={};
  fresh.addEventListener('touchstart',e=>{
    e.preventDefault();
    for(const t of e.changedTouches)activeT[t.identifier]=t;
    const ids=Object.keys(activeT);
    if(ids.length===2){
      // pinch start
      endDraw();
      const t0=activeT[ids[0]],t1=activeT[ids[1]];
      pinchDist=Math.hypot(t1.clientX-t0.clientX,t1.clientY-t0.clientY);
      const mx=(t0.clientX+t1.clientX)/2,my=(t0.clientY+t1.clientY)/2;
      const r=fresh.getBoundingClientRect();
      pinchMX=mx-r.left;pinchMY=my-r.top;
      pinchPanOX=_animPanX;pinchPanOY=_animPanY;pinchZoomO=_animZoom;
    } else if(ids.length===1){
      beginDraw(e);
    }
  },{passive:false});

  fresh.addEventListener('touchmove',e=>{
    e.preventDefault();
    for(const t of e.changedTouches)activeT[t.identifier]=t;
    const ids=Object.keys(activeT);
    if(ids.length>=2){
      endDraw();
      const t0=activeT[ids[0]],t1=activeT[ids[1]];
      const mx=(t0.clientX+t1.clientX)/2,my=(t0.clientY+t1.clientY)/2;
      const dist=Math.hypot(t1.clientX-t0.clientX,t1.clientY-t0.clientY);
      const r=fresh.getBoundingClientRect();
      const vmx=mx-r.left,vmy=my-r.top;
      if(pinchDist>0){
        const scaleDelta=dist/pinchDist;
        const nz=Math.max(0.25,Math.min(8,pinchZoomO*scaleDelta));
        const sf=nz/pinchZoomO;
        _animPanX=pinchMX-sf*(pinchMX-pinchPanOX);
        _animPanY=pinchMY-sf*(pinchMY-pinchPanOY);
        _animZoom=nz;
      }
      // also pan from midpoint movement (relative to start)
      _animPanX+=(vmx-pinchMX);
      _animPanY+=(vmy-pinchMY);
      pinchMX=vmx;pinchMY=vmy;
      _animUpdateZoomLabel();
      _applyAnimTransform();
      _applyPenCursor();
    } else if(ids.length===1){
      contDraw(e);
    }
  },{passive:false});

  fresh.addEventListener('touchend',e=>{
    e.preventDefault();
    for(const t of e.changedTouches)delete activeT[t.identifier];
    if(Object.keys(activeT).length<2)pinchDist=null;
    endDraw();
  },{passive:false});
}

// ── Frame management ──────────────────────────────────
window.animSelF=function(oid,i){
  const o=S.objects.find(x=>x.id===oid);if(!o||!o.frames)return;
  const pv=document.getElementById('apv_'+oid);if(pv)pv.src=o.frames[i].src;
  document.querySelectorAll(`[id^="afr_${oid}_"]`).forEach(e=>e.classList.remove('active'));
  const el=document.getElementById(`afr_${oid}_${i}`);if(el)el.classList.add('active');
};
window.animSetDur=function(oid,i,v){
  const o=S.objects.find(x=>x.id===oid);
  if(o&&o.frames&&o.frames[i])o.frames[i].dur=Math.max(50,parseInt(v)||100);
};
window.animDelF=function(oid,i){
  const o=S.objects.find(x=>x.id===oid);if(!o||!o.frames)return;
  animStop(o);o.frames.splice(i,1);if(!o.frames.length)o.frames=null;
  renderObj(o);_renderAnimModal(o);toast_('Frame removed');
};
window.animClearAll=function(oid){
  const o=S.objects.find(x=>x.id===oid);if(!o)return;
  animStop(o);o.frames=null;o.animFrame=0;renderObj(o);_renderAnimModal(o);toast_('Cleared');
};
window.animAddCurrent=function(oid){
  const o=S.objects.find(x=>x.id===oid);if(!o)return;
  if(!o.frames)o.frames=[];o.frames.push({src:o.src,dur:100});renderObj(o);_renderAnimModal(o);toast_('Frame added');
};
window.animAddF=function(oid){window._animOid=oid;document.getElementById('fi-frame').click();};

// ── Preview playback ──────────────────────────────────
window.animModalPlay=function(oid){
  clearTimeout(_mAnimTh);
  const o=S.objects.find(x=>x.id===oid);if(!o||!o.frames||!o.frames.length)return;
  const btn=document.getElementById('apb_'+oid);
  if(btn&&btn.textContent.startsWith('▶')){btn.textContent='⏸ Stop';_mAnimLoop(oid,0);}
  else{if(btn)btn.textContent='▶ Play';clearTimeout(_mAnimTh);}
};
function _mAnimLoop(oid,i){
  clearTimeout(_mAnimTh);
  const o=S.objects.find(x=>x.id===oid);if(!o||!o.frames)return;
  const pv=document.getElementById('apv_'+oid);if(!pv)return;
  pv.src=o.frames[i].src;
  document.querySelectorAll(`[id^="afr_${oid}_"]`).forEach(e=>e.classList.remove('active'));
  const fel=document.getElementById(`afr_${oid}_${i}`);if(fel)fel.classList.add('active');
  const btn=document.getElementById('apb_'+oid);
  if(btn&&btn.textContent.startsWith('⏸'))
    _mAnimTh=setTimeout(()=>_mAnimLoop(oid,(i+1)%o.frames.length),Math.max(16,(o.frames[i].dur||100)/_animSpeedMult));
}
window.animSetSpeed=function(v,el){
  _animSpeedMult=Math.max(0.1,Math.min(8,v/100));
  // Update label — find it near the slider
  if(el){const lbl=el.nextElementSibling;if(lbl)lbl.textContent=_animSpeedMult.toFixed(1)+'×';}
  // If an animation is running, it will pick up the new speed on next tick naturally
};

window.animModalReset=function(oid){
  clearTimeout(_mAnimTh);
  const o=S.objects.find(x=>x.id===oid);
  const btn=document.getElementById('apb_'+oid);if(btn)btn.textContent='▶ Play';
  const pv=document.getElementById('apv_'+oid);if(pv&&o&&o.frames&&o.frames.length)pv.src=o.frames[0].src;
};

document.getElementById('fi-frame').addEventListener('change',e=>{
  const f=e.target.files[0];if(!f)return;
  const oid=window._animOid;const o=S.objects.find(x=>x.id===oid);if(!o)return;
  const rd=new FileReader();
  rd.onload=ev=>{if(!o.frames)o.frames=[];o.frames.push({src:ev.target.result,dur:100});renderObj(o);_renderAnimModal(o);toast_('Frame added');};
  rd.readAsDataURL(f);e.target.value='';
});

// ═══════════════════════════════════════════════════
// OBJECT EVENTS
// ═══════════════════════════════════════════════════
function attachObjEv(el,o){
  let dsx,dsy,osx,osy,moved,lpT,tst,ltap=0;

  // Shared drag-start logic
  function beginDragObj(e){
    if(e.shiftKey){addToMultiSel(o.id);return;}
    if(S.multiSel.includes(o.id)&&S.multiSel.length>1){startGroupMove(e);return;}
    clearMultiSel();
    selObj(o.id);
    dsx=e.clientX;dsy=e.clientY;osx=o.x;osy=o.y;moved=false;
    const mm=e2=>{const dx=(e2.clientX-dsx)/S.zoom,dy=(e2.clientY-dsy)/S.zoom;if(Math.abs(dx)>2||Math.abs(dy)>2)moved=true;o.x=osx+dx;o.y=osy+dy;el.style.left=o.x+'px';el.style.top=o.y+'px';if(moved)redrawConnections();};
    const mu=()=>{document.removeEventListener('mousemove',mm);document.removeEventListener('mouseup',mu);if(moved){pushUndo();redrawConnections();}else if(!moved&&o.actionType)execAction(o);};
    document.addEventListener('mousemove',mm);document.addEventListener('mouseup',mu);
  }

  // For textbox: the title bar is the ONLY drag surface
  if(o.type==='textbox'){
    // Title bar mousedown → drag
    setTimeout(()=>{
      const bar=document.getElementById(o.id+'_bar');
      if(!bar)return;
      bar.addEventListener('mousedown',e=>{
        if(S.tool==='conn'){handleConnClick(o);return;}
        if(S.tool==='exp'){if(o.actionType){const cx=e.clientX,cy=e.clientY;const mu=e2=>{document.removeEventListener('mouseup',mu);if(Math.abs(e2.clientX-cx)<6&&Math.abs(e2.clientY-cy)<6)execAction(o);};document.addEventListener('mouseup',mu);}return;}
        if(S.tool!=='sel'||e.button===2)return;
        if(e.target.closest('.tb-fmt'))return;
        e.stopPropagation();
        selObj(o.id);
        beginDragObj(e);
      });
      bar.addEventListener('contextmenu',e=>{e.preventDefault();e.stopPropagation();selObj(o.id);showCM(e.clientX,e.clientY,o);});
    },0);
  }

  el.addEventListener('mousedown',e=>{
    // Connect mode: pick source then target
    if(S.tool==='conn'){
      e.stopPropagation();
      if(e.button===0) handleConnClick(o);
      return;
    }
    // Explore mode: fire action on click, nothing else
    if(S.tool==='exp'){
      e.stopPropagation();
      if(e.button===0&&o.actionType){
        const cx=e.clientX,cy=e.clientY;
        const mu=e2=>{document.removeEventListener('mouseup',mu);if(Math.abs(e2.clientX-cx)<6&&Math.abs(e2.clientY-cy)<6)execAction(o);};
        document.addEventListener('mouseup',mu);
      }
      return;
    }
    if(S.tool!=='sel'||e.button===2)return;
    // Textbox: only drag from bar (handled above), but still select on any click
    if(o.type==='textbox'){
      if(e.target.closest('.tb-bar'))return; // handled by bar listener
      if(e.target.closest('.tb-fmt'))return;
      // clicking text area or pager: just select, don't drag
      selObj(o.id);
      return;
    }
    if(e.target.classList.contains('rh')){startResize(e.clientX,e.clientY,o,el);return;}
    if(e.target.closest('.tb-fmt'))return;
    const tb=el.querySelector('.obj-tb');if(tb&&tb.classList.contains('ed'))return;
    e.stopPropagation();
    beginDragObj(e);
  });
  el.addEventListener('contextmenu',e=>{
    if(S.tool==='exp')return;
    if(o.type==='textbox'&&e.target.closest('.tb-bar'))return; // handled by bar
    e.preventDefault();e.stopPropagation();selObj(o.id);showCM(e.clientX,e.clientY,o);
  });

  // Touch on bar — drag textbox via bar only
  setTimeout(()=>{
    const bar=document.getElementById(o.id+'_bar');
    if(!bar||o.type!=='textbox')return;
    bar.addEventListener('touchstart',e=>{
      if(e.touches.length>1)return;
      if(S.tool!=='sel')return;
      e.stopPropagation();
      const t=e.touches[0];tst=Date.now();dsx=t.clientX;dsy=t.clientY;osx=o.x;osy=o.y;moved=false;
      selObj(o.id);
      lpT=setTimeout(()=>{if(!moved){lpr.style.left=t.clientX+'px';lpr.style.top=t.clientY+'px';lpr.classList.add('go');setTimeout(()=>lpr.classList.remove('go'),450);showCM(t.clientX,t.clientY,o);}},550);
    },{passive:true});
    bar.addEventListener('touchmove',e=>{
      if(e.touches.length>1||S.tool!=='sel')return;
      e.stopPropagation();
      const t=e.touches[0],dx=(t.clientX-dsx)/S.zoom,dy=(t.clientY-dsy)/S.zoom;
      if(Math.abs(dx)>4||Math.abs(dy)>4){moved=true;clearTimeout(lpT);}
      o.x=osx+dx;o.y=osy+dy;el.style.left=o.x+'px';el.style.top=o.y+'px';
      redrawConnections();
    },{passive:true});
    bar.addEventListener('touchend',e=>{
      clearTimeout(lpT);if(moved){pushUndo();redrawConnections();}
      e.stopPropagation();
    },{passive:true});
  },0);

  el.addEventListener('touchstart',e=>{
    if(e.touches.length>1)return;
    if(S.tool==='exp'){
      e.stopPropagation();tst=Date.now();moved=false;
      const t=e.touches[0];dsx=t.clientX;dsy=t.clientY;return;
    }
    if(S.tool!=='sel')return;
    if(o.type==='textbox'){
      // for textbox, touch on bar handled above; on text area just select + double-tap
      e.stopPropagation();
      selObj(o.id);
      const now=Date.now();if(now-ltap<350)startEdit(el,o);ltap=now;
      return;
    }
    const tb=el.querySelector('.obj-tb');if(tb&&tb.classList.contains('ed'))return;
    e.stopPropagation();
    const t=e.touches[0];tst=Date.now();dsx=t.clientX;dsy=t.clientY;osx=o.x;osy=o.y;moved=false;
    selObj(o.id);
    lpT=setTimeout(()=>{if(!moved){lpr.style.left=t.clientX+'px';lpr.style.top=t.clientY+'px';lpr.classList.add('go');setTimeout(()=>lpr.classList.remove('go'),450);showCM(t.clientX,t.clientY,o);}},550);
  },{passive:true});
  el.addEventListener('touchmove',e=>{
    if(e.touches.length>1)return;
    if(S.tool==='exp'){const t=e.touches[0];if(Math.abs(t.clientX-dsx)>6||Math.abs(t.clientY-dsy)>6)moved=true;return;}
    if(S.tool!=='sel')return;
    if(o.type==='textbox')return; // move handled by bar
    e.stopPropagation();
    const t=e.touches[0],dx=(t.clientX-dsx)/S.zoom,dy=(t.clientY-dsy)/S.zoom;
    if(Math.abs(dx)>4||Math.abs(dy)>4){moved=true;clearTimeout(lpT);}
    o.x=osx+dx;o.y=osy+dy;el.style.left=o.x+'px';el.style.top=o.y+'px';
    redrawConnections();
  },{passive:true});
  el.addEventListener('touchend',e=>{
    if(S.tool==='exp'){if(!moved&&o.actionType&&Date.now()-tst<500)execAction(o);return;}
    clearTimeout(lpT);if(S.tool!=='sel')return;
    if(o.type==='textbox')return;
    e.stopPropagation();
    if(moved){pushUndo();redrawConnections();}
    else if(!moved&&o.actionType&&Date.now()-tst<500)execAction(o);
  },{passive:true});

  el.querySelector('.rh').addEventListener('touchstart',e=>{e.stopPropagation();e.preventDefault();startResize(e.touches[0].clientX,e.touches[0].clientY,o,el);},{passive:false});
}

function startResize(sx,sy,o,el){
  const sw=o.w,sh=o.h;
  const mv=e=>{
    const cx=e.clientX??e.touches?.[0]?.clientX??sx;
    const cy=e.clientY??e.touches?.[0]?.clientY??sy;
    o.w=Math.max(20,sw+(cx-sx)/S.zoom);
    o.h=Math.max(20,sh+(cy-sy)/S.zoom);
    el.style.width=o.w+'px';el.style.height=o.h+'px';
  };
  const up=()=>{
    document.removeEventListener('mousemove',mv);document.removeEventListener('mouseup',up);
    document.removeEventListener('touchmove',mv);document.removeEventListener('touchend',up);
    // After resize, ensure image/sketch fills element correctly
    const img=el.querySelector('.obj-img,.obj-sketch');
    if(img){img.style.width='100%';img.style.height='100%';}
    // If animated, restore current frame src in case it was lost
    if(o.frames&&o.frames.length>0){
      const fidx=Math.min(o.animFrame||0,o.frames.length-1);
      if(img)img.src=o.frames[fidx].src;
    }
  };
  document.addEventListener('mousemove',mv);document.addEventListener('mouseup',up);
  document.addEventListener('touchmove',mv,{passive:true});document.addEventListener('touchend',up);
}

function selObj(id){
  if(S.selId){const p=document.getElementById(S.selId);if(p)p.classList.remove('sel');}
  S.selId=id;
  if(id){const el=document.getElementById(id);if(el)el.classList.add('sel');}
}
function delObj(id){
  pushUndo();
  const o=S.objects.find(x=>x.id===id);
  if(o){clearTimeout(o._th);if(o.animPlaying)animStop(o);}
  S.objects=S.objects.filter(x=>x.id!==id);
  const el=document.getElementById(id);if(el)el.remove();
  if(S.selId===id)S.selId=null;
  // remove any connections involving this object
  S.connections=S.connections.filter(cn=>cn.fromId!==id&&cn.toId!==id);
  redrawConnections();
  updateStat();
  updateObjPanel();
}
function dupObj(id){
  const o=S.objects.find(x=>x.id===id);if(!o)return;
  mkObj(o.type,o.x+20,o.y+20,{
    w:o.w,h:o.h,label:o.label,src:o.src,text:o.text,
    strokeData:o.strokeData,
    fontSize:o.fontSize,fontColor:o.fontColor,bold:o.bold,italic:o.italic,
    timerDuration:o.timerDuration,
    frames:o.frames?o.frames.map(f=>({...f})):null,
  });
  toast_('Duplicated');
}

// ═══════════════════════════════════════════════════
// ACTION SYSTEM
// ═══════════════════════════════════════════════════
function execAction(o){
  if(!o.actionType)return;
  const T=o.actionType;
  if(T==='pan-to'){
    const d=o.actionData||{};
    if(d.x!=null){S.panX=d.x;S.panY=d.y;S.zoom=d.zoom||S.zoom;applyXform();toast_('📍 Navigated');}
  } else if(T==='play-pause'){
    const t=S.objects.find(x=>x.id===o.actionTarget);
    if(t){const m=document.getElementById(t.id+'_m');if(m){m.paused?m.play():m.pause();toast_(m.paused?'⏸ Paused':'▶ Playing');}}
  } else if(T==='show-hide'){
    [].concat(o.actionTarget).forEach(tid=>{
      const t=S.objects.find(x=>x.id===tid);
      if(t){t.hidden=!t.hidden;const el=document.getElementById(t.id);if(el)el.classList.toggle('hid',t.hidden);}
    });
    toast_('👁 Toggled');
  } else if(T==='timer-ctrl'){
    const t=S.objects.find(x=>x.id===o.actionTarget);
    if(t&&t.type==='timer'){
      const s=(o.actionData&&o.actionData.timerAction)||'toggle';
      if(s==='toggle')tmrToggle(t);else if(s==='reset')tmrReset(t);
      else if(s==='start'&&!t.timerRunning)tmrToggle(t);
      else if(s==='stop'&&t.timerRunning)tmrToggle(t);
    }
  } else if(T==='anim-ctrl'){
    // FIX: look up target properly, allow single-frame toggle for preview
    const t=S.objects.find(x=>x.id===o.actionTarget);
    if(t){
      if(t.frames&&t.frames.length>=2){
        if(t.animPlaying){animStop(t);toast_('⏸ Stopped');}
        else{animStart(t);toast_('▶ Animating');}
      } else {
        toast_('Object needs 2+ frames to animate');
      }
    }
  } else if(T==='move-to'){
    const d=o.actionData||{};
    if(d.tx!=null){moveObjAnimated(o,d.tx,d.ty,d.dur||600,d.ease||[0.4,0,0.2,1]);}
  }
}

// ── Animated move-to ─────────────────────────────────
function moveObjAnimated(o,tx,ty,dur,ease){
  if(o._moveTween){cancelAnimationFrame(o._moveTween);o._moveTween=null;}
  const sx=o.x, sy=o.y;
  const start=performance.now();
  function step(now){
    const t=Math.min(1,(now-start)/dur);
    const et=cubicBezierProgress(t,ease[0],ease[1],ease[2],ease[3]);
    o.x=sx+(tx-sx)*et;
    o.y=sy+(ty-sy)*et;
    const el=document.getElementById(o.id);
    if(el){el.style.left=o.x+'px';el.style.top=o.y+'px';}
    if(t<1)o._moveTween=requestAnimationFrame(step);
    else{o.x=tx;o.y=ty;o._moveTween=null;}
  }
  o._moveTween=requestAnimationFrame(step);
}

// Solve cubic bezier for t given x (Newton-Raphson)
function cubicBezierProgress(t,p1x,p1y,p2x,p2y){
  // sample the bezier curve defined by control points
  function sampleX(t){return 3*t*(1-t)*(1-t)*p1x+3*t*t*(1-t)*p2x+t*t*t;}
  function sampleY(t){return 3*t*(1-t)*(1-t)*p1y+3*t*t*(1-t)*p2y+t*t*t;}
  // find t for given x via binary search
  let lo=0,hi=1,mt=t;
  for(let i=0;i<8;i++){mt=(lo+hi)/2;const sx=sampleX(mt);if(Math.abs(sx-t)<0.0001)break;if(sx<t)lo=mt;else hi=mt;}
  return sampleY(mt);
}

// ═══════════════════════════════════════════════════
// CONTEXT MENU
// ═══════════════════════════════════════════════════
let cmId=null;
function showCM(x,y,o){
  cmId=o.id;
  document.getElementById('cm-t').textContent=o.type.toUpperCase()+(o.label!==o.type?' — '+o.label:'');
  document.getElementById('cm-anim').style.display=(o.type==='image'||o.type==='sketch')?'flex':'none';
  cm.style.display='block';
  cm.style.left=Math.min(x,window.innerWidth-210)+'px';
  cm.style.top=Math.min(y,window.innerHeight-320)+'px';
}
function hideCM(){cm.style.display='none';cmId=null;}

document.getElementById('cm-del').addEventListener('click',()=>{if(cmId)delObj(cmId);hideCM();});
document.getElementById('cm-conn').addEventListener('click',()=>{
  if(!cmId)return;hideCM();
  // pre-select source and enter connect mode
  enterConnectMode();
  const o=S.objects.find(x=>x.id===cmId);if(o)handleConnClick(o);
});
document.getElementById('cm-dup').addEventListener('click',()=>{if(cmId)dupObj(cmId);hideCM();});
document.getElementById('cm-frt').addEventListener('click',()=>{if(!cmId)return;const o=S.objects.find(x=>x.id===cmId);if(o){o.zIndex=Math.max(...S.objects.map(x=>x.zIndex))+1;document.getElementById(o.id).style.zIndex=o.zIndex;}hideCM();});
document.getElementById('cm-bck').addEventListener('click',()=>{if(!cmId)return;const o=S.objects.find(x=>x.id===cmId);if(o){o.zIndex=Math.max(1,Math.min(...S.objects.map(x=>x.zIndex))-1);document.getElementById(o.id).style.zIndex=o.zIndex;}hideCM();});
document.getElementById('cm-vis').addEventListener('click',()=>{if(!cmId)return;const o=S.objects.find(x=>x.id===cmId);if(o){o.hidden=!o.hidden;const el=document.getElementById(o.id);if(el)el.classList.toggle('hid',o.hidden);}hideCM();});
document.getElementById('cm-ren').addEventListener('click',()=>{
  if(!cmId)return;const o=S.objects.find(x=>x.id===cmId);hideCM();if(!o)return;
  if(o.type==='textbox'){const el=document.getElementById(o.id);startEdit(el,o);}
  else{openM(`<div class="mt">RENAME</div><div class="mf"><label class="ml">Label</label><input class="mi" id="ri" value="${esc(o.label)}"></div><div class="ma"><button class="btn bg" onclick="closeM()">Cancel</button><button class="btn bp" onclick="doRen('${o.id}')">Save</button></div>`);setTimeout(()=>document.getElementById('ri')?.focus(),60);}
});
document.getElementById('cm-anim').addEventListener('click',()=>{if(!cmId)return;const o=S.objects.find(x=>x.id===cmId);hideCM();if(o)openAnimEditor(o);});
document.getElementById('cm-act').addEventListener('click', ()=>{if(!cmId)return;const o=S.objects.find(x=>x.id===cmId);hideCM();if(o)openActionEd(o);});

// ═══════════════════════════════════════════════════
// ACTION EDITOR
// ═══════════════════════════════════════════════════
function _openActionEdBase(o){
  const others=S.objects.filter(x=>x.id!==o.id);
  const mkOpts=(arr,sel)=>arr.map(x=>`<option value="${x.id}"${sel===x.id?' selected':''}>${esc(x.label)} (${x.type})</option>`).join('');
  const media=others.filter(x=>x.type==='audio'||x.type==='video');
  const timers=others.filter(x=>x.type==='timer');
  const animable=others.filter(x=>x.type==='image'||x.type==='sketch');
  const cur=o.actionType||'none',pd=o.actionData||{},ta=pd.timerAction||'toggle';
  openM(`<div class="mt">⚡ SET ACTION — ${esc(o.label)}</div>
    <div class="mf"><label class="ml">When tapped/clicked:</label>
      <select class="ms" id="ae-t" onchange="aeChg()">
        <option value="none"${cur==='none'?' selected':''}>— No action —</option>
        <option value="pan-to"${cur==='pan-to'?' selected':''}>📍 Navigate to position</option>
        <option value="play-pause"${cur==='play-pause'?' selected':''}>▶ Play/Pause media</option>
        <option value="show-hide"${cur==='show-hide'?' selected':''}>👁 Toggle visibility</option>
        <option value="timer-ctrl"${cur==='timer-ctrl'?' selected':''}>⏱ Control timer</option>
        <option value="anim-ctrl"${cur==='anim-ctrl'?' selected':''}>🎞 Play/Stop animation</option>
        <option value="move-to"${cur==='move-to'?' selected':''}>🚀 Move object to position</option>
      </select>
    </div>
    <div class="asf${cur==='pan-to'?' vis':''}" id="sb-pan"><div class="mf"><label class="ml">x:${Math.round(pd.x||0)} y:${Math.round(pd.y||0)} z:${Math.round((pd.zoom||1)*100)}%</label><button class="btn bg" style="width:100%" onclick="capPos('${o.id}')">📍 Capture current view</button></div></div>
    <div class="asf${cur==='play-pause'?' vis':''}" id="sb-pp"><div class="mf"><label class="ml">Target media</label><select class="ms" id="ae-m">${media.length?mkOpts(media,o.actionTarget):'<option>No media</option>'}</select></div></div>
    <div class="asf${cur==='show-hide'?' vis':''}" id="sb-sh"><div class="mf"><label class="ml">Target object</label><select class="ms" id="ae-sh">${others.length?mkOpts(others,o.actionTarget):'<option>No others</option>'}</select></div></div>
    <div class="asf${cur==='timer-ctrl'?' vis':''}" id="sb-tc"><div class="mf"><label class="ml">Target timer</label><select class="ms" id="ae-ti">${timers.length?mkOpts(timers,o.actionTarget):'<option>No timers</option>'}</select></div><div class="mf"><label class="ml">Action</label><select class="ms" id="ae-ta"><option value="toggle"${ta==='toggle'?' selected':''}>Toggle</option><option value="start"${ta==='start'?' selected':''}>Start</option><option value="stop"${ta==='stop'?' selected':''}>Stop</option><option value="reset"${ta==='reset'?' selected':''}>Reset</option></select></div></div>
    <div class="asf${cur==='anim-ctrl'?' vis':''}" id="sb-ac"><div class="mf"><label class="ml">Target image/sketch</label><select class="ms" id="ae-ac">${animable.length?mkOpts(animable,o.actionTarget):'<option>No images/sketches</option>'}</select></div></div>
    <div class="asf${cur==='move-to'?' vis':''}" id="sb-mv">
      <div class="mf"><label class="ml">Destination — captures this object's target position</label>
        <button class="btn bg" style="width:100%" onclick="capMoveDest('${o.id}')">🚀 Capture destination from current object position</button>
        <div style="font-size:10px;font-family:var(--mono);color:var(--dim);margin-top:4px" id="mv-dest-lbl-${o.id}">
          ${pd.tx!=null?'Target: x:'+Math.round(pd.tx)+' y:'+Math.round(pd.ty):'Move object to desired position, then click capture'}
        </div>
      </div>
      <div class="mf">
        <label class="ml">Duration (ms)</label>
        <input class="mi" type="number" id="ae-mv-dur" min="50" max="9999" value="${pd.dur||600}" style="width:100px">
      </div>
      <div class="mf">
        <label class="ml">Easing curve</label>
        <div class="ease-presets" id="ease-presets-${o.id}">
          ${['Linear','Ease','EaseIn','EaseOut','EaseInOut','Bounce','Spring','Step'].map(n=>`<button class="ease-preset${(pd.easeName||'Ease')===n?' on':''}" onclick="applyEasePreset('${o.id}','${n}',this)">${n}</button>`).join('')}
        </div>
        <canvas class="ease-graph" id="ease-graph-${o.id}" width="240" height="140"></canvas>
        <div style="font-size:10px;font-family:var(--mono);color:var(--dim);margin-top:3px">Drag the two control points (circles) to customize</div>
      </div>
    </div>
    <div class="ma">${o.actionType?`<button class="btn bg" onclick="clrAct('${o.id}')">Remove</button>`:''}<button class="btn bg" onclick="closeM()">Cancel</button><button class="btn bp" onclick="saveAct('${o.id}')">Save</button></div>`);
}
window.aeChg=()=>{
  const v=document.getElementById('ae-t')?.value;
  const map={pan:'pan-to',pp:'play-pause',sh:'show-hide',tc:'timer-ctrl',ac:'anim-ctrl',mv:'move-to'};
  Object.entries(map).forEach(([k,val])=>{const el=document.getElementById('sb-'+k);if(el)el.classList.toggle('vis',v===val);});
  // draw easing graph when move-to is selected
  if(v==='move-to'){const coid=document.querySelector('[id^="ease-graph-"]')?.id?.replace('ease-graph-','');if(coid)setTimeout(()=>drawEaseGraph(coid),50);}
};
window.capPos=id=>{const o=S.objects.find(x=>x.id===id);if(!o)return;o.actionData={x:S.panX,y:S.panY,zoom:S.zoom};const b=document.querySelector('#sb-pan button');if(b)b.textContent=`📍 Captured`;toast_('📍 Captured');};
window.saveAct=id=>{
  const o=S.objects.find(x=>x.id===id);if(!o)return;
  const t=document.getElementById('ae-t')?.value;
  o.actionType=t==='none'?null:t;
  if(t==='play-pause')o.actionTarget=document.getElementById('ae-m')?.value||null;
  else if(t==='show-hide')o.actionTarget=document.getElementById('ae-sh')?.value||null;
  else if(t==='timer-ctrl'){o.actionTarget=document.getElementById('ae-ti')?.value||null;o.actionData={timerAction:document.getElementById('ae-ta')?.value||'toggle'};}
  else if(t==='anim-ctrl')o.actionTarget=document.getElementById('ae-ac')?.value||null;
  else if(t==='move-to'){const dur=parseInt(document.getElementById('ae-mv-dur')?.value)||600;o.actionData={...(o.actionData||{}),dur};}
  const el=document.getElementById(o.id);if(el){if(o.actionType)el.dataset.act=o.actionType;else delete el.dataset.act;}
  closeM();toast_('⚡ Saved');
};
window.clrAct=id=>{const o=S.objects.find(x=>x.id===id);if(o){o.actionType=null;o.actionTarget=null;o.actionData={};}const el=document.getElementById(id);if(el)delete el.dataset.act;closeM();toast_('Action removed');};


// ═══════════════════════════════════════════════════
// EASING GRAPH + MOVE-TO HELPERS
// ═══════════════════════════════════════════════════

// Built-in easing presets as cubic bezier [p1x,p1y,p2x,p2y]
const EASE_PRESETS={
  Linear:    [0,0,1,1],
  Ease:      [0.25,0.1,0.25,1],
  EaseIn:    [0.42,0,1,1],
  EaseOut:   [0,0,0.58,1],
  EaseInOut: [0.42,0,0.58,1],
  Bounce:    [0.34,1.56,0.64,1],
  Spring:    [0.5,-0.5,0.5,1.5],
  Step:      [0,0,1,0],
};

// Per-editor state keyed by oid
const _easeState={};

function _easeGet(oid){
  if(!_easeState[oid])_easeState[oid]={cp:[0.25,0.1,0.25,1],name:'Ease',dragging:null};
  return _easeState[oid];
}

function applyEasePreset(oid,name,btn){
  const s=_easeGet(oid);
  s.cp=[...EASE_PRESETS[name]||EASE_PRESETS.Ease];
  s.name=name;
  // update button states
  document.querySelectorAll(`#ease-presets-${oid} .ease-preset`).forEach(b=>{
    b.classList.toggle('on',b.textContent===name);
  });
  drawEaseGraph(oid);
  // persist into actionData
  const o=S.objects.find(x=>x.id===oid);
  if(o)o.actionData={...(o.actionData||{}),ease:s.cp,easeName:name};
}

function drawEaseGraph(oid){
  const cv=document.getElementById('ease-graph-'+oid);
  if(!cv)return;
  const s=_easeGet(oid);
  const [p1x,p1y,p2x,p2y]=s.cp;
  const W=cv.width,H=cv.height;
  const ctx=cv.getContext('2d');
  ctx.clearRect(0,0,W,H);

  // Background
  ctx.fillStyle='#16161a';ctx.fillRect(0,0,W,H);

  // Grid lines
  ctx.strokeStyle='rgba(255,255,255,0.06)';ctx.lineWidth=1;
  for(let i=1;i<4;i++){
    ctx.beginPath();ctx.moveTo(i*W/4,0);ctx.lineTo(i*W/4,H);ctx.stroke();
    ctx.beginPath();ctx.moveTo(0,i*H/4);ctx.lineTo(W,i*H/4);ctx.stroke();
  }

  // Diagonal reference (linear)
  ctx.strokeStyle='rgba(255,255,255,0.1)';ctx.setLineDash([4,4]);ctx.lineWidth=1;
  ctx.beginPath();ctx.moveTo(0,H);ctx.lineTo(W,0);ctx.stroke();
  ctx.setLineDash([]);

  // Control point handles
  const pad=16;
  const gW=W-pad*2,gH=H-pad*2;
  function gx(t){return pad+t*gW;}
  function gy(t){return H-pad-t*gH;}

  ctx.strokeStyle='rgba(167,139,250,0.4)';ctx.lineWidth=1;
  ctx.beginPath();ctx.moveTo(gx(0),gy(0));ctx.lineTo(gx(p1x),gy(p1y));ctx.stroke();
  ctx.beginPath();ctx.moveTo(gx(1),gy(1));ctx.lineTo(gx(p2x),gy(p2y));ctx.stroke();

  // Bezier curve
  ctx.strokeStyle='#5b9cf6';ctx.lineWidth=2.5;
  ctx.beginPath();
  ctx.moveTo(gx(0),gy(0));
  ctx.bezierCurveTo(gx(p1x),gy(p1y),gx(p2x),gy(p2y),gx(1),gy(1));
  ctx.stroke();

  // Endpoint dots
  ctx.fillStyle='#e2e2e8';
  [[0,0],[1,1]].forEach(([x,y])=>{ctx.beginPath();ctx.arc(gx(x),gy(y),4,0,Math.PI*2);ctx.fill();});

  // Control point circles
  ctx.fillStyle='#a78bfa';
  [[p1x,p1y],[p2x,p2y]].forEach(([x,y])=>{
    ctx.beginPath();ctx.arc(gx(x),gy(y),7,0,Math.PI*2);
    ctx.fill();
    ctx.strokeStyle='#fff';ctx.lineWidth=1.5;ctx.stroke();
  });

  // Speed annotation at top right
  ctx.fillStyle='rgba(107,107,122,0.8)';ctx.font='10px IBM Plex Mono,monospace';
  ctx.fillText(`[${p1x.toFixed(2)},${p1y.toFixed(2)},${p2x.toFixed(2)},${p2y.toFixed(2)}]`,4,12);

  // attach drag events if not done
  if(!cv._dragAttached){
    cv._dragAttached=true;
    _attachEaseGraphDrag(cv,oid);
  }
}

function _attachEaseGraphDrag(cv,oid){
  const pad=16;
  function getCP(e){
    const r=cv.getBoundingClientRect();
    const src=e.touches?e.touches[0]:e;
    const mx=src.clientX-r.left, my=src.clientY-r.top;
    const gW=cv.width-pad*2,gH=cv.height-pad*2;
    const s=_easeGet(oid);
    const [p1x,p1y,p2x,p2y]=s.cp;
    function dist(px,py){
      const cx=pad+px*gW,cy=cv.height-pad-py*gH;
      return Math.hypot(mx-cx,my-cy);
    }
    if(dist(p1x,p1y)<14)return 0;
    if(dist(p2x,p2y)<14)return 1;
    return -1;
  }
  function setCP(e,idx){
    const r=cv.getBoundingClientRect();
    const src=e.touches?e.touches[0]:e;
    const mx=src.clientX-r.left,my=src.clientY-r.top;
    const gW=cv.width-pad*2,gH=cv.height-pad*2;
    const nx=Math.max(0,Math.min(1,(mx-pad)/gW));
    const ny=Math.max(-0.5,Math.min(1.5,(cv.height-pad-my)/gH));
    const s=_easeGet(oid);
    if(idx===0){s.cp[0]=nx;s.cp[1]=ny;}
    else{s.cp[2]=nx;s.cp[3]=ny;}
    s.name='Custom';
    drawEaseGraph(oid);
    const o=S.objects.find(x=>x.id===oid);
    if(o)o.actionData={...(o.actionData||{}),ease:[...s.cp],easeName:'Custom'};
  }
  let dragIdx=-1;
  cv.addEventListener('mousedown',e=>{dragIdx=getCP(e);});
  window.addEventListener('mousemove',e=>{if(dragIdx>=0)setCP(e,dragIdx);});
  window.addEventListener('mouseup',()=>{dragIdx=-1;});
  cv.addEventListener('touchstart',e=>{e.preventDefault();dragIdx=getCP(e);},{passive:false});
  window.addEventListener('touchmove',e=>{if(dragIdx>=0){e.preventDefault();setCP(e,dragIdx);}},{passive:false});
  window.addEventListener('touchend',()=>{dragIdx=-1;});
}

window.capMoveDest=function(oid){
  const o=S.objects.find(x=>x.id===oid);if(!o)return;
  o.actionData={...(o.actionData||{}),tx:o.x,ty:o.y};
  const lbl=document.getElementById('mv-dest-lbl-'+oid);
  if(lbl)lbl.textContent='Target: x:'+Math.round(o.x)+' y:'+Math.round(o.y);
  toast_('🚀 Position captured');
};

// Draw easing graph when move-to subform becomes visible
const _origAeChg=window.aeChg;
window.aeChg=function(){
  _origAeChg();
  const v=document.getElementById('ae-t')?.value;
  if(v==='move-to'){
    // find which oid we're editing from the graph id
    setTimeout(()=>{
      const gcv=document.querySelector('[id^="ease-graph-"]');
      if(gcv){
        const oid=gcv.id.replace('ease-graph-','');
        const o=S.objects.find(x=>x.id===oid);
        if(o&&o.actionData?.ease){
          const s=_easeGet(oid);
          s.cp=[...o.actionData.ease];
          s.name=o.actionData.easeName||'Custom';
        }
        drawEaseGraph(oid);
      }
    },30);
  }
};

// Draw ease graph on modal open when move-to action is selected
function openActionEd(o){
  _openActionEdBase(o);
  if(o.actionType==='move-to'){
    setTimeout(()=>{
      const s=_easeGet(o.id);
      if(o.actionData?.ease)s.cp=[...o.actionData.ease];
      if(o.actionData?.easeName)s.name=o.actionData.easeName;
      drawEaseGraph(o.id);
    },60);
  }
}

// ═══════════════════════════════════════════════════
// MODAL
// ═══════════════════════════════════════════════════
function openM(html){document.getElementById('mb').innerHTML=html;mo.classList.add('open');}
function closeM(){
  clearTimeout(_mAnimTh);
  mo.classList.remove('open');
  mo.classList.remove('draw-mode');
  _animCtx=null;
  // clean up any keyboard listeners attached by draw events
  const wrap=document.getElementById('amde-cwrap');
  if(wrap&&wrap._cleanupKeys){wrap._cleanupKeys();wrap._cleanupKeys=null;}
  // also search for cloned wraps
  document.querySelectorAll('[id="amde-cwrap"]').forEach(w=>{if(w._cleanupKeys){w._cleanupKeys();w._cleanupKeys=null;}});
}
window.closeM=closeM;window.closeModal=closeM;
window.doRen=id=>{const v=document.getElementById('ri')?.value;const o=S.objects.find(x=>x.id===id);if(o&&v!=null){o.label=v;const l=document.getElementById(o.id+'_l');if(l)l.textContent=v;}closeM();};
mo.addEventListener('click',e=>{if(e.target===mo)closeM();});

// ═══════════════════════════════════════════════════
// PAN + ZOOM (mouse + touch)
// ═══════════════════════════════════════════════════
let panning=false,psx=0,psy=0,pox=0,poy=0,spcDown=false;
let aT={},pinDist=null,pinMX=0,pinMY=0;

vp.addEventListener('mousedown',e=>{
  if(e.button===1||spcDown||S.tool==='pan'){panning=true;psx=e.clientX;psy=e.clientY;pox=S.panX;poy=S.panY;vp.style.cursor='grabbing';e.preventDefault();}
  if(e.button===0&&S.tool==='sel'&&!e.target.closest('.obj')){
    selObj(null);
    clearMultiSel();
    const r=vp.getBoundingClientRect();
    startRubberBand(e.clientX-r.left, e.clientY-r.top);
  }
  hideCM();
});
document.addEventListener('mousemove',e=>{if(!panning)return;S.panX=pox+(e.clientX-psx);S.panY=poy+(e.clientY-psy);applyXform();});
document.addEventListener('mouseup',()=>{panning=false;vp.style.cursor=S.tool==='pan'?'grab':'default';});
vp.addEventListener('wheel',e=>{
  e.preventDefault();
  const r=vp.getBoundingClientRect();const mx=e.clientX-r.left,my=e.clientY-r.top;
  const nz=Math.max(.05,Math.min(8,S.zoom*(1+e.deltaY*-.001)));const sc=nz/S.zoom;
  S.panX=mx-sc*(mx-S.panX);S.panY=my-sc*(my-S.panY);S.zoom=nz;applyXform();
},{passive:false});

vp.addEventListener('touchstart',e=>{
  for(const t of e.changedTouches)aT[t.identifier]=t;
  const ids=Object.keys(aT);
  if(ids.length===2){const t0=aT[ids[0]],t1=aT[ids[1]];pinDist=Math.hypot(t1.clientX-t0.clientX,t1.clientY-t0.clientY);pinMX=(t0.clientX+t1.clientX)/2;pinMY=(t0.clientY+t1.clientY)/2;}
  if(ids.length===1&&(S.tool==='pan'||spcDown)){panning=true;const t=e.touches[0];psx=t.clientX;psy=t.clientY;pox=S.panX;poy=S.panY;}
},{passive:true});
vp.addEventListener('touchmove',e=>{
  for(const t of e.changedTouches)aT[t.identifier]=t;
  const ids=Object.keys(aT);
  if(ids.length>=2){
    e.preventDefault();
    const t0=aT[ids[0]],t1=aT[ids[1]];
    const mx=(t0.clientX+t1.clientX)/2,my=(t0.clientY+t1.clientY)/2;
    const dist=Math.hypot(t1.clientX-t0.clientX,t1.clientY-t0.clientY);
    const r=vp.getBoundingClientRect();const vmx=mx-r.left,vmy=my-r.top;
    if(pinDist>0){const sc=dist/pinDist;const nz=Math.max(.05,Math.min(8,S.zoom*sc));const sf=nz/S.zoom;S.panX=vmx-sf*(vmx-S.panX);S.panY=vmy-sf*(vmy-S.panY);S.zoom=nz;}
    S.panX+=mx-pinMX;S.panY+=my-pinMY;
    pinDist=dist;pinMX=mx;pinMY=my;applyXform();
  }else if(ids.length===1&&panning){
    e.preventDefault();const t=e.touches[0];S.panX=pox+(t.clientX-psx);S.panY=poy+(t.clientY-psy);applyXform();
  }
},{passive:false});
vp.addEventListener('touchend',e=>{
  for(const t of e.changedTouches)delete aT[t.identifier];
  if(Object.keys(aT).length<2)pinDist=null;
  if(Object.keys(aT).length===0)panning=false;
  if(S.tool==='sel'&&!e.target.closest('.obj')&&Object.keys(aT).length===0)selObj(null);
  hideCM();
},{passive:true});

// ═══════════════════════════════════════════════════
// KEYBOARD
// ═══════════════════════════════════════════════════
document.addEventListener('keydown',e=>{
  if(e.target.closest('[contenteditable="true"]')||['INPUT','TEXTAREA','SELECT'].includes(e.target.tagName))return;
  if(e.code==='Space'){spcDown=true;vp.style.cursor='grab';e.preventDefault();}
  if(e.key==='v'||e.key==='V')setTool('sel');
  if(e.key==='d'||e.key==='D')setTool('draw');
  if(e.key==='e'||e.key==='E')setTool('erase');
  if(e.key==='t'||e.key==='T')addText();
  if(e.key==='x'||e.key==='X')setTool('exp');
  if(e.key==='g'||e.key==='G')toggleGrid();
  if(e.key==='f'||e.key==='F')fitObjs();
  if(e.key==='r'||e.key==='R')resetView();
  if((e.ctrlKey||e.metaKey)&&e.key==='s'){e.preventDefault();doSave();}
  if((e.key==='Delete'||e.key==='Backspace')&&S.selId)delObj(S.selId);
  if(e.key==='Escape'){selObj(null);hideCM();closeM();}
});
document.addEventListener('keyup',e=>{if(e.code==='Space'){spcDown=false;vp.style.cursor=S.tool==='pan'?'grab':'default';}});
// Fix zoom-stick: if window loses focus reset space key state
window.addEventListener('blur',()=>{spcDown=false;vp.style.cursor=S.tool==='pan'?'grab':'default';});

// ═══════════════════════════════════════════════════
// DRAG & DROP
// ═══════════════════════════════════════════════════
vp.addEventListener('dragover',e=>{e.preventDefault();document.getElementById('dh').classList.add('on');});
vp.addEventListener('dragleave',e=>{if(!vp.contains(e.relatedTarget))document.getElementById('dh').classList.remove('on');});
vp.addEventListener('drop',e=>{
  e.preventDefault();document.getElementById('dh').classList.remove('on');
  const r=vp.getBoundingClientRect();
  const wx=(e.clientX-r.left-S.panX)/S.zoom,wy=(e.clientY-r.top-S.panY)/S.zoom;
  [...e.dataTransfer.files].forEach((f,i)=>{
    const rd=new FileReader();rd.onload=ev=>{
      if(f.type.startsWith('image/'))mkObj('image',wx+i*20,wy+i*20,{src:ev.target.result,label:f.name,w:240,h:180});
      else if(f.type.startsWith('audio/'))mkObj('audio',wx+i*20,wy+i*20,{src:ev.target.result,label:f.name,w:280});
      else if(f.type.startsWith('video/'))mkObj('video',wx+i*20,wy+i*20,{src:ev.target.result,label:f.name,w:320,h:220});
    };rd.readAsDataURL(f);
  });
});

// ═══════════════════════════════════════════════════
// ADD OBJECTS
// ═══════════════════════════════════════════════════
function ctrWC(){const r=vp.getBoundingClientRect();return v2w(r.width/2,r.height/2);}
function addText(){const c=ctrWC();mkObj('textbox',c.x-110,c.y-60,{text:'',w:220,h:120});}
function addTimerModal(){
  openM(`<div class="mt">⏱ ADD TIMER</div>
    <div class="mf"><label class="ml">Label</label><input class="mi" id="tl" value="Timer"></div>
    <div class="mf"><label class="ml">Duration</label>
      <div style="display:flex;gap:8px">
        <input class="mi" id="th" type="number" min="0" max="99" value="0" style="width:60px;text-align:center" placeholder="h">
        <input class="mi" id="tm" type="number" min="0" max="59" value="5" style="width:60px;text-align:center" placeholder="m">
        <input class="mi" id="ts" type="number" min="0" max="59" value="0" style="width:60px;text-align:center" placeholder="s">
      </div>
      <div style="font-size:10px;color:var(--dim);margin-top:4px;font-family:var(--mono)">hours · minutes · seconds</div>
    </div>
    <div class="ma"><button class="btn bg" onclick="closeM()">Cancel</button><button class="btn bp" onclick="addTimerDo()">Add</button></div>`);
  setTimeout(()=>document.getElementById('tl')?.focus(),60);
}
window.addTimerDo=()=>{
  const label=document.getElementById('tl')?.value||'Timer';
  const secs=(parseInt(document.getElementById('th')?.value)||0)*3600+(parseInt(document.getElementById('tm')?.value)||0)*60+(parseInt(document.getElementById('ts')?.value)||0);
  if(secs<=0){toast_('Set duration > 0');return;}
  const c=ctrWC();mkObj('timer',c.x-90,c.y-55,{label,timerDuration:secs,timerRemaining:secs,w:180});closeM();
};
document.getElementById('t-txt').addEventListener('click',addText);
document.getElementById('t-timer').addEventListener('click',addTimerModal);
function wireFile(btn,inp,type,w,h){
  document.getElementById(btn).addEventListener('click',()=>document.getElementById(inp).click());
  document.getElementById(inp).addEventListener('change',e=>{
    const f=e.target.files[0];if(!f)return;const rd=new FileReader();
    rd.onload=ev=>{const c=ctrWC();mkObj(type,c.x-w/2,c.y-h/2,{src:ev.target.result,label:f.name,w,h});};
    rd.readAsDataURL(f);e.target.value='';
  });
}
wireFile('t-img','fi-img','image',240,180);
wireFile('t-aud','fi-aud','audio',280,80);
wireFile('t-vid','fi-vid','video',320,220);

// ═══════════════════════════════════════════════════
// TOOLBAR
// ═══════════════════════════════════════════════════
document.getElementById('t-sel').addEventListener('click',()=>{setTool('sel');clearMultiSel();});
document.getElementById('t-draw').addEventListener('click',()=>setTool('draw'));
document.getElementById('t-erase').addEventListener('click',()=>setTool('erase'));
document.getElementById('t-pan').addEventListener('click',()=>setTool('pan'));
document.getElementById('t-conn').addEventListener('click',()=>enterConnectMode());
document.getElementById('t-exp').addEventListener('click',()=>setTool('exp'));
document.getElementById('t-undo').addEventListener('click',doUndo);
document.getElementById('t-redo').addEventListener('click',doRedo);
document.getElementById('t-panel').addEventListener('click',toggleObjPanel);
document.getElementById('clr-in').addEventListener('input',e=>S.bColor=e.target.value);
document.getElementById('sz-sl').addEventListener('input',e=>{S.bSize=+e.target.value;document.getElementById('sz-lbl').textContent=S.bSize+'px';});
document.getElementById('t-grid').addEventListener('click',toggleGrid);
function toggleGrid(){S.gridOn=!S.gridOn;document.getElementById('t-grid').classList.toggle('on',S.gridOn);drawGrid();}
document.getElementById('t-fit').addEventListener('click',fitObjs);
function fitObjs(){
  if(!S.objects.length){resetView();return;}
  let mx=Infinity,my=Infinity,MX=-Infinity,MY=-Infinity;
  S.objects.forEach(o=>{mx=Math.min(mx,o.x);my=Math.min(my,o.y);MX=Math.max(MX,o.x+o.w);MY=Math.max(MY,o.y+o.h);});
  const pad=80,r=vp.getBoundingClientRect();
  S.zoom=Math.min(r.width/(MX-mx+pad*2),r.height/(MY-my+pad*2),2);
  S.panX=-mx*S.zoom+pad*S.zoom;S.panY=-my*S.zoom+pad*S.zoom;applyXform();
}
document.getElementById('t-rst').addEventListener('click',resetView);
function resetView(){S.zoom=1;S.panX=0;S.panY=0;applyXform();}

// ═══════════════════════════════════════════════════
// SAVE / LOAD
// ═══════════════════════════════════════════════════
document.getElementById('t-save').addEventListener('click',doSave);
document.getElementById('t-load').addEventListener('click',doLoadPre);
document.getElementById('t-clr').addEventListener('click',()=>{
  openM(`<div class="mt">CLEAR CANVAS</div><p style="font-size:13px;color:var(--dim);margin-bottom:16px">Remove all objects?</p><div class="ma"><button class="btn bg" onclick="closeM()">Cancel</button><button class="btn bd" onclick="doClear()">Clear</button></div>`);
});
window.doClear=()=>{
  S.objects.forEach(o=>{clearTimeout(o._th);animStop(o);const el=document.getElementById(o.id);if(el)el.remove();});
  S.objects=[];S.selId=null;S.multiSel=[];
  S.connections=[];_selConnId=null;
  dctx.clearRect(0,0,dc.width,dc.height);
  liveStroke=null;
  connSvg.innerHTML='';
  updateStat();updateObjPanel();closeM();toast_('Cleared');
};
function doSave(){
  const save={v:4,panX:S.panX,panY:S.panY,zoom:S.zoom,nid:S.nid,gridOn:S.gridOn,
    objects:S.objects.map(o=>({
      id:o.id,type:o.type,x:o.x,y:o.y,w:o.w,h:o.h,
      label:o.label,src:o.src,
      strokeData:o.strokeData?{color:o.strokeData.color,size:o.strokeData.size,wpts:o.strokeData.wpts.map(p=>({wx:p.wx,wy:p.wy}))}:null,
      text:o.text,pages:o.pages?[...o.pages]:null,pageIdx:o.pageIdx||0,
      fontSize:o.fontSize,fontColor:o.fontColor,bold:o.bold,italic:o.italic,
      zIndex:o.zIndex,hidden:o.hidden,
      actionType:o.actionType,actionTarget:o.actionTarget,actionData:o.actionData,
      timerDuration:o.timerDuration,timerRemaining:o.timerRemaining,
      frames:o.frames?o.frames.map(f=>({src:f.src,dur:f.dur})):null,
    }))};
  try{localStorage.setItem('is4',JSON.stringify(save));toast_('✓ Saved');}
  catch(e){toast_(e.name==='QuotaExceededError'?'⚠ Storage full':'Save failed',3000);}
}
function doLoadPre(){
  const key=['is4','is3','is2'].find(k=>localStorage.getItem(k));
  if(!key){toast_('No saved space found');return;}
  openM(`<div class="mt">LOAD</div><p style="font-size:13px;color:var(--dim);margin-bottom:16px">Replace current canvas?</p><div class="ma"><button class="btn bg" onclick="closeM()">Cancel</button><button class="btn bp" onclick="doLoad()">Load</button></div>`);
}
window.doLoad=()=>{
  const key=['is4','is3','is2'].find(k=>localStorage.getItem(k));
  const raw=localStorage.getItem(key);if(!raw)return;
  const save=JSON.parse(raw);
  S.objects.forEach(o=>{clearTimeout(o._th);animStop(o);const el=document.getElementById(o.id);if(el)el.remove();});
  S.objects=[];S.selId=null;liveStroke=null;dctx.clearRect(0,0,dc.width,dc.height);
  S.panX=save.panX||0;S.panY=save.panY||0;S.zoom=save.zoom||1;S.nid=save.nid||1;S.gridOn=save.gridOn!==false;
  document.getElementById('t-grid').classList.toggle('on',S.gridOn);
  (save.objects||[]).forEach(o=>{
    o.animFrame=0;o.animPlaying=false;
    S.objects.push(o);renderObj(o);
  });
  S.connections=(save.connections||[]);
  applyXform();redrawConnections();updateStat();updateObjPanel();closeM();toast_('✓ Loaded');
};

// ═══════════════════════════════════════════════════
// INIT
// ═══════════════════════════════════════════════════
window.addEventListener('resize',()=>{sizeCanvases();drawGrid();});
window.addEventListener('contextmenu',e=>{if(!e.target.closest('.obj'))e.preventDefault();});
document.addEventListener('click',e=>{if(!cm.contains(e.target))hideCM();});
document.addEventListener('touchstart',e=>{if(!cm.contains(e.target))hideCM();},{passive:true});

requestAnimationFrame(()=>{
  sizeCanvases();
  applyXform();
  updateStat();
  setTool('sel');

  mkObj('textbox',50,50,{
    text:'🧠 IdeaSpace — P3\n\nDrawings are now objects!\n\n• Switch to Draw tool [D]\n• Draw anything → pen-up creates a sketch object\n• Switch back to Select [V] to move it\n• Erase tool [E] clicks to delete sketch objects\n• Right-click a sketch → Animate frames\n• Add multiple sketches as animation frames!',
    w:290,h:220,fontSize:13
  });
  mkObj('textbox',390,50,{
    text:'Tips:\n\n• Each pen stroke = one sketch object\n• Sketches have transparent backgrounds\n  so they layer over each other naturally\n• Use Fit [F] to see all objects\n• Right-click anything for full menu',
    w:220,h:170,fontSize:13,fontColor:'#a78bfa'
  });
  selObj(null);

  window.addEventListener('beforeunload',()=>{if(S.objects.length>0)doSave();});


  // Register service worker generated by vite-plugin-pwa
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
  }
});
