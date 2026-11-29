export const SIDEBAR_STORAGE_KEY = "delegate-sidebar";

export type SidebarState = "expanded" | "collapsed";

export function parseSidebarState(value: unknown): SidebarState {
  return value === "collapsed" ? "collapsed" : "expanded";
}

export const sidebarInitScript = [
  `try{var v=localStorage.getItem(${JSON.stringify(SIDEBAR_STORAGE_KEY)});`,
  `if(v==="collapsed")document.documentElement.dataset.sidebar="collapsed";}catch(e){}`,
].join("");
