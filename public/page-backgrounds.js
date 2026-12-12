(()=>{
  const pages=['index','about','baklava','bestsellers','cart','contact','custom-order','dry','gifts','icecream','kunafa','menu','offers','product','qashtah','privacy','terms'];
  const page=(location.pathname.split('/').pop()||'index').replace(/\.html$/,'');
  if(!pages.includes(page)) return;
  const preview=new URLSearchParams(location.search).get('background-preview')==='1'&&window.parent!==window;
  function apply(data={}){
    const image=typeof data.image==='string'?data.image:'';
    const allowed=/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(image)||image.startsWith('/api/page-background/'+page+'/image?');
    const root=document.documentElement;
    if(!allowed){
      root.classList.remove('dr-custom-background');
      root.style.removeProperty('--dr-page-image');
      root.style.removeProperty('--dr-page-opacity');
      return;
    }
    root.style.setProperty('--dr-page-image','url('+JSON.stringify(image)+')');
    root.style.setProperty('--dr-page-opacity',String(Math.min(100,Math.max(0,Number(data.opacity)||0))/100));
    root.classList.add('dr-custom-background');
  }
  if(preview){
    addEventListener('message',event=>{
      if(event.origin===location.origin&&event.source===window.parent&&event.data?.type==='dr-background-preview'&&event.data.page===page) apply(event.data);
    });
    window.parent.postMessage({type:'dr-background-ready',page},location.origin);
    return;
  }
  fetch('/api/page-background/'+page,{cache:'no-store'}).then(response=>response.ok?response.json():null).then(data=>{if(data) apply(data)}).catch(()=>{});
})();
