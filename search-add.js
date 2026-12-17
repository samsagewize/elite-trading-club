/* Search -> detail -> add to profile inventory/show stash.
   Injects one clear CTA into the search detail card. */
(function () {
  "use strict";
  var card = document.getElementById("detailCard");
  if (!card) return;
  function inject() {
    if (!card.innerHTML || document.getElementById("addToProfileBtn")) return;
    var nameEl = card.querySelector(".dc-name");
    if (!nameEl) return;
    var sub = card.querySelector(".dc-sub");
    var num = "";
    if (sub) {
      var m = sub.textContent.match(/#\s*([A-Za-z0-9/-]+)/);
      if (m) num = m[1];
    }
    var gameBtn = document.querySelector('[data-game][aria-checked="true"]');
    var game = gameBtn ? gameBtn.getAttribute("data-game") : "pokemon";
    var q = [nameEl.textContent.trim(), num].filter(Boolean).join(" ");
    var a = document.createElement("a");
    a.id = "addToProfileBtn";
    a.className = "ig-btn";
    a.style.cssText = "display:block;text-align:center;text-decoration:none;margin-top:12px";
    a.href = "/inventory?game=" + encodeURIComponent(game) +
      "&q=" + encodeURIComponent(q);
    a.textContent = "＋ Add to my inventory / show stash";
    card.appendChild(a);
    var hint = document.createElement("p");
    hint.className = "hint center";
    hint.textContent = "Opens the card in your profile — pick My inventory or Show stash, one tap to add.";
    card.appendChild(hint);
  }
  new MutationObserver(inject).observe(card, { childList: true });
  inject();
})();
