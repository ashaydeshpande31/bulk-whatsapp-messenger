(function () {
  try {
    var t = localStorage.getItem('bwm-theme');
    if (!t) t = 'dark';
    document.documentElement.setAttribute('data-theme', t);
  } catch (e) {}
})();
