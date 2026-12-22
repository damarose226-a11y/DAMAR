(() => {
  const pages = ['index', 'about', 'baklava', 'bestsellers', 'cart', 'contact', 'custom-order', 'dry', 'gifts',
    'icecream', 'kunafa', 'menu', 'offers', 'product', 'qashtah', 'privacy', 'terms'];
  const page = (location.pathname.split('/').pop() || 'index').replace(/\.html$/, '');
  if (!pages.includes(page)) return;

  const root = document.documentElement;
  const endpoint = '/api/page-background/' + page;
  const preview = new URLSearchParams(location.search).get('background-preview') === '1' && window.parent !== window;

  function apply(image, opacity) {
    const imageURL = typeof image === 'string' ? image : '';
    const path = endpoint + '/image?v=';
    const published = imageURL.startsWith(path) && /^[a-f0-9-]+$/i.test(imageURL.slice(path.length));
    const draft = preview && /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(imageURL);
    if (!(published || draft) || !Number.isInteger(opacity) || opacity < 1 || opacity > 100) {
      root.classList.remove('dr-custom-background');
      root.style.removeProperty('--dr-page-image');
      root.style.removeProperty('--dr-page-opacity');
      return;
    }

    root.style.setProperty('--dr-page-image', 'url(' + JSON.stringify(imageURL) + ')');
    root.style.setProperty('--dr-page-opacity', String(opacity / 100));
    root.classList.add('dr-custom-background');
  }

  if (preview) {
    let previewImage = '';
    function preventPreviewAction(event) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
    document.addEventListener('click', preventPreviewAction, true);
    document.addEventListener('submit', preventPreviewAction, true);
    window.addEventListener('message', event => {
      if (event.origin !== location.origin || event.source !== window.parent ||
          event.data?.type !== 'dr-background-preview' || event.data.page !== page) return;
      if (typeof event.data.image === 'string') previewImage = event.data.image;
      apply(previewImage, event.data.opacity);
    });
    window.parent.postMessage({ type: 'dr-background-ready', page }, location.origin);
    return;
  }

  async function loadBackground() {
    try {
      const response = await fetch(endpoint, { cache: 'no-store', credentials: 'omit' });
      if (response.ok) {
        const settings = await response.json();
        if (settings && typeof settings.image === 'string') apply(settings.image, settings.opacity);
      }
    } catch {} // The page can use its default theme while the background is unavailable.
  }

  loadBackground();
  window.addEventListener('pageshow', event => { if (event.persisted) loadBackground(); });
})();
