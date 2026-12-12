(() => {
  const {t,name,variants,money,element,photo,sizeSelect,add} = DamaCatalog;
  const by = id => document.getElementById(id);
  const id = new URLSearchParams(location.search).get('id');
  const title = by('productTitle'), dialog = by('drPhotoDialog');

  async function load() {
    if (!id) { title.textContent = t('المنتج غير موجود','Product not found'); return; }
    const [response] = await Promise.all([fetch('/api/products/' + encodeURIComponent(id),{cache:'no-store'}), DamaVisual.freshSettings()]);
    if (response.status === 404) { title.textContent = t('المنتج غير موجود','Product not found'); return; }
    if (!response.ok) throw new Error('product_unavailable');
    const product = await response.json();
    title.textContent = name(product);
    by('drShare').hidden = false;
    const description = t(product.description_ar || product.description,product.description_en || product.description_ar || product.description);
    if (typeof description === 'string' && description.trim()) {
      by('productDescription').textContent = description;
      by('productDescription').hidden = false;
    }
    const pic = photo(product,false);
    const picture = pic.querySelector('img');
    const zoom = element('button','dr-product-zoom');
    const zoomLabel = element('span','dr-zoom-label',t('تكبير الصورة','Enlarge photo'));
    zoom.type = 'button';
    zoom.setAttribute('aria-label',zoomLabel.textContent);
    zoom.disabled = picture.hidden;
    zoomLabel.hidden = zoom.disabled;
    picture.addEventListener('error',() => { zoom.disabled = true; zoomLabel.hidden = true; });
    zoom.append(pic,zoomLabel);
    by('productVisual').append(zoom);
    zoom.onclick = () => {
      const enlarged = dialog.querySelector('img');
      enlarged.src = picture.src; enlarged.alt = picture.alt;
      dialog.showModal();
    };
    dialog.addEventListener('click',event=>{ if (event.target === dialog) dialog.close(); });
    const options = variants(product);
    if (!options.length) return;
    const form = by('productChoices'),quantity = by('drQuantity');
    const size = sizeSelect(options);
    by('sizes').append(size);
    function update() {
      const count = Math.max(1,Math.min(99,Number(quantity.value)||1));
      by('drVariantPrice').textContent = money(Number(options[Number(size.value)].price) * count);
    }
    size.addEventListener('change',update);
    quantity.addEventListener('input',update);
    form.addEventListener('submit',event => {
      event.preventDefault();
      if (!form.reportValidity()) return;
      add(product,options[Number(size.value)],Number(quantity.value));
    });
    form.hidden = false; update();
  }
  load().catch(() => { title.textContent = t('تعذر تحميل المنتج. حدّث الصفحة للمحاولة مجدداً.','Could not load this product. Refresh to try again.'); });
})();
