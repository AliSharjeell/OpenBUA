export function installRecorder() {
  if (typeof chrome === 'undefined' || !chrome.runtime?.id || window !== window.top) return;
  let active = false, excerpts = false;
  const clean = (text = '') => text.replace(/\s+/g,' ').trim().slice(0,180);
  const sensitive = /password|passcode|one.time|secret|token|verification|security code|credit.card|card.number|cc-|cvv|otp|api.key|authenticator/i;
  function observe(event: Event) {
    if (!active || !event.isTrusted) return;
    const target = event.composedPath()[0];
    if (!(target instanceof HTMLElement)) return;
    const node = target.closest<HTMLElement>('button,a,input,textarea,select,label,[contenteditable],[role]') || target;
    const field = node as HTMLInputElement;
    const label = clean(node.ariaLabel || Array.from(field.labels || []).map(l=>l.innerText).join(' ') ||
      field.placeholder || node.title || (node.isContentEditable ? '' : node.innerText));
    if (sensitive.test([field.type,field.autocomplete,node.id,field.name,label].join(' ')) ||
      node.closest('form')?.querySelector('input[type=password],input[autocomplete=one-time-code],input[autocomplete^="cc-"]')) return;
    const challenge = !!document.querySelector('iframe[src*="captcha"],[id*="captcha" i],.g-recaptcha');
    const busy = !!document.querySelector('[aria-busy=true],[role=progressbar]');
    const context = clean(document.querySelector<HTMLElement>('h1,[role=heading]')?.innerText || document.title);
    let excerpt = '';
    if (excerpts && event.type === 'copy') excerpt = clean(window.getSelection()?.toString());
    if (excerpts && event.type === 'paste') excerpt = clean((event as ClipboardEvent).clipboardData?.getData('text/plain'));
    if (sensitive.test(excerpt) || /\d{4,}|[a-zA-Z0-9_-]{28,}/.test(excerpt)) excerpt = '';
    void chrome.runtime.sendMessage({type:'OPENBUA_STEP',step:{action:event.type,at:Date.now(),label,
      role:node.getAttribute('role') || field.type || node.localName,context,excerpt:excerpt || undefined,
      waitFor:challenge ? 'Possible verification - ask the user' : busy ? 'Page is busy' : undefined}}).catch(()=>{});
  }
  for (const type of ['click','copy','paste','change','submit']) document.addEventListener(type, observe, true);
  const update = (state?:{active:boolean;excerpts:boolean}) => {active=!!state?.active;excerpts=!!state?.excerpts};
  chrome.runtime.onMessage.addListener(message=>{ if(message.type==='OPENBUA_RECORDING') update(message); });
  void chrome.runtime.sendMessage({type:'OPENBUA_RECORDING_STATE'}).then(update).catch(()=>{});
}
