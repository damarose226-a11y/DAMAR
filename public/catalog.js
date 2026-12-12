(() => {
  'use strict';
  const visual = window.DamaVisual;
  const en = localStorage.getItem('dr_lang') === 'en';
  const t = (ar, english) => en ? english : ar;
  const lookup = id => document.getElementById(id);
  const cartKey = 'damaRoseCart';
  const text = value => String(value ?? '').trim();
  const name = product => (en && text(product.en) !== '*' && text(product.en)) || text(product.ar);
  const variants = product => (Array.isArray(product?.variants) ? product.variants : []).filter(item =>
    text(item?.size) && item?.price != null && text(item.price) !== '' && Number.isFinite(Number(item.price)) && Number(item.price) >= 0);
  const money = value => Number(value).toFixed(3) + ' ' + t('ر.ع','OMR');
  const href = product => '/product.html?id=' + encodeURIComponent(product.id);

  function element(tag, className, value) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (value !== undefined) node.textContent = value;
    return node;
  }
  function readCart() {
    const items = visual.read(cartKey, []);
    return Array.isArray(items) ? items : [];
  }
  function updateBadge() {
    const badge = lookup('cartBadge');
    if (badge) badge.textContent = readCart().reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);
  }
  function toast(message) {
    let status = lookup('drToast');
    if (!status) {
      status = element('div','dr-toast');
      status.id = 'drToast'; status.setAttribute('role','status');
      document.body.append(status);
    }
    status.textContent = message;
    status.classList.add('show');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => status.classList.remove('show'),2400);
  }
  function add(product, option, quantity=1) {
    if (!option || !product?.id) return;
    const items = readCart();
    const productId = String(product.id), size = String(option.size);
    const existing = items.find(item => String(item.productId) === productId && String(item.option) === size);
    const current = { key: productId + '|' + size, productId, name:product.ar, nameEn: product.en === '*' ? '' : product.en || '',
      option:size, price:Number(option.price), image:'' };
    if (existing) {
      // Keep the price currently shown for this variant after new items are added.
      Object.assign(existing, current, {quantity:(Number(existing.quantity) || 0) + quantity});
    } else items.push({...current,quantity});
    try {
      localStorage.setItem(cartKey, JSON.stringify(items));
      updateBadge();
      toast(t('تمت إضافة المنتج إلى السلة','Added to your cart'));
    } catch { toast(t('تعذر حفظ السلة على الجهاز','Could not save the cart on this device')); }
  }
  function sizeSelect(options) {
    const select = element('select','dr-size-select');
    options.forEach((item,index)=>{
      const option = element('option','',String(item.size));
      option.value = String(index);
      select.append(option);
    });
    select.setAttribute('aria-label',t('اختر الحجم','Choose a size'));
    return select;
  }
  function photo(product, useLazy=true) {
    const wrap = element('div','dr-catalog-photo');
    const img = element('img');
    img.decoding = 'async';
    if (useLazy) img.loading = 'lazy';
    const entry = visual.productImage(product,name(product));
    visual.setImage(img,entry);
    const empty = element('span','dr-photo-empty',t('لا تتوفر صورة','Image unavailable'));
    empty.hidden = Boolean(entry.src);
    img.addEventListener('error', () => { img.hidden = true; empty.hidden = false; });
    wrap.append(img,empty);
    return wrap;
  }
  function card(product, {quick=false}={}) {
    const item = element('article','dr-catalog-card');
    const imageLink = element('a','dr-catalog-link');
    imageLink.href = href(product);
    imageLink.setAttribute('aria-label',name(product));
    imageLink.append(photo(product));
    const body = element('div','dr-catalog-body');
    const title = element('a','dr-catalog-title',name(product));
    title.href = href(product);
    const options = variants(product);
    const price = element('div','dr-catalog-price');
    const action = element('div','dr-catalog-action');
    if (options.length) {
      if (quick) {
        const select = sizeSelect(options);
        const button = element('button','dr-button dr-button-gold',t('أضف للسلة','Add to cart'));
        button.type = 'button';
        const update = () => { price.textContent = money(options[Number(select.value)].price); };
        price.setAttribute('aria-live','polite');
        select.addEventListener('change',update);
        button.addEventListener('click',() => add(product,options[Number(select.value)]));
        action.append(select,button);
        update();
      } else {
        price.textContent = t('ابتداءً من ','From ') + money(Math.min(...options.map(item=>Number(item.price))));
      }
    }
    if (!quick || !options.length) {
      const open = element('a','dr-button dr-button-quiet',t('عرض المنتج','View product')); open.href = href(product);
      action.append(open);
    }
    body.append(title,price,action);
    item.append(imageLink,body);
    return item;
  }
  function render(host, products, options) {
    if (products.length) host.replaceChildren(...products.map(product => card(product,options)));
    else host.replaceChildren(element('p','dr-catalog-empty',options.empty));
  }
  const cachedProducts = () => {
    const value = visual.read('damaRoseProducts',[]);
    return Array.isArray(value) ? value : [];
  };
  async function snapshot() {
    try {
      const response = await fetch('/api/snapshot',{cache:'no-store'});
      if (!response.ok) throw Error();
      const result = await response.json();
      if (!Array.isArray(result.products)) throw Error();
      try {
        localStorage.setItem('damaRoseProducts',JSON.stringify(result.products));
        localStorage.setItem('damaRoseSettings',JSON.stringify(result.settings || {}));
      } catch {}
      visual.apply(result.settings || {});
      return result.products;
    } catch {
      const response = await fetch('/api/products',{cache:'no-store'});
      if (!response.ok) throw new Error('catalog_unavailable');
      const products = await response.json();
      if (!Array.isArray(products)) throw new Error('catalog_unavailable');
      await visual.freshSettings();
      return products;
    }
  }
  window.DamaCatalog = {name,variants,href,money,add,toast,t,sizeSelect,element,photo,render,cachedProducts,snapshot,updateBadge};
  updateBadge();
})();
