import { app, dialog, protocol, type BrowserWindow } from 'electron'
import { createHash } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { UserError } from './errors'

// معاينة HTML و SVG من الردود: صفحة معزولة عن جسر، بدون إنترنت، وما توصل لملفاتك ولا محادثاتك.

export const PREVIEW = 'jisr-preview'
const MAX = 2_000_000
const pages = new Map<string, string>()

const CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; " +
  "connect-src 'none'; form-action 'none'; base-uri 'none'; frame-src 'none'; sandbox allow-scripts"

/**
 * «أشّر على جزء»: جسر يطلب من الصفحة تبيّن العنصر تحت الماوس، وإذا ضغطت عليه ترسل وصفه لجسر.
 * الصفحة نفسها ما تقدر توصل لشيء غير هذي الرسالة.
 */
const PICK = `<script>(()=>{let on=false,box=null;
const mark=()=>{if(box)return box;box=document.createElement('div');box.setAttribute('data-jisr','');box.style.cssText='position:fixed;pointer-events:none;z-index:2147483647;border:2px solid #4fc3a1;background:rgba(79,195,161,.12);border-radius:3px;transition:all .06s';document.documentElement.appendChild(box);return box};
const off=()=>{on=false;if(box){box.remove();box=null}document.documentElement.style.cursor=''};
const name=(el)=>{let s=el.tagName.toLowerCase();if(el.id)return s+'#'+el.id;const c=[...el.classList].slice(0,2);if(c.length)s+='.'+c.join('.');const p=el.parentElement;if(p){const same=[...p.children].filter(x=>x.tagName===el.tagName);if(same.length>1)s+=':nth-of-type('+(same.indexOf(el)+1)+')'}return s};
const path=(el)=>{const out=[];for(let e=el,i=0;e&&e.nodeType===1&&e!==document.documentElement&&i<4;e=e.parentElement,i++){out.unshift(name(e));if(e.id)break}return out.join(' > ')};
addEventListener('message',(e)=>{if(e.source!==parent||!e.data||e.data.jisr!=='pick')return;if(e.data.on){on=true;document.documentElement.style.cursor='crosshair'}else off()});
addEventListener('mousemove',(e)=>{if(!on)return;const el=document.elementFromPoint(e.clientX,e.clientY);if(!el||el===box)return;const r=el.getBoundingClientRect(),b=mark();b.style.left=r.left+'px';b.style.top=r.top+'px';b.style.width=r.width+'px';b.style.height=r.height+'px'},true);
addEventListener('click',(e)=>{if(!on)return;e.preventDefault();e.stopPropagation();const el=e.target;off();parent.postMessage({jisr:'picked',selector:path(el),tag:el.tagName.toLowerCase(),text:String(el.innerText||el.textContent||'').trim().slice(0,200),html:String(el.outerHTML||'').slice(0,1500)},'*')},true);
addEventListener('keydown',(e)=>{if(on&&e.key==='Escape'){off();parent.postMessage({jisr:'picked',cancel:true},'*')}});
})()</script>`

export function checkPreview(code: unknown): string {
  if (typeof code !== 'string' || !code.trim()) throw new UserError('ما فيه شيء يُعرض.')
  if (code.length > MAX) throw new UserError('التصميم أكبر من حد المعاينة.')
  return code
}

/** يرجّع عنوان الصفحة. نفس الكود = نفس العنوان، وآخر ٦٠ معاينة فقط تبقى في الذاكرة. */
export function openPreview(raw: unknown): string {
  const code = checkPreview(raw)
  const id = createHash('sha256').update(code).digest('hex').slice(0, 32)
  if (pages.has(id)) {
    // الأحدث استخدامًا يتأخر في الطابور.
    const page = pages.get(id)!
    pages.delete(id)
    pages.set(id, page)
    return `${PREVIEW}://p/${id}`
  }
  const svg = /^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(code)
  const page = svg
    ? `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;height:100%;background:#fff}body{display:grid;place-items:center}svg{max-width:100%;max-height:100vh}</style>${code}`
    : code
  pages.set(id, page + PICK)
  if (pages.size > 60) pages.delete(pages.keys().next().value as string)
  return `${PREVIEW}://p/${id}`
}

export function servePreview(): void {
  protocol.handle(PREVIEW, (request) => {
    const page = pages.get(new URL(request.url).pathname.slice(1))
    if (page === undefined) return new Response(null, { status: 404 })
    return new Response(page, { headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': CSP, 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' } })
  })
}

export async function savePreviewAs(win: BrowserWindow, raw: unknown, type: 'html' | 'svg'): Promise<boolean> {
  const code = checkPreview(raw)
  const res = await dialog.showSaveDialog(win, { title: 'احفظ التصميم', defaultPath: join(app.getPath('downloads'), `jisr.${type}`), filters: [{ name: type.toUpperCase(), extensions: [type] }] })
  if (res.canceled || !res.filePath) return false
  await writeFile(res.filePath, code, 'utf8')
  return true
}
