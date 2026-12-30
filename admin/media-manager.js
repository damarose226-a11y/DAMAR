(() => {
  'use strict';
  const admin = window.DamaAdmin;
  if (!admin) return;

  const DRAFT_KEY = 'damaRoseMediaDraft';
  const PREVIOUS_KEY = 'damaRoseMediaPreviousDraft';
  const ALLOWED_TYPES = ['image/jpeg','image/png','image/webp'];
  let device = 'desktop', selectedItem = null;
  const $ = id => document.getElementById(id);
  const assetDefinitions = [
    { tab:'home', key:'home_hero_image', label:'صورة الواجهة الرئيسية', usage:'الرئيسية', page:'index' },
    { tab:'home', key:'home_offer_banner', label:'صورة بانر العروض', usage:'الرئيسية · العروض', page:'index' },
    { tab:'home', key:'home_video_poster', label:'غلاف فيديو الرئيسية', usage:'الرئيسية · الفيديو', page:'index' },
    { tab:'home', key:'home_gifts_banner', label:'بانر الهدايا في الرئيسية', usage:'الرئيسية · قسم الهدايا' },
    { tab:'categories', key:'category_image_baklava', label:'غلاف بقلاوات', usage:'الرئيسية وصفحة بقلاوات' },
    { tab:'categories', key:'category_image_qashtah', label:'غلاف قشاطي', usage:'الرئيسية وصفحة قشاطي' },
    { tab:'categories', key:'category_image_kunafa', label:'غلاف كنافة', usage:'الرئيسية وصفحة كنافة' },
    { tab:'categories', key:'category_image_dry', label:'غلاف نواشف', usage:'الرئيسية وصفحة نواشف' },
    { tab:'categories', key:'category_image_icecream', label:'غلاف البوظة', usage:'صفحة البوظة' },
    { tab:'categories', key:'category_image_gifts', label:'غلاف فئة الهدايا', usage:'الرئيسية وصفحة الهدايا' },
    { tab:'offers', key:'offers_cover_image', label:'غلاف صفحة العروض', usage:'صفحة العروض' },
    { tab:'gifts', key:'gifts_cover_image', label:'غلاف صفحة الهدايا', usage:'صفحة الهدايا' },
    { tab:'pages', key:'about_cover_image', label:'غلاف من نحن', usage:'صفحة من نحن' },
    { tab:'pages', key:'about_video_poster', label:'صورة غلاف فيديو من نحن', usage:'صفحة من نحن · الفيديو' },
    { tab:'pages', key:'contact_cover_image', label:'غلاف تواصل معنا', usage:'صفحة تواصل معنا' },
    { tab:'branding', key:'logo_image', label:'شعار داما روز', usage:'الهيدر والفوتر' },
    { tab:'branding', key:'header_background_image', label:'خلفية الهيدر', usage:'جميع الصفحات' },
    { tab:'branding', key:'footer_background_image', label:'خلفية الفوتر', usage:'جميع الصفحات' }
  ];

  let products = [];
  let settings = {};
  let currentTab = 'home';
  let query = '';
  let dirty = false;
  let library = [];
  let draft = loadJson(DRAFT_KEY, { version:1, settings:{}, products:{}, updatedAt:'' });

  function loadJson(key, fallback) {
    try {
      const value = JSON.parse(localStorage.getItem(key) || 'null');
      return value && typeof value === 'object' ? value : fallback;
    } catch { return fallback; }
  }
  function normalizeDraft(value) {
    return {
      version: 1,
      settings: value?.settings && typeof value.settings === 'object' ? value.settings : {},
      products: value?.products && typeof value.products === 'object' ? value.products : {},
      updatedAt: String(value?.updatedAt || '')
    };
  }
  draft = normalizeDraft(draft);
  function safeSrc(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    if (/^data:image\/(?:png|jpe?g|webp|gif|avif);base64,[a-z0-9+/=]+$/i.test(raw)) return raw;
    try { const url = new URL(raw, location.origin); return (url.protocol === 'https:' || url.origin === location.origin) ? url.href : ''; } catch { return ''; }
  }
  function sourceFor(item) {
    const bucket = item.kind === 'product' ? draft.products : draft.settings;
    const base = item.kind === 'product' ? item.product.image : settings[item.key] || (item.key === 'logo_image' ? '/logo.png' : '');
    const edit = bucket[item.key] || {};
    const metaKey=item.kind==='product'?`product_image_${item.key}`:item.key;
    const position = edit.position || settings[`${metaKey}_position`] || 'center';
    const zoom = Number(edit.zoom || settings[`${metaKey}_zoom`]) || 100;
    return { src:safeSrc(edit.src || base), hidden:!!edit.hidden,
      position:device==='mobile' ? (edit.positionMobile || settings[`${metaKey}_position_mobile`] || position) : position,
      zoom:device==='mobile' ? (Number(edit.zoomMobile || settings[`${metaKey}_zoom_mobile`]) || zoom) : zoom,
      alt:String(edit.alt ?? settings[`${metaKey}_alt`] ?? item.label) };
  }
  function allItems() {
    const settingsItems = assetDefinitions.map(def => ({ ...def, kind:'setting' }));
    const productItems = products.map(product => ({ tab:product.category==='هدايا داما روز'?'gifts':'products', kind:'product', key:String(product.id), product, label:String(product.ar || product.en || 'منتج'), usage:`المنتجات · ${String(product.category || '')}` }));
    const offerItems = (admin.getOffers?.() || []).map(offer=>({tab:'offers',kind:'setting',key:'offer_image_'+offer.id,label:offer.ar||'صورة العرض',usage:'صفحة العروض',page:'offers'}));
    return [...settingsItems, ...productItems,...offerItems];
  }
  function buildLibrary() {
    const map = new Map();
    allItems().forEach(item => {
      const effective = sourceFor(item);
      if (!effective.src) return;
      if (!map.has(effective.src)) map.set(effective.src, { id:`asset-${map.size}`, src:effective.src, label:item.label, uses:[] });
      map.get(effective.src).uses.push(item.usage);
    });
    library = [...map.values()];
  }
  function dimensions(src, target) {
    if (!src) { target.textContent = 'لا توجد صورة حالية'; return; }
    const image = new Image();
    image.onload = () => { target.textContent = `${image.naturalWidth} × ${image.naturalHeight} بكسل`; };
    image.onerror = () => { target.textContent = 'تعذر قراءة الأبعاد'; };
    image.src = src;
  }
  function setDirty(value = true) {
    dirty = value;
    const state = $('mediaState');
    if (!state) return;
    state.textContent = value ? 'تغييرات غير محفوظة' : (draft.updatedAt ? 'المسودة محفوظة' : 'لا توجد تغييرات غير محفوظة');
  }
  function setEdit(item, patch) {
    const bucket = item.kind === 'product' ? draft.products : draft.settings;
    bucket[item.key] = { ...(bucket[item.key] || {}), ...patch };
    setDirty();
  }
  function previewBox(item, effective) {
    const box = document.createElement('div');
    box.className = `media-thumb${effective.hidden ? ' is-hidden' : ''}`;
    if (effective.src) {
      const image = document.createElement('img');
      image.src = effective.src;
      image.loading = 'lazy'; image.decoding = 'async';
      image.alt = effective.alt;
      image.style.objectPosition = effective.position;
      image.style.transformOrigin = effective.position;
      image.style.transform = `scale(${Math.max(100,effective.zoom)/100})`;
      box.append(image);
    } else box.textContent = 'لا توجد صورة حالية';
    if (effective.hidden) {
      const badge = document.createElement('span');
      badge.className = 'media-hidden-badge';
      badge.textContent = 'مخفية في المسودة';
      box.append(badge);
    }
    return box;
  }
  function inputField(label, input, full = false) {
    const wrap = document.createElement('label');
    wrap.className = `field${full ? ' full' : ''}`;
    const title = document.createElement('span');
    title.textContent = label;
    wrap.append(title, input);
    return wrap;
  }
  function mediaCard(item) {
    const effective = sourceFor(item);
    const article = document.createElement('article');
    article.className = 'media-card';
    article.append(previewBox(item, effective));
    const body = document.createElement('div');
    body.className = 'media-card-body';
    const heading = document.createElement('div');
    heading.className = 'media-card-title';
    const title = document.createElement('b'); title.textContent = item.label;
    heading.append(title);
    const meta = document.createElement('div'); meta.className = 'media-meta'; meta.textContent = 'جارٍ قراءة الأبعاد…';
    dimensions(effective.src, meta);
    const usage = document.createElement('div'); usage.className = 'muted'; usage.textContent = item.usage;
    usage.style.marginBottom = '10px';

    const controls = document.createElement('div'); controls.className = 'media-controls';
    const alt = document.createElement('input'); alt.value = effective.alt; alt.placeholder = 'وصف الصورة'; alt.maxLength=180;
    alt.addEventListener('input', () => setEdit(item, { alt:alt.value }));
    const position = document.createElement('select');
    [['center','وسط'],['top','أعلى'],['bottom','أسفل'],['right','يمين'],['left','يسار']].forEach(([value,label]) => { const option=document.createElement('option'); option.value=value; option.textContent=label; option.selected=value===effective.position; position.append(option); });
    position.addEventListener('change', () => { setEdit(item,{[device==='mobile'?'positionMobile':'position']:position.value}); const image=article.querySelector('img'); if(image){image.style.objectPosition=position.value;image.style.transformOrigin=position.value} });
    const zoomWrap = document.createElement('div'); zoomWrap.className = 'media-zoom';
    const zoom = document.createElement('input'); zoom.type='range'; zoom.min='100'; zoom.max='180'; zoom.step='5'; zoom.value=String(effective.zoom);
    const zoomOutput = document.createElement('output'); zoomOutput.textContent=`${effective.zoom}%`;
    zoom.addEventListener('input', () => { zoomOutput.textContent=`${zoom.value}%`; setEdit(item,{[device==='mobile'?'zoomMobile':'zoom']:Number(zoom.value)}); article.querySelector('.media-thumb img')?.style.setProperty('transform',`scale(${Number(zoom.value)/100})`); });
    zoomWrap.append(zoom,zoomOutput);
    const librarySelect = document.createElement('select'); librarySelect.className='media-library-use';
    const first = document.createElement('option'); first.value=''; first.textContent='استخدام صورة من مكتبة الوسائط'; librarySelect.append(first);
    library.forEach(asset => { const option=document.createElement('option'); option.value=asset.id; option.textContent=asset.label; librarySelect.append(option); });
    librarySelect.addEventListener('change', () => { const asset=library.find(x=>x.id===librarySelect.value); if(asset){setEdit(item,{src:asset.src,hidden:false});render();} });
    controls.append(inputField('النص البديل',alt,true),inputField('موضع الصورة',position),inputField('التكبير',zoomWrap),librarySelect);

    const actions = document.createElement('div'); actions.className='media-actions';
    const file = document.createElement('input'); file.type='file'; file.accept=ALLOWED_TYPES.join(','); file.className='media-file';
    file.addEventListener('change', async () => {
      if (!file.files?.[0]) return;
      try {
        const result = await prepareImage(file.files[0], `${item.kind}:${item.key}`);
        setEdit(item,{src:result.src,hidden:false,originalName:result.name,originalType:result.type});
        render();
      } catch (error) { alert(error.message || 'تعذر تجهيز الصورة'); }
    });
    const replace = document.createElement('button'); replace.type='button'; replace.className='btn gold'; replace.textContent=effective.src?'استبدال':'رفع صورة'; replace.addEventListener('click',()=>file.click());
    const hide = document.createElement('button'); hide.type='button'; hide.className='btn ghost'; hide.textContent=effective.hidden?'إظهار':'إخفاء'; hide.addEventListener('click',()=>{setEdit(item,{hidden:!effective.hidden});render();});
    hide.disabled=item.key==='logo_image'||!effective.src;
    const view=document.createElement('button');view.type='button';view.className='btn ghost';view.textContent='معاينة في الصفحة';view.onclick=()=>{selectedItem=item;previewDraft()};
    const reset = document.createElement('button'); reset.type='button'; reset.className='btn ghost'; reset.textContent='استعادة الحالية'; reset.addEventListener('click',()=>{const bucket=item.kind==='product'?draft.products:draft.settings;delete bucket[item.key];setDirty();render();});
    actions.append(file,replace,hide,view,reset);
    body.append(heading,meta,usage,controls,actions); article.append(body);
    return article;
  }
  function libraryCard(asset) {
    const article=document.createElement('article'); article.className='media-card media-library-card';
    const box=document.createElement('div'); box.className='media-thumb'; const image=document.createElement('img'); image.src=asset.src; image.alt=asset.label; box.append(image);
    const body=document.createElement('div'); body.className='media-card-body'; const title=document.createElement('b'); title.textContent=asset.label;
    const meta=document.createElement('div'); meta.className='media-meta'; dimensions(asset.src,meta);
    const uses=document.createElement('div'); uses.className='media-usage'; [...new Set(asset.uses)].forEach(use=>{const tag=document.createElement('span');tag.textContent=use;uses.append(tag)});
    body.append(title,meta,uses); article.append(box,body); return article;
  }
  function render() {
    const grid=$('mediaGrid'); if(!grid) return;
    buildLibrary();
    const normalized=query.trim().toLowerCase();
    let nodes=[];
    if(currentTab==='library') {
      const items=library.filter(asset=>!normalized||`${asset.label} ${asset.uses.join(' ')}`.toLowerCase().includes(normalized));
      nodes=items.map(libraryCard); $('mediaCount').textContent=`${items.length} صورة في المكتبة`;
    } else {
      const items=allItems().filter(item=>(item.tab===currentTab||currentTab==='products'&&item.kind==='product')&&(!normalized||`${item.label} ${item.usage}`.toLowerCase().includes(normalized)));
      nodes=items.map(mediaCard); $('mediaCount').textContent=`${items.length} عنصر`;
    }
    grid.replaceChildren(...nodes); $('mediaEmpty').classList.toggle('hidden',nodes.length>0);
    const time=draft.updatedAt?new Date(draft.updatedAt).toLocaleString('ar-OM'):'لم تُحفظ مسودة بعد'; $('mediaDraftTime').textContent=time;
    setDirty(dirty);
    configurePublishButton();
  }

  function openOriginalDb() {
    return new Promise((resolve,reject)=>{const request=indexedDB.open('damaRoseMediaOriginals',1);request.onupgradeneeded=()=>request.result.createObjectStore('files',{keyPath:'id'});request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)});
  }
  async function preserveOriginal(id,file) {
    try { const db=await openOriginalDb(); const tx=db.transaction('files','readwrite'); tx.objectStore('files').put({id,blob:file,name:file.name,type:file.type,size:file.size,updatedAt:Date.now()}); await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error)}); db.close(); } catch {}
  }
  async function prepareImage(file,id) {
    if(!ALLOWED_TYPES.includes(file.type)) throw new Error('الصيغ المدعومة: JPG وPNG وWebP');
    if(file.size>12*1024*1024) throw new Error('حجم الصورة يجب ألا يتجاوز 12 ميغابايت');
    const header=new Uint8Array(await file.slice(0,12).arrayBuffer());
    const matches={
      'image/jpeg':header[0]===255&&header[1]===216&&header[2]===255,
      'image/png':[137,80,78,71,13,10,26,10].every((byte,i)=>header[i]===byte),
      'image/webp':String.fromCharCode(...header.slice(0,4))==='RIFF'&&String.fromCharCode(...header.slice(8,12))==='WEBP'
    };
    if(!matches[file.type])throw new Error('الملف لا يطابق صيغة الصورة المختارة');
    const bitmap=await createImageBitmap(file);
    let src;
    try{
      if(bitmap.width*bitmap.height>40000000)throw new Error('أبعاد الصورة كبيرة. اختر نسخة أصغر.');
      const ratio=Math.min(1,1680/Math.max(bitmap.width,bitmap.height)),canvas=document.createElement('canvas');
      canvas.width=Math.max(1,Math.round(bitmap.width*ratio));canvas.height=Math.max(1,Math.round(bitmap.height*ratio));
      canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);
      src=canvas.toDataURL('image/webp',.81);
    }finally{bitmap.close()}
    if(src.length>1000000)throw new Error('الصورة كبيرة بعد التحسين. اختر صورة أصغر.');
    await preserveOriginal(id,file);
    return {src,name:file.name,type:file.type};
  }
  function saveDraft({silent=false}={}) {
    try {
      const current=localStorage.getItem(DRAFT_KEY);
      if(current) localStorage.setItem(PREVIOUS_KEY,current);
      draft.updatedAt=new Date().toISOString();
      localStorage.setItem(DRAFT_KEY,JSON.stringify(draft));
      setDirty(false); render();
      if(!silent) alert('تم حفظ مسودة الصور. لم يتم نشر أي تغيير على الموقع الفعلي.');
      return true;
    } catch { alert('تعذر حفظ المسودة في هذا المتصفح. جرّب صورًا أصغر.'); return false; }
  }
  function restorePrevious() {
    const previous=loadJson(PREVIOUS_KEY,null); if(!previous) return alert('لا توجد نسخة سابقة محفوظة.');
    const current=JSON.stringify(draft); draft=normalizeDraft(previous); try{localStorage.setItem(DRAFT_KEY,JSON.stringify(draft));localStorage.setItem(PREVIOUS_KEY,current);setDirty(false);render();alert('تمت استعادة النسخة السابقة من المسودة.')}catch{draft=normalizeDraft(JSON.parse(current));alert('تعذر استعادة المسودة في هذا المتصفح.')}
  }
  function previewDraft() {
    if(dirty&&!saveDraft({silent:true})) return;
    const panel=$('mediaPreviewPanel'),frame=$('mediaPreviewFrame');
    const item=selectedItem;
    const path=item?.kind==='product'?'product':item?.page||({
      offers:'offers',gifts:'gifts',pages:item?.key?.startsWith('about')?'about':'contact'
    })[item?.tab]||'index';
    const url=new URL(path==='index'?'/':'/'+path+'.html',location.origin);
    url.searchParams.set('mediaPreview','1');
    if(item?.kind==='product')url.searchParams.set('id',item.key);
    panel.classList.remove('hidden');frame.src=url.href;
    panel.scrollIntoView({behavior:'smooth',block:'start'});
  }
  function configurePublishButton() {
    const button=$('publishMediaDraft'); if(!button) return;
    // The active store API only accepts the legacy image fields.
    button.disabled=true;
    button.title='نشر المسودات يحتاج ربط تخزين الوسائط وصلاحيات النشر في الخادم';
  }

  function bind() {
    $('mediaTabs')?.addEventListener('click',event=>{const button=event.target.closest('[data-media-tab]');if(!button)return;currentTab=button.dataset.mediaTab;document.querySelectorAll('[data-media-tab]').forEach(node=>node.classList.toggle('active',node===button));render()});
    $('mediaSearch')?.addEventListener('input',event=>{query=event.target.value;render()});
    $('saveMediaDraft')?.addEventListener('click',()=>saveDraft());
    $('restoreMediaDraft')?.addEventListener('click',restorePrevious);
    $('previewMediaDraft')?.addEventListener('click',()=>{selectedItem=null;previewDraft()});
    $('mediaEditDevice')?.addEventListener('change',event=>{device=event.target.value;render()});
    $('closeMediaPreview')?.addEventListener('click',()=>{$('mediaPreviewPanel').classList.add('hidden');$('mediaPreviewFrame').src='about:blank'});
    document.querySelectorAll('[data-preview-device]').forEach(button=>button.addEventListener('click',()=>{document.querySelectorAll('[data-preview-device]').forEach(node=>node.classList.toggle('active',node===button));$('mediaPreviewFrame').className=`media-preview-frame ${button.dataset.previewDevice}`}));
    addEventListener('dama-admin-data',event=>refresh(event.detail?.products,event.detail?.settings));
  }
  function refresh(nextProducts=admin.getProducts(),nextSettings=admin.getSettings()) {
    products=Array.isArray(nextProducts)?nextProducts:[];settings=nextSettings&&typeof nextSettings==='object'?nextSettings:{};render();
  }
  window.DamaMedia={refresh};
  bind();refresh();
})();
