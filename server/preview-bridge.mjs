// What a live preview's pages carry (live-proxy.mjs, docs/live-prototyping.md): storage a sandboxed page is otherwise
// refused, and the bridge that lets someone point at the app or change its words. The bridge talks only to the
// Servant screen around it (postMessage, or ReactNativeWebView on phones), never to the server.

// Runs before anything else on the page: storage a sandboxed page is otherwise refused.
export const SHIM = `<script data-servant-shim>(function(){function S(){var m=new Map();return{get length(){return m.size},key:function(i){return Array.from(m.keys())[i]||null},getItem:function(k){k=String(k);return m.has(k)?m.get(k):null},setItem:function(k,v){m.set(String(k),String(v))},removeItem:function(k){m.delete(String(k))},clear:function(){m.clear()}}}
["localStorage","sessionStorage"].forEach(function(n){try{window[n].length}catch(e){try{Object.defineProperty(window,n,{value:S(),configurable:true})}catch(x){}}});
try{document.cookie}catch(e){var jar={};try{Object.defineProperty(document,"cookie",{configurable:true,get:function(){return Object.keys(jar).map(function(k){return k+"="+jar[k]}).join("; ")},set:function(v){var p=String(v).split(";")[0],i=p.indexOf("=");if(i>0)jar[p.slice(0,i).trim()]=p.slice(i+1).trim()}})}catch(x){}}})()</script>`;

// The bridge. Three modes, set by the screen around it:
//   use      the app as normal; right-click (or press and hold) still opens a comment there
//   comment  any click opens a comment where it landed
//   edit     click words to change them; a small bar makes them bigger, smaller, spaced or recolored
// It reports where a comment goes ("at"), every change made in edit mode ("edits"), and the page it is on ("page"):
// the path and query, without the token a live preview keeps in its query (live-proxy.mjs).
export const BRIDGE = `<script data-servant-bridge>(function(){if(window.__servantBridge)return;window.__servantBridge=1;
var BASE=document.currentScript&&document.currentScript.getAttribute("data-base")||"";
var mode="use",sel=null,orig=new Map(),styled=new Map(),hold=null,start=null;
function page(){var p=location.pathname;if(BASE&&p.indexOf(BASE)===0)p=p.slice(BASE.length)||"/";return p+location.search.replace(/([?&])__l=[^&]*(&|$)/,"$1").replace(/[?&]$/,"")}
function post(m){m.servant="app-preview";m.page=page();var s=JSON.stringify(m);try{if(window.ReactNativeWebView)window.ReactNativeWebView.postMessage(s);else if(parent!==window)parent.postMessage(s,"*")}catch(x){}}
function clean(t){return String(t||"").replace(/\\s+/g," ").trim()}
function words(n){while(n&&n.nodeType===1&&n!==document.documentElement){var t=clean(n.getAttribute("aria-label")||n.getAttribute("alt")||n.textContent);if(t)return t.slice(0,160);n=n.parentElement}return ""}
function role(n){while(n&&n.nodeType===1&&n!==document.body){var r=n.getAttribute("role")||({A:"link",BUTTON:"button",INPUT:"text field",H1:"heading",H2:"heading",H3:"heading",IMG:"image"})[n.tagName];if(r)return r;n=n.parentElement}return ""}
function mine(e){return bar&&e.composedPath&&e.composedPath().indexOf(bar)>=0}
function textEl(n){while(n&&n.nodeType===1&&n!==document.body){if([].some.call(n.childNodes,function(c){return c.nodeType===3&&c.textContent.trim()}))return n;n=n.parentElement}return null}
var css=document.createElement("style");css.setAttribute("data-servant-bridge","");
css.textContent="html[data-sp=comment] *{cursor:crosshair!important}html[data-sp=edit] [data-sp-hover]{outline:1px dashed #2672de!important;outline-offset:2px;cursor:text!important}[data-sp-sel]{outline:2px solid #2672de!important;outline-offset:2px}";
(document.head||document.documentElement).appendChild(css);
var bar=document.createElement("div");bar.setAttribute("data-servant-bridge","");bar.style.cssText="position:fixed;z-index:2147483647;display:none";
var root=bar.attachShadow({mode:"open"});
root.innerHTML='<style>*{box-sizing:border-box;font:600 13px -apple-system,system-ui,sans-serif}.b{display:flex;flex-wrap:nowrap;gap:4px;padding:4px;background:#1b1b1b;border-radius:8px;box-shadow:0 2px 10px rgba(0,0,0,.3)}button{white-space:nowrap;min-width:32px;height:32px;padding:0 6px;border:1px solid #565c65;border-radius:6px;background:#2d2e2f;color:#fff;cursor:pointer}.sw{width:24px;min-width:24px;height:24px;margin:4px 2px;padding:0;border-radius:12px;border:2px solid #fff}</style><div class="b"><button data-a="smaller" aria-label="Smaller text">A-</button><button data-a="bigger" aria-label="Bigger text">A+</button><button data-a="tighter" aria-label="Less space">\u2195\u2212</button><button data-a="looser" aria-label="More space">\u2195+</button><button class="sw" data-c="#1b1b1b" aria-label="Black text" style="background:#1b1b1b"></button><button class="sw" data-c="#005ea2" aria-label="Blue text" style="background:#005ea2"></button><button class="sw" data-c="#d83933" aria-label="Red text" style="background:#d83933"></button></div>';
function attach(){if(document.body&&!bar.isConnected)document.body.appendChild(bar)}
function place(){if(!sel||mode!=="edit"){bar.style.display="none";return}attach();var r=sel.getBoundingClientRect();bar.style.display="block";var bw=bar.offsetWidth||260,top=r.top-46;if(top<4)top=r.bottom+6;bar.style.top=Math.max(4,Math.min(innerHeight-44,top))+"px";bar.style.left=Math.max(4,Math.min(innerWidth-bw-4,r.left+r.width/2-bw/2))+"px"}
function report(){var edits=[],styles=[];orig.forEach(function(o,el){var now=clean(el.textContent);if(now!==o.text)edits.push({from:o.text,to:now,role:o.role})});
styled.forEach(function(s,el){var c={};Object.keys(s.before).forEach(function(k){var v=el.style[k];if(v&&v!==s.before[k])c[k.replace(/[A-Z]/g,function(x){return "-"+x.toLowerCase()})]={from:s.before[k],to:v}});if(Object.keys(c).length)styles.push({words:clean(el.textContent).slice(0,160)||s.words,role:s.role,css:c})});
post({type:"edits",edits:edits,styles:styles})}
function select(el){if(sel&&sel!==el){sel.removeAttribute("data-sp-sel");sel.removeAttribute("contenteditable")}sel=el;if(!el){place();return}
if(!orig.has(el))orig.set(el,{text:clean(el.textContent),role:role(el)});el.setAttribute("data-sp-sel","");el.setAttribute("contenteditable","plaintext-only");if(el.contentEditable!=="plaintext-only")el.setAttribute("contenteditable","true");
el.focus();try{el.scrollIntoView({block:"center",inline:"nearest"})}catch(x){}try{var r=document.createRange();r.selectNodeContents(el);r.collapse(false);var g=getSelection();g.removeAllRanges();g.addRange(r)}catch(x){}place()}
function px(el,p){return parseFloat(getComputedStyle(el)[p])||0}
function tweak(f){if(!sel)return;var cs=getComputedStyle(sel);if(!styled.has(sel))styled.set(sel,{words:words(sel),role:role(sel),before:{fontSize:cs.fontSize,marginTop:cs.marginTop,marginBottom:cs.marginBottom,color:cs.color}});f(sel);place();report()}
root.addEventListener("click",function(e){var b=e.target.closest("button");if(!b)return;e.preventDefault();var c=b.getAttribute("data-c"),a=b.getAttribute("data-a");
if(c)return tweak(function(el){el.style.color=c});
if(a==="smaller"||a==="bigger")return tweak(function(el){el.style.fontSize=Math.max(8,px(el,"fontSize")+(a==="bigger"?2:-2))+"px"});
if(a==="tighter"||a==="looser")tweak(function(el){var d=a==="looser"?4:-4;el.style.marginTop=Math.max(0,px(el,"marginTop")+d)+"px";el.style.marginBottom=Math.max(0,px(el,"marginBottom")+d)+"px"})});
function at(e,p){var t=e.target;post({type:"at",x:p.clientX,y:p.clientY,w:innerWidth,h:innerHeight,anchor:words(t),role:role(t)})}
function block(e){if(mode==="use"||mine(e))return false;e.preventDefault();e.stopPropagation();if(e.stopImmediatePropagation)e.stopImmediatePropagation();return true}
document.addEventListener("contextmenu",function(e){if(mine(e))return;e.preventDefault();e.stopPropagation();at(e,e)},true);
["pointerdown","mousedown","pointerup","mouseup","touchend"].forEach(function(n){document.addEventListener(n,function(e){if(mode==="edit"&&e.target===sel)return;block(e)},true)});
document.addEventListener("click",function(e){if(mode==="edit"&&e.target===sel)return;if(!block(e))return;if(mode==="comment")at(e,e);else if(mode==="edit")select(textEl(e.target))},true);
document.addEventListener("mouseover",function(e){if(mode!=="edit"||mine(e))return;var t=textEl(e.target);[].forEach.call(document.querySelectorAll("[data-sp-hover]"),function(n){if(n!==t)n.removeAttribute("data-sp-hover")});if(t)t.setAttribute("data-sp-hover","")},true);
document.addEventListener("keydown",function(e){if(e.key==="Escape"&&mode!=="use"&&!sel)post({type:"stop"});if(mode!=="edit"||mine(e))return;if(e.target===sel){e.stopPropagation();if(e.key==="Enter"||e.key==="Escape"){e.preventDefault();select(null)}
else if(e.key===" "){e.preventDefault();if(!document.execCommand("insertText",false," ")){var g=getSelection();if(g.rangeCount){var r=g.getRangeAt(0);r.deleteContents();r.insertNode(document.createTextNode(" "));r.collapse(false)}}report()}}},true);
document.addEventListener("keyup",function(e){if(mode==="edit"&&e.target===sel&&e.key===" "){e.preventDefault();e.stopPropagation()}},true);
document.addEventListener("input",function(e){if(mode==="edit"&&e.target===sel)report()},true);
addEventListener("scroll",place,true);addEventListener("resize",function(){if(sel)try{sel.scrollIntoView({block:"nearest"})}catch(x){}place()});
document.addEventListener("touchstart",function(e){if(e.touches.length!==1)return;var t=e.touches[0];start={x:t.clientX,y:t.clientY};hold=setTimeout(function(){hold=null;at(e,t)},600)},{passive:true,capture:true});
function drop(){if(hold){clearTimeout(hold);hold=null}}
document.addEventListener("touchcancel",drop,true);document.addEventListener("touchend",drop,true);
document.addEventListener("touchmove",function(e){var t=e.touches[0];if(start&&t&&(Math.abs(t.clientX-start.x)>10||Math.abs(t.clientY-start.y)>10))drop()},{passive:true,capture:true});
function setMode(m){mode=m==="comment"||m==="edit"?m:"use";document.documentElement.setAttribute("data-sp",mode);if(mode!=="edit"){select(null);[].forEach.call(document.querySelectorAll("[data-sp-hover]"),function(n){n.removeAttribute("data-sp-hover")})}}
window.__servantMode=setMode;
addEventListener("message",function(e){var d=e.data;try{d=typeof d==="string"?JSON.parse(d):d}catch(x){return}if(d&&d.servant==="app-preview-mode")setMode(d.mode)});
var last="";function moved(){var p=page();if(p!==last){last=p;select(null);orig=new Map();styled=new Map();post({type:"page"})}}
["pushState","replaceState"].forEach(function(k){var f=history[k];history[k]=function(){var r=f.apply(this,arguments);setTimeout(moved,0);return r}});
addEventListener("popstate",moved);
function ready(){attach();moved();post({type:"ready"})}
if(document.readyState==="loading")addEventListener("DOMContentLoaded",ready);else ready();
})()</script>`;
