/* Pi Rank Privacy Consent Gate — delays analytics & ads until user opts in */
(function () {
  var STORAGE_KEY = "pirank_cookie_consent_v1";
  var GA_ID = "G-2DNP9DLLGY";
  var GTM_ID = "GTM-5G5CHJP5";
  var ADSENSE_CLIENT = "ca-pub-7677527708022650";
  var _loaded = false;

  window.dataLayer = window.dataLayer || [];
  if (typeof window.gtag !== "function") {
    window.gtag = function () { window.dataLayer.push(arguments); };
  }

  function _injectScript(src, attrs) {
    if (document.querySelector('script[src="' + src + '"]')) return;
    var s = document.createElement("script");
    s.async = true;
    s.src = src;
    if (attrs) {
      Object.keys(attrs).forEach(function (k) { s.setAttribute(k, attrs[k]); });
    }
    document.head.appendChild(s);
  }

  function _loadOptionalTrackers() {
    if (_loaded) return;
    _loaded = true;
    window.gtag("js", new Date());
    window.gtag("config", GA_ID);
    _injectScript("https://www.googletagmanager.com/gtag/js?id=" + GA_ID);
    _injectScript("https://www.googletagmanager.com/gtm.js?id=" + GTM_ID);
    _injectScript(
      "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=" + ADSENSE_CLIENT,
      { crossorigin: "anonymous" }
    );
  }

  function _getChoice() {
    try { return localStorage.getItem(STORAGE_KEY) || ""; } catch (_) { return ""; }
  }

  function _setChoice(val) {
    try { localStorage.setItem(STORAGE_KEY, val); } catch (_) {}
  }

  function _removeBanner() {
    var b = document.getElementById("pr-consent-banner");
    if (b && b.parentNode) b.parentNode.removeChild(b);
  }

  function _showBanner() {
    if (document.getElementById("pr-consent-banner")) return;
    if (!document.body) {
      document.addEventListener("DOMContentLoaded", _showBanner, { once: true });
      return;
    }
    var styleId = "pr-consent-css";
    if (!document.getElementById(styleId)) {
      var st = document.createElement("style");
      st.id = styleId;
      st.textContent = [
        "#pr-consent-banner{position:fixed;left:16px;right:16px;bottom:16px;z-index:9990;max-width:540px;margin:0 auto;transition:bottom .2s ease;",
        "padding:12px 14px;border-radius:14px;border:1px solid rgba(15,23,42,.12);",
        "background:rgba(255,255,255,.9);color:#0f172a;backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px);",
        "box-shadow:0 14px 36px rgba(15,23,42,.14);display:flex;flex-wrap:wrap;align-items:center;gap:10px;",
        "font:12.5px/1.45 -apple-system,BlinkMacSystemFont,'SF Pro Text',Inter,'Segoe UI',Roboto,sans-serif;}",
        "html[data-theme='dark'] #pr-consent-banner{background:rgba(20,20,24,.92);color:#f1f5f9;border-color:rgba(255,255,255,.14);box-shadow:0 14px 38px rgba(0,0,0,.5);}",
        "#pr-consent-banner .pc-txt{flex:1 1 240px;min-width:0;}",
        "#pr-consent-banner .pc-txt a{color:#2563eb;text-decoration:underline;}",
        "html[data-theme='dark'] #pr-consent-banner .pc-txt a{color:#60a5fa;}",
        "#pr-consent-banner .pc-btns{display:flex;gap:8px;flex-shrink:0;}",
        "#pr-consent-banner button{cursor:pointer;border-radius:9px;padding:7px 12px;font-size:12px;font-weight:600;border:1px solid rgba(15,23,42,.14);background:transparent;color:inherit;}",
        "html[data-theme='dark'] #pr-consent-banner button{border-color:rgba(255,255,255,.18);}",
        "#pr-consent-banner button.pc-acc{background:#0f172a;color:#fff;border-color:#0f172a;}",
        "html[data-theme='dark'] #pr-consent-banner button.pc-acc{background:#f8fafc;color:#09090b;border-color:#f8fafc;}"
      ].join("");
      document.head.appendChild(st);
    }
    var bar = document.createElement("div");
    bar.id = "pr-consent-banner";
    bar.setAttribute("role", "dialog");
    bar.setAttribute("aria-label", "Privacy and cookie preferences");
    bar.innerHTML =
      '<div class="pc-txt">We use essential cookies to keep you signed in. Allow optional analytics &amp; ads? ' +
      '<a href="/privacy">Privacy Policy</a></div>' +
      '<div class="pc-btns">' +
      '<button type="button" id="pc-btn-reject">Essential only</button>' +
      '<button type="button" id="pc-btn-accept" class="pc-acc">Accept</button>' +
      '</div>';
    function _syncBottomOffset() {
      var gb = document.getElementById("guest-bottom-bar");
      var showGb = gb && !gb.classList.contains("hidden") && gb.offsetHeight > 0;
      bar.style.bottom = showGb ? (gb.offsetHeight + 14) + "px" : "16px";
    }
    document.body.appendChild(bar);
    _syncBottomOffset();
    setTimeout(_syncBottomOffset, 400);
    setTimeout(_syncBottomOffset, 1800);
    window.addEventListener("resize", _syncBottomOffset, { passive: true });
    var rBtn = document.getElementById("pc-btn-reject");
    var aBtn = document.getElementById("pc-btn-accept");
    if (rBtn) {
      rBtn.addEventListener("click", function () {
        _setChoice("rejected");
        _removeBanner();
      });
    }
    if (aBtn) {
      aBtn.addEventListener("click", function () {
        _setChoice("accepted");
        _removeBanner();
        _loadOptionalTrackers();
      });
    }
  }

  window.openPiRankConsentBanner = _showBanner;

  var saved = _getChoice();
  if (saved === "accepted") {
    _loadOptionalTrackers();
  } else if (!saved) {
    _showBanner();
  }
})();
