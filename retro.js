/* Retro mode: Windows 95/98 desktop theme toggle for Elite Trading Club.
   Default black/gold design stays unless Christian turns retro on; choice persists. */
(function () {
  var KEY = 'etc-retro';
  var on = false;
  try { on = localStorage.getItem(KEY) === '1'; } catch (e) {}
  if (on) document.body.classList.add('retro');

  var TITLES = { '/': 'Elite Trading Club', '/inventory': 'Inventory — Elite Trading Club', '/profile': 'Profile — Elite Trading Club', '/search': 'Scan a card — Elite Trading Club' };
  var path = location.pathname.replace(/\/$/, '') || '/';
  var title = TITLES[path] || 'Elite Trading Club';

  function el(tag, cls, html) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (html != null) n.innerHTML = html;
    return n;
  }

  /* Toggle button in the nav (always visible, both modes) */
  var nav = document.querySelector('.tabs');
  var toggle = el('button', 'retro-toggle');
  toggle.type = 'button';
  toggle.setAttribute('aria-pressed', on ? 'true' : 'false');
  function paintToggle() {
    toggle.textContent = on ? '✨ Modern' : '🖥 Retro';
    toggle.setAttribute('aria-pressed', on ? 'true' : 'false');
    toggle.title = on ? 'Back to the modern look' : 'Retro Windows mode';
  }
  paintToggle();
  if (nav) nav.appendChild(toggle);

  /* Window title bar on the main page window */
  var main = document.querySelector('main.page');
  if (main) {
    var bar = el('div', 'retro-titlebar');
    bar.innerHTML = '<img src="/img/ghost.png" alt=""><span class="retro-win-title"></span>' +
      '<button type="button" class="retro-win-btn" data-win="min" aria-label="Minimize">_</button>' +
      '<button type="button" class="retro-win-btn" data-win="max" aria-label="Maximize">□</button>' +
      '<button type="button" class="retro-win-btn" data-win="close" aria-label="Close retro mode">✕</button>';
    bar.querySelector('.retro-win-title').textContent = title;
    main.insertBefore(bar, main.firstChild);
    bar.addEventListener('click', function (e) {
      var b = e.target.closest('[data-win]');
      if (!b) return;
      if (b.dataset.win === 'close') setRetro(false);
      else window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  /* Desktop icons */
  var desktop = el('div', 'retro-desktop');
  desktop.setAttribute('aria-label', 'Desktop');
  desktop.innerHTML =
    '<a class="retro-icon" href="/"><img src="/img/ghost.png" alt=""><span>Elite Trading Club</span></a>' +
    '<a class="retro-icon" href="/search"><span class="retro-icon-art" aria-hidden="true">📷</span><span>Scan a card</span></a>' +
    '<a class="retro-icon" href="/inventory"><span class="retro-icon-art" aria-hidden="true">🗂️</span><span>Inventory</span></a>' +
    '<a class="retro-icon" href="/profile"><span class="retro-icon-art" aria-hidden="true">👤</span><span>Profile</span></a>' +
    '<a class="retro-icon" href="https://www.instagram.com/elitetrading.club/" target="_blank" rel="noopener noreferrer"><span class="retro-icon-art" aria-hidden="true">🌐</span><span>Instagram</span></a>';
  document.body.appendChild(desktop);

  /* Taskbar with Start button + clock */
  var taskbar = el('div', 'retro-taskbar');
  taskbar.innerHTML =
    '<button type="button" class="retro-start" aria-haspopup="true" aria-expanded="false"><img src="/img/ghost.png" alt="">Start</button>' +
    '<button type="button" class="retro-task-btn"></button>' +
    '<span class="retro-clock" aria-label="Clock"></span>';
  taskbar.querySelector('.retro-task-btn').textContent = '👻 ' + title;
  document.body.appendChild(taskbar);

  var menu = el('nav', 'retro-startmenu');
  menu.setAttribute('aria-label', 'Start menu');
  menu.innerHTML =
    '<a href="/">👻&nbsp; Home</a>' +
    '<a href="/search">📷&nbsp; Scan a card</a>' +
    '<a href="/inventory">🗂️&nbsp; Inventory</a>' +
    '<a href="/profile">👤&nbsp; Profile / Rewards</a>' +
    '<div class="retro-menu-sep"></div>' +
    '<button type="button" data-retro-off>✨&nbsp; Modern mode</button>';
  document.body.appendChild(menu);

  var startBtn = taskbar.querySelector('.retro-start');
  function closeMenu() { menu.classList.remove('open'); startBtn.setAttribute('aria-expanded', 'false'); }
  startBtn.addEventListener('click', function (e) {
    e.stopPropagation();
    var open = menu.classList.toggle('open');
    startBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
  });
  document.addEventListener('click', function (e) {
    if (!menu.contains(e.target)) closeMenu();
  });
  menu.querySelector('[data-retro-off]').addEventListener('click', function () { setRetro(false); });
  taskbar.querySelector('.retro-task-btn').addEventListener('click', function () {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  var clock = taskbar.querySelector('.retro-clock');
  function tick() {
    var d = new Date(), h = d.getHours(), m = ('0' + d.getMinutes()).slice(-2);
    var ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12;
    clock.textContent = h + ':' + m + ' ' + ap;
  }
  tick(); setInterval(tick, 20000);

  function setRetro(next) {
    on = next;
    document.body.classList.toggle('retro', on);
    try { localStorage.setItem(KEY, on ? '1' : '0'); } catch (e) {}
    paintToggle();
    closeMenu();
    window.scrollTo({ top: 0 });
  }
  toggle.addEventListener('click', function () { setRetro(!on); });
})();
