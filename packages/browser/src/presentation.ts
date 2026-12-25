import type {LocalStore} from './storage';
type Position={x:number;y:number};
type Surface='dock'|'panel';
export function createPresentation(surface:HTMLElement,signal:AbortSignal,store:LocalStore) {
  let dockLife=new AbortController();
  let held:(()=>void)|undefined,pressed=false,frame=0,previous:HTMLElement|undefined,transition=false;
  const positions:Partial<Record<Surface,Position>>={};
  const animations=new Set<Animation>(),ghosts=new Set<HTMLElement>();
  const still=()=>!!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const clamp=(n:number)=>Math.max(0,Math.min(1,n));
  for(const kind of ['dock','panel'] as const){const saved=store.read<Position>(kind+'-position');if(saved&&Number.isFinite(saved.x)&&Number.isFinite(saved.y))positions[kind]={x:clamp(saved.x),y:clamp(saved.y)};}
  type Side='left'|'right'|undefined;
  const sideOf=(kind:Surface):Side=>{if(kind!=='dock')return undefined;const x=positions.dock?.x??1;return x===0?'left':x===1?'right':undefined;}; // x of exactly 0 or 1 means docked; a new visitor starts docked on the right
  function shape(dock:HTMLElement,side:Side) {dock.classList.toggle('docked',!!side);dock.classList.toggle('left',side==='left');} // docked stacks grip, plus and chat vertically
  function place(dock:HTMLElement,kind:Surface) {const position=positions[kind],side=sideOf(kind);shape(dock,side);if(!position)return;const width=Math.max(0,innerWidth-dock.offsetWidth-24),height=Math.max(0,innerHeight-dock.offsetHeight-24);Object.assign(dock.style,{right:side==='right'?'0':'auto',bottom:'auto',left:side==='right'?'auto':side?'0':12+position.x*width+'px',top:12+position.y*height+'px'});}
  function move(dock:HTMLElement,x:number,y:number,kind:Surface,side?:Side) {const ratio=clamp((x-12)/Math.max(1,innerWidth-dock.offsetWidth-24)),was=sideOf(kind);shape(dock,side);positions[kind]={x:side?+(side==='right'):kind==='dock'?Math.max(.001,Math.min(.999,ratio)):ratio,y:clamp((y-12)/Math.max(1,innerHeight-dock.offsetHeight-24))};place(dock,kind);store.write(kind+'-position',positions[kind]);if(was!==side&&!still())animate(dock,[{opacity:.5,transform:'scale(.9)'},{opacity:1,transform:'none'}]);}
  const near=(dock:HTMLElement):Side=>dock.offsetLeft<24?'left':innerWidth-dock.offsetLeft-dock.offsetWidth<24?'right':undefined; // letting go this close to a wall docks; offsets ignore a running animation
  function attach(dock:HTMLElement,handle:HTMLButtonElement,kind:Surface='dock') {
    dockLife.abort();dockLife=new AbortController();const listen={signal:AbortSignal.any([signal,dockLife.signal])},docks=kind==='dock';
    place(dock,kind);let drag:{id:number;x:number;y:number;moved?:boolean}|undefined;
    handle.title='Drag to move. Arrow keys move; Home resets.';handle.setAttribute('aria-keyshortcuts','ArrowUp ArrowDown ArrowLeft ArrowRight Home');
    handle.addEventListener('pointerdown',event=>{if(event.button!==0||!event.isPrimary)return;event.preventDefault();const rect=handle.getBoundingClientRect();drag={id:event.pointerId,x:(event.clientX-rect.left)/Math.max(1,rect.width),y:(event.clientY-rect.top)/Math.max(1,rect.height)};handle.setPointerCapture(event.pointerId);dock.classList.add('dragging');},listen);
    handle.addEventListener('pointermove',event=>{if(drag?.id!==event.pointerId)return;drag.moved=true;const x=event.clientX,side:Side=!docks?undefined:x<56?'left':x>innerWidth-56?'right':undefined;shape(dock,side);move(dock,x-handle.offsetLeft-drag.x*handle.offsetWidth,event.clientY-handle.offsetTop-drag.y*handle.offsetHeight,kind,side);},listen); // the grip stays under the pointer through a change of shape
    const end=()=>{const moved=drag?.moved;drag=undefined;dock.classList.remove('dragging');if(moved&&docks&&!sideOf(kind)){const side=near(dock);if(side)move(dock,0,dock.offsetTop,kind,side);}};handle.addEventListener('lostpointercapture',end,listen); // follows every release or cancel, since the press captures the pointer
    handle.addEventListener('keydown',event=>{
      const direction:Record<string,Position>={ArrowUp:{x:0,y:-1},ArrowDown:{x:0,y:1},ArrowLeft:{x:-1,y:0},ArrowRight:{x:1,y:0}},delta=direction[event.key];
      if(event.key==='Home'){event.preventDefault();delete positions[kind];store.remove(kind+'-position');Object.assign(dock.style,{right:'',bottom:'',left:'',top:''});place(dock,kind);}
      else if(delta){event.preventDefault();const step=event.shiftKey?64:16,side=sideOf(kind),top=dock.offsetTop+delta.y*step;
        if(!side||!delta.x){move(dock,dock.offsetLeft+delta.x*step,top,kind,side);if(docks&&delta.x){const wall=near(dock);if(wall===(delta.x<0?'left':'right'))move(dock,0,top,kind,wall);}}
        else if(side===(delta.x<0?'right':'left')){shape(dock,undefined);move(dock,side==='left'?36:innerWidth-dock.offsetWidth-36,top,kind);}} // step off the wall
    },listen);
  }
  function animate(node:HTMLElement,keyframes:Keyframe[],done?:()=>void) {if(typeof node.animate!=='function'){done?.();return;}const animation=node.animate(keyframes,{duration:190,easing:'cubic-bezier(.2,.8,.2,1)',fill:'both'});animations.add(animation);void animation.finished.catch(()=>{}).then(()=>{animations.delete(animation);animation.cancel();done?.();});}
  function begin(ui:HTMLElement,enabled:boolean) {dockLife.abort();transition=enabled&&!still();const current=ui.firstElementChild;previous=transition&&current instanceof HTMLElement ? current.cloneNode(true) as HTMLElement : undefined;}
  function finish(ui:HTMLElement) {const next=ui.firstElementChild as HTMLElement|null;if(!transition||!next){previous=undefined;return;}if(previous){const ghost=previous;ghost.inert=true;ghost.setAttribute('aria-hidden','true');ghost.classList.add('transition-ghost');for(const node of [ghost,...ghost.querySelectorAll('[id]')])node.removeAttribute('id');ghosts.add(ghost);surface.append(ghost);animate(ghost,[{opacity:1,transform:'translateY(0) scale(1)'},{opacity:0,transform:ghost.classList.contains('panel')?'translateX(28px)':'translateY(12px) scale(.96)'}],()=>{ghost.remove();ghosts.delete(ghost);});}animate(ui,[{opacity:0,transform:next.classList.contains('panel')?'translateX(28px)':'translateY(12px) scale(.96)'},{opacity:1,transform:'translate(0) scale(1)'}]);previous=undefined;transition=false;}
  window.addEventListener('resize',()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>{frame=0;for(const [selector,kind] of [['.review-dock','dock'],['.panel','panel']] as const){const dock=surface.querySelector<HTMLElement>(selector);if(dock)place(dock,kind);}});},{signal});
  signal.addEventListener('abort',()=>{cancelAnimationFrame(frame);for(const animation of animations)animation.cancel();for(const ghost of ghosts)ghost.remove();animations.clear();ghosts.clear();},{once:true});
  const capture={signal,capture:true},press=(on:boolean)=>()=>{pressed=on;};
  surface.addEventListener('pointerdown',press(true),capture);surface.addEventListener('click',press(false),capture); // the click's own redraw goes ahead
  for(const type of ['pointerup','pointercancel'])window.addEventListener(type,()=>setTimeout(()=>{pressed=false;held?.();},50),capture); // touch sends its click after pointerup
  return {attach,begin,finish,hold:(run:()=>void)=>{held=pressed?run:undefined;return pressed;}}; // a redraw mid-press would replace the button and lose the click or drag
}
