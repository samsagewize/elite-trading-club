/* Subtle Three.js hero vibe — easy to scratch: remove this file + its script tag.
   Lazy, mobile-safe: skipped for reduced-motion, data-saver, or no WebGL. */
(function () {
  "use strict";
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  if (navigator.connection && navigator.connection.saveData) return;
  var hero = document.querySelector(".mascot");
  if (!hero) return;
  var s = document.createElement("script");
  s.src = "https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.min.js";
  s.onload = function () {
    try {
      var canvas = document.createElement("canvas");
      canvas.className = "vibe3d";
      canvas.setAttribute("aria-hidden", "true");
      hero.appendChild(canvas);
      var renderer = new THREE.WebGLRenderer({ canvas: canvas, alpha: true, antialias: false });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      var scene = new THREE.Scene();
      var cam = new THREE.PerspectiveCamera(55, 1, 0.1, 50); cam.position.z = 9;
      var N = 260, pos = new Float32Array(N * 3);
      for (var i = 0; i < N; i++) {
        pos[i * 3] = (Math.random() - 0.5) * 14;
        pos[i * 3 + 1] = (Math.random() - 0.5) * 9;
        pos[i * 3 + 2] = (Math.random() - 0.5) * 6;
      }
      var geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      var pts = new THREE.Points(geo, new THREE.PointsMaterial({
        color: 0xc8ff3d, size: 0.055, transparent: true, opacity: 0.75 }));
      scene.add(pts);
      var ring = new THREE.Mesh(
        new THREE.TorusGeometry(3.1, 0.035, 10, 90),
        new THREE.MeshBasicMaterial({ color: 0xd4a017, transparent: true, opacity: 0.55 }));
      ring.rotation.x = Math.PI / 2.35; ring.position.y = -1.7;
      scene.add(ring);
      var mx = 0, my = 0, running = true;
      hero.addEventListener("pointermove", function (ev) {
        var r = hero.getBoundingClientRect();
        mx = (ev.clientX - r.left) / r.width - 0.5;
        my = (ev.clientY - r.top) / r.height - 0.5;
      });
      function size() {
        var w = hero.clientWidth || 320, h = hero.clientHeight || 320;
        renderer.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix();
      }
      size(); window.addEventListener("resize", size);
      document.addEventListener("visibilitychange", function () {
        running = !document.hidden; if (running) requestAnimationFrame(tick);
      });
      var t0 = performance.now();
      function tick(now) {
        if (!running) return;
        var t = (now - t0) / 1000;
        pts.rotation.y = t * 0.045 + mx * 0.5;
        pts.rotation.x = my * 0.35;
        ring.rotation.z = t * 0.22;
        ring.position.y = -1.7 + Math.sin(t * 1.4) * 0.09;
        renderer.render(scene, cam);
        requestAnimationFrame(tick);
      }
      requestAnimationFrame(tick);
    } catch (e) { /* vibe is optional */ }
  };
  document.head.appendChild(s);
})();
