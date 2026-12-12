(() => {
  const host = document.querySelector('[data-catalog-category]');
  if (!host) return;
  const {render,snapshot,cachedProducts,t} = DamaCatalog;
  const group = host.dataset.catalogCategory;
  const isPicks = group === 'picks';
  function show(items) {
    const products = items.filter(item => isPicks ? item.pick : item.category === group);
    render(host,products,{quick:true,empty:isPicks ? t('لا توجد منتجات في الأكثر مبيعًا حاليًا.','There are no best sellers right now.') : t('لا توجد منتجات في هذا القسم حاليًا.','This category is currently empty.')});
  }
  const cached = cachedProducts();
  if (cached.length) show(cached);
  snapshot().then(show).catch(() => {
    if (!cached.length) host.firstElementChild.textContent = t('تعذر تحميل المنتجات. حدّث الصفحة للمحاولة مجدداً.','Could not load products. Refresh to try again.');
  });
})();
