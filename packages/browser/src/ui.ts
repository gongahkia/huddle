import {Camera,ArrowDownUp,ArrowLeft,Check,EyeOff,MessageSquare,TriangleAlert,FileText,Info,LocateFixed,MessageCircle,PanelRightClose,Pin,RotateCcw,X,SmilePlus,Pencil,Trash2,Plus,Search,ArrowUp,Route,ImagePlus,Funnel,createElement} from 'lucide';
const icons = {close:X,collapse:PanelRightClose,transfer:ArrowDownUp,pin:Pin,page:FileText,back:ArrowLeft,locate:LocateFixed,check:Check,reopen:RotateCcw,info:Info,comment:MessageCircle,bubble:MessageSquare,hidden:EyeOff,warning:TriangleAlert,react:SmilePlus,edit:Pencil,trash:Trash2,camera:Camera,filter:Funnel,plus:Plus,search:Search,send:ArrowUp,flows:Route,image:ImagePlus};
export type Icon = keyof typeof icons;
export function icon(name: Icon): SVGElement {return createElement(icons[name],{class:'icon','aria-hidden':'true',focusable:'false'});}
export function excerpt(value: string,limit = 240): string {
  const text = value.replace(/\s+/g,' ').trim(); if(text.length <= limit) return text;
  const slice = text.slice(0,limit), space = slice.lastIndexOf(' '); return slice.slice(0,space > limit * .6 ? space : limit).trimEnd()+'…';
}
export function markMentions<T extends Node>(root: T,names: string[]): T { // wraps @Name for known mentions in chips
  const list = [...new Set(names.filter(Boolean))].sort((a,b) => b.length - a.length); if (!list.length) return root;
  const pattern = new RegExp('@(?:'+list.map(name => name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|')+')','g'), walk = document.createTreeWalker(root,NodeFilter.SHOW_TEXT), texts: Text[] = [];
  while (walk.nextNode()) texts.push(walk.currentNode as Text);
  for (const text of texts) {
    const value = text.data, parts: Node[] = []; let last = 0;
    for (const match of value.matchAll(pattern)) {parts.push(document.createTextNode(value.slice(last,match.index))); const chip = document.createElement('span'); chip.className = 'mention'; chip.textContent = match[0]; parts.push(chip); last = match.index + match[0].length;}
    if (parts.length) {parts.push(document.createTextNode(value.slice(last))); text.replaceWith(...parts);}
  }
  return root;
}
