import {useEffect} from 'react';

/** Focus handling for the existing overlay dialogs, including the mobile menu. */
export function useDialogFocus() {
  useEffect(()=>{
    let current: HTMLElement|null=null;
    let previous: HTMLElement|null=null;
    const selector='button:not([disabled]),a[href],input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
    const visible=(dialog:HTMLElement)=>Array.from(dialog.querySelectorAll<HTMLElement>(selector)).filter(el=>el.getClientRects().length>0 && getComputedStyle(el).visibility!=='hidden');
    const sync=()=>{
      const list=Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]')).filter(el=>el.getClientRects().length>0);
      const next=list.at(-1)||null;
      if(next===current)return;
      if(next){previous=document.activeElement instanceof HTMLElement?document.activeElement:null;current=next;const target=visible(next)[0];if(target)target.focus();else{next.tabIndex=-1;next.focus();}}
      else{current=null;if(previous?.isConnected)previous.focus();previous=null;}
    };
    const key=(event:KeyboardEvent)=>{
      if(!current)return;
      if(event.key==='Escape'){
        const close=current.querySelector<HTMLElement>('button[aria-label^="Close"],button[aria-label^="Dismiss"]');
        if(close){event.preventDefault();close.click();}return;
      }
      if(event.key!=='Tab')return;
      const all=visible(current);const first=all[0],last=all.at(-1);if(!first||!last){event.preventDefault();return;}
      if(event.shiftKey && (document.activeElement===first||!current.contains(document.activeElement))){event.preventDefault();last.focus();}
      else if(!event.shiftKey && (document.activeElement===last||!current.contains(document.activeElement))){event.preventDefault();first.focus();}
    };
    const observer=new MutationObserver(sync);observer.observe(document.body,{childList:true,subtree:true});document.addEventListener('keydown',key);sync();
    return()=>{observer.disconnect();document.removeEventListener('keydown',key);};
  },[]);
}
