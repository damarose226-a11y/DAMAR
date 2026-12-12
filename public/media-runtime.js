(() => {
  'use strict';
  const preview = new URLSearchParams(location.search).get('mediaPreview') === '1';
  const read = (key, fallback) => {
    try { return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback; }
    catch { return fallback; }
  };
  const custom = preview ? read('damaRoseMediaDraft', {}) : {};
  const paths = {baklava:'category_image_baklava',qashtah:'category_image_qashtah',kunafa:'category_image_kunafa',
    dry:'category_image_dry',icecream:'category_image_icecream',gifts:'gifts_cover_image',
    about:'about_cover_image',contact:'contact_cover_image',offers:'offers_cover_image'};
  let settings = read('damaRoseSettings', {});
  let pendingSettings;
  const section = (location.pathname.split('/').pop() || 'index').replace(/\.html$/, '');
  const usesSnapshot = ['index','baklava','qashtah','kunafa','dry','icecream','gifts','bestsellers'].includes(section);

  function source(value) {
    if (typeof value !== 'string' || !value.trim()) return '';
    if (/^data:image\/(?:png|jpe?g|webp|avif|gif);base64,[a-zA-Z0-9+/=]+$/i.test(value)) return value;
    try {
      const url = new URL(value, location.origin);
      return url.protocol === 'https:' || url.origin === location.origin ? url.href : '';
    } catch { return ''; }
  }

  function asset(kind, key, fallback = '', label = '') {
    const isProduct = kind === 'product';
    const edit = (isProduct ? custom.products : custom.settings)?.[key] || {};
    const meta = isProduct ? 'product_image_' + key : key;
    const lookup = (prop, old = prop) => edit[prop] ?? settings?.[meta + '_' + old];
    const placement = lookup('position') || 'center';
    const zoom = Number(lookup('zoom'));
    const positionMobile = lookup('positionMobile', 'position_mobile') || placement;
    const zoomMobile = Number(lookup('zoomMobile', 'zoom_mobile') ?? zoom);
    const bound = value => Math.max(100, Math.min(180, value || 100));
    return {
      src: edit.hidden ? '' : source(edit.src ?? (isProduct ? fallback : settings?.[key] || fallback)),
      alt: String(lookup('alt') ?? label),
      position: /^[\w% .-]+$/.test(placement) ? placement : 'center',
      positionMobile: /^[\w% .-]+$/.test(positionMobile) ? positionMobile : 'center',
      zoom: bound(zoom),
      zoomMobile: bound(zoomMobile)
    };
  }

  function transformImage(image, item) {
    image.style.setProperty('--dr-position', item.position);
    image.style.setProperty('--dr-position-mobile', item.positionMobile);
    image.style.setProperty('--dr-scale', String(item.zoom / 100));
    image.style.setProperty('--dr-scale-mobile', String(item.zoomMobile / 100));
  }
  function setImage(image, item) {
    if (!image) return;
    if (item.src && image.getAttribute('src') !== item.src) image.src = item.src;
    if (!item.src) image.removeAttribute('src');
    image.hidden = !item.src;
    image.alt = item.alt || '';
    transformImage(image, item);
  }
  function setBackdrop(node, item) {
    if (!node) return;
    if (item.src) node.style.setProperty('--dr-managed-image', 'url(' + JSON.stringify(item.src) + ')');
    else node.style.removeProperty('--dr-managed-image');
    node.toggleAttribute('data-dr-backdrop', !!item.src);
    transformImage(node, item);
  }
  function productImage(product, label = '') {
    return asset('product', String(product?.id ?? ''), product?.image, label);
  }
  function addPreviewLinks() {
    if (!preview) return;
    document.addEventListener('click', event => {
      const anchor = event.target.closest('a[href]');
      if (!anchor) return;
      const url = new URL(anchor.href);
      if (url.origin !== location.origin || (url.pathname !== '/' && !url.pathname.endsWith('.html')) ||
          anchor.getAttribute('href')?.startsWith('#')) return;
      // Keep the draft visible when moving between pages inside the preview.
      url.searchParams.set('mediaPreview', '1');
      anchor.href = url.href;
    });
  }

  function apply(next) {
    if (next && typeof next === 'object' && !Array.isArray(next)) settings = next;
    for (const node of document.querySelectorAll('[data-dr-logo]')) setImage(node, asset('setting','logo_image','/logo.png','Dama Rose'));
    setBackdrop(document.querySelector('.topbar'), asset('setting','header_background_image'));
    setBackdrop(document.querySelector('body > footer'), asset('setting','footer_background_image'));
    const coverKey = paths[section];
    if (coverKey) {
      const fallback = section === 'gifts' ? asset('setting','category_image_gifts').src : '';
      setBackdrop(document.querySelector('.hero, .heading'), asset('setting',coverKey,fallback));
    }
    setImage(document.querySelector('#drHeroPhoto'),asset('setting','home_hero_image','','حلويات داما روز'));
    setImage(document.querySelector('#drGiftPhoto'),asset('setting','home_gifts_banner',asset('setting','category_image_gifts').src,'هدايا داما روز'));
    setImage(document.querySelector('#drOfferPhoto'),asset('setting','home_offer_banner',asset('setting','offers_cover_image').src,''));
    document.querySelectorAll('[data-cat-image]').forEach(node => setImage(node,asset('setting',node.dataset.catImage,'','')));
    for (const [id,key] of [['homeVideo','home_video_poster'],['aboutVideo','about_video_poster']]) {
      const video = document.getElementById(id);
      if (video) {
        const poster = asset('setting',key).src;
        if (poster) video.poster = poster; else video.removeAttribute('poster');
      }
    }
    if (settings?.address) document.querySelectorAll('[data-dr-address]').forEach(node => { node.textContent = settings.address; });
    let phone = String(settings?.whatsapp || '').replace(/\D/g,'');
    if (phone.length === 8) phone = '968' + phone;
    if (/^\d{8,15}$/.test(phone)) {
      document.querySelectorAll('[data-dr-whatsapp]').forEach(node => { node.href = 'https://wa.me/' + phone; });
      document.querySelectorAll('[data-dr-contact-number]').forEach(node => { node.textContent = phone.startsWith('968') && phone.length === 11 ? phone.slice(3) : '+' + phone; });
    }
  }
  async function freshSettings() {
    if (!pendingSettings) pendingSettings = fetch('/api/settings',{cache:'no-store'}).then(r => {
      if (!r.ok) throw new Error('settings_unavailable');
      return r.json();
    }).then(value => {
      try { localStorage.setItem('damaRoseSettings',JSON.stringify(value)); } catch {}
      apply(value);
      return value;
    }).catch(() => settings);
    return pendingSettings;
  }

  window.DamaVisual = {source,asset,apply,setImage,productImage,read,freshSettings,getSettings:() => settings};
  document.addEventListener('DOMContentLoaded', () => { apply(); addPreviewLinks(); if (!usesSnapshot) freshSettings(); }, {once:true});
})();
