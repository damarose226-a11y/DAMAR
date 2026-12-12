(() => {
  'use strict';
  const {render,cachedProducts,snapshot,t} = DamaCatalog;
  const by = id => document.getElementById(id);
  const names = {'بقلاوات':'Baklava','قشاطي':'Cream sweets','كنافة':'Kunafa','نواشف':'Dry sweets','بوظة':'Ice cream','هدايا داما روز':'Dama Rose gifts'};
  const requested = new URLSearchParams(location.search).get('category');
  let selected = Object.hasOwn(names,requested) ? requested : 'بقلاوات';
  let products = cachedProducts();
  let ready = products.length > 0;
  const search = by('drSearch');
  const normalized = value => String(value || '').normalize('NFKC').toLowerCase().replace(/[\u064b-\u065f\u0640]/g,'').replace(/[أإآ]/g,'ا').trim();
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  function renderGrid() {
    const query = normalized(search.value);
    by('productFilterLabel').textContent = query ? t('نتائج البحث','Search results') : t(selected,names[selected]);
    document.querySelectorAll('[data-category]').forEach(button => button.setAttribute('aria-pressed',String(button.dataset.category === selected)));
    if (!ready) return;
    const items = products.filter(product => query ? normalized([product.ar,product.en,product.category].join(' ')).includes(query) : product.category === selected);
    render(by('productsGrid'),items,{quick:true,empty:query ? t('ما لقينا منتجات تطابق بحثك.','No products match your search.') : t('لا توجد منتجات في هذا القسم حاليًا.','This category is currently empty.')});
  }
  function renderBest() {
    render(by('dailyGrid'),products.filter(product=>product.pick),{quick:true,empty:t('لا توجد منتجات في الأكثر مبيعًا حاليًا.','There are no best sellers right now.')});
  }
  function showVideo() {
    const url = DamaVisual.getSettings()?.home_video_url;
    const video = by('homeVideo');
    if (typeof url === 'string' && /^https:\/\//i.test(url)) {
      video.src = url;
      by('homeVideoSection').hidden = false;
    }
  }
  search.placeholder = t('ابحث عن حلوياتك المفضلة...','Search your favorite sweets...');
  search.setAttribute('aria-label',t('بحث المنتجات','Search products'));
  search.addEventListener('input',renderGrid);
  by('drClearSearch').addEventListener('click',() => { search.value = ''; renderGrid(); search.focus(); });
  document.querySelectorAll('[data-category]').forEach(button=>button.addEventListener('click',()=>{
    selected = button.dataset.category;
    search.value = '';
    const url = new URL(location.href);
    url.searchParams.set('category',selected);
    url.hash = 'product-list';
    history.replaceState(null,'',url);
    renderGrid();
    by('product-list').scrollIntoView({behavior:reduced?'instant':'smooth',block:'start'});
  }));
  renderGrid(); if (ready) renderBest();
  snapshot().then(items => {
    const seen = new Set();
    products = items.filter(product => {
      if (!product.id || seen.has(product.id)) return false;
      seen.add(product.id); return true;
    });
    ready = true;
    renderGrid(); renderBest(); showVideo();
  }).catch(() => {
    if (ready) return;
    for (const id of ['dailyGrid','productsGrid']) by(id).firstElementChild.textContent = t('تعذر تحميل المنتجات. حدّث الصفحة للمحاولة مجدداً.','Could not load products. Refresh to try again.');
  });
  fetch('/api/offers').then(r=>r.ok?r.json():[]).then(items=>{
    const first = Array.isArray(items) && items.find(item => item?.ar || item?.en);
    if (!first) return;
    by('drOfferTitle').textContent = (t(first.ar,first.en) || first.ar || first.en).trim();
    // The banner reflects the actual current offer without inventing a discount.
    if (first.value) { by('drOfferDetails').textContent = first.value; by('drOfferDetails').hidden = false; }
    by('offers').hidden = false;
  }).catch(()=>{});
})();
