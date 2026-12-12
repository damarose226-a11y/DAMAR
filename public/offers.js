(() => {
  const {t,element} = DamaCatalog;
  const host = document.getElementById('offersArea');
  const counter = document.getElementById('offerCount');
  async function load() {
    const [response] = await Promise.all([fetch('/api/offers'),DamaVisual.freshSettings()]);
    if (!response.ok) throw new Error('offers_unavailable');
    const offers = await response.json();
    if (!Array.isArray(offers)) throw new Error('offers_unavailable');
    counter.textContent = offers.length + ' ' + t('عرض',offers.length === 1 ? 'offer' : 'offers');
    if (!offers.length) { host.replaceChildren(element('div','dr-catalog-empty',t('لا توجد عروض متاحة حاليًا.','No offers are currently available.'))); return; }
    const grid = element('div','grid');
    for (const offer of offers) {
      const card = element('article','offer-card'),body = element('div','offer-body'),actions = element('div','offer-foot');
      const image = DamaVisual.asset('setting','offer_image_'+offer.id,offer.image || '');
      if (image.src) {
        const frame = element('div','dr-catalog-photo'),photo = element('img');
        photo.loading = 'lazy'; photo.decoding = 'async';
        DamaVisual.setImage(photo,image); frame.append(photo); card.append(frame);
      }
      body.append(element('span','tag',t('عرض','Offer')),element('h3','',t(offer.ar,offer.en) || offer.ar || offer.en || ''));
      if (offer.text) body.append(element('p','',offer.text));
      if (offer.value) actions.append(element('span','price',offer.value));
      const link = element('a','dr-button dr-button-gold',t('تصفح المنتجات','Browse products'));
      link.href = '/index.html#products'; actions.append(link);
      body.append(actions); card.append(body); grid.append(card);
    }
    host.replaceChildren(grid);
  }
  load().catch(() => { host.firstElementChild.textContent = t('تعذر تحميل العروض. حدّث الصفحة للمحاولة مجدداً.','Could not load offers. Refresh to try again.'); });
})();
