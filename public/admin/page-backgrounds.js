(()=>{
  const $=id=>document.getElementById(id);
  const page=$('bgPage'),file=$('bgFile'),range=$('bgOpacity'),value=$('bgValue'),frame=$('bgFrame'),status=$('bgStatus'),save=$('bgSave'),discard=$('bgDiscard'),remove=$('bgRemove'),wrap=$('bgFrameWrap');
  if(!page||!window.DamaAdmin) return;
  let saved={image:'',opacity:35},draft={...saved},change=null,dirty=false,loaded=false,backend=false,busy=false,sequence=0,frameReady=false;
  const allowed=()=>DamaAdmin.can('settings_manage')&&!DamaAdmin.isMediaPreview();
  const note=text=>{status.textContent=text};
  function send(){if(frameReady&&frame.contentWindow) frame.contentWindow.postMessage({type:'dr-background-preview',page:page.value,image:draft.image,opacity:draft.opacity},location.origin)}
  function update(){
    range.value=draft.opacity;value.textContent=draft.opacity+'%';
    save.disabled=busy||!dirty||!backend||!frameReady||!allowed();
    [file,range,remove,discard,page].forEach(node=>{node.disabled=busy});
    send();
  }
  function preview(){
    frameReady=false;
    const selected=page.value,url=new URL('/'+selected+'.html',location.origin);
    url.searchParams.set('background-preview','1');
    if(selected==='product'){
      const product=DamaAdmin.getProducts().find(item=>item.is_visible!==false);
      if(product?.id) url.searchParams.set('id',product.id);
    }
    frame.src=url.href;update();
  }
  async function openPage(){
    const token=++sequence;loaded=true;backend=false;busy=true;dirty=false;change=null;file.value='';saved={image:'',opacity:35};draft={...saved};preview();
    note('جاري قراءة إعدادات الخلفية…');
    try{
      const result=await DamaAdmin.api('/api/page-background/'+page.value);
      if(token!==sequence) return;
      if(typeof result.image!=='string'||!Number.isInteger(result.opacity)) throw Error('invalid_response');
      saved={image:result.image,opacity:result.opacity};draft={...saved};backend=!DamaAdmin.isMediaPreview();
      note(DamaAdmin.isMediaPreview()?'المعاينة جاهزة. الحفظ والنشر معطلان في رابط المعاينة.':'الخلفية الحالية جاهزة للمعاينة والتعديل.');
    }catch{
      if(token!==sequence) return;
      note('المعاينة متاحة، لكن خدمة حفظ الخلفيات غير متاحة حالياً. لن تُنشر أي تغييرات.');
    }finally{if(token===sequence){busy=false;update()}}
  }
  function edit(){dirty=true;update();note(allowed()&&backend?'تغييرات غير محفوظة — راجع المعاينة ثم اضغط الموافقة والحفظ.':'معاينة فقط — لن تُنشر أي تغييرات من هذا الرابط.')}
  document.querySelector('[data-page="pageBackgrounds"]')?.addEventListener('click',()=>{if(DamaAdmin.can('settings_manage')&&!loaded) openPage()});
  page.addEventListener('change',()=>{if(dirty&&!confirm('هل تريد ترك التغييرات غير المحفوظة؟')){page.value=frame.dataset.page||new URL(frame.src).pathname.split('/').pop().replace('.html','');return}frame.dataset.page=page.value;openPage()});
  range.oninput=()=>{draft.opacity=Number(range.value);edit()};
  file.onchange=async()=>{
    const selected=file.files[0];if(!selected)return;
    if(!['image/jpeg','image/png','image/webp'].includes(selected.type)||selected.size>10*1024*1024){note('اختر صورة JPEG أو PNG أو WebP بحجم لا يتجاوز 10 ميغابايت.');file.value='';return}
    busy=true;update();
    try{const data=await DamaAdmin.fileData(selected,1600,.82);if(data.length>2500000)throw Error('الصورة كبيرة بعد الضغط');draft.image=data;change=data;edit()}catch(error){note('تعذر تجهيز الصورة: '+error.message)}finally{busy=false;update()}
  };
  remove.onclick=()=>{file.value='';draft.image='';change='';edit()};
  discard.onclick=()=>{file.value='';draft={...saved};change=null;dirty=false;note('أُلغيت التغييرات غير المحفوظة.');update()};
  save.onclick=async()=>{
    if(!allowed()||!backend||!dirty||!frameReady||busy)return;
    if(!confirm('الموافقة على الخلفية ونشرها لهذه الصفحة؟'))return;
    busy=true;update();
    try{
      const result=await DamaAdmin.api('/api/admin/page-background/'+page.value,{method:'PUT',body:JSON.stringify({image:change,opacity:draft.opacity})});
      if(!result.ok)throw Error('save_failed');
      const check=await DamaAdmin.api('/api/page-background/'+page.value);
      if(check.opacity!==draft.opacity||Boolean(check.image)!==Boolean(draft.image))throw Error('لم يتم تأكيد الحفظ');
      saved={image:check.image,opacity:check.opacity};draft={...saved};change=null;dirty=false;file.value='';note('تم حفظ ونشر خلفية هذه الصفحة.');
    }catch(error){note('تعذر تأكيد الحفظ: '+error.message)}finally{busy=false;update()}
  };
  addEventListener('message',event=>{if(event.origin!==location.origin||event.source!==frame.contentWindow||event.data?.type!=='dr-background-ready'||event.data.page!==page.value)return;frameReady=true;update()});
  $('bgDesktop').onclick=()=>wrap.classList.remove('mobile-view');
  $('bgMobile').onclick=()=>wrap.classList.add('mobile-view');
})();
