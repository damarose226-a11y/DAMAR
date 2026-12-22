(() => {
  const el = id => document.getElementById(id);
  const page = el('bgPage'), file = el('bgFile'), range = el('bgOpacity'), value = el('bgValue');
  const frame = el('bgFrame'), wrap = el('bgFrameWrap'), status = el('bgStatus'), published = el('bgPublished');
  const save = el('bgSave'), discard = el('bgDiscard'), remove = el('bgRemove'), retry = el('bgRetry'), view = el('bgView');
  const desktop = el('bgDesktop'), mobile = el('bgMobile');
  const admin = window.DamaAdmin;
  if (!page || !admin) return;

  const empty = { image: '', opacity: 35, revision: null };
  let saved = empty, draft = { ...empty };
  let activePage = '', busy = false, backendReady = false, frameReady = false, lastPreviewImage;
  let mobileView = matchMedia('(max-width: 760px)').matches;
  const dirty = () => draft.image !== saved.image || draft.opacity !== saved.opacity;
  const maySave = () => admin.can('settings_manage') && !admin.isMediaPreview();
  const note = (text, error = false) => {
    status.textContent = text;
    status.toggleAttribute('data-error', error);
  };
  const endpoint = () => '/api/page-background/' + activePage;

  function sendPreview() {
    if (!frameReady || !frame.contentWindow) return;
    const message = { type: 'dr-background-preview', page: activePage, opacity: draft.opacity };
    if (draft.image !== lastPreviewImage) message.image = draft.image;
    frame.contentWindow.postMessage(message, location.origin);
    lastPreviewImage = draft.image;
  }

  function update() {
    range.value = draft.opacity;
    value.textContent = draft.opacity + '%';
    save.disabled = busy || !dirty() || !backendReady || !maySave();
    discard.disabled = busy || !dirty();
    remove.disabled = busy || !draft.image;
    range.disabled = busy || !draft.image;
    file.disabled = page.disabled = retry.disabled = busy;
    sendPreview();
  }

  function resizePreview() {
    const width = wrap.clientWidth;
    if (!width) return;
    const viewport = mobileView ? 390 : 1120;
    const scale = Math.min(1, width / viewport);
    frame.style.width = viewport + 'px';
    frame.style.height = wrap.clientHeight / scale + 'px';
    frame.style.transform = 'scale(' + scale + ')';
  }

  function setPreviewMode(isMobile) {
    mobileView = isMobile;
    wrap.classList.toggle('mobile-view', isMobile);
    desktop.setAttribute('aria-pressed', String(!isMobile));
    mobile.setAttribute('aria-pressed', String(isMobile));
    resizePreview();
  }

  function startPreview() {
    frameReady = false;
    lastPreviewImage = undefined;
    const url = new URL('/' + activePage + '.html', location.origin);
    if (activePage === 'product') {
      const product = admin.getProducts().find(item => item.visible !== false && item.is_visible !== false && item.id);
      if (product) url.searchParams.set('id', product.id);
    }
    view.href = url.href;
    url.searchParams.set('background-preview', '1');
    frame.src = url.href;
    setPreviewMode(mobileView);
  }

  function background(data) {
    if (typeof data?.image !== 'string' || !Number.isInteger(data.opacity) ||
        data.opacity < 0 || data.opacity > 100 ||
        (data.revision !== null && typeof data.revision !== 'string')) throw new Error('invalid_response');
    return { image: data.image, opacity: data.opacity, revision: data.revision };
  }

  function showPublished() {
    published.textContent = !saved.image
      ? 'الخلفية الافتراضية لداما روز'
      : 'خلفية مخصصة محفوظة · الظهور ' + saved.opacity + '%';
  }

  async function openPage() {
    activePage = page.value;
    backendReady = false;
    busy = true;
    saved = empty;
    draft = { ...empty };
    file.value = '';
    retry.hidden = true;
    published.textContent = '';
    startPreview();
    update();
    note('جاري تحميل الخلفية الحالية…');
    try {
      saved = background(await admin.api(endpoint()));
      draft = { ...saved };
      backendReady = true;
      showPublished();
      note(admin.isMediaPreview() ? 'يمكنك تجربة الصور والشفافية في المعاينة.' : '');
    } catch {
      note('تعذر تحميل إعدادات الخلفية. حاول إعادة التحميل.', true);
      retry.hidden = false;
    } finally {
      busy = false;
      update();
    }
  }

  function edit() {
    update();
    note(dirty() ? (maySave() ? 'لديك تغييرات غير محفوظة.' : 'مسودة في المعاينة.') : '');
  }

  document.querySelector('[data-page="pageBackgrounds"]')?.addEventListener('click', () => {
    if (!activePage && admin.can('settings_manage')) openPage();
  });
  page.addEventListener('change', () => {
    if (dirty() && !confirm('هل تريد ترك التغييرات غير المحفوظة؟')) {
      page.value = activePage;
      return;
    }
    openPage();
  });
  retry.addEventListener('click', () => {
    if (!dirty() || confirm('هل تريد إعادة تحميل الخلفية وترك المسودة؟')) openPage();
  });
  range.addEventListener('input', () => { draft.opacity = Number(range.value); edit(); });
  file.addEventListener('change', async () => {
    const image = file.files[0];
    if (!image) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(image.type) || image.size > 10 * 1024 * 1024) {
      note('اختر صورة JPEG أو PNG أو WebP بحجم يصل إلى 10 ميغابايت.', true);
      file.value = '';
      return;
    }
    busy = true;
    update();
    note('جاري تجهيز الصورة…');
    try {
      const data = await admin.fileData(image, 1600, .82);
      if (data.length > 2_500_000) throw new Error('large_image');
      draft.image = data;
      if (!saved.image && draft.opacity === 0) draft.opacity = empty.opacity;
      edit();
    } catch {
      file.value = '';
      note('تعذر تجهيز الصورة. جرّب صورة أخرى أو حجمًا أصغر.', true);
    } finally {
      busy = false;
      update();
    }
  });

  remove.addEventListener('click', () => { file.value = ''; draft.image = ''; edit(); });
  discard.addEventListener('click', () => {
    file.value = '';
    draft = { ...saved };
    update();
    note('أُعيدت الخلفية إلى آخر إعداد محفوظ.');
  });

  save.addEventListener('click', async () => {
    if (save.disabled) return;
    busy = true;
    update();
    note('جاري حفظ الخلفية ونشرها…');
    try {
      const result = await admin.api('/api/admin/page-background/' + activePage, {
        method: 'PUT',
        body: JSON.stringify({
          image: draft.image === saved.image ? null : draft.image,
          opacity: draft.opacity,
          revision: saved.revision,
        }),
      });
      if (!result.ok) throw new Error('save_failed');
      saved = background(result);
      draft = { ...saved };
      file.value = '';
      showPublished();
      note(saved.image ? 'تم نشر خلفية الصفحة.' : 'تمت استعادة خلفية داما روز الافتراضية.');
    } catch (error) {
      if (error.status === 409) {
        backendReady = false;
        retry.hidden = false;
        note('تغيّرت الخلفية بعد فتح هذه الصفحة. أعد التحميل قبل الحفظ.', true);
      } else if (error.status === 401 || error.status === 403) {
        note('تعذر الحفظ. تحقّق من تسجيل الدخول وصلاحية إعدادات الموقع.', true);
      } else {
        note('تعذر تأكيد الحفظ. يمكنك المحاولة مرة أخرى.', true);
      }
    } finally {
      busy = false;
      update();
    }
  });

  window.addEventListener('message', event => {
    if (event.origin !== location.origin || event.source !== frame.contentWindow ||
        event.data?.type !== 'dr-background-ready' || event.data.page !== activePage) return;
    frameReady = true;
    lastPreviewImage = undefined;
    sendPreview();
  });
  desktop.addEventListener('click', () => setPreviewMode(false));
  mobile.addEventListener('click', () => setPreviewMode(true));
  new ResizeObserver(resizePreview).observe(wrap);
})();
