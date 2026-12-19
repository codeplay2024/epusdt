// Runs inside the checkout's sandboxed widget frame (opaque origin). It
// installs the operator's support-widget snippet and reports the area the
// widget occupies so the checkout can clip the frame to it.
(function () {
  var installed = false;

  async function install(snippet) {
    var template = document.createElement('template');
    template.innerHTML = snippet;
    var scripts = Array.prototype.slice.call(template.content.querySelectorAll('script'));
    scripts.forEach(function (s) { s.remove(); });
    document.body.appendChild(template.content);
    for (var i = 0; i < scripts.length; i++) {
      var source = scripts[i];
      var script = document.createElement('script');
      for (var j = 0; j < source.attributes.length; j++) script.setAttribute(source.attributes[j].name, source.attributes[j].value);
      script.textContent = source.textContent;
      var wait = script.hasAttribute('src') && !script.hasAttribute('async');
      if (wait) script.async = false;
      var loaded = wait && new Promise(function (resolve) {
        script.addEventListener('load', resolve, { once: true });
        script.addEventListener('error', resolve, { once: true });
      });
      document.body.appendChild(script);
      if (loaded) await loaded;
    }
  }

  var previous = '';
  var scheduled = false;
  function report() {
    scheduled = false;
    var left = innerWidth, top = innerHeight, right = 0, bottom = 0;
    var nodes = document.body.querySelectorAll('*');
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i];
      var box = node.getBoundingClientRect();
      var style = getComputedStyle(node);
      if (box.width === 0 || box.height === 0 || style.visibility === 'hidden' || style.display === 'none') continue;
      if (style.backgroundColor === 'rgba(0, 0, 0, 0)' && style.backgroundImage === 'none' && !node.matches('button,a,svg,iframe,img,[role=button]')) continue;
      left = Math.min(left, box.left);
      top = Math.min(top, box.top);
      right = Math.max(right, box.right);
      bottom = Math.max(bottom, box.bottom);
    }
    var bounds = right <= left || bottom <= top
      ? [innerHeight, 0, 0, innerWidth]
      : [top, innerWidth - right, innerHeight - bottom, left].map(function (px) { return Math.max(0, Math.floor(px)); });
    var key = bounds.join(',');
    if (key !== previous) {
      previous = key;
      parent.postMessage({ type: 'epusdt-widget-bounds', bounds: bounds }, '*');
    }
  }
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(report);
  }

  addEventListener('message', function (event) {
    if (event.source !== parent || installed) return;
    var data = event.data || {};
    if (data.type !== 'epusdt-widget-snippet' || typeof data.snippet !== 'string') return;
    installed = true;
    new MutationObserver(schedule).observe(document.documentElement, { attributes: true, childList: true, subtree: true });
    ['load', 'resize', 'transitionend', 'animationend'].forEach(function (name) { addEventListener(name, schedule, true); });
    install(data.snippet).then(schedule);
  });
})();
