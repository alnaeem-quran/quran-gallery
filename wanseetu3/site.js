document.addEventListener('DOMContentLoaded',()=>{const t=document.querySelector('.menu-toggle'),n=document.querySelector('.links');if(t&&n){t.addEventListener('click',()=>{let open=n.classList.toggle('open');t.setAttribute('aria-expanded',String(open));t.textContent=open?'إغلاق':'القائمة';});n.querySelectorAll('a').forEach(a=>a.addEventListener('click',()=>{n.classList.remove('open');t.setAttribute('aria-expanded','false');t.textContent='القائمة';}));}const here=location.pathname.split('/').pop()||'index.html';document.querySelectorAll('.links a').forEach(a=>{if(a.getAttribute('href')===here)a.setAttribute('aria-current','page')});});

// Google Analytics 4 — Wanseetu 3 only; advertising features disabled.
(function () {
  if (!location.pathname.startsWith('/quran-gallery/wanseetu3/')) return;
  const measurementId = 'G-JY1YGZJZV0';
  window.dataLayer = window.dataLayer || [];
  window.gtag = window.gtag || function () { window.dataLayer.push(arguments); };
  window.gtag('consent', 'default', {
    ad_storage: 'denied',
    ad_user_data: 'denied',
    ad_personalization: 'denied'
  });
  window.gtag('js', new Date());
  window.gtag('config', measurementId, {
    allow_google_signals: false,
    allow_ad_personalization_signals: false
  });
  const tag = document.createElement('script');
  tag.async = true;
  tag.src = 'https://www.googletagmanager.com/gtag/js?id=' + measurementId;
  document.head.appendChild(tag);
})();
