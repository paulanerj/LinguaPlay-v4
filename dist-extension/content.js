(function(){"use strict";const S=[{id:"netflix",name:"Netflix",hostPatterns:["netflix.com","*.netflix.com"],subtitleSelectors:[".player-timedtext-text-container",".player-timedtext span",'[data-uia="player-timedtext"]']},{id:"disneyplus",name:"Disney+",hostPatterns:["disneyplus.com","*.disneyplus.com"],subtitleSelectors:[".dss-subtitle-renderer-line",".dss-subtitle-renderer-cue",".shaka-text-container span"]},{id:"viki",name:"Rakuten Viki",hostPatterns:["viki.com","*.viki.com"],subtitleSelectors:[".vjs-text-track-display",".vjs-text-track-cue",'[class*="vkp-subtitle"]']},{id:"iqiyi",name:"iQIYI",hostPatterns:["iq.com","*.iq.com","iqiyi.com","*.iqiyi.com"],subtitleSelectors:[".iqp-subtitle-text",".subtitle-content",'[class*="iqp-subtitle"]']},{id:"bilibili",name:"Bilibili",hostPatterns:["bilibili.com","*.bilibili.com"],subtitleSelectors:[".bpx-player-subtitle-panel-text",".bilibili-player-video-subtitle",".bpx-player-subtitle-wrap span"]},{id:"bilibili-tv",name:"Bilibili.tv",hostPatterns:["bilibili.tv","*.bilibili.tv"],subtitleSelectors:[".bstar-subtitle-text",".bpx-player-subtitle-panel-text",".subtitle-item-text"]},{id:"youtube",name:"YouTube",hostPatterns:["youtube.com","*.youtube.com","youtu.be"],subtitleSelectors:[".ytp-caption-segment",".caption-window .captions-text"]},{id:"wetv",name:"WeTV (Tencent Video)",hostPatterns:["wetv.vip","*.wetv.vip","v.qq.com"],subtitleSelectors:[".txp_subtitle_text",".txp_subtitle_line",'[class*="subtitle-text"]']},{id:"youku",name:"Youku",hostPatterns:["youku.com","*.youku.com","youku.tv","*.youku.tv"],subtitleSelectors:[".kui-subtitle-text",".subtitle-layer span",'[class*="youku-subtitle"]']},{id:"primevideo",name:"Amazon Prime Video",hostPatterns:["primevideo.com","*.primevideo.com","amazon.com/gp/video","www.amazon.com/gp/video","amazon.co.uk/gp/video","www.amazon.co.uk/gp/video","amazon.de/gp/video","www.amazon.de/gp/video","amazon.co.jp/gp/video","www.amazon.co.jp/gp/video"],subtitleSelectors:[".atvwebplayersdk-captions-text",".atvwebplayersdk-captions-overlay span"]},{id:"appletv",name:"Apple TV+",hostPatterns:["tv.apple.com"],subtitleSelectors:[".web-chrome-captions-container",'[class*="captions-text"]']},{id:"mangotv",name:"MangoTV",hostPatterns:["mgtv.com","*.mgtv.com"],subtitleSelectors:[".mango-subtitle-text",".mgtv-subtitle-line",'[class*="subtitle-wrap"]']},{id:"crunchyroll",name:"Crunchyroll",hostPatterns:["crunchyroll.com","*.crunchyroll.com"],subtitleSelectors:['[data-testid="vilos-subtitles"]',".vilos-subtitles","#velocity-canvas + div span"]},{id:"viu",name:"Viu",hostPatterns:["viu.com","*.viu.com"],subtitleSelectors:[".viu-subtitle",".vjs-text-track-cue",'[class*="subtitle-line"]']},{id:"plex",name:"Plex",hostPatterns:["plex.tv","*.plex.tv"],subtitleSelectors:[".libjass-subs",'[class*="Subtitles-subtitle"]',".vjs-text-track-cue"]},{id:"jellyfin",name:"Jellyfin",hostPatterns:["jellyfin.org","*.jellyfin.org","jellyfin.*"],subtitleSelectors:[".videoSubtitlesInner",".videoSubtitles",".libjass-subs"]},{id:"ted",name:"TED",hostPatterns:["ted.com","*.ted.com"],subtitleSelectors:['[data-testid="captions"]',".vjs-text-track-cue",'[class*="Caption"]']},{id:"coursera",name:"Coursera",hostPatterns:["coursera.org","*.coursera.org"],subtitleSelectors:[".vjs-text-track-cue",'[class*="rc-Subtitle"]',".vjs-text-track-display"]},{id:"vimeo",name:"Vimeo",hostPatterns:["vimeo.com","*.vimeo.com"],subtitleSelectors:[".vp-captions span",".vp-captions"]},{id:"dramabox",name:"DramaBox",hostPatterns:["dramaboxapp.com","*.dramaboxapp.com","dramabox.com","*.dramabox.com","dramaboxdb.com","*.dramaboxdb.com"],subtitleSelectors:[".caption-text",'[class*="subtitle-text"]','[class*="subtitle"]']}],E="linguaplay-companion-root",C=/[\u3400-\u9fff]/;function V(o,t="/",e=""){const i=o.trim().toLowerCase().replace(/\.$/,""),n=(t||"/").trim().toLowerCase(),s=e.trim().toLowerCase();if(!i||!s)return!1;const a=s.indexOf("/"),l=a>=0?s.slice(0,a):s,r=a>=0?s.slice(a):"";if(r&&!n.startsWith(r))return!1;if(l.startsWith("*.")){const c=l.slice(2);return i===c||i.endsWith(`.${c}`)}if(l.endsWith(".*")){const c=l.slice(0,-2);return i.startsWith(`${c}.`)}return i===l}function T(o){return String(o||"").replace(/<\/?[^>]+>/g," ").replace(/\r\n?/g,`
`).replace(/[ \t]+/g," ").replace(/[ \t]*\n[ \t]*/g,`
`).replace(/\n{2,}/g,`
`).trim()}function P(o=document,t="video"){const e=Array.from(o.querySelectorAll(t));if(e.length===0)return null;if(e.length===1)return e[0];let i=e[0],n=-1;for(let s=0;s<e.length;s++){const a=e[s],l=a.getBoundingClientRect?a.getBoundingClientRect():{width:0,height:0},r=Math.max(0,l.width*l.height),u=(!a.paused&&a.readyState>1?1e6:0)+r+(a.readyState>0?1e3:0);u>n&&(n=u,i=a)}return i}function I(o,t){const e=[],i=new Set;for(let n=0;n<t.length;n++){let s;try{s=o.querySelectorAll(t[n])}catch{continue}for(let a=0;a<s.length;a++){const l=s[a];if(l.closest?.(`#${E}`))continue;const r=T(l.textContent||"");!r||i.has(r)||(i.add(r),e.push(r))}if(e.length>0)break}return e.join(`
`).trim()}function _(o){if(!o||!o.textTracks)return null;const e=Array.from(o.textTracks).sort((i,n)=>{const s=/^(zh|cmn|yue)/i.test(i.language||"")||/中文|汉语|漢語|mandarin|chinese/i.test(i.label||"")?1:0;return(/^(zh|cmn|yue)/i.test(n.language||"")||/中文|汉语|漢語|mandarin|chinese/i.test(n.label||"")?1:0)-s});for(let i=0;i<e.length;i++){const n=e[i];if(n.mode==="disabled"||!n.activeCues||n.activeCues.length===0)continue;const s=[];let a=Number.isFinite(o.currentTime)?o.currentTime:0,l;for(let r=0;r<n.activeCues.length;r++){const c=n.activeCues[r],u=T(c?.text||"");u&&(s.push(u),typeof c.startTime=="number"&&Number.isFinite(c.startTime)&&(a=c.startTime),typeof c.endTime=="number"&&Number.isFinite(c.endTime)&&(l=c.endTime))}if(s.length>0)return{text:s.join(`
`),startSec:a,endSec:l,source:"textTrack"}}return null}function L(o,t=1){let e=null;return{id:o.id,name:o.name,tier:t,hostPatterns:o.hostPatterns,subtitleSelectors:o.subtitleSelectors,findVideoElement(i=document){return P(i,o.videoSelector||"video")},observeSubtitleCues(i,n=document){e?.();let s="";const a=p=>{if(!p)return;const d=T(p.text);if(!d||!C.test(d))return;const h=`${d}::${Math.floor(p.startSec)}`;h!==s&&(s=h,i({...p,text:d}))},l=()=>{const p=P(n,o.videoSelector||"video"),d=_(p);if(d&&C.test(d.text)){a(d);return}if(o.subtitleSelectors.length>0){const h=I(n,o.subtitleSelectors);if(h&&C.test(h)){const w=p&&Number.isFinite(p.currentTime)?p.currentTime:0;a({text:h,startSec:w,source:"dom"})}}};let r=null;typeof MutationObserver<"u"&&n.body&&(r=new MutationObserver(()=>l()),r.observe(n.body,{childList:!0,subtree:!0,characterData:!0}));const c=[],u=()=>{const p=P(n,o.videoSelector||"video");if(!(!p||!p.textTracks))for(let d=0;d<p.textTracks.length;d++){const h=p.textTracks[d];if(c.some(k=>k.track===h))continue;const w=()=>{const k=_(p);k&&a(k)};h.addEventListener?.("cuechange",w),c.push({track:h,handler:w})}};u(),l();const x=setInterval(()=>{u(),l()},650),m=()=>{clearInterval(x),r&&(r.disconnect(),r=null);for(let p=0;p<c.length;p++)c[p].track.removeEventListener?.("cuechange",c[p].handler);c.length=0};return e=m,m},cleanup(){e?.(),e=null}}}S.map(o=>L(o,1));function R(){return L({id:"universal-html5",name:"HTML5 Video",hostPatterns:["*"],subtitleSelectors:[]},2)}function B(o,t="/",e=!1){for(let i=0;i<S.length;i++){const n=S[i];for(let s=0;s<n.hostPatterns.length;s++)if(V(o,t,n.hostPatterns[s]))return L(n,1)}return e?R():null}function g(){if(typeof globalThis>"u")return null;const o=globalThis.chrome;return o&&typeof o=="object"?o:null}const A=/[\u3400-\u9fff]/,q=/[āēīōūǖ]/i,$=/[áéíóúǘ]/i,D=/[ǎěǐǒǔǚ]/i,F=/[àèìòùǜ]/i,b={你好:["nǐ hǎo","hello; hi",1],谢谢:["xiè xie","to thank; thanks",1],朋友:["péng you","friend",1],今天:["jīn tiān","today",1],明天:["míng tiān","tomorrow",1],喜欢:["xǐ huan","to like; to be fond of",1],电影:["diàn yǐng","movie; film",1],天气:["tiān qì","weather",1],学习:["xué xí","to learn; to study",1],中文:["Zhōng wén","Chinese language",1],咖啡:["kā fēi","coffee",2],准备:["zhǔn bèi","to prepare; ready",2],决定:["jué dìng","to decide; decision",3],明白:["míng bai","clear; to understand",2],世界:["shì jiè","world",3],习惯:["xí guàn","habit; to be used to",3],旅行:["lǚ xíng","to travel; journey",2],我们:["wǒ men","we; us",1],他们:["tā men","they; them",1],什么:["shén me","what",1],时候:["shí hou","time; moment",1],一起:["yī qǐ","together",2],知道:["zhī dào","to know",2],因为:["yīn wèi","because",2],所以:["suǒ yǐ","therefore; so",2],我:["wǒ","I; me",1],你:["nǐ","you",1],他:["tā","he; him",1],她:["tā","she; her",1],的:["de","possessive/attributive particle",1],了:["le","completed action particle",1],是:["shì","to be",1],在:["zài","at; in; currently",1],很:["hěn","very",1],好:["hǎo","good; well",1],看:["kàn","to watch; to look at",1],说:["shuō","to speak; to say",1],去:["qù","to go",1],来:["lái","to come",1],想:["xiǎng","to think; to want",1]};function U(o){const t=String(o||"").trim().split(/\s+/)[0]||"";return q.test(t)?1:$.test(t)?2:D.test(t)?3:F.test(t)?4:5}function K(o){return String(o||"").replace(/\s*\|\s*/g,"; ").replace(/CL:[^;|]+/g,"").replace(/\s{2,}/g," ").replace(/^;\s*|;\s*$/g,"").trim().slice(0,140)}function W(o,t=b){const e=String(o||""),i=[],n=6;let s=0;for(;s<e.length;){const a=e[s];if(!A.test(a)){let p=s+1;for(;p<e.length&&!A.test(e[p]);)p+=1;i.push({text:e.slice(s,p),isHanzi:!1,pinyin:"",meaning:"",tone:5}),s=p;continue}let l=a,r=t[a];const c=Math.min(n,e.length-s);for(let p=c;p>=2;p--){const d=e.slice(s,s+p),h=t[d];if(h){l=d,r=h;break}}const u=r?.[0]||"",x=r?.[1]?K(r[1]):"",m=typeof r?.[2]=="number"&&r[2]>=1&&r[2]<=6?r[2]:void 0;i.push({text:l,isHanzi:!0,pinyin:u,meaning:x,...m!==void 0?{hsk:m}:{},tone:U(u)}),s+=l.length}return i}const G=`
  :host {
    all: initial;
    position: fixed;
    left: 0;
    right: 0;
    bottom: 68px;
    z-index: 2147483640;
    pointer-events: none;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Noto Sans SC", sans-serif;
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 0 16px;
    box-sizing: border-box;
  }

  .lp-bar-wrap {
    pointer-events: auto;
    position: relative;
    max-width: min(92vw, 860px);
    background: rgba(12, 16, 24, 0.88);
    backdrop-filter: blur(10px);
    -webkit-backdrop-filter: blur(10px);
    border: 1px solid rgba(255, 255, 255, 0.14);
    border-radius: 14px;
    padding: 10px 16px;
    color: #f8fafc;
    box-shadow: 0 14px 36px rgba(0, 0, 0, 0.45);
    text-align: center;
    transition: opacity 140ms ease;
  }

  .lp-bar-wrap.is-hidden {
    display: none;
  }

  .lp-tokens {
    display: inline-flex;
    flex-wrap: wrap;
    justify-content: center;
    align-items: flex-end;
    gap: 2px 4px;
    line-height: 1.35;
  }

  .lp-token {
    display: inline-flex;
    flex-direction: column;
    align-items: center;
    padding: 2px 4px;
    border-radius: 6px;
    cursor: pointer;
    border: none;
    background: transparent;
    color: inherit;
    font: inherit;
    transition: background 120ms ease;
  }

  .lp-token:hover,
  .lp-token.is-active {
    background: rgba(59, 130, 246, 0.28);
  }

  .lp-py {
    font-size: 12px;
    font-weight: 500;
    line-height: 1.15;
    min-height: 14px;
    opacity: 0;
    transition: opacity 120ms ease;
  }

  .lp-bar-wrap[data-pinyin="always"] .lp-py {
    opacity: 0.96;
  }

  .lp-bar-wrap[data-pinyin="hover"] .lp-token:hover .lp-py,
  .lp-bar-wrap[data-pinyin="hover"] .lp-token.is-active .lp-py {
    opacity: 0.98;
  }

  .lp-bar-wrap[data-pinyin="off"] .lp-py {
    display: none;
  }

  .lp-hz {
    font-size: 24px;
    font-weight: 600;
    letter-spacing: 0.02em;
  }

  .lp-punct {
    font-size: 22px;
    opacity: 0.85;
    padding: 0 1px 2px;
  }

  .tone-1 { color: #fca5a5; }
  .tone-2 { color: #fcd34d; }
  .tone-3 { color: #6ee7b7; }
  .tone-4 { color: #93c5fd; }
  .tone-5 { color: #cbd5e1; }

  .lp-popover {
    pointer-events: auto;
    margin-bottom: 10px;
    width: min(92vw, 360px);
    background: rgba(15, 23, 42, 0.96);
    border: 1px solid rgba(148, 163, 184, 0.26);
    border-radius: 12px;
    padding: 12px 14px;
    color: #f8fafc;
    box-shadow: 0 16px 38px rgba(0, 0, 0, 0.55);
    text-align: left;
  }

  .lp-popover.is-hidden {
    display: none;
  }

  .lp-pop-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
  }

  .lp-pop-word {
    font-size: 22px;
    font-weight: 700;
  }

  .lp-pop-py {
    font-size: 14px;
    font-weight: 600;
    margin-left: 8px;
  }

  .lp-pop-hsk {
    font-size: 11px;
    font-weight: 700;
    color: #93c5fd;
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  .lp-pop-meaning {
    margin: 6px 0 10px;
    font-size: 13px;
    line-height: 1.45;
    color: #cbd5e1;
  }

  .lp-pop-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .lp-pop-btn {
    border: none;
    border-radius: 8px;
    background: #2563eb;
    color: #ffffff;
    font-size: 12px;
    font-weight: 600;
    padding: 7px 11px;
    cursor: pointer;
  }

  .lp-pop-btn:hover {
    background: #1d4ed8;
  }

  .lp-pop-hint {
    font-size: 11px;
    color: #94a3b8;
  }

  .lp-toast {
    pointer-events: none;
    margin-bottom: 8px;
    padding: 6px 12px;
    border-radius: 999px;
    background: rgba(16, 185, 129, 0.92);
    color: #ffffff;
    font-size: 12px;
    font-weight: 600;
  }

  .lp-toast.is-hidden {
    display: none;
  }
`;class Y{constructor(t,e){this.hostEl=null,this.shadow=null,this.popoverEl=null,this.barEl=null,this.tokensEl=null,this.toastEl=null,this.lexicon=b,this.currentCue=null,this.currentSegments=[],this.selectedSegment=null,this.pausedByHover=!1,this.toastTimer=null,this.keydownHandler=null,this.settings={...t},this.callbacks=e}setLexicon(t){this.lexicon=t,this.currentCue&&this.renderCue(this.currentCue)}updateSettings(t){this.settings={...t},this.settings.enabled||(this.resumeIfPausedByHover(),this.hidePopover()),this.syncVisibility()}mount(t=document){if(this.hostEl)return;const e=t.getElementById(E);e&&e.remove();const i=t.createElement("div");i.id=E;const n=i.attachShadow({mode:"open"}),s=t.createElement("style");s.textContent=G,n.appendChild(s);const a=t.createElement("div");a.className="lp-toast is-hidden",a.setAttribute("role","status"),n.appendChild(a);const l=t.createElement("div");l.className="lp-popover is-hidden",l.setAttribute("role","dialog"),l.setAttribute("aria-label","Mandarin word lookup"),n.appendChild(l);const r=t.createElement("div");r.className="lp-bar-wrap is-hidden",r.dataset.pinyin=this.settings.pinyinMode;const c=t.createElement("div");c.className="lp-tokens",r.appendChild(c),n.appendChild(r);const u=()=>{if(!this.settings.enabled||!this.settings.autoPauseOnHover)return;const m=this.callbacks.getVideo();m&&!m.paused&&(m.pause(),this.pausedByHover=!0)},x=()=>{this.resumeIfPausedByHover()};r.addEventListener("mouseenter",u),r.addEventListener("mouseleave",x),l.addEventListener("mouseenter",u),l.addEventListener("mouseleave",x),this.keydownHandler=m=>this.handleKeydown(m),t.addEventListener("keydown",this.keydownHandler),(t.body||t.documentElement).appendChild(i),this.hostEl=i,this.shadow=n,this.toastEl=a,this.popoverEl=l,this.barEl=r,this.tokensEl=c,this.syncVisibility()}renderCue(t){if(this.currentCue=t,this.currentSegments=W(t.text,this.lexicon),this.selectedSegment=null,this.hidePopover(),!(!this.tokensEl||!this.barEl)){this.tokensEl.textContent="";for(let e=0;e<this.currentSegments.length;e++){const i=this.currentSegments[e];if(!i.isHanzi){const r=document.createElement("span");r.className="lp-punct",r.textContent=i.text,this.tokensEl.appendChild(r);continue}const n=document.createElement("button");n.type="button",n.className="lp-token",n.dataset.tokenIndex=String(e);const s=document.createElement("span");s.className=`lp-py tone-${i.tone}`,s.textContent=i.pinyin||" ",n.appendChild(s);const a=document.createElement("span");a.className="lp-hz",a.textContent=i.text,n.appendChild(a);const l=()=>this.selectSegment(i,n);n.addEventListener("mouseenter",l),n.addEventListener("click",r=>{r.stopPropagation(),l()}),this.tokensEl.appendChild(n)}this.syncVisibility()}}selectSegment(t,e){this.selectedSegment=t,this.tokensEl&&this.tokensEl.querySelectorAll(".lp-token.is-active").forEach(i=>{i.classList.remove("is-active")}),e?.classList.add("is-active"),this.renderPopover(t)}renderPopover(t){if(!this.popoverEl)return;this.popoverEl.textContent="";const e=document.createElement("div");e.className="lp-pop-head";const i=document.createElement("div"),n=document.createElement("span");if(n.className="lp-pop-word",n.textContent=t.text,i.appendChild(n),t.pinyin){const c=document.createElement("span");c.className=`lp-pop-py tone-${t.tone}`,c.textContent=t.pinyin,i.appendChild(c)}if(e.appendChild(i),t.hsk){const c=document.createElement("span");c.className="lp-pop-hsk",c.textContent=`HSK ${t.hsk}`,e.appendChild(c)}this.popoverEl.appendChild(e);const s=document.createElement("p");s.className="lp-pop-meaning",s.textContent=t.meaning||"Definition unavailable in compact lexicon",this.popoverEl.appendChild(s);const a=document.createElement("div");a.className="lp-pop-footer";const l=document.createElement("button");l.type="button",l.className="lp-pop-btn",l.textContent="+ Send to LinguaPlay FSRS",l.addEventListener("click",c=>{c.stopPropagation(),this.captureSelectedSegment()}),a.appendChild(l);const r=document.createElement("span");r.className="lp-pop-hint",r.textContent="A repeat · S pinyin · E save",a.appendChild(r),this.popoverEl.appendChild(a),this.popoverEl.classList.remove("is-hidden")}hidePopover(){this.popoverEl?.classList.add("is-hidden")}showToast(t){this.toastEl&&(this.toastTimer&&clearTimeout(this.toastTimer),this.toastEl.textContent=t,this.toastEl.classList.remove("is-hidden"),this.toastTimer=setTimeout(()=>{this.toastEl?.classList.add("is-hidden")},2200))}async captureSelectedSegment(){const t=this.selectedSegment||this.currentSegments.find(n=>n.isHanzi);if(!t||!this.currentCue)return;const e=this.callbacks.getVideo(),i=e&&Number.isFinite(e.currentTime)?Math.round(e.currentTime):Math.round(this.currentCue.startSec||0);await this.callbacks.onCaptureCard({token:t.text,pinyin:t.pinyin,meaning:t.meaning,sentence:this.currentCue.text,timestampSec:i}),this.showToast(`Captured “${t.text}” for LinguaPlay FSRS`)}handleKeydown(t){if(!this.settings.enabled||!this.currentCue)return;const e=t.target;if(e&&(e.tagName==="INPUT"||e.tagName==="TEXTAREA"||e.isContentEditable)||t.metaKey||t.ctrlKey||t.altKey)return;const i=t.key.toLowerCase();if(i==="a"){const n=this.callbacks.getVideo();n&&Number.isFinite(this.currentCue.startSec)&&(t.preventDefault(),n.currentTime=Math.max(0,this.currentCue.startSec-.15),n.play().catch(()=>{}),this.showToast("Repeating current cue"));return}if(i==="s"){t.preventDefault();const n=["always","hover","off"],s=n[(n.indexOf(this.settings.pinyinMode)+1)%n.length];this.settings={...this.settings,pinyinMode:s},this.syncVisibility(),this.callbacks.onTogglePinyinMode(s),this.showToast(`Pinyin: ${s}`);return}if(i==="e"){t.preventDefault(),this.captureSelectedSegment();return}if(t.code==="Space"&&this.pausedByHover){const n=this.callbacks.getVideo();n&&(t.preventDefault(),n.paused?(this.pausedByHover=!1,n.play().catch(()=>{})):n.pause())}}resumeIfPausedByHover(){if(!this.pausedByHover)return;this.pausedByHover=!1;const t=this.callbacks.getVideo();t&&t.paused&&t.play().catch(()=>{})}syncVisibility(){if(!this.barEl)return;this.barEl.dataset.pinyin=this.settings.pinyinMode;const t=this.settings.enabled&&this.currentSegments.some(e=>e.isHanzi);this.barEl.classList.toggle("is-hidden",!t)}getShadowRoot(){return this.shadow}destroy(){this.resumeIfPausedByHover(),this.toastTimer&&clearTimeout(this.toastTimer),this.keydownHandler&&(document.removeEventListener("keydown",this.keydownHandler),this.keydownHandler=null),this.hostEl?.remove(),this.hostEl=null,this.shadow=null}}const f={enabled:!0,autoPauseOnHover:!0,pinyinMode:"hover",appOrigin:"http://localhost:3000"},N="lp_companion_settings_v1",O="lp_companion_queue_v1",Z=200;function H(o){const t=String(o||"").trim();if(!t)return f.appOrigin;try{const e=new URL(t);if(e.protocol==="https:"||e.protocol==="http:")return`${e.origin}${e.pathname.replace(/\/+$/,"")}`}catch{try{const e=new URL(`https://${t}`);return`${e.origin}${e.pathname.replace(/\/+$/,"")}`}catch{return f.appOrigin}}return f.appOrigin}async function z(){const o=g();if(!o?.storage?.local)return{...f};try{const e=(await o.storage.local.get(N))[N];return!e||typeof e!="object"?{...f}:{enabled:typeof e.enabled=="boolean"?e.enabled:f.enabled,autoPauseOnHover:typeof e.autoPauseOnHover=="boolean"?e.autoPauseOnHover:f.autoPauseOnHover,pinyinMode:e.pinyinMode==="off"||e.pinyinMode==="hover"||e.pinyinMode==="always"?e.pinyinMode:f.pinyinMode,appOrigin:H(e.appOrigin||f.appOrigin)}}catch{return{...f}}}async function Q(o){const t=await z(),e={...t,...o,appOrigin:H(o.appOrigin??t.appOrigin)},i=g();if(i?.storage?.local)try{await i.storage.local.set({[N]:e})}catch{}return e}async function X(){const o=g();if(!o?.storage?.local)return[];try{const e=(await o.storage.local.get(O))[O];return Array.isArray(e)?e:[]}catch{return[]}}async function J(o){const t=String(o.token||"").trim().slice(0,64),e=await X();if(!t)return{queue:e,added:!1};const i=e.filter(l=>l.token!==t),s=[{...o,token:t,capturedAt:Date.now()},...i].slice(0,Z),a=g();if(a?.storage?.local)try{await a.storage.local.set({[O]:s})}catch{}return{queue:s,added:!0}}let y=null,v=null,j=null;async function tt(){const o=g();if(!o?.runtime?.getURL)return b;try{const t=o.runtime.getURL("data/lexicon-compact.json"),e=await fetch(t);if(!e.ok)return b;const i=await e.json();return i&&typeof i=="object"?{...b,...i}:b}catch{return b}}async function M(){const o=!!document.querySelector("video"),t=B(window.location.hostname,window.location.pathname,o);if(!t)return;y=t;const e=await z();v=new Y(e,{getVideo:()=>t.findVideoElement(document),onCaptureCard:async n=>{await J({...n,platformName:t.name,pageTitle:document.title||t.name})},onTogglePinyinMode:n=>{Q({pinyinMode:n})}}),v.mount(document),j=t.observeSubtitleCues(n=>{v?.renderCue(n)},document),tt().then(n=>{v?.setLexicon(n)});const i=g();i?.storage?.onChanged?.addListener((n,s)=>{s==="local"&&n.lp_companion_settings_v1?.newValue&&v?.updateSettings(n.lp_companion_settings_v1.newValue)}),i?.runtime?.onMessage?.addListener((n,s,a)=>{if(!n||typeof n!="object")return;if(n.type==="LP_GET_STATUS")return a({active:!0,platformId:y?.id||null,platformName:y?.name||"Not detected",tier:y?.tier||2,hasVideo:!!y?.findVideoElement(document)}),!0}),window.addEventListener("beforeunload",()=>{j?.(),y?.cleanup(),v?.destroy()})}typeof document<"u"&&typeof window<"u"&&(document.readyState==="loading"?document.addEventListener("DOMContentLoaded",()=>void M(),{once:!0}):M())})();
